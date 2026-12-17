import { readExifDate } from './exif.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

// ---------- 搜尋框右邊的 × ----------
const X_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M8.5 8.5l7 7m0-7l-7 7" stroke="var(--card)" stroke-width="2" stroke-linecap="round"/></svg>';
$$('input[type="search"]').forEach((inp) => {
  const wrap = document.createElement('span');
  wrap.className = 'clearable';
  inp.before(wrap);
  wrap.append(inp);
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 'clear-x';
  x.setAttribute('aria-label', '清除搜尋');
  x.innerHTML = X_SVG;
  wrap.append(x);
  const sync = () => { x.hidden = !inp.value; };
  inp.addEventListener('input', sync);
  sync();
  x.addEventListener('click', () => {
    inp.value = '';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.focus();
  });
});

// ---------- 日期按鈕：點開選起迄日 ----------
const CAL_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';
const md = (s) => { const [, m, d] = s.split('-'); return `${+m}/${+d}`; };
function updateDateLabels() {
  $$('.datebtn[data-dates]').forEach((btn) => {
    const [f, t] = btn.dataset.dates.split(',').map((id) => $('#' + id).value);
    const text = !f && !t ? '全部日期' : f === t || !t ? md(f) : !f ? `～${md(t)}` : `${md(f)}～${md(t)}`;
    btn.innerHTML = `${CAL_SVG}<span>${text}</span>`;
    markPresets(btn, f, t);
  });
  $$('.datebtn.single').forEach((lab) => {
    const v = $('input', lab).value;
    $('.dlabel', lab).innerHTML = `${CAL_SVG}<span>${v ? md(v) : '選日期'}</span>`;
  });
}
// 快速區間按鈕（今天／昨天／近 7 天…）：目前選的那個加框；自選日期時框在日期按鈕上
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function presetDates(kind) {
  const t = new Date();
  const d = (n) => { const x = new Date(t); x.setDate(x.getDate() + n); return ymd(x); };
  return {
    today: [d(0), d(0)], yesterday: [d(-1), d(-1)], '7d': [d(-6), d(0)],
    month: [ymd(new Date(t.getFullYear(), t.getMonth(), 1)), d(0)], all: ['', ''],
  }[kind];
}
function markPresets(btn, f, t) {
  let hit = false;
  $$('[data-range],[data-frange]', btn.parentElement).forEach((b) => {
    const p = presetDates(b.dataset.range || b.dataset.frange);
    const on = !hit && !!p && p[0] === f && p[1] === t;
    if (on) hit = true;
    b.classList.toggle('sel', on);
    b.setAttribute('aria-pressed', on);
  });
  btn.classList.toggle('sel', !hit);
}

// ---------- 起迄日曆：同一個日曆先點開始日、再點結束日 ----------
let dateTarget = null;
let cal = { f: '', t: '', y: 0, m: 0 }; // 選到的起迄、正在看的年月
$$('.datebtn[data-dates]').forEach((btn) => btn.addEventListener('click', () => {
  dateTarget = btn.dataset.dates.split(',').map((id) => $('#' + id));
  const [f, t] = dateTarget.map((el) => el.value);
  const base = new Date((t || f || ymd(new Date())) + 'T00:00:00');
  cal = { f, t, y: base.getFullYear(), m: base.getMonth() };
  renderCal();
  $('#dateDlg').showModal();
}));
function renderCal() {
  const { y, m, f, t } = cal;
  $('#calMonth').textContent = `${y} 年 ${m + 1} 月`;
  const first = new Date(y, m, 1).getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const today = ymd(new Date());
  const end = t || f;
  let html = '日一二三四五六'.split('').map((w) => `<div class="cal-w">${w}</div>`).join('');
  html += '<div></div>'.repeat(first);
  for (let i = 1; i <= days; i++) {
    const d = ymd(new Date(y, m, i));
    const cls = ['cal-d'];
    if (d === today) cls.push('today');
    if (f && d >= f && d <= end) cls.push('in');
    if (d === f) cls.push('start');
    if (d === end) cls.push('end');
    html += `<button type="button" class="${cls.join(' ')}" data-d="${d}">${i}</button>`;
  }
  $('#calGrid').innerHTML = html;
  $('#calPick').textContent = !f ? '全部日期（點日期開始選）'
    : !t ? `開始 ${md(f)}，再點結束日（只看一天就直接按完成）`
    : f === t ? `${md(f)}（1 天）` : `${md(f)} ～ ${md(t)}（${Math.round((new Date(t) - new Date(f)) / 864e5) + 1} 天）`;
}
$('#calGrid').addEventListener('click', (e) => {
  const d = e.target.closest('[data-d]')?.dataset.d;
  if (!d) return;
  if (!cal.f || cal.t) cal = { ...cal, f: d, t: '' }; // 第一下：開始日
  else if (d < cal.f) cal = { ...cal, f: d, t: cal.f }; // 第二下點在前面：自動對調
  else cal = { ...cal, t: d };
  renderCal();
});
$$('[data-calnav]').forEach((b) => b.addEventListener('click', () => {
  const x = new Date(cal.y, cal.m + Number(b.dataset.calnav), 1);
  cal = { ...cal, y: x.getFullYear(), m: x.getMonth() };
  renderCal();
}));
function applyDates(f, t) {
  if (f && !t) t = f;
  if (t && !f) f = t;
  if (f > t) [f, t] = [t, f];
  dateTarget[0].value = f;
  dateTarget[1].value = t;
  dateTarget[0].dispatchEvent(new Event('change'));
  updateDateLabels();
}
$('#dateForm').addEventListener('submit', () => applyDates(cal.f, cal.t));
$('#dlgClear').addEventListener('click', () => { applyDates('', ''); $('#dateDlg').close(); });
$('#dlgCancel').addEventListener('click', () => $('#dateDlg').close());
$('#dateDlg').addEventListener('click', (e) => { if (e.target.id === 'dateDlg') $('#dateDlg').close(); });

let password = store.get('pw', '');

// ---------- 場地 ----------
let LOTS = [];
let lot = '';
const lotName = (id) => LOTS.find((l) => l.id === id)?.name || '';
const withLot = (path, id = lot) => `${path}${path.includes('?') ? '&' : '?'}lot=${encodeURIComponent(id)}`;

// opts.lot：指定場地（上傳用，切換場地後仍記在原本的場地）。
// 沒指定的就用目前場地；等回應時若已切到別的場地，就丟掉這個回應，避免畫面混到兩場的資料
async function api(path, opts = {}) {
  const forLot = opts.lot || lot;
  const stale = () => !opts.lot && forLot !== lot;
  try {
    const data = await request(withLot(path, forLot), opts);
    return stale() ? new Promise(() => {}) : data;
  } catch (err) {
    if (stale()) return new Promise(() => {});
    throw err;
  }
}
async function request(path, opts = {}) {
  const sent = password;
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', 'X-App-Password': sent, ...(opts.headers || {}) },
  });
  if (res.status === 401) {
    // 密碼在等回應時已經改過（別的請求問過了）就直接用新的重試；否則問一次
    if (password === sent) await askLogin(sent ? '網站密碼錯誤，請再輸入一次' : '');
    if (password && password !== sent) return request(path, opts);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `錯誤 ${res.status}`), { status: res.status });
  return data;
}
// 網站密碼（進網站用，不是合計密碼）：同時好幾個請求被擋時共用同一個輸入框，只問一次
let loginAsk = null;
function askLogin(error = '') {
  if (loginAsk) return loginAsk;
  const dlg = $('#loginDlg');
  $('#loginPw').value = '';
  $('#loginErr').textContent = error;
  dlg.showModal();
  setTimeout(() => $('#loginPw').focus(), 50);
  loginAsk = new Promise((resolve) => {
    const done = () => {
      $('#loginForm').onsubmit = null;
      $('#loginCancel').onclick = null;
      dlg.oncancel = null;
      dlg.close();
      loginAsk = null;
      resolve();
    };
    $('#loginForm').onsubmit = (ev) => {
      ev.preventDefault();
      const pw = $('#loginPw').value.trim();
      if (!pw) return;
      password = pw;
      store.set('pw', pw);
      done();
    };
    $('#loginCancel').onclick = done;
    dlg.oncancel = (ev) => { ev.preventDefault(); done(); };
  });
  return loginAsk;
}
const photoUrl = (p) => `/photos/${p}${password ? `?k=${encodeURIComponent(password)}` : ''}`;

// ---------- 時間格式 ----------
const pad = (n) => String(n).padStart(2, '0');
const fmtTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
// 推估的車顯示可能的範圍，例如「14 分 ～ 12 時 14 分」
const fmtDurRange = (lo, hi) => `<span class="tag est">推估</span> ${fmtDur(lo)} ～ ${fmtDur(hi)}`;
const fmtDur = (min) => {
  if (min == null) return '—';
  if (min < 60) return `${min} 分`;
  const h = Math.floor(min / 60);
  return h >= 24 ? `${Math.floor(h / 24)} 天 ${h % 24} 時` : `${h} 時 ${min % 60} 分`;
};
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayStartIso = (ymd) => new Date(`${ymd}T00:00:00`).toISOString();
const dayEndIso = (ymd) => { const d = new Date(`${ymd}T00:00:00`); d.setDate(d.getDate() + 1); return d.toISOString(); };
const toLocalInput = (iso) => { const d = new Date(iso); return `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };

const SRC_TEXT = { typed: '手動輸入', gap: '系統推估', exif: '照片時間', camera: '拍照當下', file: '檔案時間', upload: '上傳時間', manual: '手動修改', altob: '繳費網站' };
const STATUS = {
  done: ['已出場', ''],
  inside: ['在場內', 'in'],
  missing_exit: ['缺出場紀錄', 'warn'],
  missing_entry: ['缺進場紀錄', 'warn'],
};

// ---------- 分頁 ----------
const ADMIN_TABS = ['fees', 'monthly'];
async function showTab(name) {
  closeMenu();
  // 「後台管理」：先到上次看的後台頁（預設合計）
  if (name === 'admin') name = ADMIN_TABS.includes(store.get('adminTab')) ? store.get('adminTab') : 'fees';
  if (name === 'pay' && !hasPay()) name = 'upload'; // 這個場地沒有繳費機
  const admin = ADMIN_TABS.includes(name);
  // 後台要先輸入後台密碼，取消就留在原本的分頁
  if (admin && !feePw && !(await askFeePw())) return;
  $$('.tabs > button').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === name));
  $$('#menu [data-tab]').forEach((b) => b.setAttribute('aria-current', admin && b.dataset.tab === 'admin'));
  $('#menuBtn').classList.toggle('active', admin);
  $('#adminNav').hidden = !admin;
  $$('#adminNav [data-admin]').forEach((b) => b.classList.toggle('sel', b.dataset.admin === name));
  $$('.panel').forEach((p) => (p.hidden = p.id !== `tab-${name}`));
  if (admin) store.set('adminTab', name);
  else store.set('tab', name); // 後台不記住，下次打開網頁不會直接停在後台
  if (name === 'upload') loadMoto();
  if (name === 'stats') loadStats();
  if (name === 'events') loadEvents();
  if (name === 'monthly') loadMonthly();
  if (name === 'fees') loadFees();
  if (name === 'pay') loadPay();
}
$$('.tabs > button, #menu [data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
$$('#adminNav [data-admin]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.admin)));

// ---------- 漢堡選單 ----------
function closeMenu() { $('#menu').hidden = true; $('#menuBtn').setAttribute('aria-expanded', 'false'); }
$('#menuBtn').addEventListener('click', (ev) => {
  ev.stopPropagation();
  const open = $('#menu').hidden;
  $('#menu').hidden = !open;
  $('#menuBtn').setAttribute('aria-expanded', String(open));
});
document.addEventListener('click', (ev) => { if (!ev.target.closest('.menu-wrap')) closeMenu(); });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') closeMenu(); });

// ---------- 方向 ----------


// ---------- 上傳 ----------
// 縮圖到長邊 1280px、JPEG 品質 0.7 再上傳：實測 1280 辨識結果與原圖相同，1024 以下遠景車牌開始讀錯；stampDate 有值時把時間印在右下角
// saveMax 有值時，另外從原圖畫一張存檔用的大圖（canvas），不從 1280 的圖再放大
async function shrink(file, stampDate, max = 1280, saveMax = 0) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file)).catch(() => null);
  if (!bmp) return { dataUrl: await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); }) };
  const draw = (m) => {
    const scale = Math.min(1, m / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, c.width, c.height);
    if (stampDate) stampTime(g, c.width, c.height, stampDate);
    return c;
  };
  const c = draw(max);
  const big = saveMax ? draw(saveMax) : null;
  bmp.close?.();
  return { dataUrl: c.toDataURL('image/jpeg', 0.7), canvas: big || c };
}

// 存檔用的圖（AI 辨識用的 1280 圖不存）：長邊 1600 讓放大看車牌清楚；先降品質，還太大才再縮尺寸，壓到約 150 KB 以內（專案 6 天，免費資料庫 500 MB 要裝得下）
const SAVE_MAX = 1600;
const SAVE_BYTES = 150 * 1024;
function saveCopy(src) {
  let url = '';
  for (const max of [SAVE_MAX, 1280, 960]) {
    const k = Math.min(1, max / Math.max(src.width, src.height));
    const c = document.createElement('canvas');
    c.width = Math.round(src.width * k);
    c.height = Math.round(src.height * k);
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, c.width, c.height);
    for (const q of [0.8, 0.7, 0.6, 0.5]) {
      url = c.toDataURL('image/jpeg', q);
      if (url.length * 0.75 <= SAVE_BYTES) return url;
    }
  }
  return url;
}

function stampTime(g, w, h, d) {
  const text = `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const size = Math.max(16, Math.round(Math.min(w, h) * 0.045));
  g.font = `bold ${size}px ui-monospace, Menlo, Consolas, monospace`;
  g.textBaseline = 'bottom';
  const tw = g.measureText(text).width;
  const pad_ = Math.round(size * 0.35);
  const x = w - tw - pad_ * 3;
  const y = h - pad_ * 2;
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.fillRect(x - pad_, y - size - pad_ * 0.6, tw + pad_ * 2, size + pad_ * 1.4);
  g.fillStyle = '#ffd400';
  g.fillText(text, x, y);
}

const auditJobs = new Map(); // 盤點照片的上傳狀態：wait／ok／none（沒讀到車牌）／fail
async function handleFiles(fileList, fromCamera, direction, gapId = null) {
  const files = [...fileList];
  const jobLot = lot; // 選照片當下的場地
  if (!files.length) return;
  // 先讀每張的拍攝時間，再依時間排序上傳（一張一張讀，照片多時手機才不會撐爆）
  const jobs = [];
  reading += files.length;
  showProgress();
  for (const file of files) {
    const base = { file, dir: direction, gapId, lot: jobLot };
    // 即時拍照：用按下拍照的這一刻，並把時間印在照片上
    if (fromCamera) jobs.push({ ...base, takenAt: new Date(), timeSource: 'camera', stamp: true });
    else {
      // 從相簿選：用照片裡隱藏的拍攝時間（EXIF）
      const exif = await readExifDate(file);
      if (exif) jobs.push({ ...base, takenAt: exif.date, timeSource: 'exif' });
      else jobs.push({ ...base, takenAt: file.lastModified ? new Date(file.lastModified) : new Date(), timeSource: file.lastModified ? 'file' : 'upload' });
    }
    reading--;
    showProgress();
  }
  jobs.sort((x, y) => x.takenAt - y.takenAt);

  for (const job of jobs) {
    // 每張照片固定的 key：斷線重傳、或同一張照片重選，伺服器都認得，不會重複記
    job.key = await photoKey(job);
    const li = document.createElement('li');
    li.className = 'item';
    li.innerHTML = `<img alt=""><div class="meta-wrap"><div class="small lot-tag">${esc(lotName(jobLot))}</div><div class="meta"><div class="small">${esc(fmtTime(job.takenAt.toISOString()))}・${SRC_TEXT[job.timeSource]}</div><div>排隊中…</div></div></div>`;
    // 不直接掛原圖（一張要幾十 MB 記憶體），縮圖做好才顯示；點開才看原圖
    job.url = URL.createObjectURL(job.file);
    $('img', li).dataset.src = job.url;
    $('#queue').prepend(li);
    job.li = li;
    enqueue(job);
  }
}

async function photoKey(job) {
  const hex = (u8) => [...u8].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 16);
  // 只有相簿照片（有拍攝時間）能用檔案內容認；即時拍照每次都是新的一張
  if (job.timeSource !== 'exif' || !crypto.subtle) return hex(crypto.getRandomValues(new Uint8Array(8)));
  const text = [job.file.name, job.file.size, job.takenAt.toISOString(), job.dir, job.gapId ?? ''].join('|');
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

// ---------- 上傳排隊：同時最多 3 張，斷線自動重試 ----------
const pending = [];
let reading = 0;
let total = 0;
let done = 0;
const failed = new Set();
function enqueue(job) {
  total++;
  if (job.gapId) auditJobs.set(job, 'wait');
  pending.push(job);
  pump();
}
function pump() {
  while (uploading < 3 && pending.length) {
    const job = pending.shift();
    uploading++;
    uploadOne(job).finally(() => {
      uploading--;
      done++;
      if (!uploading && !pending.length && !reading) {
        total = done = 0;
        wake?.release().catch(() => {});
        wake = null;
        if (job.lot === lot) checkPlates(!failed.size); // 還有沒傳成功的就先不跳視窗
      }
      pump();
    });
  }
  if (total) keepAwake();
  showProgress();
}
function retryFailed() {
  const list = [...failed];
  failed.clear();
  for (const job of list) { setState(job, '排隊中…'); enqueue(job); }
}
window.addEventListener('online', retryFailed);
$('#upRetry').addEventListener('click', retryFailed);
window.addEventListener('beforeunload', (e) => { if (reading || total || failed.size) e.preventDefault(); });

// 上傳中不讓螢幕自動關掉：一關掉 iPhone 就會暫停上傳
let wake = null;
async function keepAwake() {
  if (wake || document.hidden || !navigator.wakeLock) return;
  wake = { release: async () => {} };
  try {
    const w = await navigator.wakeLock.request('screen');
    if (!total) return void w.release();
    wake = w;
    w.addEventListener('release', () => { if (wake === w) wake = null; });
  } catch { wake = null; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && total) keepAwake(); });

function showProgress() {
  const busy = reading || total;
  $('#upProg').hidden = !busy && !failed.size;
  $('#upProg').classList.toggle('bad', !busy && failed.size > 0);
  $('#upText').textContent = (reading ? `讀取照片中，還有 ${reading} 張` : total ? `上傳中 ${done}／${total}，請不要關螢幕或切到別的 App` : '')
    + (failed.size ? `${busy ? '；' : ''}有 ${failed.size} 張沒傳成功` : '');
  $('#upBar').style.width = `${total ? (done / total) * 100 : 0}%`;
  $('#upRetry').hidden = !failed.size;
}
const setState = (job, text) => { $('.meta', job.li).innerHTML = `<div class="small">${esc(fmtTime(job.takenAt.toISOString()))}・${SRC_TEXT[job.timeSource]}</div><div>${esc(text)}</div>`; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 縮圖一次只做一張，三張同時解原圖 iPhone 容易記憶體不足
let shrinkChain = Promise.resolve();
function prepare(job) {
  const p = shrinkChain.then(async () => {
    const { dataUrl, canvas } = await shrink(job.file, job.stamp ? job.takenAt : null, 1280, SAVE_MAX);
    job.body = JSON.stringify({ image: dataUrl, saveImage: canvas ? saveCopy(canvas) : undefined, direction: job.dir, takenAt: job.takenAt.toISOString(), timeSource: job.timeSource, filename: job.file.name, gapId: job.gapId, key: job.key });
    if (canvas) {
      const c = document.createElement('canvas');
      const k = 168 / Math.min(canvas.width, canvas.height);
      c.width = Math.round(canvas.width * k);
      c.height = Math.round(canvas.height * k);
      c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
      $('img', job.li).src = c.toDataURL('image/jpeg', 0.6);
      canvas.width = canvas.height = c.width = c.height = 0; // 馬上還記憶體
      job.thumb = true;
    }
  });
  shrinkChain = p.catch(() => {});
  return p;
}

// 45 秒沒回應就放棄這次；斷線、逾時、伺服器忙線自動再試
const RETRY_SEC = [1, 3, 6, 12, 20];
async function sendPhoto(job) {
  for (let n = 0; ; n++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 45000);
    try {
      return await api('/api/upload', { lot: job.lot, method: 'POST', body: job.body, signal: ctl.signal });
    } catch (err) {
      const net = !err.status;
      if (n >= RETRY_SEC.length || !(net || err.status >= 500) || /金鑰|額度/.test(err.message)) {
        throw net ? new Error('網路不穩，沒有傳成功') : err;
      }
      setState(job, `網路不穩，自動重試第 ${n + 1} 次…`);
      await sleep(RETRY_SEC[n] * 1000);
      setState(job, '上傳、辨識中…');
    } finally { clearTimeout(timer); }
  }
}

async function uploadOne(job) {
  const meta = $('.meta', job.li);
  try {
    setState(job, '上傳、辨識中…');
    if (!job.body) await prepare(job);
    const r = await sendPhoto(job);
    job.body = null;
    let head = `<div class="small">${esc(fmtTime(r.takenAt))}・${SRC_TEXT[r.timeSource] || ''}</div>`;
    if (r.timeSource === 'file' || r.timeSource === 'upload') {
      head += `<div class="warnbox">⚠ 照片裡沒有拍攝時間，這是選取照片的時間，可能不準，請到「照片紀錄」修正</div>`;
    }
    if (job.gapId) auditJobs.set(job, r.events.length ? 'ok' : 'none');
    if (!r.events.length) {
      meta.innerHTML = `${head}<div class="err">沒有辨識到車牌</div><div class="small">${esc(r.note)}</div>`;
      return;
    }
    const render = () => {
      meta.innerHTML = head + r.events.map(eventRow).join('');
      bindEventRows(meta, null, job.lot);
    };
    render();
    // 上傳完成後改成顯示系統存下的照片（拍照的會有時間浮水印）
    const img = $('img', job.li);
    img.dataset.photo = r.photo;
    delete img.dataset.src;
    if (!job.thumb) img.src = photoUrl(r.photo); // 有縮圖就不用再下載一次
    URL.revokeObjectURL(job.url);
    if (job.gapId && job.lot === lot && gap?.id === job.gapId && !(r.again && auditIds.has(r.events[0].id))) { auditCount += r.events.length; for (const e of r.events) auditIds.add(e.id); renderGap(); }
    // 車子已在場內又拍了進場 → 跳通知問要不要改成出場
    for (const e of r.events) {
      if (e.resolved !== 'recheck' || job.gapId) continue;
      askRepeat(e, r.photo).then(async (toExit) => {
        if (!toExit) return;
        await api(`/api/events/${e.id}`, { lot: job.lot, method: 'PATCH', body: JSON.stringify({ direction: 'out' }) });
        Object.assign(e, { direction: 'out', resolved: 'out', repeat: '已改為出場' });
        render();
      }).catch((err) => alert(err.message));
    }
  } catch (err) {
    if (job.gapId && auditJobs.get(job) === 'wait') auditJobs.set(job, 'fail');
    meta.innerHTML = `<div class="err">上傳失敗：${esc(err.message)}</div>`;
    const retry = document.createElement('button');
    retry.className = 'btn sm';
    retry.textContent = '重試';
    retry.onclick = () => { failed.delete(job); setState(job, '排隊中…'); enqueue(job); };
    meta.append(retry);
    failed.add(job);
  }
}

// ---------- 可能讀錯的車牌：問是不是同一台、哪個車號才對 ----------
let uploading = 0;
let suspects = [];
// 回答過「不是同一台」的組合，這支手機不再問
const diffKey = (a, b) => `${lot}:${[a.plate, b.plate].sort().join('/')}`;
const answered = () => { try { return JSON.parse(store.get('diffPlates', '[]')); } catch { return []; } };

async function checkPlates(open = false) {
  try {
    const r = await api('/api/plates/check');
    const skip = new Set(answered());
    suspects = [...r.pairs.filter(([a, b]) => !skip.has(diffKey(a, b))), ...r.unsure.map((a) => [a])];
  } catch { return; }
  $('#plateTodo').hidden = !suspects.length;
  $('#plateTodo').textContent = `⚠ 有 ${suspects.length} 組車牌可能讀錯，按這裡確認`;
  if (open && suspects.length) askPlates();
}
$('#plateTodo').addEventListener('click', () => checkPlates(true));

// 一組一組問，直到問完或按「稍後」；跟「已在場內」的通知排同一個隊
let asking = null;
function askPlates() {
  asking ??= (askChain = askChain.then(async () => {
    const seen = new Set();
    const key = (s) => s.map((g) => g.plate).join('/');
    for (;;) {
      const s = suspects.find((x) => !seen.has(key(x)));
      if (!s) break;
      seen.add(key(s));
      if ((await askOne(s, suspects.length)) === 'later') break;
      await checkPlates();
    }
  }).catch((err) => alert(err.message)).finally(() => { asking = null; }));
  return asking;
}

// 把兩個車牌不一樣的字標出來
function markDiff(p, other) {
  if (!other || p.length !== other.length) return esc(p);
  return [...p].map((c, i) => (c === other[i] ? esc(c) : `<mark>${esc(c)}</mark>`)).join('');
}
function askOne(s, left) {
  const [a, b] = s;
  return new Promise((resolve) => {
    const dlg = $('#plateDlg');
    const at = (g) => `${fmtTime(g.time)} ${g.direction === 'out' ? '出場' : '進場'}`;
    $('#pdTitle').textContent = b ? '⚠ 這兩台是同一台車嗎？' : '⚠ 照片可能模糊，車號對嗎？';
    $('#pdCars').innerHTML = s.map((g, i) => `<div>${g.photo ? `<img alt="${esc(g.plate)} 的照片" data-photo="${esc(g.photo)}" src="${photoUrl(g.photo)}">` : '<div class="small">（沒有照片）</div>'}
      <div class="plate">${markDiff(g.plate, s[1 - i]?.plate)}</div><div class="small">${esc(at(g))}${g.vehicle ? `・${esc(g.vehicle)}` : ''}</div></div>`).join('');
    $('#pdHint').textContent = `${b ? '同一台的話，請選正確的車號；' : ''}點照片可放大。還有 ${left} 組`;
    $('#pdPick').innerHTML = s.map((g) => `<button class="btn big primary" data-plate="${esc(g.plate)}">${b ? '同一台，正確是 ' : '正確，就是 '}${esc(g.plate)}</button>`).join('');
    $('#pdInput').value = '';
    $('#pdDiff').hidden = !b;
    let busy = false;
    const finish = (v) => { dlg.close(); resolve(v); };
    const fix = async (plate) => {
      if (busy) return;
      busy = true;
      try {
        const r = await api('/api/plates/fix', { method: 'POST', body: JSON.stringify({ ids: s.flatMap((g) => g.ids), plate }) });
        for (const e of r.events) {
          if (!updateRow(e) || e.resolved !== 'recheck' || e.gap_id) continue;
          // 剛拍的「進場」改成正確車號後，發現這台本來就在場內 → 照原本的流程問是不是出場
          const evLot = lot;
          askRepeat(e, e.photo).then(async (toExit) => {
            if (!toExit) return;
            await api(`/api/events/${e.id}`, { lot: evLot, method: 'PATCH', body: JSON.stringify({ direction: 'out' }) });
            updateRow({ ...e, direction: 'out', resolved: 'out' });
          }).catch((err) => alert(err.message));
        }
        finish('ok');
      } catch (err) { alert(err.message); } finally { busy = false; }
    };
    $$('#pdPick button').forEach((x) => { x.onclick = () => fix(x.dataset.plate); });
    $('#pdForm').onsubmit = (ev) => { ev.preventDefault(); const v = $('#pdInput').value.trim(); if (v) fix(v); };
    $('#pdDiff').onclick = () => { store.set('diffPlates', JSON.stringify([...answered(), diffKey(a, b)].slice(-300))); finish('diff'); };
    $('#pdLater').onclick = () => finish('later');
    dlg.oncancel = () => resolve('later');
    dlg.showModal();
  });
}
// 拍照頁下面已經列出來的那幾筆，車牌也跟著改
function updateRow(e) {
  const row = $(`#queue .ev[data-id="${e.id}"]`);
  if (!row) return false;
  $('select', row).value = e.direction;
  $('.plate-input', row).value = e.plate;
  const [label, cls] = RESOLVED[e.resolved] || RESOLVED.in;
  const tag = $('.inline .tag', row);
  tag.textContent = label;
  tag.className = `tag ${cls}`;
  return true;
}

// 「車號已在場內」通知：一次跳一個，多張時依序排隊
let askChain = Promise.resolve();
function askRepeat(e, photo) {
  const ask = () => new Promise((resolve) => {
    const dlg = $('#repeatDlg');
    $('#repeatMsg').textContent = e.repeat || `${e.plate} 已在場內`;
    $('#repeatPlate').textContent = e.plate;
    $('#repeatImg').hidden = !photo;
    if (photo) $('#repeatImg').src = photoUrl(photo);
    const done = (v) => { dlg.close(); resolve(v); };
    $('#repeatToOut').onclick = () => done(true);
    $('#repeatKeep').onclick = () => done(false);
    dlg.oncancel = () => resolve(false);
    dlg.showModal();
    navigator.vibrate?.(200);
  });
  const p = askChain.then(ask);
  askChain = p.catch(() => {});
  return p;
}

$$('.camInput').forEach((inp) => inp.addEventListener('change', (e) => { handleFiles(e.target.files, true, inp.dataset.dir); e.target.value = ''; }));
$$('.pickInput').forEach((inp) => inp.addEventListener('change', (e) => { handleFiles(e.target.files, false, inp.dataset.dir); e.target.value = ''; }));

// 單筆事件：車牌（可改）、方向（可改）、時間、刪除
const RESOLVED = {
  in: ['進場', 'in'],
  out: ['出場', 'out'],
  recheck: ['仍在場內', 'in'],
  repeat_out: ['重複出場', 'out'],
};
function eventRow(e) {
  const resolved = e.resolved || e.direction;
  const [label, cls] = RESOLVED[resolved] || RESOLVED.in;
  // 下拉選單顯示照片原本是按「進場」還是「出場」拍的
  const dir = e.direction === 'out' || (e.direction === 'auto' && (resolved === 'out' || resolved === 'repeat_out')) ? 'out' : 'in';
  const conf = e.confidence != null && e.confidence < 0.8 ? ' <span class="tag warn">請確認</span>' : '';
  const est = e.estimated_from
    ? `<div class="small"><span class="tag est">員工離開期間</span> 實際${cls === 'out' ? '出場' : '進場'}時間在 ${esc(fmtTime(e.estimated_from))}～${esc(fmtTime(e.taken_at))} 之間。知道實際時間就直接改上面的時間，或 <button type="button" class="btn sm" data-exact>這就是實際時間</button></div>`
    : '';
  return `<div class="ev" data-id="${e.id}">
    <div class="inline">
      <input class="plate-input" type="text" value="${esc(e.plate)}" aria-label="車牌">
      <span class="tag ${cls}">${label}</span>${conf}${monthlyTag(e.monthly)}
    </div>
    ${e.repeat ? `<div class="small">${esc(e.repeat)}</div>` : ''}
    ${est}
    <div class="inline small">
      <select aria-label="方向">
        <option value="in" ${dir === 'in' ? 'selected' : ''}>進場</option>
        <option value="out" ${dir === 'out' ? 'selected' : ''}>出場</option>
      </select>
      ${e.vehicle ? esc(e.vehicle) : ''}
      ${e.ai_plate && e.ai_plate !== e.plate ? `・AI 原判：${esc(e.ai_plate)}` : ''}
    </div>
  </div>`;
}

function bindEventRows(root, onChange, rowLot = lot) {
  $$('.ev', root).forEach((row) => {
    const id = row.dataset.id;
    const save = async (patch) => {
      try { await api(`/api/events/${id}`, { lot: rowLot, method: 'PATCH', body: JSON.stringify(patch) }); onChange?.(); }
      catch (err) { alert(err.message); }
    };
    const input = $('.plate-input', row);
    input.addEventListener('change', () => save({ plate: input.value }));
    $('select', row).addEventListener('change', (e) => save({ direction: e.target.value }));
    $('[data-exact]', row)?.addEventListener('click', () => save({ exact: true }));
  });
}

// ---------- 統計 ----------
function setRange(kind) {
  const today = new Date();
  const d = (n) => { const x = new Date(today); x.setDate(x.getDate() + n); return localDate(x); };
  if (kind === 'today') { $('#fromDate').value = d(0); $('#toDate').value = d(0); }
  if (kind === 'yesterday') { $('#fromDate').value = d(-1); $('#toDate').value = d(-1); }
  if (kind === '7d') { $('#fromDate').value = d(-6); $('#toDate').value = d(0); }
  if (kind === 'all') { $('#fromDate').value = ''; $('#toDate').value = ''; }
  loadStats();
}
$$('[data-range]').forEach((b) => b.addEventListener('click', () => setRange(b.dataset.range)));
['#fromDate', '#toDate'].forEach((s) => $(s).addEventListener('change', loadStats));
let qTimer;
$('#plateQ').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(loadStats, 300); });

function rangeParams() {
  const p = new URLSearchParams();
  const f = $('#fromDate').value, t = $('#toDate').value;
  if (f) p.set('from', dayStartIso(f));
  if (t) p.set('to', dayEndIso(t));
  return p;
}

async function loadStats() {
  updateDateLabels();
  const p = rangeParams();
  if ($('#plateQ').value.trim()) p.set('plate', $('#plateQ').value.trim());
  const csv = rangeParams();
  csv.set('lot', lot);
  csv.set('tz', Intl.DateTimeFormat().resolvedOptions().timeZone);
  if (password) csv.set('k', password);
  $('#csvBtn').href = `/api/export.csv?${csv}`;

  let data;
  try { data = await api(`/api/stats?${p}`); } catch (err) { $('#anomaly').textContent = err.message; return; }
  const s = data.summary;
  $('#kMotoCard').hidden = data.moto == null;
  $('#kMoto').textContent = data.moto ?? '';
  $('#kIn').textContent = s.entries;
  $('#kOut').textContent = s.exits;
  $('#kInside').textContent = s.insideNow;
  $('#kAvg').textContent = s.avgDurationMin == null ? '—' : s.avgDurationMin < 60 ? `${s.avgDurationMin}分` : `${(s.avgDurationMin / 60).toFixed(1)}時`;
  $('#kMonthly').textContent = s.monthlyEntries;
  $('#kMonthlySub').textContent = `在場 ${s.monthlyInside}`;
  $('#kTemp').textContent = s.tempEntries;
  $('#kTempSub').textContent = `在場 ${s.tempInside}`;
  const warn = [];
  if (s.missingExit) warn.push(`${s.missingExit} 筆缺出場紀錄`);
  if (s.missingEntry) warn.push(`${s.missingEntry} 筆缺進場紀錄`);
  // 每小時圖表（用本機時區）
  const from = p.get('from'), to = p.get('to');
  const inR = (iso) => iso && (!from || iso >= from) && (!to || iso < to);

  $('#anomaly').textContent = `共 ${s.uniquePlates} 台車`
    + `；進場中月租 ${s.monthlyEntries} 台、臨停 ${s.tempEntries} 台；目前在場月租 ${s.monthlyInside}、臨停 ${s.tempInside}`
    + (s.estimatedEntries || s.estimatedExits ? `；員工離開期間推估：進場 ${s.estimatedEntries} 台、出場 ${s.estimatedExits} 台（時間不精確）` : '')
    + (warn.length ? `；${warn.join('、')}（可能漏拍或車牌認錯，請到「照片紀錄」檢查）` : '');
  const hin = Array(24).fill(0), hout = Array(24).fill(0);
  for (const x of data.sessions) {
    if (inR(x.entry_time)) hin[new Date(x.entry_time).getHours()]++;
    if (inR(x.exit_time)) hout[new Date(x.exit_time).getHours()]++;
  }
  const max = Math.max(1, ...hin, ...hout);
  $('#chart').innerHTML = hin.map((n, h) =>
    `<div class="h" data-h="${h}" title="${h}:00 進 ${n}／出 ${hout[h]}"><div class="b in" style="height:${(n / max) * 100}%"></div><div class="b out" style="height:${(hout[h] / max) * 100}%"></div></div>`
  ).join('');

  const row = (x) => {
    const [txt, cls] = STATUS[x.status];
    const link = (iso, photo, estFrom) => {
      if (!iso) return '—';
      if (estFrom) {
        const lk = (txt) => (photo ? `<a href="#" data-photo="${esc(photo)}">${esc(txt)}</a>` : esc(txt));
        return `<span class="tag est">推估</span> ${lk(fmtTime(estFrom))}<br>～${lk(fmtTime(iso).slice(6))}`;
      }
      return photo ? `<a href="#" data-photo="${esc(photo)}">${esc(fmtTime(iso))}</a>` : esc(fmtTime(iso));
    };
    return `<tr>
      <td><span class="plate">${esc(x.plate)}</span><div>${monthlyTag(x.monthly) || `<span class="small">臨停</span> ${payLink(x.plate)}`}</div></td>
      <td>${link(x.entry_time, x.entry_photo, x.entry_estimated_from)}</td>
      <td>${link(x.exit_time, x.exit_photo, x.exit_estimated_from)}</td>
      <td>${x.duration_range ? fmtDurRange(x.duration_range.min, x.duration_range.max) : fmtDur(x.duration_min)}</td>
      <td><span class="tag ${cls}">${txt}</span>${x.status === 'inside' ? `<div><button type="button" class="btn sm out-soft exitbtn" data-exit="${esc(x.plate)}" data-entry="${esc(x.entry_time)}">手動出場</button></div>` : ''}</td>
    </tr>`;
  };
  const none = (t) => `<tr><td colspan="5" class="small">${t}</td></tr>`;
  // 在場清單不限日期：選「今天」時，之前進場還沒走的車也要列出來
  const inside = (data.inside || data.sessions.filter((x) => x.status === 'inside')).slice().sort((a, b) => a.entry_time.localeCompare(b.entry_time));
  const done = data.sessions.filter((x) => x.status === 'done');
  const bad = data.sessions.filter((x) => x.status !== 'inside' && x.status !== 'done');
  $('#sInCount').textContent = inside.length;
  $('#sDoneCount').textContent = done.length;
  $('#sBadCount').textContent = bad.length;
  $('#sBadCard').hidden = !bad.length;
  $('#sessIn').innerHTML = inside.map(row).join('') || none('目前場內沒有車');
  $('#sessDone').innerHTML = done.map(row).join('') || none('這段期間沒有出場紀錄');
  $('#sessBad').innerHTML = bad.map(row).join('');
}

// ---------- 照片紀錄 ----------
$('#evDate').value = localDate(new Date());
$('#evDate').addEventListener('change', loadEvents);
let eTimer;
$('#evQ').addEventListener('input', () => { clearTimeout(eTimer); eTimer = setTimeout(loadEvents, 300); });

async function loadEvents() {
  updateDateLabels();
  const p = new URLSearchParams();
  const d = $('#evDate').value;
  if (d) { p.set('from', dayStartIso(d)); p.set('to', dayEndIso(d)); }
  if ($('#evQ').value.trim()) p.set('plate', $('#evQ').value.trim());
  const { events } = await api(`/api/events?${p}`);
  const list = $('#evList');
  list.innerHTML = events.map((e) => `<li class="item">
      ${e.photo ? `<img src="${esc(photoUrl(e.photo))}" data-photo="${esc(e.photo)}" alt="" loading="lazy">` : `<div class="nophoto">${e.time_source === 'gap' ? '盤點時<br>沒拍到' : e.time_source === 'altob' ? '繳費網站<br>已離場' : '沒有照片'}</div>`}
      <div class="meta">
        <div class="inline small">
          <input type="datetime-local" step="1" value="${toLocalInput(e.taken_at)}" data-time="${e.id}" aria-label="拍攝時間">
          ${SRC_TEXT[e.time_source] || ''}
        </div>
        ${eventRow(e)}
        <div><button class="btn sm" data-del="${e.id}">刪除</button></div>
      </div>
    </li>`).join('') || '<li class="small">這天沒有照片</li>';
  bindEventRows(list, loadEvents);
  $$('[data-time]', list).forEach((inp) => inp.addEventListener('change', async () => {
    try { await api(`/api/events/${inp.dataset.time}`, { method: 'PATCH', body: JSON.stringify({ takenAt: new Date(inp.value).toISOString() }) }); loadEvents(); }
    catch (err) { alert(err.message); }
  }));
  $$('[data-del]', list).forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('確定刪除這筆紀錄？')) return;
    await api(`/api/events/${b.dataset.del}`, { method: 'DELETE' });
    loadEvents();
  }));
}

// ---------- 點照片放大 ----------
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-photo], [data-src]');
  if (!el) return;
  e.preventDefault();
  $('#photoDlg img').src = el.dataset.photo ? photoUrl(el.dataset.photo) : el.dataset.src;
  $('#photoDlg').showModal();
});
// 點照片本身或旁邊的暗處也能關閉
$('#photoDlg').addEventListener('click', (e) => {
  if (e.target.tagName !== 'BUTTON') $('#photoDlg').close();
});

// ---------- 月租名單 ----------
function monthlyTag(m) {
  if (!m) return '';
  const who = m.names?.length ? `・${m.names.map(esc).join('/')}` : '';
  return ` <span class="tag monthly" title="名單車號 ${esc(m.mask)}">月租${who}</span>`;
}

let mRows = []; // 編輯中的名單 { mask, name }
let mDirty = false;
let mSeen = {}; // 名單車號 → 實際拍到的完整車牌
const seenHtml = (mask) => {
  const p = mSeen[mask] || [];
  if (!p.length) return '<span class="small">尚無完整車牌紀錄</span>';
  return p.map((x) => `<span class="plate">${esc(x)}</span>`).join(' ') + (p.length > 1 ? ' <span class="small">（多台相符，請核對）</span>' : '');
};
const fullPlateOk = (s) => /^[A-Z0-9]{2,4}-[A-Z0-9]{2,4}$/.test(s);
const maskOk = (s) => fullPlateOk(s) || /^[A-Z0-9]{2}\*{3}[A-Z0-9]{1,3}$/.test(s);

function renderMonthly() {
  $('#mCount').textContent = mRows.length;
  $('#mDirty').hidden = !mDirty;
  $('#mBody').innerHTML = mRows.map((r, i) => `<tr data-i="${i}">
      <td>${i + 1}</td>
      <td>${fullPlateOk(r.mask) ? '' : `<div class="mseen">${seenHtml(r.mask)}</div>`}<input class="mask ${maskOk(r.mask) ? '' : 'bad'} ${fullPlateOk(r.mask) ? 'full' : ''}" value="${esc(r.mask)}" placeholder="ABC-1234 或 AQ***26" autocapitalize="characters">${fullPlateOk(r.mask) ? '<div class="small">完整車牌精確比對</div>' : ''}</td>
      <td><input class="name" value="${esc(r.name)}" placeholder="姓名"></td>
      <td><button class="btn sm" data-mdel="${i}" aria-label="刪除">✕</button></td>
    </tr>`).join('') || '<tr><td colspan="4" class="small">還沒有名單，請拍公告上的名單讀取</td></tr>';
  $$('#mBody tr[data-i]').forEach((tr) => {
    const r = mRows[Number(tr.dataset.i)];
    $('input.mask', tr).addEventListener('input', (e) => {
      r.mask = e.target.value.toUpperCase().replace(/[＊×]/g, '*').replace(/[^A-Z0-9*-]/g, '');
      e.target.classList.toggle('bad', !maskOk(r.mask));
      $('.mseen', tr).innerHTML = seenHtml(r.mask);
      setDirty();
    });
    $('input.name', tr).addEventListener('input', (e) => { r.name = e.target.value; setDirty(); });
  });
  $$('[data-mdel]').forEach((b) => b.addEventListener('click', () => { mRows.splice(Number(b.dataset.mdel), 1); mDirty = true; renderMonthly(); }));
}
function setDirty() { mDirty = true; $('#mDirty').hidden = false; }

async function loadMonthly() {
  if (mDirty) return renderMonthly(); // 有沒儲存的修改就不要覆蓋
  try {
    const d = await api('/api/monthly');
    mSeen = d.seen || {};
    mRows = d.rows.map((r) => ({ mask: r.mask, name: r.name }));
  } catch (err) {
    $('#mStatus').textContent = err.message;
  }
  renderMonthly();
}

async function readListPhotos(files) {
  files = [...files];
  if (!files.length) return;
  let added = 0;
  const notes = [];
  for (const [i, file] of files.entries()) {
    $('#mStatus').textContent = `讀取名單中…（${i + 1}/${files.length}，每張約 20～40 秒）`;
    try {
      const { dataUrl } = await shrink(file, null, 2400); // 名單字小，用大一點的圖
      const r = await api('/api/monthly/read', { method: 'POST', body: JSON.stringify({ image: dataUrl }) });
      for (const row of r.rows) {
        // 同車號同姓名的重複列（公告上有時會重複）只留一筆
        if (mRows.some((x) => x.mask === row.mask && x.name === row.name)) continue;
        mRows.push({ mask: row.mask, name: row.name });
        added++;
      }
      if (r.note) notes.push(r.note);
    } catch (err) {
      notes.push(`第 ${i + 1} 張讀取失敗：${err.message}`);
    }
  }
  mDirty = added > 0 || mDirty;
  renderMonthly();
  $('#mStatus').innerHTML = `新增 ${added} 筆，請核對後按「儲存名單」。${notes.length ? `<div class="warnbox">${notes.map(esc).join('<br>')}</div>` : ''}`;
}
$('#mCam').addEventListener('change', (e) => { readListPhotos(e.target.files); e.target.value = ''; });
$('#mPick').addEventListener('change', (e) => { readListPhotos(e.target.files); e.target.value = ''; });
$('#mAdd').addEventListener('click', () => { mRows.push({ mask: '', name: '' }); setDirty(); renderMonthly(); $$('#mBody input.mask').pop()?.focus(); });
$('#mSave').addEventListener('click', async () => {
  const bad = mRows.filter((r) => !maskOk(r.mask));
  if (bad.length && !confirm(`有 ${bad.length} 筆車號格式不對（紅框），儲存時會被略過，確定儲存？`)) return;
  try {
    mRows = (await api('/api/monthly', { method: 'PUT', body: JSON.stringify({ rows: mRows }) })).rows.map((r) => ({ mask: r.mask, name: r.name }));
    mDirty = false;
    renderMonthly();
    $('#mStatus').textContent = `已儲存 ${mRows.length} 筆，之後進場的車會自動比對。`;
  } catch (err) {
    alert(err.message);
  }
});

// ---------- 員工暫時離開 → 回來盤點 ----------
// 狀態：沒有離開（gap = null）→ 離開中（沒有 end_at）→ 盤點中（有 end_at）→ 完成（顯示結果）
let gap = null;
let auditCount = 0;
let auditIds = new Set();
let gapResult = null;

const since = (iso) => {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return min < 60 ? `${min} 分鐘` : `${Math.floor(min / 60)} 小時 ${min % 60} 分`;
};

function renderGap() {
  const bar = $('#gapBar');
  bar.className = 'card gapbar';
  if (gapResult) {
    const list = (a) => (a.length ? a.map(esc).join('、') : '無');
    bar.innerHTML = `<div class="title">✔ 盤點完成</div>
      <div>員工離開期間<b>進場</b> ${gapResult.entered.length} 台：${list(gapResult.entered)}</div>
      <div>員工離開期間<b>出場</b> ${gapResult.exited.length} 台：${list(gapResult.exited)}</div>
      <div class="small">這些車的時間標示為「推估」，介於離開和回來之間。盤點時漏拍的車會被當成已出場，可到「照片紀錄」刪掉那筆推估出場。</div>
      <button class="btn" id="gapOk">知道了</button>`;
    $('#gapOk').onclick = () => { gapResult = null; renderGap(); };
    return;
  }
  if (!gap) {
    bar.innerHTML = `<button class="btn" id="gapStart">⏸ 我要暫時離開</button>
      <div class="small">離開前按一下，回來後系統會引導你把場內的車拍一遍，自動找出離開期間進出的車。</div>`;
    $('#gapStart').onclick = () => gapAction('start');
    $('#normalCard').hidden = false;
    return;
  }
  if (!gap.end_at) {
    bar.classList.add('away');
    bar.innerHTML = `<div class="title">⏸ 離開中</div>
      <div>${esc(fmtTime(gap.start_at))} 離開，已經 ${since(gap.start_at)}</div>
      <button class="btn primary big" id="gapReturn">▶ 我回來了・開始盤點</button>
      <button class="btn link" id="gapCancel">按錯了，取消離開</button>`;
    $('#gapReturn').onclick = () => gapAction('return');
    $('#gapCancel').onclick = () => { if (confirm('取消這次離開？')) gapAction('cancel'); };
    $('#normalCard').hidden = false;
    return;
  }
  bar.classList.add('audit');
  bar.innerHTML = `<div class="title">📋 盤點中</div>
    <ol class="steps">
      <li>用 iPhone 的「相機」App，把<b>場內每一台車</b>的車牌連續拍完</li>
      <li>回到這裡按下面的按鈕，把剛拍的照片<b>一次全部選起來</b></li>
      <li>辨識完後按「盤點完成」</li>
    </ol>
    <button class="btn primary big" id="auditPickBtn">🖼 從相簿選取盤點照片</button>
    <div>已上傳 ${auditCount} 台</div>
    <button class="btn big in" id="gapFinish">✔ 盤點完成</button>
    <div class="small">盤點時拍到、原本不在場內的車 → 算離開期間進場；原本在場內、這次沒拍到的車 → 算離開期間出場。盤點時有新車進出，請照常用下面的進場／出場按鈕。</div>`;
  $('#auditPickBtn').onclick = () => $('#auditPick').click();
  $('#gapFinish').onclick = finishAudit;
}

// 按「盤點完成」：照片都處理完、看過會被記成出場的車，才能完成
async function finishAudit() {
  const st = [...auditJobs].filter(([j]) => j.gapId === gap?.id).map(([, v]) => v);
  const n = (v) => st.filter((x) => x === v).length;
  if (reading) return alert(`還有 ${reading} 張照片在讀取中，請等全部完成再按。`);
  if (n('wait')) return alert(`還有 ${n('wait')} 張盤點照片在辨識中，請等全部完成再按。`);
  if (n('fail')) return alert(`有 ${n('fail')} 張盤點照片上傳失敗，請先按「重試」，不然那些車會被記成出場。`);
  await checkPlates();
  if (suspects.length && confirm(`還有 ${suspects.length} 組車牌可能讀錯，要先確認嗎？（建議先確認，再按一次盤點完成）`)) return askPlates();
  let p;
  try { p = await api('/api/gap/preview'); } catch (err) { return alert(err.message); }
  const msg = [];
  if (!p.audited && p.gone.length) msg.push('⚠ 這次盤點一台都沒有拍到！');
  msg.push(p.gone.length ? `以下 ${p.gone.length} 台會被記成「已出場」：\n${p.gone.slice(0, 30).join('、')}${p.gone.length > 30 ? '…' : ''}` : '沒有車會被記成出場。');
  if (p.similar.length) msg.push(`⚠ 可能是 AI 讀錯車牌（同一台車），請先取消，修正車牌再完成：\n${p.similar.map(([a, b]) => `${a} ↔ 盤點讀成 ${b}`).join('\n')}`);
  if (n('none')) msg.push(`⚠ 有 ${n('none')} 張照片沒讀到車牌，那些車如果還在場內，請先重拍。`);
  msg.push(p.gone.length ? '車還在場內請按「取消」，補拍後再完成。' : '確定盤點完成？');
  if (!confirm(msg.join('\n\n'))) return;
  if (p.gone.length && !p.audited && !confirm(`再確認一次：場內 ${p.gone.length} 台車真的全部都離開了？`)) return;
  await gapAction('finish');
}

async function gapAction(action) {
  try {
    const r = await api(`/api/gap/${action}`, { method: 'POST', body: JSON.stringify({ confirm: true }) });
    if (action === 'return') { auditCount = 0; auditIds = new Set(); }
    if (action === 'finish') {
      gapResult = r;
      gap = null;
    } else {
      gap = r.gap;
    }
    renderGap();
  } catch (err) {
    alert(err.message);
  }
}

$('#auditPick').addEventListener('change', (e) => { handleFiles(e.target.files, false, 'in', gap?.id); e.target.value = ''; });

async function loadGap() {
  try {
    gap = (await api('/api/gap')).gap;
    if (gap?.end_at) {
      // 重新整理後，算回這次盤點已拍幾台
      const { events } = await api(`/api/events?gap=${gap.id}`);
      auditCount = events.length;
      auditIds = new Set(events.map((e) => e.id));
    }
  } catch {}
  renderGap();
}
setInterval(() => { if (gap && !gap.end_at) renderGap(); }, 60000);

// ---------- 機車進場台數（只有地下場） ----------
const hasMoto = () => !!LOTS.find((l) => l.id === lot)?.moto;
let motoLast = null;
let motoBusy = 0;
let motoChain = Promise.resolve();
const motoToday = () => { const d = localDate(new Date()); return `from=${encodeURIComponent(dayStartIso(d))}&to=${encodeURIComponent(dayEndIso(d))}`; };
function showMoto(r) {
  motoLast = r.last;
  // 連按時先顯示還沒送到的台數，全部送完再以伺服器的數字為準
  if (!motoBusy) $('#motoN').textContent = r.count;
  $('#motoUndo').disabled = !motoLast || motoBusy > 0;
  $('#motoHint').textContent = motoLast ? `上一筆：${fmtTime(motoLast.taken_at).slice(6)}，${motoLast.n} 台` : '進場一台按一下，不用拍照，出場不用記。';
}
async function loadMoto() {
  $('#motoCard').hidden = !hasMoto();
  $$('.moto-only').forEach((el) => { el.hidden = !hasMoto(); });
  if (!hasMoto() || motoBusy) return;
  const my = lot;
  try { const r = await api(`/api/moto?${motoToday()}`); if (my === lot) showMoto(r); } catch (err) { $('#motoHint').textContent = err.message; }
}
// 一筆一筆照順序送，連按也不會漏
function motoSend(n) {
  const my = lot;
  motoBusy++;
  $('#motoUndo').disabled = true;
  $('#motoN').textContent = (Number($('#motoN').textContent) || 0) + n;
  motoChain = motoChain.then(async () => {
    let r;
    try { r = await api(`/api/moto?${motoToday()}`, { lot: my, method: 'POST', body: JSON.stringify({ n }) }); }
    catch (err) { alert(`機車 ${n} 台沒有確認記錄成功（${err.message}），請看重新讀取後的台數，少了再補按。`); }
    motoBusy--;
    if (my !== lot) return;
    if (r) showMoto(r); else await loadMoto();
  });
}
$('#motoAdd').addEventListener('click', () => motoSend(1));
$('#motoMany').addEventListener('click', () => {
  const v = prompt('要加幾台機車？');
  if (v == null || !v.trim()) return;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 500) return alert('請輸入 1～500 的整數');
  motoSend(n);
});
$('#motoUndo').addEventListener('click', async () => {
  if (!motoLast || motoBusy || !confirm(`取消 ${fmtTime(motoLast.taken_at).slice(6)} 的 ${motoLast.n} 台機車？`)) return;
  try { showMoto(await api(`/api/moto/undo?${motoToday()}`, { method: 'POST', body: JSON.stringify({ id: motoLast.id }) })); }
  catch (err) { alert(err.message); loadMoto(); }
});
setInterval(() => { if (lot && !document.hidden && !$('#tab-upload').hidden) loadMoto(); }, 60000); // 別支手機加的也會更新

// ---------- 合計（臨停收費） ----------
// 後台密碼（合計、月租名單、場站月租紀錄共用）：存在這個分頁的 sessionStorage，
// 在後台各頁之間切換不用重打；關掉分頁或按「登出後台」就要重新輸入
const sess = {
  get() { try { return sessionStorage.getItem('feePw') || ''; } catch { return ''; } },
  set(v) { try { if (v) sessionStorage.setItem('feePw', v); else sessionStorage.removeItem('feePw'); } catch {} },
};
let feePw = sess.get();
function lockAdmin() { feePw = ''; sess.set(''); showTab('upload'); }
function askFeePw(error = '') {
  const dlg = $('#feeDlg');
  $('#feePw').value = '';
  $('#feeErr').textContent = error;
  dlg.showModal();
  setTimeout(() => $('#feePw').focus(), 50);
  return new Promise((resolve) => {
    const done = (ok) => {
      $('#feeForm').onsubmit = null;
      $('#feeCancel').onclick = null;
      dlg.oncancel = null;
      dlg.close();
      resolve(ok);
    };
    $('#feeForm').onsubmit = async (ev) => {
      ev.preventDefault();
      const pw = $('#feePw').value.trim();
      if (!pw) return;
      try {
        await fetchFees(pw);
        feePw = pw;
        sess.set(pw);
        done(true);
      } catch (e) {
        $('#feeErr').textContent = e.message;
        $('#feePw').select();
      }
    };
    $('#feeCancel').onclick = () => done(false);
    dlg.oncancel = () => done(false);
  });
}

function feeParams() {
  const p = new URLSearchParams();
  const f = $('#feeFrom').value, t = $('#feeTo').value;
  if (f) p.set('from', dayStartIso(f));
  if (t) p.set('to', dayEndIso(t));
  p.set('rate', $('#feeRate').value || '15');
  p.set('free', $('#feeFree').value || '15');
  if (holidayDefault() != null) {
    p.set('hrate', $('#feeHoliday').value || String(holidayDefault()));
  }
  p.set('hdays', holidays().join(','));
  for (const [k, id] of [['capw', 'capWeekday'], ['caph', 'capHoliday']]) if ($('#' + id).value) p.set(k, $('#' + id).value);
  p.set('tzo', String(-new Date().getTimezoneOffset()));
  return p;
}
async function fetchFees(pw) {
  return api(`/api/fees?${feeParams()}`, { headers: { 'X-Fee-Password': pw } });
}

// 匯出 Excel：目前選的日期範圍內的原始進出資料
$('#feeXlsx').addEventListener('click', async () => {
  const btn = $('#feeXlsx');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = '產生中…';
  try {
    const res = await fetch(withLot(`/api/report.xlsx?${feeParams()}`), { headers: { 'X-App-Password': password, 'X-Fee-Password': feePw } });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `錯誤 ${res.status}`);
    const blob = await res.blob();
    const f = $('#feeFrom').value, t = $('#feeTo').value;
    const name = `${lotName(lot)}_停車紀錄${f ? `_${f}` : ''}${t && t !== f ? `_${t}` : ''}.xlsx`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch (e) {
    alert(`匯出失敗：${e.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
});

const money = (n) => `$${Number(n).toLocaleString('zh-TW')}`;
let feeLoading = 0;
// 有照片的時間可以點開看
// 查車費：複製車號並打開繳費頁，到那邊貼上就能查
function payLink(plate) {
  const url = LOTS.find((l) => l.id === lot)?.payUrl;
  return url ? `<a class="paylink" href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-pay="${esc(plate)}">查車費</a>` : '';
}
let payTimer;
document.addEventListener('click', (ev) => {
  const a = ev.target.closest('[data-pay]');
  if (!a) return;
  const say = (text) => { a.textContent = text; clearTimeout(payTimer); payTimer = setTimeout(() => { $$('[data-pay]').forEach((x) => { x.textContent = '查車費'; }); }, 4000); };
  if (!navigator.clipboard) return say('請自己輸入車號');
  navigator.clipboard.writeText(a.dataset.pay).then(() => say('已複製車號'), () => say('請自己輸入車號'));
});
const timeLink = (iso, photo) => (photo ? `<a href="#" data-photo="${esc(photo)}">${esc(fmtTime(iso))}</a>` : esc(fmtTime(iso)));
async function loadFees() {
  updateDateLabels();
  if (!feePw) return;
  const my = ++feeLoading;
  let r;
  try {
    r = await fetchFees(feePw);
  } catch (e) {
    if (/後台密碼|合計密碼/.test(e.message)) { feePw = ''; sess.set(''); if (await askFeePw(e.message)) return loadFees(); return showTab('upload'); }
    $('#fNote').textContent = e.message;
    return;
  }
  if (my !== feeLoading) return;
  loadParkboss();
  $('#fExited').textContent = money(r.exited.amount);
  $('#fInside').textContent = money(r.inside.amount);
  const motoFee = Number($('#motoFee').value) || 0;
  const motoIncome = (r.moto || 0) * motoFee;
  $('#fTotal').textContent = money(r.total + motoIncome);
  $('#fMotoN').textContent = r.moto ?? '';
  $('#fMoto').textContent = motoFee ? `${money(motoIncome)}（每台 ${money(motoFee)}，已含在合計）` : '未填單價，沒有算進合計';
  $('#fAvgFee').textContent = r.exited.count ? money(r.exited.avgFee) : '–';
  $('#fAvgDur').textContent = r.exited.count ? `${(r.exited.avgMin / 60).toFixed(1)} 小時` : '–';
  if (r.byDay) { $('#fWeekday').textContent = money(r.byDay.weekday); $('#fHoliday').textContent = money(r.byDay.holiday); }
  const est = r.estimated.count ? `（不含盤點 ${r.estimated.count} 台）` : '';
  // 盤點推估的車：出場（或進場）時間不確定，不算進上面的收費，另外列出可能的範圍
  $('#fEst').hidden = !r.estimated.count;
  $('#fEst').innerHTML = `盤點推估 <b>${r.estimated.count} 台</b>：<b>${money(r.estimated.min)} ～ ${money(r.estimated.max)}</b><div class="small">員工離開超過 30 分鐘期間進出的車，確切時間不知道，沒有算進上面的收費與合計。</div>`;
  $('#fAvgFeeSub').textContent = `已出場臨停車${est}`;
  $('#fAvgDurSub').textContent = r.exited.count ? `約 ${fmtDur(r.exited.avgMin)}${est}` : '';
  const nowTxt = fmtTime(r.now).slice(6, 11);
  const note = [`已出場 ${r.exited.count} 台（其中 ${r.exited.free} 台免費）`, `在場 ${r.inside.count} 台算到 ${nowTxt}`];
  if (r.monthly) note.push(`月租 ${r.monthly} 台不收費`);
  if (r.missingEntry || r.missingExit) note.push(`缺進場 ${r.missingEntry} 台、缺出場 ${r.missingExit} 台算不出金額`);
  $('#fNote').textContent = note.join('；');

  renderUsage(r);

  const max = Math.max(1, ...r.dist.map((d) => d.count));
  $('#fDist').innerHTML = r.dist.length
    ? r.dist.map((d) => `<div class="r"><span>${d.fee ? money(d.fee) : '免費'}</span><div class="bar" style="width:${(d.count / max) * 100}%"></div><span class="n">${d.count} 台</span></div>`).join('')
    : '<span class="small">沒有已出場的臨停車</span>';
  $('#fBody').innerHTML = r.rows.map((x) => `<tr>
    <td><span class="plate">${esc(x.plate)}</span><div>${payLink(x.plate)}</div></td>
    <td>${timeLink(x.entry_time, x.entry_photo)}${x.entry_altob ? '<div class="small">繳費網站的進場時間</div>' : ''}</td>
    <td>${x.exit_time ? (x.rule ? `${esc(fmtTime(x.exit_time))}<div class="small">盤點時不見，員工 ${esc(fmtTime(x.leave_at))} 離開，記 1 小時後</div>` : timeLink(x.exit_time, x.exit_photo)) : `<span class="tag in">在場內</span><div><button type="button" class="btn sm out-soft exitbtn" data-exit="${esc(x.plate)}" data-entry="${esc(x.entry_time)}">出場</button></div>`}</td>
    <td>${x.estimated ? fmtDurRange(x.minMin, x.maxMin) : fmtDur(x.minutes)}</td>
    <td class="money">${x.estimated ? `<span class="tag est">盤點</span><div class="small">${money(x.feeMin)}～${money(x.feeMax)}</div>` : x.fee ? `${money(x.fee)}${x.holidayFee ? `<div class="small">${x.holidayFee === x.fee ? '假日' : `含假日 ${money(x.holidayFee)}`}</div>` : ''}${x.overnight ? '<div class="small">過夜，隔天起收上限</div>' : x.capped ? '<div class="small">已達上限</div>' : ''}` : '免費'}</td>
  </tr>`).join('') || '<tr><td colspan="5" class="small">沒有資料</td></tr>';
}

// ---------- parkboss 剩餘車位紀錄（有設定的場地才有） ----------
let pbData = null, pbLoading = 0;
async function loadParkboss() {
  const has = !!LOTS.find((l) => l.id === lot)?.parkboss;
  $$('.parkboss-only').forEach((el) => { el.hidden = !has; });
  if (!has || !feePw) return;
  const my = ++pbLoading;
  let r;
  try {
    r = await api(`/api/parkboss?${feeParams()}`, { headers: { 'X-Fee-Password': feePw } });
  } catch (e) {
    $('#pbNote').textContent = `parkboss 紀錄讀取失敗：${e.message}`;
    return;
  }
  if (my !== pbLoading || !r.enabled) return;
  pbData = r;
  const n = (x) => Number(x).toLocaleString('zh-TW');
  $('#pbIn').textContent = r.count ? `${n(r.in)} 台` : '–';
  $('#pbOut').textContent = r.count ? `${n(r.out)} 台` : '–';
  const lastRow = r.rows.at(-1);
  $('#pbNow').textContent = lastRow ? `${lastRow.car} 格` : '–';
  $('#pbNowSub').textContent = lastRow ? `共 ${r.total} 格，在場 ${lastRow.inside} 台（${fmtTime(lastRow.t)}）` : '';
  $('#pbDays').innerHTML = r.days.map((d) => `<tr><td>${esc(d.date.slice(5))}</td><td>${n(d.in)}</td><td>${n(d.out)}</td><td>${d.maxInside ?? '–'}</td><td>${d.minInside ?? '–'}</td><td class="small">${d.n}</td></tr>`).join('') || '<tr><td colspan="6" class="small">這段期間還沒有紀錄</td></tr>';
  $('#pbHours').innerHTML = r.hours.map((x) => `<tr><td>${esc(x.date.slice(5))} ${String(x.hour).padStart(2, '0')} 點</td><td>${x.in}</td><td>${x.out}</td><td>${x.minCar}～${x.maxCar}</td><td>${x.minInside ?? '–'}～${x.maxInside ?? '–'}</td></tr>`).join('');
  $('#pbCount').textContent = n(r.count);
  $('#pbRows').innerHTML = '';
  if ($('#pbRowBox').open) renderPbRows();
  $('#pbNote').innerHTML = `資料來源 <a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">parkboss</a>，約每 3 分鐘一筆，由辦公室電腦每 3 分鐘存一次（parkboss 不讓網站主機抓）。parkboss 的完整紀錄大約晚 2 天才出來${r.last ? `（目前到 ${esc(fmtTime(r.last))}）` : ''}，之後的時段先用每 3 分鐘抓的即時數字，完整紀錄出來後自動換掉。車流量是用剩餘車位的變化換算：剩餘少 1 格＝進場 1 台，多 1 格＝出場 1 台；同一個 3 分鐘內有進有出會互相抵掉，所以實際車流量會比這個多一些。`;
}
function renderPbRows() {
  if (!pbData || $('#pbRows').children.length) return;
  $('#pbRows').innerHTML = [...pbData.rows].reverse().map((x) => `<tr><td>${esc(fmtTime(x.t))}</td><td>${x.car}</td><td>${x.inside ?? '–'}</td><td>${x.in || ''}</td><td>${x.out || ''}</td></tr>`).join('');
}
$('#pbRowBox').addEventListener('toggle', () => { if ($('#pbRowBox').open) renderPbRows(); });

// 統計與合計共用手動出場；綁定當下場地與進場紀錄，避免重複補登。
let exitFor = null, exitLast = null;
function openExit(ev) {
  const b = ev.target.closest('[data-exit]');
  if (!b) return;
  exitFor = { plate: b.dataset.exit, entryTime: b.dataset.entry, lot };
  $('#exitPlate').textContent = exitFor.plate;
  $('#exitLot').textContent = lotName(lot);
  $('#exitNote').value = '';
  $('#exitErr').textContent = '';
  const n = new Date();
  $('#exitTime').value = exitFor.time = `${localDate(n)}T${pad(n.getHours())}:${pad(n.getMinutes())}`;
  $('#exitOk').disabled = false;
  $('#exitDlg').showModal();
}
$('#fBody').addEventListener('click', openExit);
$('#sessIn').addEventListener('click', openExit);
function refreshExitViews() {
  loadStats();
  if (!$('#tab-fees').hidden) loadFees();
}
$('#exitCancel').addEventListener('click', () => $('#exitDlg').close());
$('#exitForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if ($('#exitOk').disabled) return;
  const f = exitFor;
  const v = $('#exitTime').value;
  $('#exitOk').disabled = true;
  $('#exitErr').textContent = '';
  try {
    const r = await api('/api/exit', { lot: f.lot, method: 'POST', body: JSON.stringify({ plate: f.plate, entryTime: f.entryTime, takenAt: v && v !== f.time ? new Date(v).toISOString() : undefined, note: $('#exitNote').value.trim() }) });
    exitLast = { id: r.id, lot: f.lot };
    $('#exitDoneText').textContent = `✅ ${f.plate} 已記出場 ${fmtTime(r.takenAt)}`;
    $('#exitDone').hidden = false;
    $('#exitDlg').close();
    refreshExitViews();
  } catch (e) {
    $('#exitErr').textContent = e.message;
    if (e.status === 409) refreshExitViews();
  }
  $('#exitOk').disabled = false;
});
$('#exitUndo').addEventListener('click', async () => {
  if (!exitLast) return;
  const x = exitLast;
  exitLast = null;
  try { await api(`/api/events/${x.id}`, { lot: x.lot, method: 'DELETE' }); $('#exitDone').hidden = true; refreshExitViews(); }
  catch (e) { exitLast = x; alert(e.message); }
});

// 一天可以賺多少 + 使用率 + 每天明細
function renderUsage(r) {
  const cap = Number($('#feeCap').value) || 0;
  const pct = (n) => (cap ? `${Math.round((n / cap) * 100)}%` : '');
  const days = r.days.filter((d) => d.entries > 0);
  const motoFee = r.moto == null ? 0 : Number($('#motoFee').value) || 0;
  const full = days.filter((d) => !d.today);
  const today = days.find((d) => d.today);

  // 平均每天：有完整的日子就用完整日平均；只有今天就用今天（含在場應收）
  let perDay = 0;
  if (full.length) {
    perDay = full.reduce((a, d) => a + d.revenue, 0) / full.length;
    $('#eDayLabel').textContent = `平均每天（${full.length} 天）`;
    $('#eNote').textContent = today ? `今天還沒結束，不算進平均；今天目前已收 ${money(today.revenue)}、在場應收 ${money(today.pending)}。` : '';
  } else if (today) {
    perDay = today.revenue + today.pending;
    $('#eDayLabel').textContent = '今天（還沒結束）';
    $('#eNote').textContent = `只有今天的資料：已收 ${money(today.revenue)} ＋ 在場車輛算到現在 ${money(today.pending)}。之後車還會繼續進出，打烊後的數字才準；累積幾天後這裡會改成平均。`;
  } else {
    $('#eDayLabel').textContent = '平均每天';
    $('#eNote').textContent = '這段期間沒有資料';
  }
  // 月租：格數 × 月租費，每天 = 每月 / 30
  const mCap = Number($('#mCap').value) || 0;
  const mFee = Number($('#mFee').value) || 0;
  const mMonth = mCap * mFee;
  $('#eTempDay').textContent = money(Math.round(perDay));
  $('#eTempMonth').textContent = money(Math.round(perDay * 30));
  $('#eMLabel').textContent = `月租 ${mCap} 格`;
  $('#eMDay').textContent = mFee ? money(Math.round(mMonth / 30)) : '未填';
  $('#eMMonth').textContent = mFee ? money(mMonth) : '未填';
  // 機車：跟臨停用同樣的日子平均
  const motoDays = full.length ? full : today ? [today] : r.days.filter((d) => d.moto);
  const motoDay = motoDays.length ? (motoDays.reduce((a, d) => a + d.moto, 0) / motoDays.length) * motoFee : 0;
  $('#eMotoDay').textContent = motoFee ? money(Math.round(motoDay)) : '未填';
  $('#eMotoMonth').textContent = motoFee ? money(Math.round(motoDay * 30)) : '未填';
  $('#eDay').textContent = money(Math.round(perDay + motoDay + mMonth / 30));
  $('#eMonth').textContent = money(Math.round((perDay + motoDay) * 30 + mMonth));
  if (!mFee) $('#eNote').textContent = `${$('#eNote').textContent} 月租費還沒填，上面只算臨停。`.trim();

  // 使用率
  const top = days.reduce((a, d) => (!a || d.peak > a.peak ? d : a), null);
  $('#uPeak').textContent = top ? `${top.peak} 台` : '–';
  $('#uPeakSub').textContent = top ? [pct(top.peak) && `使用率 ${pct(top.peak)}`, top.peakAt && `${days.length > 1 ? top.date.slice(5) + ' ' : ''}${fmtTime(top.peakAt).slice(6, 11)}`].filter(Boolean).join('・') : '';
  const avg = days.length ? days.reduce((a, d) => a + d.avgInside, 0) / days.length : 0;
  $('#uAvg').textContent = days.length ? `${avg.toFixed(1)} 台` : '–';
  const hrs = today && !full.length ? `${pad(today.openFrom)}～${pad(today.openTo)} 時` : '有車的時段';
  $('#uAvgSub').textContent = [pct(avg) && `使用率 ${pct(avg)}`, hrs].filter(Boolean).join('・');
  const entriesPerDay = days.length ? days.reduce((a, d) => a + d.entries, 0) / days.length : 0;
  $('#uTurn').textContent = cap ? `${(entriesPerDay / cap).toFixed(1)} 次` : '–';
  $('#uTurnSub').textContent = cap ? `每格每天換 ${(entriesPerDay / cap).toFixed(1)} 台車` : '填車位數才算得出來';

  // 每小時平均在場（多天就取平均）
  const hourly = Array(24).fill(0);
  for (const d of days) d.hourly.forEach((v, i) => (hourly[i] += v / days.length));
  const scale = Math.max(1, cap, ...hourly);
  $('#uChart').innerHTML = hourly.map((v, h) => `<div class="h" data-h="${h}" title="${h}:00 平均 ${v.toFixed(1)} 台"><div class="b occ" style="height:${(v / scale) * 100}%"></div></div>`).join('')
    + (cap ? `<div class="capline" style="bottom:${(cap / scale) * 100}%"></div>` : '');
  $('#uLegend').innerHTML = `<span class="sw" style="background:var(--accent)"></span>平均在場台數${cap ? `　<span style="color:var(--err)">- - 滿車 ${cap} 格</span>` : ''}`;

  // 每天明細
  $('#dBody').innerHTML = r.days.filter((d) => d.entries > 0 || d.moto).reverse().map((d) => `<tr>
    <td>${d.date.slice(5).replace('-', '/')}${d.today ? ' <span class="tag in">今天</span>' : ''}${d.holiday ? ' <span class="tag warn">假日</span>' : ''}</td>
    <td>${d.tempEntries}</td>
    <td>${d.monthlyEntries}</td>
    ${r.moto == null ? '' : `<td>${d.moto}${motoFee && d.moto ? `<div class="small">${money(d.moto * motoFee)}</div>` : ''}</td>`}
    <td class="money">${money(d.revenue)}${d.today && d.pending ? `<div class="small">＋在場 ${money(d.pending)}</div>` : ''}${d.estCars ? `<div class="small">盤點 ${d.estCars} 台 ${money(d.estMin)}～${money(d.estMax)} 未計</div>` : ''}</td>
    <td>${d.peak} 台${cap ? ` <span class="small">${pct(d.peak)}</span>` : ''}</td>
    <td>${d.avgInside} 台${cap ? ` <span class="small">${pct(d.avgInside)}</span>` : ''}</td>
  </tr>`).join('') || '<tr><td colspan="7" class="small">沒有資料</td></tr>';
}

function setFeeRange(kind) {
  const today = new Date();
  const d = (n) => { const x = new Date(today); x.setDate(x.getDate() + n); return localDate(x); };
  if (kind === 'today') { $('#feeFrom').value = d(0); $('#feeTo').value = d(0); }
  if (kind === 'yesterday') { $('#feeFrom').value = d(-1); $('#feeTo').value = d(-1); }
  if (kind === '7d') { $('#feeFrom').value = d(-6); $('#feeTo').value = d(0); }
  if (kind === 'month') { $('#feeFrom').value = localDate(new Date(today.getFullYear(), today.getMonth(), 1)); $('#feeTo').value = d(0); }
  loadFees();
}
$$('[data-frange]').forEach((b) => b.addEventListener('click', () => setFeeRange(b.dataset.frange)));
['#feeFrom', '#feeTo'].forEach((s) => $(s).addEventListener('change', loadFees));
// 費率、上限、假日、車位數、月租費：每個場地一份，存在伺服器、所有裝置共用。
// 伺服器還沒有設定時，先用這台裝置以前存的值；有人改任何一格就整份存上伺服器。
const feeKey = (k) => `${k}@${lot}`;
let shared = null; // 伺服器上這個場地的設定
const sget = (k, d) => (shared && shared[k] != null ? shared[k] : store.get(feeKey(k), d));
let saveTimer;
function sset(k, v) {
  store.set(feeKey(k), v);
  shared = { ...collectSettings(), [k]: v };
  const forLot = lot, body = shared;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    if (forLot !== lot) return;
    try {
      await api('/api/settings', { method: 'PUT', headers: { 'X-Fee-Password': feePw, 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: body }) });
      $('#fSaved').textContent = '✓ 設定已存，所有裝置共用';
    } catch (e) {
      $('#fSaved').textContent = '⚠️ 設定沒存到伺服器：' + e.message;
    }
  }, 600);
}
const SET_IDS = ['feeRate', 'feeFree', 'feeHoliday', 'capWeekday', 'capHoliday', 'feeCap', 'mCap', 'mFee', 'motoFee'];
function collectSettings() {
  const o = { holidays: holidays().join(',') };
  for (const k of SET_IDS) o[k] = $('#' + k).value;
  if (holidayDefault() == null) delete o.feeHoliday;
  return o;
}
// 假日費率：只有設了 holidayRate 的場地才有
const holidayDefault = () => LOTS.find((l) => l.id === lot)?.holidayRate ?? null;
const holidays = () => String(sget('holidays', '')).split(',').filter(Boolean);
function renderHolidays() {
  const on = holidayDefault() != null;
  $$('.holiday-only').forEach((el) => { el.hidden = !on; });
  $('#feeRateLabel').textContent = on ? '平日每半小時' : '每半小時';
  $('#feePerHour').textContent = `（每小時：平日 ${money(($('#feeRate').value || 15) * 2)}、假日 ${money(($('#feeHoliday').value || holidayDefault()) * 2)}）`;
  renderFeeSum();
  $('#holList').innerHTML = holidays().map((d) => `<button type="button" class="btn sm" data-hol="${esc(d)}" aria-label="刪除 ${esc(d)}">${esc(d.slice(5).replace('-', '/'))} ✕</button>`).join(' ');
}
// 費率收合時，標題列顯示目前的費率
function renderFeeSum() {
  const v = (id) => $('#' + id).value;
  const on = holidayDefault() != null;
  const parts = [`${on ? '平日' : ''}每半小時 ${v('feeRate') || 15} 元`];
  if (on) parts.push(`假日 ${v('feeHoliday') || holidayDefault()} 元`);
  parts.push(`前 ${v('feeFree') || 15} 分免費`);
  if (v('capWeekday') || v('capHoliday')) parts.push(`上限 平日 ${v('capWeekday') || '不限'}／假日 ${v('capHoliday') || '不限'}`);
  if (v('mCap')) parts.push(`月租 ${v('mCap')} 格`);
  $('#feeSum').textContent = parts.join('、');
}
$('#holBtn').addEventListener('click', () => {
  const d = $('#holAdd').value;
  $('#holAdd').value = '';
  if (!/^20\d\d-\d\d-\d\d$/.test(d)) return;
  sset('holidays', [...new Set([...holidays(), d])].sort().join(','));
  renderHolidays();
  loadFees();
});
$('#holList').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-hol]');
  if (!b) return;
  sset('holidays', holidays().filter((d) => d !== b.dataset.hol).join(','));
  renderHolidays();
  loadFees();
});
function fillFeeSettings() {
  $('#feeHoliday').value = sget('feeHoliday', String(holidayDefault() ?? ''));
  $('#feeRate').value = sget('feeRate', '15');
  $('#feeFree').value = sget('feeFree', '15');
  ['feeCap', 'mCap', 'mFee', 'motoFee', 'capWeekday', 'capHoliday'].forEach((k) => { $('#' + k).value = sget(k, ''); });
  renderHolidays();
}
async function loadFeeSettings() {
  shared = null;
  $('#fSaved').textContent = '';
  fillFeeSettings();
  const forLot = lot;
  try {
    const d = await api('/api/settings');
    if (forLot !== lot) return;
    shared = d.settings;
    $('#fSaved').textContent = shared ? '設定是所有裝置共用的' : '這個場地還沒有共用設定：改任何一格就會存成共用';
    // 設定好了就預設收起來；還沒設定的場地打開讓人填
    $('#feeSet').open = !shared;
  } catch { return; }
  fillFeeSettings();
  if (!$('#tab-fees').hidden) loadFees();
}
['#feeCap', '#mCap', '#mFee', '#motoFee', '#capWeekday', '#capHoliday'].forEach((s) => $(s).addEventListener('input', () => {
  sset(s.slice(1), $(s).value);
  renderFeeSum();
  clearTimeout(feeTimer);
  feeTimer = setTimeout(loadFees, 400);
}));
let feeTimer;
['#feeRate', '#feeFree', '#feeHoliday'].forEach((s) => $(s).addEventListener('input', () => {
  sset(s.slice(1), $(s).value);
  renderHolidays();
  clearTimeout(feeTimer);
  feeTimer = setTimeout(loadFees, 400);
}));
$('#feeLock').addEventListener('click', lockAdmin);
$('#adminLock').addEventListener('click', lockAdmin);

// ---------- 繳費機（有 pay 的場地）：櫃檯查車 → 算到現在的費用 → 收現金 → 記出場 ----------
const hasPay = () => !!LOTS.find((l) => l.id === lot)?.pay;
let payData = null; // 伺服器回來的場內車、今日收款
let paySel = null; // 選到的車 { plate, entry_time }
let payTick = null;
let payBusy = false;
function payToday() {
  const d = localDate(new Date());
  return new URLSearchParams({ from: dayStartIso(d), to: dayEndIso(d), tzo: String(-new Date().getTimezoneOffset()) });
}
async function loadPay() {
  clearInterval(payTick);
  if (!hasPay() || $('#tab-pay').hidden) return;
  // 停在繳費機頁時每 30 秒重算一次，金額跟著時間走
  payTick = setInterval(() => { if (!$('#tab-pay').hidden && !payBusy) refreshPay(); else if ($('#tab-pay').hidden) clearInterval(payTick); }, 30e3);
  await refreshPay();
}
async function refreshPay() {
  const my = lot;
  try {
    const r = await api(`/api/pay?${payToday()}`);
    if (my !== lot) return;
    payData = r;
    $('#payErr').textContent = '';
    renderPay();
  } catch (e) { $('#payErr').textContent = e.message; }
}
const selCar = () => paySel && payData?.cars.find((c) => c.plate === paySel.plate && c.entry_time === paySel.entry_time);
function renderPay() {
  if (!payData) return;
  const r = payData.rates;
  $('#payRates').textContent = `每半小時 ${r.rate} 元${r.holidayRate != null ? `（假日 ${r.holidayRate} 元）` : ''}、前 ${r.freeMin} 分鐘免費`
    + (r.capWeekday || r.capHoliday ? `、每日上限 平日 ${r.capWeekday || '不限'}／假日 ${r.capHoliday || '不限'}` : '')
    + '。要改費率請到「後台管理 → 合計 → 費率設定」。';
  const q = $('#payQ').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const list = payData.cars.filter((c) => !q || c.plate.replace(/[^A-Z0-9]/g, '').includes(q));
  $('#payCount').textContent = payData.cars.length;
  $('#payList').innerHTML = list.map((c) => `<button type="button" class="pay-car${paySel && c.plate === paySel.plate && c.entry_time === paySel.entry_time ? ' sel' : ''}" data-plate="${esc(c.plate)}" data-entry="${esc(c.entry_time)}">
      <span class="pc-plate">${esc(c.plate)}</span>
      <span class="small">進場 ${esc(fmtTime(c.entry_time).slice(0, 11))}・${esc(fmtDur(c.minutes))}</span>
      <span class="pc-fee">${c.monthly ? '月租' : money(c.fee)}</span>
    </button>`).join('') || `<p class="small">${q ? `場內沒有「${esc(q)}」的車。車牌可能拍錯，可以只打幾個字找找看，或到「照片紀錄」改車牌。` : '目前場內沒有車。'}</p>`;
  renderPaySel();
  const ok = payData.payments.filter((p) => !p.voided);
  $('#payTotal').textContent = money(ok.reduce((s, p) => s + p.fee, 0));
  $('#payN').textContent = ok.length;
  $('#payHist').innerHTML = payData.payments.map((p) => `<tr class="${p.voided ? 'voided' : ''}">
      <td>${esc(fmtTime(p.exit_time).slice(6, 11))}</td>
      <td><b>${esc(p.plate)}</b>${p.monthly ? '<div class="small">月租</div>' : ''}</td>
      <td>${esc(fmtDur(p.minutes))}</td>
      <td>${money(p.fee)}${p.voided ? '<div class="small">已作廢</div>' : p.fee ? `<div class="small">收 ${money(p.cash)} 找 ${money(p.change_amt)}</div>` : ''}</td>
      <td>${p.voided ? '' : `<button type="button" class="btn sm link" data-void="${p.id}">作廢</button>`}</td>
    </tr>`).join('') || '<tr><td colspan="5" class="small">今天還沒有收款</td></tr>';
}
function renderPaySel() {
  const c = selCar();
  $('#paySel').hidden = !c;
  if (!c) { paySel = null; return; }
  $('#psPhoto').innerHTML = c.entry_photo ? `<img src="${esc(photoUrl(c.entry_photo))}" data-photo="${esc(c.entry_photo)}" alt="${esc(c.plate)} 的進場照片">` : '<div class="nophoto">沒有照片</div>';
  $('#psPlate').textContent = c.plate;
  $('#psEntry').textContent = fmtTime(c.entry_time);
  $('#psDur').textContent = fmtDur(c.minutes);
  $('#psFee').textContent = c.monthly ? '免費' : money(c.fee);
  $('#psNote').textContent = c.monthly ? `月租車（${c.monthly}），不用收錢` : c.fee === 0 ? '還在免費時間內' : c.capped ? '已到每日上限' : '';
  $('#psCashRow').hidden = c.fee === 0;
  $$('#psQuick [data-cash]').forEach((b) => { b.hidden = b.dataset.cash !== 'exact' && Number(b.dataset.cash) < c.fee; });
  updateChange();
}
function updateChange() {
  const c = selCar();
  if (!c) return;
  const cash = Number($('#psCash').value);
  const enough = c.fee === 0 || ($('#psCash').value !== '' && cash >= c.fee);
  $('#psChange').textContent = c.fee === 0 ? '' : $('#psCash').value === '' ? '請輸入收到的現金' : cash < c.fee ? `還差 ${money(c.fee - cash)}` : `找零 ${money(cash - c.fee)}`;
  $('#psChange').className = `ps-change${$('#psCash').value !== '' && cash < c.fee ? ' err' : ''}`;
  $('#psPay').disabled = !enough || payBusy;
  $('#psPay').textContent = c.fee === 0 ? '✅ 放行，記出場' : `✅ 收現金 ${money(c.fee)}，記出場`;
}
$('#payQ').addEventListener('input', () => {
  renderPay();
  // 只剩一台就直接選起來
  const btns = $$('#payList [data-plate]');
  if (btns.length === 1 && $('#payQ').value.length >= 3) btns[0].click();
});
$('#payList').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-plate]');
  if (!b) return;
  paySel = { plate: b.dataset.plate, entry_time: b.dataset.entry };
  $('#psCash').value = '';
  $('#payDone').hidden = true;
  renderPay();
  $('#paySel').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
$('#psCash').addEventListener('input', updateChange);
$('#psQuick').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-cash]');
  if (!b) return;
  const c = selCar();
  $('#psCash').value = b.dataset.cash === 'exact' ? c.fee : b.dataset.cash;
  updateChange();
});
$('#psCancel').addEventListener('click', () => { paySel = null; renderPay(); });
$('#psPay').addEventListener('click', async () => {
  const c = selCar();
  if (!c || payBusy) return;
  payBusy = true;
  updateChange();
  try {
    const cash = c.fee === 0 ? 0 : Number($('#psCash').value);
    const r = await api('/api/pay', { method: 'POST', body: JSON.stringify({ plate: c.plate, entryTime: c.entry_time, fee: c.fee, cash }) });
    const p = r.payment;
    $('#payDone').hidden = false;
    $('#payDone').innerHTML = `✅ <b>${esc(p.plate)}</b> 已出場　${p.fee ? `收 ${money(p.cash)}，<b class="big-change">找零 ${money(p.change_amt)}</b>` : '免費放行'}`;
    paySel = null;
    $('#payQ').value = '';
    $('#psCash').value = '';
    await refreshPay();
    $('#payQ').focus();
  } catch (e) {
    alert(e.message);
    await refreshPay();
  } finally {
    payBusy = false;
    updateChange();
  }
});
$('#payHist').addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-void]');
  if (!b) return;
  const p = payData.payments.find((x) => x.id === Number(b.dataset.void));
  if (!p || !confirm(`作廢 ${p.plate} 這筆 ${money(p.fee)} 的收款？\n作廢後這台車會回到「場內」，收款紀錄會留著標示「已作廢」。`)) return;
  try {
    await api('/api/pay/void', { method: 'POST', body: JSON.stringify({ id: p.id }) });
    $('#payDone').hidden = true;
    await refreshPay();
  } catch (e) { alert(e.message); }
});

// ---------- 啟動 ----------
function renderLots() {
  $('#lotTitle').textContent = lotName(lot) || '停車進出統計';
  $$('.pay-only').forEach((el) => { el.hidden = !hasPay(); });
  $('#lotMenu').innerHTML = LOTS.map((l) => `<button type="button" role="menuitemradio" data-lot="${esc(l.id)}" aria-checked="${l.id === lot}">${esc(l.name)}</button>`).join('');
  $$('#lotMenu button').forEach((b) => b.addEventListener('click', () => { closeMenu(); selectLot(b.dataset.lot); }));
}
let started = false;
function selectLot(id) {
  if (id === lot) return;
  if (mDirty && !confirm('月租名單有變更還沒儲存，切換場地會放棄修改，確定切換？')) return;
  lot = id;
  store.set('lot', id);
  renderLots();
  // 清掉上一個場地的畫面與狀態
  clearTimeout(qTimer); clearTimeout(eTimer); clearTimeout(feeTimer);
  feeLoading++;
  gap = null; gapResult = null; auditCount = 0;
  mRows = []; mDirty = false;
  $('#mStatus').textContent = '';
  renderMonthly();
  ['#sessIn', '#sessDone', '#sessBad', '#evList', '#chart', '#fBody', '#dBody', '#fDist', '#uChart', '#anomaly', '#fNote', '#eNote'].forEach((s) => { $(s).innerHTML = ''; });
  $('#fEst').hidden = true;
  $('#exitDone').hidden = true;
  payData = null; paySel = null; $('#payQ').value = ''; $('#payDone').hidden = true; $('#paySel').hidden = true; $('#payList').innerHTML = ''; $('#payHist').innerHTML = '';
  exitLast = null;
  if ($('#exitDlg').open) $('#exitDlg').close();
  $$('.kpi .v, .earn .big, .split .money').forEach((el) => { el.textContent = '–'; });
  loadFeeSettings();
  $('#gapBar').className = 'card gapbar';
  $('#gapBar').innerHTML = '<div class="small">讀取中…</div>';
  loadGap();
  suspects = [];
  $('#plateTodo').hidden = true;
  checkPlates();
  motoLast = null;
  $('#motoN').textContent = '–';
  $('#motoUndo').disabled = true;
  $('#kMotoCard').hidden = true;
  loadMoto();
  if (!started) {
    started = true;
    setFeeRange('today');
    setRange('today');
    // 從場站月租紀錄按「回後台」回來：直接回後台
    if (location.hash === '#admin') { history.replaceState(null, '', location.pathname); return showTab('admin'); }
    const t = store.get('tab', 'upload');
    return showTab(ADMIN_TABS.includes(t) ? 'upload' : t);
  }
  showTab($('.panel:not([hidden])').id.slice(4));
}
(async () => {
  let c;
  try { c = await request('/api/config'); } catch (e) { $('#gapBar').textContent = `連線失敗，請重新整理：${e.message}`; return; }
  $('#mockBadge').hidden = !c.mock;
  LOTS = c.lots;
  renderLots();
  const saved = store.get('lot', '');
  if (lotName(saved)) return selectLot(saved);
  // 第一次使用：先選場地才能拍照
  $('#lotChoices').innerHTML = LOTS.map((l) => `<button type="button" class="btn big primary" data-lot="${esc(l.id)}">${esc(l.name)}</button>`).join('');
  $$('#lotChoices button').forEach((b) => b.addEventListener('click', () => { selectLot(b.dataset.lot); $('#lotDlg').close(); }));
  $('#lotDlg').addEventListener('close', () => { if (!lot) $('#lotDlg').showModal(); });
  $('#lotDlg').showModal();
})();

// 篩選列固定在分頁列正下方：量分頁列的高度給 CSS 用
{
  const tabs = $('.tabs');
  const setH = () => document.documentElement.style.setProperty('--tabs-h', `${tabs.offsetHeight}px`);
  setH();
  if (window.ResizeObserver) new ResizeObserver(setH).observe(tabs);
}
