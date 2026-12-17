// 繳費機：在櫃檯查車、算到現在的停車費、收現金後記出場
import { billOf, holidayChecker, DEFAULT_RATE, DEFAULT_FREE_MIN } from './fees.js';

// 合計頁存的費率設定（每個場地一份）→ 算費用要的參數；沒設定就用預設
export function feeOpts(settings, lot, tzOffsetMin = 480) {
  const s = settings || {};
  const num = (v, d) => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) && n >= 0 ? n : d; };
  return {
    rate: num(s.feeRate, DEFAULT_RATE),
    freeMin: num(s.feeFree, DEFAULT_FREE_MIN),
    holidayRate: lot?.holidayRate == null ? undefined : num(s.feeHoliday, lot.holidayRate),
    isHoliday: holidayChecker(tzOffsetMin, String(s.holidays || '').split(',').filter(Boolean)),
    capWeekday: num(s.capWeekday, 0),
    capHoliday: num(s.capHoliday, 0),
    tzOffsetMin,
  };
}

// 一台在場內的車算到 now 要收多少；月租車免費
export function quote(session, opts, now = Date.now(), monthly = null) {
  const b = billOf({ ...session, status: 'inside' }, opts, now);
  if (!b) return null;
  return {
    plate: session.plate,
    entry_time: session.entry_time,
    entry_photo: session.entry_photo || '',
    minutes: Math.max(0, Math.floor(b.minutes)),
    fee: monthly ? 0 : b.fee,
    monthly: monthly ? (monthly.names?.join('、') || '月租') : '',
    capped: b.capped,
  };
}

// 收的現金 → 找零；錢不夠回傳 null
export function changeOf(fee, cash) {
  const c = Number(cash);
  if (!Number.isFinite(c) || c < 0 || c < fee) return null;
  return c - fee;
}
