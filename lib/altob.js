// altob（CAR IN）線上繳費查詢：查車子目前應繳多少。
// 月租車在 altob 查到的應繳金額是 0，所以停超過免費時間、金額還是 0 的車就是月租車。
// 繳費頁背後呼叫的 API（POST JSON），回應例如：
//   { StatusCode: 200, Msg: '成功', Data: { CalcTemporaryParkingFeeModel: { EntryDateTime, ParkingMins, Amount, ... } } }
// 查無進場資料、已離場、不能線上繳費時，StatusCode 或 Data 會不一樣，一律當「查不到」，不加月租。
import { pairSessions } from './pairing.js';

export const ALTOB_URL = 'https://cloudservice.altob.com.tw/PaymentService/api/StationSetting/CalcTemporaryParkingFee';

// 'BRH-9221' → { carNo1: 'BRH', carNo2: '9221' }；沒有 - 的車牌不查
export function splitPlate(plate) {
  const m = String(plate || '').toUpperCase().match(/^([A-Z0-9]{1,4})-([A-Z0-9]{1,4})$/);
  return m ? { carNo1: m[1], carNo2: m[2] } : null;
}

// 把 API 回應整理成 { ok, amount, mins, entry, msg }；ok=false 就是查不到或看不懂
export function parseFee(json) {
  const fee = json?.Data?.CalcTemporaryParkingFeeModel;
  const msg = String(json?.Msg ?? '');
  if (Number(json?.StatusCode) !== 200 || !fee || !Number.isFinite(Number(fee.Amount))) {
    return { ok: false, msg: msg || '回應格式看不懂' };
  }
  return { ok: true, amount: Number(fee.Amount), mins: Number(fee.ParkingMins), entry: fee.EntryDateTime || null, msg };
}

export async function fetchFee(plate, siteId, { fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const p = splitPlate(plate);
  if (!p) return { ok: false, msg: '車牌格式不對' };
  const res = await fetchImpl(ALTOB_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ ...p, serialNumber: '', SiteId: String(siteId), PlateNo: p.carNo1 + p.carNo2 }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`altob ${res.status}: ${text.slice(0, 200)}`);
  return parseFee(JSON.parse(text));
}

// 免繳費才算月租：金額 0，而且 altob 也算到停超過 minMins 分鐘（避免剛進場還在免費時間內的臨停車）
export const isMonthlyFee = (r, minMins = 15) => r.ok && r.amount === 0 && r.mins >= minMins;

// 要查的車：還在場內、進場超過 minMins 分鐘、在 maxHours 小時內進場、不在月租名單、這次進場還沒查過
// checked：Map(key → { tries, done })；key = 車牌|進場時間
export const checkKey = (s) => `${s.plate}|${s.entry_time}`;
export function pickCandidates(events, { now = Date.now(), isMonthly = () => false, checked = new Map(), minMins = 15, maxHours = 12, maxTries = 3 } = {}) {
  return pairSessions(events).filter((s) => {
    if (s.status !== 'inside' || !s.entry_time || !splitPlate(s.plate)) return false;
    const age = now - Date.parse(s.entry_time);
    if (age < minMins * 60e3 || age > maxHours * 3600e3) return false;
    if (isMonthly(s.plate)) return false;
    const c = checked.get(checkKey(s));
    return !c || (!c.done && c.tries < maxTries);
  });
}
