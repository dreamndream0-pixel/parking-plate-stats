// 繳費機（獨立網頁）：櫃檯查車 → 算到現在的費用 → 收現金找零 → 記出場。只要網站密碼。
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayStartIso = (ymd) => new Date(`${ymd}T00:00:00`).toISOString();
const dayEndIso = (ymd) => { const d = new Date(`${ymd}T00:00:00`); d.setDate(d.getDate() + 1); return d.toISOString(); };
const fmtTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const fmtDur = (min) => {
  if (min == null) return '—';
  if (min < 60) return `${min} 分`;
  const h = Math.floor(min / 60);
  return h >= 24 ? `${Math.floor(h / 24)} 天 ${h % 24} 時` : `${h} 時 ${min % 60} 分`;
};
const money = (n) => `$${Number(n).toLocaleString('zh-TW')}`;

// ---------- 網站密碼（和停車統計共用；同時多個請求被擋只問一次） ----------
let password = store.get('pw', '');
const photoUrl = (p) => `/photos/${p}${password ? `?k=${encodeURIComponent(password)}` : ''}`;
let loginAsk = null;
function askLogin(error = '') {
  if (loginAsk) return loginAsk;
  const dlg = $('#loginDlg');
  $('#loginPw').value = '';
  $('#loginErr').textContent = error;
  dlg.showModal();
  setTimeout(() => $('#loginPw').focus(), 50);
  loginAsk = new Promise((resolve) => {
    const done = () => { $('#loginForm').onsubmit = null; $('#loginCancel').onclick = null; dlg.oncancel = null; dlg.close(); loginAsk = null; resolve(); };
    $('#loginForm').onsubmit = (ev) => { ev.preventDefault(); const pw = $('#loginPw').value.trim(); if (!pw) return; password = pw; store.set('pw', pw); done(); };
    $('#loginCancel').onclick = done;
    dlg.oncancel = (ev) => { ev.preventDefault(); done(); };
  });
  return loginAsk;
}
async function request(path, opts = {}) {
  const sent = password;
  const res = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', 'X-App-Password': sent, ...(opts.headers || {}) } });
  if (res.status === 401) {
    if (password === sent) await askLogin(sent ? '網站密碼錯誤，請再輸入一次' : '');
    if (password && password !== sent) return request(path, opts);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `錯誤 ${res.status}`), { status: res.status });
  return data;
}

// ---------- 場地：網址 ?lot= 指定；沒指定就用有繳費機的場地 ----------
let LOTS = [];
let lot = '';
const api = (path, opts) => request(`${path}${path.includes('?') ? '&' : '?'}lot=${encodeURIComponent(lot)}`, opts);

// 時鐘
const tickClock = () => { const d = new Date(); $('#clock').textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
tickClock();
setInterval(tickClock, 1000);
// 櫃檯用（今天收款、作廢）平常藏起來：3 秒內連點右上角時鐘 5 下打開／關起來
let clockTaps = [];
$('#clock').addEventListener('click', () => {
  const now = Date.now();
  clockTaps = [...clockTaps.filter((t) => now - t < 3000), now];
  if (clockTaps.length < 5) return;
  clockTaps = [];
  const box = $('#staff');
  box.hidden = !box.hidden;
  box.open = !box.hidden;
  if (!box.hidden) box.scrollIntoView({ behavior: 'smooth' });
});

// ---------- 繳費 ----------
const MIN_DIGITS = 3; // 至少打幾個數字才列出車（不讓客人看到全部的車）
let payData = null; // 伺服器回來的場內車、今日收款
let paySel = null; // 選到的車 { plate, entry_time }
let payBusy = false;
let digits = '';
let resetTimer = null;
const onlyDigits = (s) => String(s).replace(/\D/g, '');
function payToday() {
  const d = localDate(new Date());
  return new URLSearchParams({ from: dayStartIso(d), to: dayEndIso(d), tzo: String(-new Date().getTimezoneOffset()) });
}
function loadPay() {
  // 每 30 秒重算一次，金額跟著時間走
  setInterval(() => { if (!payBusy) refreshPay(); }, 30e3);
  return refreshPay();
}
async function refreshPay() {
  try {
    payData = await api(`/api/pay?${payToday()}`);
    $('#payErr').textContent = '';
    renderPay();
  } catch (e) { $('#payErr').textContent = e.message; }
}
// 選到的車：按下車牌那一刻的費用快照（計時暫停），之後每 30 秒的重算不影響它
const selCar = () => paySel;
const HOLD_MIN = 10; // 選了車沒繳費，10 分鐘後自動取消（伺服器最多保留 15 分鐘）
let holdTimer = null;
// 共停多少時間：天、時、分都寫出來
const fmtDurFull = (min) => {
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  return [d && `${d} 天`, (d || h) && `${h} 小時`, `${m} 分`].filter(Boolean).join(' ');
};

// 數字鍵
// 打數字時不搜尋，按「確認」才送出（searched＝已送出的數字）
let searched = '';
let tooShort = false;
function setDigits(v) {
  digits = onlyDigits(v).slice(0, 8);
  $('#payQ').value = digits;
  searched = '';
  tooShort = false;
  clearSel();
  $('#payDone').hidden = true;
  renderPay();
}
async function submitDigits() {
  if (digits.length < MIN_DIGITS) { tooShort = true; renderPay(); return; }
  await refreshPay(); // 拿最新的場內車再找
  searched = digits;
  renderPay();
}
$('#keypad').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-k]');
  if (!b) return;
  const k = b.dataset.k;
  if (k === 'ok') return submitDigits();
  setDigits(k === 'back' ? digits.slice(0, -1) : k === 'clear' ? '' : digits + k);
});
$('#payQ').addEventListener('input', () => setDigits($('#payQ').value));
$('#payQ').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); submitDigits(); } });

function renderPay() {
  if (!payData) return;
  const r = payData.rates;
  $('#payRates').textContent = `收費：每半小時 ${r.rate} 元${r.holidayRate != null ? `（假日 ${r.holidayRate} 元）` : ''}，前 ${r.freeMin} 分鐘免費`
    + (r.capWeekday || r.capHoliday ? `，每日最高 平日 ${r.capWeekday || '不限'}／假日 ${r.capHoliday || '不限'} 元` : '') + '。';
  $('#payCount').textContent = payData.cars.length;
  const c = selCar();
  $('#payPick').hidden = !!c;
  if (!c) {
    if (!searched) {
      $('#payList').innerHTML = tooShort
        ? `<p class="pay-hint err">請至少輸入 ${MIN_DIGITS} 個數字再按確認</p>`
        : `<p class="pay-hint">${digits ? '輸入完請按「確認」' : '請輸入車牌上的數字，再按「確認」'}</p>`;
    } else {
      const list = payData.cars.filter((x) => onlyDigits(x.plate).includes(searched));
      $('#payList').innerHTML = list.length
        ? `<p class="pay-hint">請點選您的車（${list.length} 台）</p><div class="pay-grid">${list.map((x) => `<button type="button" class="pay-photo" data-plate="${esc(x.plate)}" data-entry="${esc(x.entry_time)}">
            ${x.entry_photo ? `<img src="${esc(photoUrl(x.entry_photo))}" alt="${esc(x.plate)} 的進場照片" loading="lazy">` : '<div class="nophoto">沒有照片</div>'}
            <span class="pc-plate">${esc(x.plate)}</span>
            <span class="small">進場 ${esc(fmtTime(x.entry_time).slice(0, 11))}</span>
          </button>`).join('')}</div>`
        : `<p class="pay-hint">找不到車牌有「${esc(searched)}」的車，請再確認數字，或洽櫃檯人員。</p>`;
    }
  }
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
  $('#psPhoto').innerHTML = c.entry_photo ? `<img src="${esc(photoUrl(c.entry_photo))}" alt="${esc(c.plate)} 的進場照片">` : '<div class="nophoto">沒有照片</div>';
  $('#psPlate').textContent = c.plate;
  $('#psAt').textContent = fmtTime(c.at);
  $('#psEntry').textContent = fmtTime(c.entry_time);
  $('#psDur').textContent = fmtDurFull(c.minutes);
  $('#psFee').textContent = c.monthly ? '免費' : money(c.fee);
  $('#psNote').textContent = c.monthly ? '月租車，不用付費' : c.fee === 0 ? '還在免費時間內' : c.capped ? '已到每日上限' : '';
  updatePayBtn();
}
function updatePayBtn() {
  const c = selCar();
  if (!c) return;
  $('#psPay').disabled = payBusy;
  $('#psPay').textContent = c.fee === 0 ? '✅ 放行出場' : `✅ 確認繳費 ${money(c.fee)}`;
}
function clearSel() {
  paySel = null;
  clearTimeout(holdTimer);
}
// 按下車牌：向伺服器拿這一刻的費用，計時就停在這一刻
$('#payList').addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-plate]');
  if (!b || payBusy) return;
  const plate = b.dataset.plate, entry = b.dataset.entry;
  b.disabled = true;
  try {
    payData = await api(`/api/pay?${payToday()}`);
    const c = payData.cars.find((x) => x.plate === plate && x.entry_time === entry);
    if (!c) { alert('這台車已經出場，請重新輸入'); renderPay(); return; }
    paySel = { ...c, at: payData.now };
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => { if (paySel && !payBusy) { clearSel(); renderPay(); } }, HOLD_MIN * 60e3);
    renderPay();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (e) { alert(e.message); } finally { b.disabled = false; }
});
$('#psCancel').addEventListener('click', () => { clearSel(); renderPay(); });
$('#psPay').addEventListener('click', async () => {
  const c = selCar();
  if (!c || payBusy) return;
  payBusy = true;
  updatePayBtn();
  try {
    const { payment: p } = await api('/api/pay', { method: 'POST', body: JSON.stringify({ plate: c.plate, entryTime: c.entry_time, fee: c.fee, at: c.at }) });
    clearSel();
    digits = '';
    searched = '';
    $('#payQ').value = '';
    $('#payDone').hidden = false;
    $('#payDone').innerHTML = `✅ <b>${esc(p.plate)}</b> 繳費完成 ${p.fee ? money(p.fee) : '（免費）'}，可以出場<div class="small">共停 ${esc(fmtDurFull(p.minutes))}・謝謝光臨，一路順風</div>`;
    await refreshPay();
    // 20 秒後清掉，換下一位客人
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => { $('#payDone').hidden = true; }, 20e3);
  } catch (e) {
    alert(e.message);
    clearSel();
    await refreshPay();
  } finally {
    payBusy = false;
    updatePayBtn();
  }
});
$('#payHist').addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-void]');
  if (!b) return;
  const p = payData.payments.find((x) => x.id === Number(b.dataset.void));
  if (!p || !confirm(`作廢 ${p.plate} 這筆 ${money(p.fee)} 的收款？\n作廢後這台車會回到「場內」，收款紀錄會留著標示「已作廢」。`)) return;
  try {
    await api('/api/pay/void', { method: 'POST', body: JSON.stringify({ id: p.id }) });
    await refreshPay();
  } catch (e) { alert(e.message); }
});

// ---------- 啟動 ----------
function startLot(id) {
  lot = id;
  store.set('payLot', id);
  const l = LOTS.find((x) => x.id === id);
  document.title = `繳費機｜${l.name}`;
  $('#payTitle').textContent = `💵 繳費機・${l.name}`;
  history.replaceState(null, '', `?lot=${encodeURIComponent(id)}`);
  $('#payLotCard').hidden = true;
  $('#payMain').hidden = false;
  loadPay();
}
(async () => {
  try { ({ lots: LOTS } = await request('/api/config')); } catch (e) { $('#payTitle').textContent = `連線失敗，請重新整理：${e.message}`; return; }
  const payLots = LOTS.filter((l) => l.pay);
  const want = new URLSearchParams(location.search).get('lot') || store.get('payLot', '');
  if (payLots.some((l) => l.id === want)) return startLot(want);
  if (payLots.length === 1) return startLot(payLots[0].id);
  $('#payLotCard').hidden = false;
  $('#payLots').innerHTML = payLots.map((l) => `<button type="button" class="btn" data-lot="${esc(l.id)}">${esc(l.name)}</button>`).join('') || '<p class="small">沒有設定繳費機的場地</p>';
  $$('#payLots [data-lot]').forEach((b) => b.addEventListener('click', () => startLot(b.dataset.lot)));
})();
