// 盤點比對：員工離開期間，哪些車出場、哪些車進場
import { pairSessions } from './pairing.js';

// 車牌只差一個字（可能是 AI 讀錯，其實是同一台）
function near(a, b) {
  a = a.replaceAll('-', '');
  b = b.replaceAll('-', '');
  if (a === b) return true;
  if (a.length < b.length) [a, b] = [b, a];
  if (a.length - b.length > 1) return false;
  let i = 0;
  while (i < b.length && a[i] === b[i]) i++;
  return a.length === b.length ? a.slice(i + 1) === b.slice(i + 1) : a.slice(i + 1) === b.slice(i);
}

export function auditReport(events, gap) {
  // 盤點照片可能是按「回來」之前先用相機拍好的，所以看「有沒有拍到」，不看拍攝時間
  const audited = new Set(events.filter((e) => e.gap_id === gap.id).map((e) => e.plate));
  // 離開時間之後還有拍到的車也算在場（盤點照片誤用「相簿・進場」上傳時，不會有盤點記號）
  const gone = pairSessions(events).filter((s) => s.status === 'inside' && s.last_seen <= gap.start_at && !audited.has(s.plate));
  const entered = [...new Set(events.filter((e) => e.gap_id === gap.id && e.estimated_from && e.direction === 'in').map((e) => e.plate))];
  // 疑似讀錯：要記成出場的車，跟盤點才出現的車只差一個字
  const similar = [];
  for (const s of gone) {
    const hit = entered.find((p) => near(p, s.plate));
    if (hit) similar.push([s.plate, hit]);
  }
  return { audited: audited.size, gone: gone.map((s) => s.plate), entered, similar, sessions: gone };
}
