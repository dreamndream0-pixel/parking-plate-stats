// 停車場車牌進出統計 — 伺服器
// 啟動：npm start（需要 .env 裡的 ANTHROPIC_API_KEY）；npm run mock（不呼叫 AI，測試用）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createStore, STATION_FIELDS, RENTAL_FIELDS } from './lib/store.js';
import { pairSessions, resolveDirections, normalizePlate } from './lib/pairing.js';
import { recognizePlates, mockRecognize } from './lib/recognize.js';
import { buildMatcher, normalizeMonthlyKey, readMonthlyList, seenByMask } from './lib/monthly.js';
import { auditReport } from './lib/audit.js';
import { findSuspects } from './lib/similar.js';
import { LOTS, findLot } from './lib/lots.js';
import { rawRows, buildRawXlsx } from './lib/report.js';
import { parkbossFlow, mergeParkboss } from './lib/parkboss.js';
import { summarizeFees, dailyReport, holidayChecker, isRough, DEFAULT_RATE, DEFAULT_FREE_MIN } from './lib/fees.js';
import { feeOpts, quote, changeOf } from './lib/pay.js';
import { fetchEnrollInfo, isYouparkingUrl, rocPeriod, ticketOf, stationOf, parsePasted } from './lib/youparking.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(ROOT, 'data');

const MOCK = process.argv.includes('--mock');
const PORT = Number(process.env.PORT) || 3000;
const PASSWORD = process.env.APP_PASSWORD || '';
// 「合計」（收費金額）另外一道密碼
const FEE_PASSWORD = process.env.FEE_PASSWORD || '12345';
const PAY_HOLD_MIN = 15; // 繳費機：按下車牌後暫停的時間最多保留幾分鐘
const payBusy = new Set(); // 繳費機：同一台車同時只處理一筆收款
const SETTING_KEYS = ['feeRate', 'feeFree', 'feeHoliday', 'capWeekday', 'capHoliday', 'holidays', 'feeCap', 'mCap', 'mFee', 'motoFee'];

if (!MOCK && !process.env.ANTHROPIC_API_KEY) {
  console.warn('⚠ 沒有設定 ANTHROPIC_API_KEY，上傳照片時 AI 辨識會失敗。請建立 .env（參考 .env.example），或用 npm run mock 測試。');
}

// ---------- 資料存放（本機 SQLite 或 Supabase） ----------
const rootStore = await createStore(DATA);

// ---------- 小工具 ----------
function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body) || typeof body === 'string';
  res.writeHead(status, {
    'Content-Type': isBuf ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    ...headers,
  });
  res.end(isBuf ? body : JSON.stringify(body));
}

async function readJson(req, limit = 25 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('照片太大'), { status: 413 });
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function authorized(req, url) {
  if (!PASSWORD) return true;
  const given = req.headers['x-app-password'] || url.searchParams.get('k') || '';
  const a = Buffer.from(String(given));
  const b = Buffer.from(PASSWORD);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function inRange(iso, from, to) {
  return (!from || iso >= from) && (!to || iso < to);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };

function serveFile(res, base, rel) {
  const file = path.normalize(path.join(base, rel));
  if (!file.startsWith(base) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, 'Not found');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// 新增的紀錄是不是重複的：已在場內又記進場 → 確認在場；已出場又記出場 → 重複出場
async function describe(inserted, store) {
  const events = await store.allEvents();
  const monthly = buildMatcher(await store.listMonthly());
  const dirs = resolveDirections(events);
  const sessions = pairSessions(events);
  const hhmm = (iso) => new Date(iso).toLocaleTimeString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei' });
  return inserted.map((e) => {
    const resolved = dirs.get(e.id);
    let repeat = '';
    if (resolved === 'recheck') {
      const s = sessions.find((x) => x.checks.some((c) => c.id === e.id));
      repeat = `${e.plate} 在 ${hhmm(s.entry_time)} 已進場，還在場內`;
    } else if (resolved === 'repeat_out') {
      const s = sessions.find((x) => x.repeat_exits.some((c) => c.id === e.id));
      repeat = `重複：${e.plate} 在 ${hhmm(s.exit_time)} 已出場`;
    }
    return { ...e, resolved, repeat, monthly: monthly(e.plate) };
  });
}

const uploadsNow = new Map(); // 正在處理的照片，避免斷線重傳時同一張同時處理兩次

// ---------- API ----------
async function handleApi(req, res, url) {
  // 給 UptimeRobot 定時連線：讓 Render 不休眠，也順便讀一下資料庫讓 Supabase 不被暫停（不需要密碼、不回傳任何資料）
  if (url.pathname === '/api/health') {
    try {
      await rootStore.ping();
      return send(res, 200, { ok: true });
    } catch (err) {
      console.error('health check 失敗：', err);
      return send(res, 503, { ok: false });
    }
  }

  // 繳費機給客人用，不用密碼：只開放「用數字查車（至少 3 碼）、看查到的車的進場照片、繳費」；
  // 場內全部的車、今天收款、作廢還是要網站密碼
  const kiosk = ['/api/pay/info', '/api/pay/search', '/api/pay/photo'].includes(url.pathname)
    || (url.pathname === '/api/pay' && req.method === 'POST');
  if (!authorized(req, url) && url.pathname !== '/api/config' && !kiosk) return send(res, 401, { error: '密碼錯誤' });

  // 前端設定
  if (url.pathname === '/api/config') return send(res, 200, { needPassword: !!PASSWORD, mock: MOCK, lots: LOTS });

  // ---------- 後台：停車場站與長期月租（不分場地，要合計密碼） ----------
  if (url.pathname.startsWith('/api/admin/')) return handleAdmin(req, res, url);

  // 其他 API 都要指定場地，以下的 store 只讀寫這個場地的資料
  const lot = findLot(url.searchParams.get('lot'));
  if (!lot) return send(res, 400, { error: '請先選擇場地（舊畫面請重新整理網頁）' });
  const store = rootStore.forLot(lot.id);
  const allEvents = () => store.allEvents();
  // 月租名單比對器（每次查詢重讀名單，名單很小）
  const monthlyMatcher = async () => buildMatcher(await store.listMonthly());

  // ---------- 員工暫時離開（空檔）→ 回來盤點 ----------
  // 流程：start（離開）→ return（回來，開始盤點拍照）→ finish（盤點完成，系統比對）
  if (url.pathname === '/api/gap' && req.method === 'GET') {
    return send(res, 200, { gap: await store.openGap() });
  }
  if (url.pathname === '/api/gap/start' && req.method === 'POST') {
    const open = await store.openGap();
    if (open) return send(res, 200, { gap: open });
    return send(res, 200, { gap: await store.insertGap({ start_at: new Date().toISOString() }) });
  }
  if (url.pathname === '/api/gap/cancel' && req.method === 'POST') {
    const open = await store.openGap();
    if (open && !open.end_at) await store.updateGap(open.id, { end_at: open.start_at, audit_done: true });
    return send(res, 200, { gap: null });
  }
  if (url.pathname === '/api/gap/return' && req.method === 'POST') {
    const open = await store.openGap();
    if (!open) return send(res, 400, { error: '目前沒有離開中的紀錄' });
    if (!open.end_at) await store.updateGap(open.id, { end_at: new Date().toISOString() });
    return send(res, 200, { gap: await store.getGap(open.id) });
  }
  // 完成前先看：會有哪些車被記成出場
  if (url.pathname === '/api/gap/preview' && req.method === 'GET') {
    const open = await store.openGap();
    if (!open || !open.end_at) return send(res, 400, { error: '還沒按「回來」' });
    const { sessions, ...report } = auditReport(await allEvents(), open);
    return send(res, 200, report);
  }
  if (url.pathname === '/api/gap/finish' && req.method === 'POST') {
    const open = await store.openGap();
    if (!open || !open.end_at) return send(res, 400, { error: '還沒按「回來」' });
    // 舊畫面沒有先看比對結果就送出，不讓它完成，避免把在場的車誤記出場
    const { confirm } = await readJson(req, 10_000);
    if (!confirm) return send(res, 400, { error: '系統已更新，請重新整理網頁後再按盤點完成' });
    const report = auditReport(await allEvents(), open);
    const gone = report.sessions;
    const exited = [];
    for (const s of gone) {
      const from = s.last_seen > open.start_at ? s.last_seen : open.start_at;
      await store.insertEvent({
        plate: s.plate, direction: 'out', taken_at: open.end_at, time_source: 'gap', photo: '',
        confidence: null, vehicle: '', ai_plate: '', gate: '', gap_id: open.id, estimated_from: from,
      });
      exited.push(s.plate);
    }
    const entered = report.entered;
    await store.updateGap(open.id, { audit_done: true });
    return send(res, 200, { gap: { ...open, audit_done: true }, entered, exited });
  }

  // ---------- 月租名單 ----------
  if (url.pathname === '/api/monthly' && req.method === 'GET') {
    return send(res, 200, { rows: await store.listMonthly(), seen: seenByMask(await allEvents()) });
  }
  if (url.pathname === '/api/monthly' && req.method === 'PUT') {
    const { rows = [] } = await readJson(req, 500_000);
    const clean = rows
      .map((r) => ({ mask: normalizeMonthlyKey(r.mask), name: String(r.name || '').trim().slice(0, 30) }))
      .filter((r) => r.mask);
    await store.replaceMonthly(clean);
    return send(res, 200, { rows: await store.listMonthly() });
  }
  // 拍公告上的名單 → AI 讀出車號（不會直接存，讓人確認後再按儲存）
  if (url.pathname === '/api/monthly/read' && req.method === 'POST') {
    const { image } = await readJson(req);
    const m = String(image || '').match(/^data:(image\/[a-z+]+);base64,(.+)$/);
    if (!m) return send(res, 400, { error: '沒有照片' });
    if (MOCK) return send(res, 200, { rows: [{ no: 1, name: '林O華', mask: 'AQ***26' }, { no: 2, name: '翁O宗', mask: 'AU***00' }], note: '模擬模式' });
    try {
      return send(res, 200, await readMonthlyList(m[2], m[1]));
    } catch (err) {
      console.error('名單辨識失敗：', err);
      return send(res, 502, { error: aiError("名單辨識失敗", err) });
    }
  }

  // 上傳照片 → AI 辨識 → 存事件
  if (url.pathname === '/api/upload' && req.method === 'POST') {
    const body = await readJson(req);
    const { image, saveImage, direction, takenAt, timeSource = 'upload', filename = '', gate = '', gapId = null, key = '' } = body;
    // 盤點中拍的照片：記在這次空檔底下
    const gap = gapId ? await store.getGap(gapId) : null;
    if (gapId && (!gap || !gap.end_at || gap.audit_done)) return send(res, 400, { error: '盤點已結束，請改用進場／出場按鈕' });
    if (!image) return send(res, 400, { error: '沒有照片' });
    if (!['in', 'out'].includes(direction)) return send(res, 400, { error: '請選擇進場或出場' });
    const t = takenAt && !Number.isNaN(Date.parse(takenAt)) ? new Date(takenAt).toISOString() : new Date().toISOString();
    const src = takenAt ? timeSource : 'upload';

    const m = String(image).match(/^data:(image\/[a-z+]+);base64,(.+)$/);
    const mediaType = m ? m[1] : 'image/jpeg';
    const b64 = m ? m[2] : String(image);
    // 存檔用前端壓好的小圖；沒有（或格式不對）才存辨識用的大圖
    const small = String(saveImage || '').match(/^data:image\/jpeg;base64,(.+)$/);
    const buf = Buffer.from(small ? small[1] : b64, 'base64');

    // 手機給每張照片一個固定的 key：重傳同一張時檔名相同，已經記過就直接回傳，不會重複記
    const keyed = /^[0-9a-f]{16}$/.test(key);
    const photo = `${t.slice(0, 10)}/${t.replace(/[:.]/g, '-')}_${keyed ? key : crypto.randomBytes(3).toString('hex')}.jpg`;
    const lockId = `${lot.id}/${photo}`;
    while (uploadsNow.has(lockId)) await uploadsNow.get(lockId);
    let release;
    uploadsNow.set(lockId, new Promise((r) => { release = r; }));
    try {
    if (keyed) {
      const old = await store.eventsByPhoto(photo);
      if (old.length) return send(res, 200, { events: await describe(old, store), note: '', takenAt: t, timeSource: src, photo, again: true });
    }
    let ai;
    try {
      ai = MOCK ? mockRecognize(filename) : await recognizePlates(b64, mediaType);
    } catch (err) {
      console.error('AI 辨識失敗：', err);
      return send(res, 502, { error: aiError("AI 辨識失敗", err) });
    }

    // 只記錄最主要（最近、最大）的那台車，背景停著的車不算
    const main = ai.plates.slice(0, 1);

    // 有辨識到車牌才存照片，免得占用資料庫空間。重複拍的照片也照樣保存。
    if (main.length) await store.savePhoto(photo, buf);
    // 盤點時：這台車原本不在場內 → 是空檔期間進場的，進場時間推估為「離開時間～現在」
    const insideNow = gap ? new Set(pairSessions(await allEvents()).filter((s) => s.status === 'inside').map((s) => s.plate)) : null;
    const inserted = [];
    for (const p of main) {
      inserted.push(await store.insertEvent({
        plate: p.plate, direction, taken_at: t, time_source: src, photo,
        confidence: p.confidence, vehicle: p.vehicle || '', ai_plate: p.plate, gate,
        gap_id: gap ? gap.id : null,
        estimated_from: gap && !insideNow.has(p.plate) ? gap.start_at : null,
      }));
    }

    const created = await describe(inserted, store);
    return send(res, 200, { events: created, note: ai.note, model: ai.model, takenAt: t, timeSource: src, photo });
    } finally { uploadsNow.delete(lockId); release(); }
  }

  // 手動輸入車牌（沒有照片），時間用現在
  if (url.pathname === '/api/manual' && req.method === 'POST') {
    const { plate: raw, direction } = await readJson(req, 10_000);
    const plate = normalizePlate(raw);
    if (!plate) return send(res, 400, { error: '請輸入車牌' });
    if (!['in', 'out'].includes(direction)) return send(res, 400, { error: '請選擇進場或出場' });
    const t = new Date().toISOString();
    const e = await store.insertEvent({
      plate, direction, taken_at: t, time_source: 'typed', photo: '',
      confidence: null, vehicle: '', ai_plate: '', gate: '',
    });
    return send(res, 200, { events: await describe([e], store), takenAt: t, timeSource: 'typed', photo: '' });
  }

  // 統計或合計裡手動出場：takenAt 沒給就是現在
  if (url.pathname === '/api/exit' && req.method === 'POST') {
    const { plate, entryTime, takenAt, note = '' } = await readJson(req, 10_000);
    if (typeof note !== 'string' || note.length > 500) return send(res, 400, { error: '備註最多 500 字' });
    const s = pairSessions(await allEvents()).find((x) => x.status === 'inside' && x.plate === plate && x.entry_time === entryTime);
    if (!s) return send(res, 409, { error: `${plate} 已經出場或紀錄有變，請重新整理` });
    const t = takenAt ? Date.parse(takenAt) : Date.now();
    if (Number.isNaN(t)) return send(res, 400, { error: '時間不正確' });
    if (t > Date.now() + 60e3) return send(res, 400, { error: '出場時間不能晚於現在' });
    if (t < Date.parse(s.last_seen)) {
      const seen = new Date(s.last_seen).toLocaleString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei' });
      return send(res, 400, { error: `出場時間不能早於最後一次拍到（${seen}）` });
    }
    const e = await store.insertEvent({
      plate, direction: 'out', taken_at: new Date(t).toISOString(), time_source: 'typed', photo: '',
      confidence: null, vehicle: note.trim() ? `手動出場備註：${note.trim()}` : '', ai_plate: '', gate: '',
    });
    return send(res, 200, { id: e.id, takenAt: e.taken_at });
  }

  // ---------- 繳費機（有 pay 的場地）：查場內的車、算到現在的費用、收現金後記出場 ----------
  if (url.pathname.startsWith('/api/pay')) {
    if (!lot.pay) return send(res, 400, { error: '這個場地沒有繳費機' });
    const tzo = Number(url.searchParams.get('tzo'));
    const opts = feeOpts(await store.getSettings(), lot, url.searchParams.get('tzo') && Number.isFinite(tzo) ? tzo : 480);
    const insideNow = async (now) => {
      const monthly = await monthlyMatcher();
      return pairSessions(await allEvents())
        .filter((s) => s.status === 'inside' && s.entry_time)
        .map((s) => quote(s, opts, now, monthly(s.plate)))
        .filter(Boolean);
    };
    const rates = { rate: opts.rate, freeMin: opts.freeMin, holidayRate: opts.holidayRate ?? null, capWeekday: opts.capWeekday, capHoliday: opts.capHoliday };
    // 客人用（不用密碼）：場地名稱和費率
    if (url.pathname === '/api/pay/info' && req.method === 'GET') {
      return send(res, 200, { name: lot.name, rates, now: new Date().toISOString() });
    }
    // 客人用：車牌數字查車，只回這幾台（不給照片檔名、不給月租人名）
    if (url.pathname === '/api/pay/search' && req.method === 'GET') {
      const digits = String(url.searchParams.get('digits') || '').replace(/\D/g, '');
      if (digits.length < 3 || digits.length > 8) return send(res, 400, { error: '請輸入 3～8 個數字' });
      const now = Date.now();
      const cars = (await insideNow(now))
        .filter((c) => c.plate.replace(/\D/g, '').includes(digits))
        .sort((a, b) => b.entry_time.localeCompare(a.entry_time))
        .slice(0, 12)
        .map(({ entry_photo, monthly, ...c }) => ({ ...c, monthly: monthly ? '月租' : '', photo: !!entry_photo }));
      return send(res, 200, { now: new Date(now).toISOString(), cars });
    }
    // 客人用：查到的車（還在場內）的進場照片
    if (url.pathname === '/api/pay/photo' && req.method === 'GET') {
      const s = pairSessions(await allEvents()).find((x) => x.status === 'inside' && x.plate === url.searchParams.get('plate') && x.entry_time === url.searchParams.get('entry'));
      const img = s?.entry_photo ? await rootStore.getPhoto(s.entry_photo) : null;
      if (!img) return send(res, 404, { error: '沒有照片' });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=600' });
      return res.end(img);
    }
    if (url.pathname === '/api/pay' && req.method === 'GET') {
      const now = Date.now();
      const cars = (await insideNow(now)).sort((a, b) => b.entry_time.localeCompare(a.entry_time));
      const payments = await store.listPayments(url.searchParams.get('from'), url.searchParams.get('to'));
      return send(res, 200, {
        now: new Date(now).toISOString(), cars, payments, rates,
      });
    }
    if (url.pathname === '/api/pay' && req.method === 'POST') {
      const { plate, entryTime, fee: quoted, cash, at } = await readJson(req, 10_000);
      const key = `${lot.id}|${plate}`;
      if (payBusy.has(key)) return send(res, 409, { error: '這台車正在收款中，請稍等' });
      payBusy.add(key);
      try {
        // at：客人按下車牌那一刻（計時暫停），照這個時間算費用、記出場；最多保留 PAY_HOLD_MIN 分鐘
        const real = Date.now();
        const now = at ? Date.parse(at) : real;
        if (Number.isNaN(now) || now > real + 60e3) return send(res, 400, { error: '繳費時間不正確，請重新選車' });
        if (real - now > PAY_HOLD_MIN * 60e3) return send(res, 409, { error: `選車超過 ${PAY_HOLD_MIN} 分鐘，請重新選車` });
        const q = (await insideNow(now)).find((x) => x.plate === plate && x.entry_time === entryTime);
        if (!q) return send(res, 409, { error: `${plate} 已經出場或紀錄有變，請重新選車` });
        if (Number(quoted) !== q.fee) return send(res, 409, { error: `金額變成 $${q.fee}，請重新選車`, fee: q.fee });
        const paid = cash == null || cash === '' ? q.fee : cash; // 沒輸入收多少現金就當剛好
        const change = changeOf(q.fee, paid);
        if (change == null) return send(res, 400, { error: `收的現金不夠，要收 $${q.fee}` });
        const t = new Date(now).toISOString();
        const e = await store.insertEvent({
          plate, direction: 'out', taken_at: t, time_source: 'pay', photo: '',
          confidence: null, vehicle: q.monthly ? `繳費機：月租車（${q.monthly}）免費` : `繳費機：現金 $${q.fee}`, ai_plate: '', gate: '',
        });
        const p = await store.addPayment({
          plate, entry_time: q.entry_time, exit_time: t, minutes: q.minutes, fee: q.fee,
          cash: Number(paid) || 0, change_amt: change, monthly: q.monthly, event_id: e.id,
        });
        return send(res, 200, { payment: p });
      } finally { payBusy.delete(key); }
    }
    // 收錯了：作廢這筆收款，車子回到場內（收款紀錄留著，標「作廢」）
    if (url.pathname === '/api/pay/void' && req.method === 'POST') {
      const { id } = await readJson(req, 10_000);
      const p = await store.getPayment(id);
      if (!p) return send(res, 404, { error: '找不到這筆收款' });
      if (p.voided) return send(res, 409, { error: '這筆已經作廢了' });
      if (p.event_id) {
        const e = await store.getEvent(p.event_id);
        if (e && e.time_source === 'pay' && e.plate === p.plate) await store.deleteEvent(e.id);
      }
      return send(res, 200, { payment: await store.voidPayment(p.id) });
    }
    return send(res, 404, { error: 'not found' });
  }

  // 機車：只記進場台數（有機車的場地才有）
  const motosIn = async (from, to) => (lot.moto ? (await store.allMotos()).filter((x) => inRange(x.taken_at, from, to)) : []);
  const motoSum = (list) => list.reduce((a, x) => a + x.n, 0);
  if (url.pathname.startsWith('/api/moto') && !lot.moto) return send(res, 400, { error: '這個場地沒有機車' });
  const motoState = async () => {
    const list = await motosIn(url.searchParams.get('from'), url.searchParams.get('to'));
    return { count: motoSum(list), last: list.at(-1) || null };
  };
  if (url.pathname === '/api/moto' && req.method === 'GET') return send(res, 200, await motoState());
  if (url.pathname === '/api/moto' && req.method === 'POST') {
    const { n = 1 } = await readJson(req, 10_000);
    if (!Number.isInteger(n) || n < 1 || n > 500) return send(res, 400, { error: '台數要是 1～500 的整數' });
    await store.insertMoto({ n, taken_at: new Date().toISOString() });
    return send(res, 200, await motoState());
  }
  if (url.pathname === '/api/moto/undo' && req.method === 'POST') {
    const { id } = await readJson(req, 10_000);
    if (!(await store.deleteMoto(id))) return send(res, 404, { error: '這筆已經被取消了' });
    return send(res, 200, await motoState());
  }

  // 可能讀錯的車牌：相近的兩個號碼、模糊的照片
  if (url.pathname === '/api/plates/check' && req.method === 'GET') {
    return send(res, 200, findSuspects(await allEvents()));
  }
  // 確認正確車號：把這些紀錄都改成同一個車牌（AI 原本讀的留在 ai_plate）
  if (url.pathname === '/api/plates/fix' && req.method === 'POST') {
    const { ids, plate: raw } = await readJson(req, 100_000);
    const plate = normalizePlate(raw);
    if (!plate) return send(res, 400, { error: '請輸入車牌' });
    if (!Array.isArray(ids) || !ids.length) return send(res, 400, { error: '沒有指定紀錄' });
    const set = new Set(ids.map(Number));
    const all = await allEvents(); // 只改這個場地的
    // 視窗開著的時候可能又有新紀錄（盤點推估、別支手機），同車牌最近 24 小時的一起改
    const plates = new Set(all.filter((e) => set.has(e.id)).map((e) => e.plate));
    const rows = all.filter((e) => set.has(e.id) || (plates.has(e.plate) && Date.now() - Date.parse(e.taken_at) < 24 * 3600e3));
    if (!rows.length) return send(res, 404, { error: '找不到紀錄，可能已被刪除' });
    for (const e of rows) await store.updateEvent(e.id, e.photo ? { plate, confidence: 1 } : { plate });
    // 盤點時因為讀錯車牌被推估出場，但同一次盤點其實有拍到這台 → 刪掉那筆推估出場
    const seen = new Set(rows.filter((e) => e.gap_id && e.photo).map((e) => e.gap_id));
    for (const e of rows) if (e.time_source === 'gap' && !e.photo && seen.has(e.gap_id)) await store.deleteEvent(e.id);
    const shots = rows.filter((e) => e.photo).map((e) => ({ ...e, plate, confidence: 1 }));
    return send(res, 200, { events: await describe(shots, store) });
  }

  // 修改事件（改車牌 / 改方向 / 改時間）
  let m = url.pathname.match(/^\/api\/events\/(\d+)$/);
  if (m && req.method === 'PATCH') {
    const id = Number(m[1]);
    const body = await readJson(req, 100_000);
    const e = await store.getEvent(id);
    if (!e) return send(res, 404, { error: '找不到' });
    const plate = body.plate != null ? normalizePlate(body.plate) : e.plate;
    const direction = ['in', 'out'].includes(body.direction) ? body.direction : e.direction;
    const taken_at = body.takenAt && !Number.isNaN(Date.parse(body.takenAt)) ? new Date(body.takenAt).toISOString() : e.taken_at;
    if (!plate) return send(res, 400, { error: '車牌不能空白' });
    const fields = { plate, direction };
    if (body.plate != null) fields.confidence = 1; // 人確認過的車牌
    if (taken_at !== e.taken_at) Object.assign(fields, { taken_at, time_source: 'manual' });
    // 推估的時間被人手動改過（或按「這就是實際時間」）→ 變成確定的時間，照實際停的時間算錢
    if (e.estimated_from && (taken_at !== e.taken_at || body.exact === true)) fields.estimated_from = null;
    await store.updateEvent(id, fields);
    return send(res, 200, { ok: true });
  }
  if (m && req.method === 'DELETE') {
    const gone = await store.deleteEvent(Number(m[1]));
    if (gone) await store.deletePhotoIfUnused(gone.photo);
    return send(res, 200, { ok: true });
  }

  // 事件列表（每張照片）
  if (url.pathname === '/api/events' && req.method === 'GET') {
    const gapFilter = Number(url.searchParams.get('gap')) || null; // 只看某次盤點的照片
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const q = normalizePlate(url.searchParams.get('plate') || '');
    const events = await allEvents();
    const dirs = resolveDirections(events);
    const monthly = await monthlyMatcher();
    const list = events
      .filter((e) => inRange(e.taken_at, from, to) && (!q || e.plate.includes(q)) && (!gapFilter || e.gap_id === gapFilter))
      .map((e) => ({ ...e, resolved: dirs.get(e.id), monthly: monthly(e.plate) }))
      .reverse();
    return send(res, 200, { events: list });
  }

  // 統計 + 停車紀錄
  if (url.pathname === '/api/stats' && req.method === 'GET') {
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const q = normalizePlate(url.searchParams.get('plate') || '');
    const monthly = await monthlyMatcher();
    const sessions = pairSessions(await allEvents()).map((s) => ({ ...s, monthly: monthly(s.plate) }));
    const touches = (s) => (s.entry_time && inRange(s.entry_time, from, to)) || (s.exit_time && inRange(s.exit_time, from, to));
    const list = sessions.filter((s) => touches(s) && (!q || s.plate.includes(q)));
    const entered = sessions.filter((s) => s.entry_time && inRange(s.entry_time, from, to));
    const inside = sessions.filter((s) => s.status === 'inside');

    const entries = sessions.filter((s) => s.entry_time && inRange(s.entry_time, from, to)).length;
    const exits = sessions.filter((s) => s.exit_time && inRange(s.exit_time, from, to)).length;
    const insideNow = sessions.filter((s) => s.status === 'inside').length;
    // 平均停留不算盤點推估的車（員工離開超過 30 分鐘，進場或出場時間不準）；只離開一下的照算
    const done = list.filter((s) => s.duration_min != null && !isRough(s));
    const avg = done.length ? Math.round(done.reduce((a, s) => a + s.duration_min, 0) / done.length) : null;

    // 每小時進/出（給圖表用；小時以伺服器時區計算，前端會用自己的時區重算）
    return send(res, 200, {
      summary: {
        entries,
        exits,
        insideNow,
        uniquePlates: new Set(list.map((s) => s.plate)).size,
        avgDurationMin: avg,
        missingExit: list.filter((s) => s.status === 'missing_exit').length,
        missingEntry: list.filter((s) => s.status === 'missing_entry').length,
        // 員工離開期間推估的進出（時間不精確）
        estimatedEntries: sessions.filter((s) => s.entry_estimated_from && inRange(s.entry_time, from, to)).length,
        estimatedExits: sessions.filter((s) => s.exit_estimated_from && inRange(s.exit_time, from, to)).length,
        // 月租／臨停（月租名單比對，中間 3 碼看不到，所以是「疑似月租」）
        monthlyEntries: entered.filter((s) => s.monthly).length,
        tempEntries: entered.filter((s) => !s.monthly).length,
        monthlyInside: inside.filter((s) => s.monthly).length,
        tempInside: inside.filter((s) => !s.monthly).length,
      },
      moto: lot.moto ? motoSum(await motosIn(from, to)) : null,
      sessions: list,
      // 「還在場內」清單：現在在場的全部車（不限日期，和上面「在場」的數字一致）
      inside: inside.filter((s) => !q || s.plate.includes(q)),
    });
  }

  // 費率、上限、假日、車位數：每個場地一份，所有裝置共用；改設定要合計密碼
  if (url.pathname === '/api/settings' && req.method === 'GET') {
    return send(res, 200, { settings: await store.getSettings() });
  }
  if (url.pathname === '/api/settings' && req.method === 'PUT') {
    const given = Buffer.from(String(req.headers['x-fee-password'] || ''));
    const want = Buffer.from(FEE_PASSWORD);
    if (!(given.length === want.length && crypto.timingSafeEqual(given, want))) return send(res, 403, { error: '後台密碼錯誤' });
    const { settings = {} } = await readJson(req, 20_000);
    const clean = {};
    for (const k of SETTING_KEYS) {
      const v = settings[k];
      if (v == null) continue;
      if (k === 'holidays') clean[k] = String(v).split(',').filter((d) => /^20\d\d-\d\d-\d\d$/.test(d)).join(',');
      else if (v === '' || (Number.isFinite(Number(v)) && Number(v) >= 0)) clean[k] = String(v);
    }
    await store.saveSettings(clean);
    return send(res, 200, { settings: clean });
  }

  // 合計（臨停收費），要另外的合計密碼
  // parkboss 剩餘車位紀錄與換算的車流量（合計密碼）
  if (url.pathname === '/api/parkboss' && req.method === 'GET') {
    const given = Buffer.from(String(req.headers['x-fee-password'] || ''));
    const want = Buffer.from(FEE_PASSWORD);
    if (!(given.length === want.length && crypto.timingSafeEqual(given, want))) return send(res, 403, { error: '後台密碼錯誤' });
    if (!lot.parkboss) return send(res, 200, { enabled: false });
    const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    const tzo = Number(url.searchParams.get('tzo'));
    // 往前多拿 30 分鐘，第一筆才有上一筆可以比
    const before = from ? new Date(Date.parse(from) - 30 * 60e3).toISOString() : null;
    const all = mergeParkboss(await store.listParkboss(before, to));
    const rows = from ? all.filter((r) => r.t >= from) : all;
    const prev = from ? all.filter((r) => r.t < from).at(-1) || null : null;
    const flow = parkbossFlow(rows, { total: lot.parkboss.total, tzOffsetMin: Number.isFinite(tzo) && url.searchParams.get('tzo') ? tzo : 480, prev });
    return send(res, 200, { enabled: true, id: lot.parkboss.id, url: `https://parkboss.tw/parking-space/${lot.parkboss.id}`, last: await store.lastParkboss(), live: rows.some((r) => r.src === 'live'), ...flow });
  }

  if (url.pathname === '/api/fees' && req.method === 'GET') {
    const given = Buffer.from(String(req.headers['x-fee-password'] || ''));
    const want = Buffer.from(FEE_PASSWORD);
    if (!(given.length === want.length && crypto.timingSafeEqual(given, want))) return send(res, 403, { error: '後台密碼錯誤' });
    const num = (k, d) => { const raw = url.searchParams.get(k); const v = Number(raw); return raw && Number.isFinite(v) && v >= 0 ? v : d; };
    const rate = num('rate', DEFAULT_RATE);
    const freeMin = num('free', DEFAULT_FREE_MIN);
    const monthly = await monthlyMatcher();
    const sessions = pairSessions(await allEvents()).map((s) => ({ ...s, monthly: monthly(s.plate) }));
    const now = Date.now();
    const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    // 有假日費率的場地：星期六日＋指定的國定假日
    const holidayRate = lot.holidayRate == null ? undefined : num('hrate', lot.holidayRate);
    const isHoliday = holidayChecker(num('tzo', 480), (url.searchParams.get('hdays') || '').split(',').filter(Boolean));
    const caps = { capWeekday: num('capw', 0), capHoliday: num('caph', 0) };
    const leaves = await store.allGaps(); // 員工離開的時間：下班後的車記離開 + 1 小時出場
    const result = summarizeFees(sessions, { from, to, now, rate, freeMin, holidayRate, isHoliday, ...caps, leaves, tzOffsetMin: num('tzo', 480) });
    const days = dailyReport(sessions, { from, to, now, rate, freeMin, holidayRate, isHoliday, ...caps, leaves, tzOffsetMin: num('tzo', 480) });
    const tz = num('tzo', 480);
    const motos = await motosIn(from, to);
    const ymd = (t) => new Date(Date.parse(t) + tz * 60e3).toISOString().slice(0, 10);
    for (const d of days) d.moto = 0;
    for (const x of motos) {
      const d = days.find((y) => y.date === ymd(x.taken_at));
      if (d) d.moto += x.n;
      else days.push({ date: ymd(x.taken_at), today: ymd(x.taken_at) === ymd(new Date(now).toISOString()), entries: 0, monthlyEntries: 0, tempEntries: 0, revenue: 0, pending: 0, estCars: 0, peak: 0, avgInside: 0, hourly: Array(24).fill(0), moto: x.n });
    }
    days.sort((a, b) => a.date.localeCompare(b.date));
    return send(res, 200, { moto: lot.moto ? motoSum(motos) : null, rate, freeMin, now: new Date(now).toISOString(), ...result, days });
  }

  // 匯出 Excel（合計密碼）：只放原始進出資料
  if (url.pathname === '/api/report.xlsx' && req.method === 'GET') {
    const given = Buffer.from(String(req.headers['x-fee-password'] || ''));
    const want = Buffer.from(FEE_PASSWORD);
    if (!(given.length === want.length && crypto.timingSafeEqual(given, want))) return send(res, 403, { error: '後台密碼錯誤' });
    const tzo = Number(url.searchParams.get('tzo'));
    const rows = rawRows(pairSessions(await allEvents()), { from: url.searchParams.get('from'), to: url.searchParams.get('to') });
    const buf = await buildRawXlsx(rows, { tzOffsetMin: Number.isFinite(tzo) && url.searchParams.get('tzo') ? tzo : 480, motos: lot.moto ? await motosIn(url.searchParams.get('from'), url.searchParams.get('to')) : null });
    return send(res, 200, buf, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="parking-${lot.id}.xlsx"`,
    });
  }

  // 匯出 CSV
  if (url.pathname === '/api/export.csv' && req.method === 'GET') {
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const tz = url.searchParams.get('tz') || 'Asia/Taipei';
    const fmt = (iso) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: tz, hour12: false }) : '');
    const statusText = { done: '已出場', inside: '在場內', missing_exit: '缺出場紀錄', missing_entry: '缺進場紀錄' };
    const monthly = await monthlyMatcher();
    const rows = pairSessions(await allEvents()).filter(
      (s) => (s.entry_time && inRange(s.entry_time, from, to)) || (s.exit_time && inRange(s.exit_time, from, to))
    );
    const lines = [['車牌', '類別', '月租名單', '進場時間', '出場時間', '停留(分鐘)', '狀態', '備註'].join(',')];
    for (const s of rows) {
      const note = [];
      if (s.entry_estimated_from) note.push(`員工離開期間進場：${fmt(s.entry_estimated_from)}～${fmt(s.entry_time)} 之間`);
      if (s.exit_estimated_from) note.push(`員工離開期間出場：${fmt(s.exit_estimated_from)}～${fmt(s.exit_time)} 之間`);
      const mm = monthly(s.plate);
      lines.push([s.plate, mm ? '月租' : '臨停', mm ? `${mm.mask} ${mm.names.join('/')}` : '', fmt(s.entry_time), fmt(s.exit_time), s.duration_min ?? '', statusText[s.status], note.join('；')].map(csvCell).join(','));
    }
    return send(res, 200, '﻿' + lines.join('\r\n'), {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="parking-${lot.id}.csv"`,
    });
  }

  return send(res, 404, { error: 'Not found' });
}

// ---------- 後台 ----------
const clip = (v, n = 100) => String(v ?? '').trim().slice(0, n);
const dateOrNull = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
function cleanStation(b) {
  const s = {};
  for (const k of STATION_FIELDS) if (b[k] !== undefined) s[k] = clip(b[k], k === 'note' || k === 'source_url' ? 500 : 100);
  return s;
}
function cleanRental(b) {
  const r = {};
  for (const k of RENTAL_FIELDS) {
    if (b[k] === undefined) continue;
    if (k.endsWith('_date')) r[k] = dateOrNull(b[k]);
    else if (k === 'plate') r[k] = clip(b[k], 12).toUpperCase().replace(/\s+/g, '');
    else r[k] = clip(b[k], k === 'note' || k === 'source' ? 500 : 50);
  }
  return r;
}
async function handleAdmin(req, res, url) {
  const given = Buffer.from(String(req.headers['x-fee-password'] || ''));
  const want = Buffer.from(FEE_PASSWORD);
  if (!(given.length === want.length && crypto.timingSafeEqual(given, want))) return send(res, 403, { error: '後台密碼錯誤' });
  const p = url.pathname.slice('/api/admin'.length);
  const m = p.match(/^\/(stations|rentals)(?:\/(\d+))?$/);

  if (p === '/stations' && req.method === 'GET') return send(res, 200, { stations: await rootStore.listStations() });
  if (p === '/stations' && req.method === 'POST') {
    const s = cleanStation(await readJson(req, 50_000));
    if (!s.name) return send(res, 400, { error: '請填場站名稱' });
    return send(res, 200, { station: await rootStore.addStation(s) });
  }
  if (m && m[1] === 'stations' && m[2] && req.method === 'PUT') {
    const s = cleanStation(await readJson(req, 50_000));
    if (s.name === '') return send(res, 400, { error: '場站名稱不能空白' });
    await rootStore.updateStation(m[2], s);
    return send(res, 200, { ok: true });
  }
  if (m && m[1] === 'stations' && m[2] && req.method === 'DELETE') {
    await rootStore.deleteStation(m[2]);
    return send(res, 200, { ok: true });
  }
  if (p === '/rentals' && req.method === 'GET') {
    const id = Number(url.searchParams.get('station'));
    if (!id) return send(res, 400, { error: '沒有指定場站' });
    return send(res, 200, { rentals: await rootStore.listRentals(id) });
  }
  // 一次加多筆（手動一筆、貼上名單、俥亭匯入都走這裡）
  if (p === '/rentals' && req.method === 'POST') {
    const { station, rows = [] } = await readJson(req, 2_000_000);
    if (!Number(station)) return send(res, 400, { error: '沒有指定場站' });
    const clean = rows.slice(0, 5000).map((r) => ({ ...cleanRental(r), station_id: Number(station) })).filter((r) => r.plate);
    if (!clean.length) return send(res, 400, { error: '沒有車號' });
    await rootStore.addRentals(clean);
    return send(res, 200, { added: clean.length });
  }
  if (m && m[1] === 'rentals' && m[2] && req.method === 'PUT') {
    const r = cleanRental(await readJson(req, 50_000));
    if (r.plate === '') return send(res, 400, { error: '車號不能空白' });
    await rootStore.updateRental(m[2], r);
    return send(res, 200, { ok: true });
  }
  if (m && m[1] === 'rentals' && m[2] && req.method === 'DELETE') {
    await rootStore.deleteRental(m[2]);
    return send(res, 200, { ok: true });
  }
  // 讀俥亭停車的公開登記名單（只讀，不會存；前端確認後再用 POST /rentals 存）
  if (p === '/youparking' && req.method === 'GET') {
    const u = url.searchParams.get('url') || '';
    if (!isYouparkingUrl(u)) return send(res, 400, { error: '請貼俥亭停車的登記名單網址（enroll-info.php?id=…）' });
    try {
      const r = await fetchEnrollInfo(u);
      return send(res, 200, { ...r, ...rocPeriod(r.title), ticket: ticketOf(r.title), station: stationOf(r.title) });
    } catch (err) {
      return send(res, 502, { error: `讀不到俥亭網站：${err.message}` });
    }
  }
  if (p === '/parse' && req.method === 'POST') {
    const { text = '' } = await readJson(req, 500_000);
    return send(res, 200, { rows: parsePasted(text) });
  }
  return send(res, 404, { error: 'Not found' });
}

// ---------- 啟動 ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (url.pathname.startsWith('/photos/')) {
      if (!authorized(req, url)) return send(res, 401, '密碼錯誤');
      const img = await rootStore.getPhoto(decodeURIComponent(url.pathname.slice(8)));
      if (!img) return send(res, 404, 'Not found');
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
      return res.end(img);
    }
    return serveFile(res, path.join(ROOT, 'public'), url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
  } catch (err) {
    console.error(err);
    send(res, err.status || 500, { error: err.message || '伺服器錯誤' });
  }
});

server.listen(PORT, () => {
  console.log(`停車統計系統已啟動：http://localhost:${PORT}（資料存放：${rootStore.kind}）${MOCK ? '（模擬模式，不呼叫 AI）' : ''}`);
});

// 給現場人員看的 AI 錯誤說明（原始錯誤在主機紀錄裡）
function aiError(what, err) {
  const msg = String(err?.message || '');
  const why = err?.status === 401 ? 'AI 金鑰失效，請通知管理員更換'
    : /credit balance/i.test(msg) ? 'AI 額度用完，請通知管理員儲值'
    : err?.status === 429 || err?.status === 529 ? 'AI 忙線中，請稍後按重試'
    : msg.slice(0, 120);
  return `${what}：${why}`;
}
