// 臨停收費：停 freeMin 分鐘以內免費；超過就從進場起算，每 unitMin 分鐘收 rate 元（不滿一段算一段）
export const DEFAULT_RATE = 15;
export const DEFAULT_FREE_MIN = 15;
export const UNIT_MIN = 30;

// 有假日費率（holidayRate）時，每一段看「那段開始的時間」是平日還是假日，跨日的車會分開算；startMs 是進場時間
export function feeFor(minutes, opts = {}, startMs = null) {
  const p = feeParts(minutes, opts, startMs);
  return p.weekday + p.holiday;
}
export function feeParts(minutes, { rate = DEFAULT_RATE, freeMin = DEFAULT_FREE_MIN, unitMin = UNIT_MIN, holidayRate, isHoliday, capWeekday, capHoliday, tzOffsetMin = 480 } = {}, startMs = null) {
  const out = { weekday: 0, holiday: 0, capped: false };
  if (minutes == null || minutes <= freeMin) return out;
  const n = Math.ceil(minutes / unitMin);
  if (startMs == null) { out.weekday = n * rate; return out; }
  // 每日上限：每台車每次停車，每個日曆日（當地 0 點重新算）最多收多少；沒填（或 0）就沒有上限
  let day = null, daySum = 0;
  for (let i = 0; i < n; i++) {
    const t = startMs + i * unitMin * 60000;
    const d = Math.floor((t + tzOffsetMin * 60e3) / 86400e3);
    if (d !== day) { day = d; daySum = 0; }
    const hol = !!isHoliday?.(t);
    const price = hol && holidayRate != null ? holidayRate : rate;
    const add = Math.min(price, Math.max(0, ((hol ? capHoliday : capWeekday) || Infinity) - daySum));
    if (add < price) out.capped = true;
    daySum += add;
    if (hol && holidayRate != null) out.holiday += add;
    else out.weekday += add;
  }
  return out;
}
// 假日＝星期六、日，加上另外指定的日期（國定假日，YYYY-MM-DD）
export function holidayChecker(tzOffsetMin = 480, extra = []) {
  const set = new Set(extra);
  return (ms) => {
    const d = new Date(ms + tzOffsetMin * 60e3);
    const day = d.getUTCDay();
    return day === 0 || day === 6 || set.has(d.toISOString().slice(0, 10));
  };
}

// 盤點推估的車（員工離開期間進場或出場，確切時間不知道）：回傳可能的最低／最高金額；不是推估的回傳 null。
// 進場推估：實際進場在 entry_estimated_from ～ entry_time 之間；出場推估：實際出場在 exit_estimated_from ～ exit_time 之間。
// 但員工只離開一下（不確定的時間合計 ROUGH_MIN 分鐘以內）就當作準的，也回傳 null，照常算進收入與平均。
export const ROUGH_MIN = 30;
function estWindow(s) {
  if (!s.entry_time || !s.exit_time || (!s.entry_estimated_from && !s.exit_estimated_from)) return null;
  const a1 = Date.parse(s.entry_time), b1 = Date.parse(s.exit_time);
  const a0 = s.entry_estimated_from ? Math.min(a1, Date.parse(s.entry_estimated_from)) : a1;
  const b0 = s.exit_estimated_from ? Math.min(b1, Math.max(a1, Date.parse(s.exit_estimated_from))) : b1;
  return { a0, a1, b0, b1, unsureMin: (a1 - a0 + b1 - b0) / 60000 };
}
// 時間不準的盤點車（不確定超過 ROUGH_MIN 分鐘）
export const isRough = (s) => { const w = estWindow(s); return !!w && w.unsureMin > ROUGH_MIN; };
// 已出場的車停了幾分鐘；短時間離開的盤點車取不確定區間的中間
export function parkedMin(s) {
  const w = estWindow(s);
  if (!w) return (Date.parse(s.exit_time) - Date.parse(s.entry_time)) / 60000;
  return ((w.b0 + w.b1) / 2 - (w.a0 + w.a1) / 2) / 60000;
}
// 推估車可能停的時間範圍（分鐘）；不是推估的回傳 null
export function durationRange(s) {
  const w = estWindow(s);
  if (!w) return null;
  return { min: Math.max(0, Math.round((w.b0 - w.a1) / 60000)), max: Math.round((w.b1 - w.a0) / 60000) };
}
export function feeRange(s, opts = {}) {
  const w = estWindow(s);
  if (!w || w.unsureMin <= ROUGH_MIN) return null;
  const x = feeFor((w.b0 - w.a1) / 60000, opts, w.a1), y = feeFor((w.b1 - w.a0) / 60000, opts, w.a0);
  return { min: Math.min(x, y), max: Math.max(x, y) };
}

// 員工下班（按「離開」＝ gaps.start_at）後到隔天早上盤點前沒有紀錄，計費這樣算：
// ・晚上出場（早上盤點時已經不在）→ 出場記「員工實際離開時間 + 1 小時」
// ・下班時還在、之後沒再拍到（還沒盤點或不再統計）→ 也記「員工離開時間 + 1 小時」出場
// ・找不到員工離開的紀錄 → 照舊當作 21:00 下班，記當晚 22:00
// ・過夜、早上盤點還在 → 進場那天照費率算到 24:00（有上限就封頂），之後每天收當日最高上限，直到出場
// ・盤點才出現的車用拍照當下當進場時間；白天短暫離開也直接用拍照時間（不再推估範圍）
// opts.leaves：這個場地的員工離開紀錄（store.allGaps() 的 { start_at, end_at, audit_done }）
export const AFTER_LEAVE_MIN = 60;
export const CLOSE_EXIT_MIN = 22 * 60; // 沒有離開紀錄時的出場時間
const NIGHT_FROM_MIN = 20 * 60 + 30; // 員工離開的起點在這之後（或跨日）就算「下班後」
export function billOf(s, opts = {}, now = Date.now()) {
  if (!s.entry_time) return null;
  const tz = (opts.tzOffsetMin ?? 480) * 60e3, DAY = 86400e3;
  const d0of = (ms) => Math.floor((ms + tz) / DAY) * DAY - tz;
  const tod = (ms) => (ms - d0of(ms)) / 60000;
  const ymd = (ms) => new Date(ms + tz).toISOString().slice(0, 10);
  const leaves = (opts.leaves || [])
    .filter((g) => g && g.start_at)
    .map((g) => ({ start: Date.parse(g.start_at), end: g.end_at ? Date.parse(g.end_at) : null, done: !!g.audit_done }))
    .sort((x, y) => x.start - y.start);
  const after = AFTER_LEAVE_MIN * 60000;
  const a = Date.parse(s.entry_time);
  let b, closed = true, rule = null, leave = null;
  if (s.status === 'done' && s.exit_time) {
    b = Date.parse(s.exit_time);
    const ex = s.exit_estimated_from ? Date.parse(s.exit_estimated_from) : null;
    if (ex != null && (tod(ex) >= NIGHT_FROM_MIN || tod(ex) < 6 * 60 || d0of(ex) !== d0of(b))) {
      // 員工實際離開的時間：這次空檔的開始（盤點記的 estimated_from 可能是之後最後一次拍到的時間）
      const g = leaves.filter((x) => x.start <= ex && ex - x.start < DAY).at(-1);
      leave = g ? g.start : ex;
      b = Math.min(b, Math.max(a, ex, leave + after));
      rule = 'night';
    }
  } else if (s.status === 'inside') {
    const seen = Date.parse(s.last_seen || s.entry_time);
    // 最後一次拍到之後員工下班了（還沒盤點完）：白天短暫離開不算，晚上離開、或到了 22:00 還沒回來才算
    const g = leaves.find((x) => x.start >= seen && !x.done && x.start - seen < DAY &&
      (tod(x.start) >= NIGHT_FROM_MIN || tod(x.start) < 6 * 60 ||
        Math.max(now, x.end ?? now) >= d0of(x.start) + CLOSE_EXIT_MIN * 60000));
    if (g) leave = g.start;
    const cut = g ? Math.max(a, g.start + after) : d0of(seen) + CLOSE_EXIT_MIN * 60000;
    if (now >= cut) { b = Math.max(a, cut); rule = 'closing'; }
    else { b = now; closed = false; leave = null; }
  } else return null;
  const perDay = {};
  let weekday = 0, holiday = 0, capped = false, overnight = false;
  for (let d = d0of(a); d < b; d += DAY) {
    let w = 0, h = 0;
    if (d === d0of(a)) {
      const p = feeParts((Math.min(b, d + DAY) - a) / 60000, opts, a);
      w = p.weekday; h = p.holiday; capped ||= p.capped;
    } else {
      overnight = true;
      const hol = !!opts.isHoliday?.(d + 12 * 3600e3);
      const cap = (hol ? opts.capHoliday : opts.capWeekday) || opts.capWeekday || opts.capHoliday || 0;
      const f = cap || feeFor((Math.min(b, d + DAY) - d) / 60000, { ...opts, freeMin: 0 }, d);
      if (cap) capped = true;
      if (hol && opts.holidayRate != null) h = f; else w = f;
    }
    perDay[ymd(d)] = w + h; weekday += w; holiday += h;
  }
  return { start: a, end: b, minutes: (b - a) / 60000, fee: weekday + holiday, holidayFee: holiday, capped, perDay, closed, rule, leave, overnight };
}

// 每天的收入與使用率。
// tzOffsetMin：當地時區比 UTC 快幾分鐘（台灣 480），用來切「一天」與「每小時」。
// 使用率包含月租車（佔車位就算）；收入只算臨停，照 billOf 分到每一天，還在場內的算「應收」放在今天。
// 在場時段：照 billOf（晚上出場／下班還在記員工離開 + 1 小時）；缺出場＝進場→最後一次拍到；缺進場的不算。
// estCars / estMin / estMax 留著給畫面用，現在都是 0（不再推估）。
export function dailyReport(sessions, { from, to, now = Date.now(), tzOffsetMin = 480, rate, freeMin, holidayRate, isHoliday, capWeekday, capHoliday, leaves } = {}) {
  const DAY = 86400e3;
  const off = tzOffsetMin * 60e3;
  const opts = { rate, freeMin, holidayRate, isHoliday, capWeekday, capHoliday, tzOffsetMin, leaves };
  const localDayStart = (ms) => Math.floor((ms + off) / DAY) * DAY - off;
  const ymd = (ms) => new Date(ms + off).toISOString().slice(0, 10);

  const spans = [];
  for (const s of sessions) {
    if (!s.entry_time) continue;
    const bill = billOf(s, opts, now);
    const a = Date.parse(s.entry_time);
    const b = bill ? bill.end : Date.parse(s.exit_time || s.last_seen || s.entry_time);
    if (b > a) spans.push({ a, b, s, bill });
  }

  const start = from ? Date.parse(from) : spans.length ? localDayStart(Math.min(...spans.map((x) => x.a))) : localDayStart(now);
  const end = Math.min(to ? Date.parse(to) : localDayStart(now) + DAY, localDayStart(now) + DAY);
  const days = [];
  for (let d0 = localDayStart(start); d0 < end; d0 += DAY) {
    const d1 = d0 + DAY;
    const isToday = d0 === localDayStart(now);
    const hourly = Array(24).fill(0); // 這小時平均有幾台車在場（佔用分鐘 / 60）
    const pts = [];
    let entries = 0, monthlyEntries = 0, revenue = 0, pending = 0, paidCars = 0, estCars = 0, estMin = 0, estMax = 0;
    for (const { a, b, s, bill } of spans) {
      if (b <= d0 || a >= d1) continue;
      const lo = Math.max(a, d0), hi = Math.min(b, d1);
      for (let h = 0; h < 24; h++) {
        const h0 = d0 + h * 3600e3, h1 = h0 + 3600e3;
        const ov = Math.min(hi, h1) - Math.max(lo, h0);
        if (ov > 0) hourly[h] += ov / 3600e3;
      }
      pts.push([lo, 1], [hi, -1]);
      if (a >= d0) { entries++; if (s.monthly) monthlyEntries++; }
      if (s.monthly || !bill) continue;
      if (bill.closed) {
        const f = bill.perDay[ymd(d0)] || 0;
        revenue += f;
        if (b <= d1 && bill.fee) paidCars++;
      } else if (isToday) pending += bill.fee;
    }
    // 尖峰：同一時間最多幾台
    pts.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    let cur = 0, peak = 0, peakAt = null;
    for (const [t, dlt] of pts) { cur += dlt; if (cur > peak) { peak = cur; peakAt = new Date(t).toISOString(); } }
    // 平均在場：只算有車的時段（第一台進場的小時 ～ 最後一台離開的小時），避免半夜空場把平均拉低
    const active = hourly.map((v, i) => (v > 0 ? i : -1)).filter((i) => i >= 0);
    let carHours = 0, hours = 0;
    if (active.length) {
      for (let h = active[0]; h <= active[active.length - 1]; h++) {
        carHours += hourly[h];
        // 今天現在這個小時還沒過完，只算已經過去的部分
        const h0 = d0 + h * 3600e3;
        hours += Math.max(0, Math.min(1, (now - h0) / 3600e3));
      }
    }
    const avgInside = hours ? carHours / hours : 0;
    days.push({
      date: ymd(d0),
      today: isToday,
      holiday: !!isHoliday?.(d0),
      entries,
      monthlyEntries,
      tempEntries: entries - monthlyEntries,
      paidCars,
      revenue,
      pending,
      estCars,
      estMin,
      estMax,
      peak,
      peakAt,
      avgInside: Math.round(avgInside * 10) / 10,
      openFrom: active.length ? active[0] : null,
      openTo: active.length ? active[active.length - 1] + 1 : null,
      hourly: hourly.map((v) => Math.round(v * 10) / 10),
    });
  }
  return days;
}

// sessions 要先帶 monthly 欄位；月租車不收費。
// 已出場：出場時間落在範圍內；在場內：算到 now 為止的應收（還沒收到）
// 出場時間照 billOf：晚上出場、下班還在的記員工離開 + 1 小時；過夜的每天收上限。estimated 留著給畫面用，現在都是 0。
export function summarizeFees(sessions, { from, to, now = Date.now(), tzOffsetMin = 480, rate, freeMin, holidayRate, isHoliday, capWeekday, capHoliday, leaves } = {}) {
  const inRange = (iso) => iso && (!from || iso >= from) && (!to || iso < to);
  const opts = { rate, freeMin, holidayRate, isHoliday, capWeekday, capHoliday, tzOffsetMin, leaves };

  const exited = [];
  const estimated = [];
  const inside = [];
  let monthly = 0;
  let missingEntry = 0;
  let missingExit = 0;
  for (const s of sessions) {
    const bill = billOf(s, opts, now);
    const exitIso = bill?.closed ? new Date(bill.end).toISOString() : s.exit_time;
    const touches = inRange(s.entry_time) || inRange(exitIso);
    if (!touches) continue;
    if (s.monthly) { monthly++; continue; }
    if (s.status === 'missing_entry') { missingEntry++; continue; }
    if (s.status === 'missing_exit') { missingExit++; continue; }
    if (!bill) continue;
    const row = { plate: s.plate, entry_time: s.entry_time, entry_photo: s.entry_photo, exit_photo: s.exit_photo || null, minutes: Math.round(bill.minutes), fee: bill.fee, holidayFee: bill.holidayFee, capped: bill.capped, rule: bill.rule, leave_at: bill.leave ? new Date(bill.leave).toISOString() : null, overnight: bill.overnight };
    if (bill.closed && inRange(exitIso)) exited.push({ ...row, exit_time: exitIso });
    else if (!bill.closed) inside.push({ ...row, exit_time: null, exit_photo: null });
  }
  const sum = (list) => list.reduce((a, r) => a + r.fee, 0);
  const holidaySum = [...exited, ...inside].reduce((a, r) => a + r.holidayFee, 0);
  const dist = {};
  for (const r of exited) dist[r.fee] = (dist[r.fee] || 0) + 1;
  return {
    exited: {
      count: exited.length,
      amount: sum(exited),
      free: exited.filter((r) => r.fee === 0).length,
      // 已出場臨停車：平均每台收多少、平均停多久（分鐘），不含盤點推估的車
      avgFee: exited.length ? Math.round(sum(exited) / exited.length) : 0,
      avgMin: exited.length ? Math.round(exited.reduce((a, r) => a + r.minutes, 0) / exited.length) : 0,
    },
    estimated: {
      count: estimated.length,
      min: estimated.reduce((a, r) => a + r.feeMin, 0),
      max: estimated.reduce((a, r) => a + r.feeMax, 0),
    },
    inside: { count: inside.length, amount: sum(inside) },
    total: sum(exited) + sum(inside),
    // 合計裡平日、假日各多少（沒有假日費率就是 null）
    byDay: holidayRate == null ? null : { holiday: holidaySum, weekday: sum(exited) + sum(inside) - holidaySum },
    monthly,
    missingEntry,
    missingExit,
    dist: Object.entries(dist).map(([fee, count]) => ({ fee: Number(fee), count })).sort((a, b) => a.fee - b.fee),
    rows: [...inside, ...exited, ...estimated].sort((a, b) => (b.exit_time || '9').localeCompare(a.exit_time || '9') || b.entry_time.localeCompare(a.entry_time)),
  };
}
