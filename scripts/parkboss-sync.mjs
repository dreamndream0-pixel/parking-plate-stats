// 從這台電腦抓 parkboss 剩餘車位紀錄存進資料庫（parkboss 擋住 Render 主機，只能從這裡抓）
// Windows 排程每 30 分鐘跑一次：node --env-file=.env scripts/parkboss-sync.mjs
// parkboss 只保留最近 2 天，電腦關機不超過 2 天就不會漏資料；已存過的不會重複存。
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from '../lib/store.js';
import { LOTS } from '../lib/lots.js';
import { fetchParkboss } from '../lib/parkboss.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await createStore(path.join(ROOT, 'data'));
let failed = false;
for (const l of LOTS.filter((x) => x.parkboss)) {
  try {
    const rows = await fetchParkboss(l.parkboss.id);
    const st = root.forLot(l.id);
    const last = await st.lastParkboss();
    const fresh = last ? rows.filter((r) => r.t > last) : rows;
    if (fresh.length) await st.addParkboss(fresh);
    console.log(new Date().toISOString(), `[parkboss] ${l.id} 抓到 ${rows.length} 筆，新增 ${fresh.length} 筆`);
  } catch (err) {
    failed = true;
    console.error(new Date().toISOString(), `[parkboss] ${l.id} 失敗：`, err.message);
  }
}
process.exitCode = failed ? 1 : 0;
