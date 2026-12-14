// 從這台電腦抓 parkboss 剩餘車位存進資料庫（parkboss 擋住 Render 主機，只能從這裡抓）
// Windows 排程每 3 分鐘跑一次：node --env-file=.env scripts/parkboss-sync.mjs
// ・每次：抓頁面上的即時數字（src=live）
// ・每 30 分鐘：抓歷史紀錄 API（只回最近 2 天、大約晚 2 天才有；出來後網站改用它）
// 電腦關機時即時數字會缺，但歷史紀錄之後會補上（關機不超過 2 天）。已存過的不會重複存。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from '../lib/store.js';
import { LOTS } from '../lib/lots.js';
import { fetchParkboss, fetchParkbossNow } from '../lib/parkboss.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const STAMP = path.join(ROOT, 'data', 'parkboss-history-at.txt');
const root = await createStore(path.join(ROOT, 'data'));
const lastHistory = Number(fs.existsSync(STAMP) ? fs.readFileSync(STAMP, 'utf8') : 0) || 0;
const doHistory = Date.now() - lastHistory >= 29 * 60e3;
let failed = false, historyOk = true;
const log = (...a) => console.log(new Date().toISOString(), ...a);

for (const l of LOTS.filter((x) => x.parkboss)) {
  const st = root.forLot(l.id);
  try {
    const now = await fetchParkbossNow(l.parkboss.id);
    await st.addParkboss([{ ...now, src: 'live' }]);
    log(`[parkboss] ${l.id} 即時 剩 ${now.car}/${now.total}（${now.t}）`);
  } catch (err) {
    failed = true;
    console.error(new Date().toISOString(), `[parkboss] ${l.id} 即時失敗：`, err.message);
  }
  if (!doHistory) continue;
  try {
    const rows = await fetchParkboss(l.parkboss.id);
    const last = await st.lastParkboss();
    const fresh = last ? rows.filter((r) => r.t > last) : rows;
    if (fresh.length) await st.addParkboss(fresh);
    log(`[parkboss] ${l.id} 歷史 抓到 ${rows.length} 筆，新增 ${fresh.length} 筆`);
  } catch (err) {
    failed = true; historyOk = false;
    console.error(new Date().toISOString(), `[parkboss] ${l.id} 歷史失敗：`, err.message);
  }
}
if (doHistory && historyOk) fs.writeFileSync(STAMP, String(Date.now()));
process.exitCode = failed ? 1 : 0;
