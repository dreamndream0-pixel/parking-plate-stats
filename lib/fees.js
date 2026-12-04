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
// 計費的起點：短時間離開的盤點車跟 parkedMin 一樣取中間
function startOf(s) {
  const w = s.exit_time ? estWindow(s) : null;
  return w ? (w.a0 + w.a1) / 2 : Date.parse(s.entry_time);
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

// 每天的收入與使用率。
// tzOffsetMin：當地時區比 UTC 快幾分鐘（台灣 480），用來切「一天」與「每小時」。
// 使用率包含月租車（佔車位就算）；收入只算臨停，算在出場那天，還在場內的算「應收」放在今天。
// 盤點推估的車不算進收入，另外列 estCars / estMin / estMax（可能的金額範圍）。
// 在場時段：已出場＝進場→出場；在場內＝進場→現在；缺出場＝進場→最後一次拍到；缺進場的不算。
export function dailyReport(sessions, { from, to, now = Date.now(), tzOffsetMin = 480, rate, freeMin, holidayRate, isHoliday, capWeekday, capHoliday } = {}) {
  const DAY = 86400e3;
  const off = tzOffsetMin * 60e3;
  const opts = { rate, freeMin, holidayRate, isHoliday, capWeekday, capHoliday, tzOffsetMin };
  const localDayStart = (ms) => Math.floor((ms + off) / DAY) * DAY - off;
  const ymd = (ms) => new Date(ms + off).toISOString().slice(0, 10);

  const spans = [];
  for (const s of sessions) {
    if (!s.entry_time) continue;
    const a = Date.parse(s.entry_time);
    const b = s.exit_time ? Date.parse(s.exit_time) : s.status === 'inside' ? now : Date.parse(s.last_seen || s.entry_time);
    if (b > a) spans.push({ a, b, s });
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
    for (const { a, b, s } of spans) {
      if (b <= d0 || a >= d1) continue;
      const lo = Math.max(a, d0), hi = Math.min(b, d1);
      for (let h = 0; h < 24; h++) {
        const h0 = d0 + h * 3600e3, h1 = h0 + 3600e3;
        const ov = Math.min(hi, h1) - Math.max(lo, h0);
        if (ov > 0) hourly[h] += ov / 3600e3;
      }
      pts.push([lo, 1], [hi, -1]);
      if (a >= d0) { entries++; if (s.monthly) monthlyEntries++; }
      if (s.monthly) continue;
      const fee = feeFor(s.status === 'done' ? parkedMin(s) : (b - a) / 60000, opts, s.status === 'done' ? startOf(s) : a);
      if (s.status === 'done' && b < d1) {
        const est = feeRange(s, opts);
        if (est) { estCars++; estMin += est.min; estMax += est.max; }
        else { revenue += fee; if (fee) paidCars++; }
      }
      else if (s.status === 'inside' && isToday) pending += fee;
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
// 盤點推估的車出場時間不確定，不算進已出場／合計／平均，另外放在 estimated（台數與金額範圍）
export function summarizeFees(sessions, { from, to, now = Date.now(), tzOffsetMin = 480, rate, freeMin, holidayRate, isHoliday, capWeekday, capHoliday } = {}) {
  const inRange = (iso) => iso && (!from || iso >= from) && (!to || iso < to);
  const opts = { rate, freeMin, holidayRate, isHoliday, capWeekday, capHoliday, tzOffsetMin };
  const charge = (m, start) => { const p = feeParts(m, opts, start); return { fee: p.weekday + p.holiday, holidayFee: p.holiday, capped: p.capped }; };
  const mins = (a, b) => (b - Date.parse(a)) / 60000;

  const exited = [];
  const estimated = [];
  const inside = [];
  let monthly = 0;
  let missingEntry = 0;
  let missingExit = 0;
  for (const s of sessions) {
    const touches = inRange(s.entry_time) || inRange(s.exit_time);
    if (!touches) continue;
    if (s.monthly) { monthly++; continue; }
    if (s.status === 'missing_entry') { missingEntry++; continue; }
    if (s.status === 'missing_exit') { missingExit++; continue; }
    if (s.status === 'done' && inRange(s.exit_time)) {
      const m = parkedMin(s);
      const row = { plate: s.plate, entry_time: s.entry_time, exit_time: s.exit_time, entry_photo: s.entry_photo, exit_photo: s.exit_photo, minutes: Math.round(m), ...charge(m, startOf(s)) };
      const est = feeRange(s, opts);
      if (est) { const d = durationRange(s); estimated.push({ ...row, fee: null, estimated: true, feeMin: est.min, feeMax: est.max, minMin: d.min, maxMin: d.max }); }
      else exited.push(row);
    } else if (s.status === 'inside') {
      const m = mins(s.entry_time, now);
      inside.push({ plate: s.plate, entry_time: s.entry_time, exit_time: null, entry_photo: s.entry_photo, minutes: Math.round(m), ...charge(m, Date.parse(s.entry_time)) });
    }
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
