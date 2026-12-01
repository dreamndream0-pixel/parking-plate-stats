// 盤點比對：員工離開期間，哪些車出場、哪些車進場
import { pairSessions, resolveDirections } from './pairing.js';
import { near } from './similar.js';

export function auditReport(events, gap) {
  // 盤點照片可能是按「回來」之前先用相機拍好的，所以看「有沒有拍到」，不看拍攝時間
  const audited = new Set(events.filter((e) => e.gap_id === gap.id).map((e) => e.plate));
  // 離開時間之後還有拍到的車也算在場（盤點照片誤用「相簿・進場」上傳時，不會有盤點記號）
  const gone = pairSessions(events).filter((s) => s.status === 'inside' && s.last_seen <= gap.start_at && !audited.has(s.plate));
  // 車牌改正後接回原本那筆的（recheck）不算進場
  const dirs = resolveDirections(events);
  const entered = [...new Set(events.filter((e) => e.gap_id === gap.id && e.estimated_from && dirs.get(e.id) === 'in').map((e) => e.plate))];
  // 疑似讀錯：要記成出場的車，跟盤點才出現的車只差一個字
  const similar = [];
  for (const s of gone) {
    const hit = entered.find((p) => near(p, s.plate));
    if (hit) similar.push([s.plate, hit]);
  }
  return { audited: audited.size, gone: gone.map((s) => s.plate), entered, similar, sessions: gone };
}
