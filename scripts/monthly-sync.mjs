// 從這台電腦查新進的車在 altob 要不要繳費，免繳費的加進月租名單
// Windows 排程每 15 分鐘跑一次：node --env-file=.env scripts/monthly-sync.mjs
// ・只查有設 altob 的場地（lib/lots.js）
// ・要查的車：還在場內、進場超過 15 分鐘、12 小時內進場、還不在月租名單
// ・同一台車同一次進場只查一次；查不到（網路錯誤、查無資料等）最多再試 3 次
// ・應繳金額 0、而且 altob 算的停車時間也超過 15 分鐘 → 加進月租名單
// 查過的紀錄存在 data/monthly-sync-checked.json（只留 2 天）。加了哪些車寫在 data/monthly-sync.log。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from '../lib/store.js';
import { LOTS } from '../lib/lots.js';
import { buildMatcher } from '../lib/monthly.js';
import { pickCandidates, fetchFee, isMonthlyFee, checkKey } from '../lib/altob.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECKED = path.join(ROOT, 'data', 'monthly-sync-checked.json');
const KEEP_MS = 2 * 86400e3;
const GAP_MS = 1000; // 每台車之間停 1 秒，不要一次打太多
const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const checked = new Map(fs.existsSync(CHECKED) ? Object.entries(JSON.parse(fs.readFileSync(CHECKED, 'utf8'))) : []);
for (const [k, v] of checked) if (Date.now() - (v.at || 0) > KEEP_MS) checked.delete(k);

const root = await createStore(path.join(ROOT, 'data'));
let failed = false;

for (const l of LOTS.filter((x) => x.altob)) {
  const st = root.forLot(l.id);
  try {
    const isMonthly = buildMatcher(await st.listMonthly());
    const todo = pickCandidates(await st.allEvents(), { isMonthly, checked });
    const added = [];
    for (const s of todo) {
      const key = checkKey(s);
      const prev = checked.get(key) || { tries: 0 };
      let r;
      try {
        r = await fetchFee(s.plate, l.altob.siteId);
      } catch (err) {
        r = { ok: false, msg: err.message };
      }
      // 查到金額就算查完（不管有沒有繳費）；查不到下次再試
      checked.set(key, { at: Date.now(), tries: prev.tries + 1, done: r.ok, amount: r.ok ? r.amount : null, msg: r.ok ? '' : r.msg });
      if (isMonthlyFee(r)) added.push({ mask: s.plate, name: '' });
      log(`[monthly] ${l.id} ${s.plate} ${r.ok ? `應繳 ${r.amount}（停 ${r.mins} 分）` : `查不到：${r.msg}`}`);
      await sleep(GAP_MS);
    }
    if (added.length) await st.addMonthly(added);
    log(`[monthly] ${l.id} 查了 ${todo.length} 台，加進月租 ${added.length} 台${added.length ? '：' + added.map((x) => x.mask).join('、') : ''}`);
  } catch (err) {
    failed = true;
    console.error(new Date().toISOString(), `[monthly] ${l.id} 失敗：`, err.message);
  }
}

fs.mkdirSync(path.dirname(CHECKED), { recursive: true });
fs.writeFileSync(CHECKED, JSON.stringify(Object.fromEntries(checked)));
process.exitCode = failed ? 1 : 0;
