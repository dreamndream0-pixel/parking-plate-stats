// parkboss.tw 的剩餘車位紀錄（約每 3 分鐘一筆，API 只回最近 2 天，所以要定時抓下來存）
// 車流量用「剩餘車位的變化」換算：剩餘少了 N 格＝進場 N 台，多了 N 格＝出場 N 台。
// 同一個 3 分鐘內有進有出會互相抵掉，所以這是最少的車流量。
const API = 'https://parkboss.tw/api/v1/query-parking-space-history-by-id?id=';

export async function fetchParkboss(id, fetchImpl = fetch) {
  const res = await fetchImpl(API + encodeURIComponent(id), { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`parkboss ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error('parkboss 回傳格式不對');
  return data
    .filter((r) => Array.isArray(r) && Number.isFinite(r[0]) && Number.isFinite(r[1]))
    .map(([sec, car, ev]) => ({ t: new Date(sec * 1000).toISOString(), car, ev: Number.isFinite(ev) ? ev : null }));
}

const MAX_GAP_MS = 20 * 60e3;

// rows：依時間排好的 {t, car}；total：總車位（算在場台數用）
export function parkbossFlow(rows, { total = 0, tzOffsetMin = 480, prev = null } = {}) {
  const off = tzOffsetMin * 60e3;
  const local = (iso) => new Date(Date.parse(iso) + off).toISOString();
  const list = [];
  const days = new Map();
  const hours = new Map();
  let last = prev;
  let inN = 0, outN = 0;
  for (const r of rows) {
    // 跟上一筆隔太久（中間缺資料）就不算進出，免得把好幾小時的變化算成一次
    const delta = last && Date.parse(r.t) - Date.parse(last.t) <= MAX_GAP_MS ? r.car - last.car : 0;
    const i = delta < 0 ? -delta : 0;
    const o = delta > 0 ? delta : 0;
    inN += i; outN += o;
    const l = local(r.t);
    const date = l.slice(0, 10), hour = Number(l.slice(11, 13));
    list.push({ t: r.t, car: r.car, inside: total ? total - r.car : null, in: i, out: o });
    const add = (m, k, base) => {
      const x = m.get(k) || { ...base, in: 0, out: 0, minCar: r.car, maxCar: r.car, n: 0 };
      x.in += i; x.out += o; x.n++;
      x.minCar = Math.min(x.minCar, r.car); x.maxCar = Math.max(x.maxCar, r.car);
      m.set(k, x);
    };
    add(days, date, { date });
    add(hours, `${date} ${hour}`, { date, hour });
    last = r;
  }
  const withInside = (x) => ({ ...x, maxInside: total ? total - x.minCar : null, minInside: total ? total - x.maxCar : null });
  return {
    total,
    count: rows.length,
    in: inN,
    out: outN,
    days: [...days.values()].map(withInside),
    hours: [...hours.values()].map(withInside),
    rows: list,
  };
}

// 即時數字：parkboss 頁面上的「汽車 即時剩餘空位／總空位數／更新時間」（歷史 API 大約晚 2 天才有）
export function parseParkbossPage(html) {
  const m = /<td>\s*汽車\s*<\/td>\s*<td>\s*<strong[^>]*>\s*(\d+)\s*<\/strong>\s*<\/td>\s*<td>\s*(\d+)\s*<\/td>\s*<td>\s*(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\s*<\/td>/.exec(html);
  if (!m) return null;
  return { t: new Date(`${m[3]}T${m[4]}+08:00`).toISOString(), car: Number(m[1]), total: Number(m[2]), ev: null };
}
export async function fetchParkbossNow(id, fetchImpl = fetch) {
  const res = await fetchImpl(`https://parkboss.tw/parking-space/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`parkboss ${res.status}`);
  const row = parseParkbossPage(await res.text());
  if (!row) throw new Error('parkboss 頁面找不到汽車剩餘車位');
  return row;
}

// 即時抓的和歷史紀錄重疊時，用歷史紀錄（比較完整）；歷史還沒出來的時段才用即時抓的
export function mergeParkboss(rows) {
  const histMax = rows.filter((r) => r.src !== 'live').reduce((a, r) => (r.t > a ? r.t : a), '');
  return rows.filter((r) => r.src !== 'live' || r.t > histMax);
}
