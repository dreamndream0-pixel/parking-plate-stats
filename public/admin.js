// 後台：停車場站與長期月租紀錄（後台密碼和合計、月租名單共用；網站密碼和停車統計共用同一個）
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ls = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
let password = ls.get('pw', '');
let feePw = '';
// 後台密碼存在這個分頁的 sessionStorage：從合計／月租名單過來不用再打一次
const sess = {
  get() { try { return sessionStorage.getItem('feePw') || ''; } catch { return ''; } },
  set(v) { try { if (v) sessionStorage.setItem('feePw', v); else sessionStorage.removeItem('feePw'); } catch {} },
};
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// ---------- 網站密碼（同時多個請求被擋只問一次） ----------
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
    $('#loginForm').onsubmit = (ev) => { ev.preventDefault(); const pw = $('#loginPw').value.trim(); if (!pw) return; password = pw; ls.set('pw', pw); done(); };
    $('#loginCancel').onclick = done;
    dlg.oncancel = (ev) => { ev.preventDefault(); done(); };
  });
  return loginAsk;
}

async function api(path, { method = 'GET', body, pw = feePw } = {}) {
  const sent = password;
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-App-Password': sent, 'X-Fee-Password': pw },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    if (password === sent) await askLogin(sent ? '網站密碼錯誤，請再輸入一次' : '');
    if (password && password !== sent) return api(path, { method, body, pw });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `錯誤 ${res.status}`), { status: res.status });
  return data;
}

// ---------- 進入後台 ----------
$('#lockForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const pw = $('#lockPw').value.trim();
  if (!pw) return;
  $('#lockErr').textContent = '';
  try {
    const { stations: list } = await api('/api/admin/stations', { pw });
    feePw = pw;
    sess.set(pw);
    stations = list;
    $('#lockCard').hidden = true;
    $('#main').hidden = false;
    renderStations();
    const want = Number(new URLSearchParams(location.search).get('station')) || Number(ls.get('adminStation', 0));
    if (stations.some((s) => s.id === want)) openStation(want);
  } catch (e) {
    if (e.status === 403) sess.set('');
    $('#lockErr').textContent = e.status === 403 && !$('#lockPw').value ? '' : e.message;
    $('#lockPw').select();
  }
});
// 已經在後台登入過（同一個分頁）就直接進去
if (sess.get()) { $('#lockPw').value = sess.get(); $('#lockForm').requestSubmit(); $('#lockPw').value = ''; }
else $('#lockPw').focus();

// ---------- 場站 ----------
let stations = [];
let current = null; // 目前打開的場站
let editingStation = null; // null＝新增
async function loadStations() {
  ({ stations } = await api('/api/admin/stations'));
  renderStations();
}
function renderStations() {
  $('#stationBody').innerHTML = stations.map((s) => `<tr class="${current?.id === s.id ? 'sel' : ''}">
    <td><b>${esc(s.name)}</b></td><td>${esc(s.area)}</td><td>${esc(s.operator)}</td>
    <td>${s.active} 台</td><td>${s.total} 筆</td>
    <td><button class="btn sm" type="button" data-open="${s.id}">打開</button></td></tr>`).join('')
    || '<tr><td colspan="6" class="small muted">還沒有場站，按「＋ 新增場站」</td></tr>';
}
$('#stationBody').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-open]');
  if (b) openStation(Number(b.dataset.open));
});
function showStationForm(s) {
  editingStation = s;
  const f = $('#stationForm');
  for (const k of ['name', 'area', 'operator', 'source_url', 'note']) f.elements[k].value = s ? s[k] || '' : '';
  $('#stationErr').textContent = '';
  f.hidden = false;
  f.elements.name.focus();
  f.scrollIntoView({ block: 'nearest' });
}
$('#addStationBtn').addEventListener('click', () => showStationForm(null));
$('#stationCancel').addEventListener('click', () => { $('#stationForm').hidden = true; });
$('#stationForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = ev.target;
  const body = Object.fromEntries(['name', 'area', 'operator', 'source_url', 'note'].map((k) => [k, f.elements[k].value.trim()]));
  try {
    if (editingStation) {
      await api(`/api/admin/stations/${editingStation.id}`, { method: 'PUT', body });
      await loadStations();
      openStation(editingStation.id);
    } else {
      const { station } = await api('/api/admin/stations', { method: 'POST', body });
      await loadStations();
      openStation(station.id);
    }
    f.hidden = true;
  } catch (e) {
    $('#stationErr').textContent = e.message;
  }
});

// ---------- 打開一個場站 ----------
let rentals = [];
async function openStation(id) {
  current = stations.find((s) => s.id === id);
  if (!current) return;
  ls.set('adminStation', String(id));
  renderStations();
  $('#detail').hidden = false;
  $('#dTitle').textContent = current.name;
  $('#dSub').innerHTML = [current.area, current.operator, current.note, current.source_url ? `<a href="${esc(current.source_url)}" target="_blank" rel="noopener noreferrer">名單網址</a>` : '']
    .filter(Boolean).map((x) => (x.startsWith('<a') ? x : esc(x))).join('・');
  if (current.source_url && !$('#ypUrl').value) $('#ypUrl').value = current.source_url;
  clearPreview();
  await loadRentals();
  $('#detail').scrollIntoView({ block: 'start', behavior: 'smooth' });
}
async function loadRentals() {
  ({ rentals } = await api(`/api/admin/rentals?station=${current.id}`));
  const periods = [...new Set(rentals.map((r) => r.period).filter(Boolean))].sort().reverse();
  const keep = $('#fPeriod').value;
  $('#fPeriod').innerHTML = '<option value="">所有年度</option>' + periods.map((p) => `<option>${esc(p)}</option>`).join('');
  if (periods.includes(keep)) $('#fPeriod').value = keep;
  renderRentals();
}
const isActive = (r) => (!r.end_date || r.end_date >= today()) && r.status !== '已退租';
function renderRentals() {
  const show = $('#fShow').value, period = $('#fPeriod').value, q = $('#fSearch').value.trim().toUpperCase();
  const list = rentals.filter((r) => (show === 'all' || isActive(r)) && (!period || r.period === period) && (!q || r.plate.includes(q) || r.name.toUpperCase().includes(q)));
  $('#fCount').textContent = `共 ${list.length} 筆（全部 ${rentals.length} 筆）`;
  $('#rBody').innerHTML = list.map((r) => `<tr class="${isActive(r) ? '' : 'old'}" data-id="${r.id}">
    <td>${esc(r.lot_no)}</td><td><b>${esc(r.plate)}</b></td><td>${esc(r.name)}</td><td>${esc(r.phone)}</td><td>${esc(r.kind)}</td>
    <td>${esc(r.ticket)}</td><td>${esc(r.period)}</td><td class="small">${esc(r.start_date || '')}${r.start_date || r.end_date ? ' ～ ' : ''}${esc(r.end_date || '')}</td>
    <td>${esc(r.status)}</td><td class="small">${esc(r.note)}</td>
    <td><button class="btn sm" type="button" data-edit="${r.id}">改</button> <button class="btn sm" type="button" data-del="${r.id}">刪</button></td></tr>`).join('')
    || '<tr><td colspan="11" class="small muted">沒有紀錄</td></tr>';
}
['#fShow', '#fPeriod'].forEach((s) => $(s).addEventListener('change', renderRentals));
$('#fSearch').addEventListener('input', renderRentals);

// 改一筆：整列變成輸入框
const EDIT_COLS = ['lot_no', 'plate', 'name', 'phone', 'kind', 'ticket', 'period', 'start_date', 'end_date', 'status', 'note'];
$('#rBody').addEventListener('click', async (ev) => {
  const del = ev.target.closest('[data-del]');
  if (del) {
    const r = rentals.find((x) => x.id === Number(del.dataset.del));
    if (!confirm(`刪除 ${r.plate}（${r.name || '無姓名'}）這筆月租紀錄？刪了不能復原。\n只是到期不用刪，過期的會自動移到「全部（含過期）」。`)) return;
    await api(`/api/admin/rentals/${r.id}`, { method: 'DELETE' });
    await loadRentals(); await loadStations();
    return;
  }
  const ed = ev.target.closest('[data-edit]');
  if (ed) {
    const tr = ed.closest('tr');
    const r = rentals.find((x) => x.id === Number(ed.dataset.edit));
    tr.innerHTML = EDIT_COLS.map((k) => k === 'start_date' ? `<td colspan="1"><input type="date" data-k="start_date" value="${esc(r.start_date || '')}"><input type="date" data-k="end_date" value="${esc(r.end_date || '')}"></td>`
      : k === 'end_date' ? '' : `<td><input data-k="${k}" value="${esc(r[k])}"></td>`).join('')
      + `<td><button class="btn sm primary" type="button" data-save="${r.id}">存</button> <button class="btn sm" type="button" data-cancel>取消</button></td>`;
    return;
  }
  const sv = ev.target.closest('[data-save]');
  if (sv) {
    const tr = sv.closest('tr');
    const body = Object.fromEntries($$('[data-k]', tr).map((i) => [i.dataset.k, i.value.trim()]));
    try { await api(`/api/admin/rentals/${sv.dataset.save}`, { method: 'PUT', body }); } catch (e) { return alert(e.message); }
    await loadRentals(); await loadStations();
    return;
  }
  if (ev.target.closest('[data-cancel]')) renderRentals();
});

$('#dEdit').addEventListener('click', () => showStationForm(current));
$('#dDelete').addEventListener('click', async () => {
  const n = rentals.length;
  if (!confirm(`刪除「${current.name}」？${n ? `裡面 ${n} 筆月租紀錄也會一起刪掉，` : ''}刪了不能復原。`)) return;
  if (n && prompt(`確定要刪，請輸入場站名稱「${current.name}」`) !== current.name) return;
  await api(`/api/admin/stations/${current.id}`, { method: 'DELETE' });
  current = null;
  $('#detail').hidden = true;
  await loadStations();
});
$('#dCsv').addEventListener('click', () => {
  const head = ['籤號', '車號', '姓名', '電話', '身分', '月票', '年度', '開始日', '結束日', '狀態', '備註', '來源'];
  const keys = ['lot_no', 'plate', 'name', 'phone', 'kind', 'ticket', 'period', 'start_date', 'end_date', 'status', 'note', 'source'];
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '﻿' + [head, ...rentals.map((r) => keys.map((k) => r[k]))].map((row) => row.map(cell).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `${current.name}_月租紀錄_${today()}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
});

// ---------- 新增月租 ----------
let addMode = 'yp';
let pending = []; // 預覽中、還沒存的
let pendingSource = '';
$$('[data-add]').forEach((b) => b.addEventListener('click', () => {
  addMode = b.dataset.add;
  $$('[data-add]').forEach((x) => x.setAttribute('aria-selected', x === b));
  $$('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== addMode; });
  clearPreview();
}));
function clearPreview() { pending = []; pendingSource = ''; $('#preview').hidden = true; $('#addMsg').textContent = ''; }
function showPreview(rows, info) {
  pending = rows.map((r) => ({ ...r, _on: true }));
  $('#pvInfo').innerHTML = info;
  // 已經在這個場站、同年度的車號標出來，預設不勾，避免重複
  const period = $('#cPeriod').value.trim();
  const dup = (p) => rentals.some((r) => r.plate === p && (!period || r.period === period));
  pending.forEach((r) => { if (dup(r.plate)) { r._on = false; r._dup = true; } });
  $('#pvBody').innerHTML = pending.map((r, i) => `<tr><td><input type="checkbox" data-pv="${i}" ${r._on ? 'checked' : ''}></td>
    <td>${esc(r.lot_no)}</td><td><b>${esc(r.plate)}</b></td><td>${esc(r.name)}</td><td>${esc(r.phone)}</td><td>${esc(r.kind)}</td>
    <td class="small">${r._dup ? '已在紀錄裡' : ''}</td></tr>`).join('');
  $('#pvAll').checked = pending.every((r) => r._on);
  $('#preview').hidden = false;
  $('#addMsg').textContent = '確認勾選的名單和上面的月票、年度、期間，再按「存進月租紀錄」';
}
$('#pvBody').addEventListener('change', (ev) => { const i = ev.target.dataset.pv; if (i != null) pending[i]._on = ev.target.checked; });
$('#pvAll').addEventListener('change', (ev) => { pending.forEach((r) => { r._on = ev.target.checked; }); $$('[data-pv]').forEach((c) => { c.checked = ev.target.checked; }); });

$('#ypRead').addEventListener('click', async () => {
  const btn = $('#ypRead');
  btn.disabled = true; btn.textContent = '讀取中…';
  try {
    const r = await api(`/api/admin/youparking?url=${encodeURIComponent($('#ypUrl').value.trim())}`);
    if (r.ticket) $('#cTicket').value = r.ticket;
    if (r.period) { $('#cPeriod').value = r.period; $('#cStart').value = r.start_date; $('#cEnd').value = r.end_date; }
    if (!$('#cNote').value) $('#cNote').value = '俥亭抽籤登記';
    pendingSource = r.url;
    const hint = r.station?.name && current && !current.name.includes(r.station.name.replace(/停車場$/, '')) ? `<div class="err">注意：這份名單是「${esc(r.station.name)}」，目前打開的是「${esc(current.name)}」</div>` : '';
    showPreview(r.rows, `<b>${esc(r.title)}</b>：共 ${r.rows.length} 筆${hint}`);
  } catch (e) {
    $('#addMsg').textContent = e.message;
  } finally {
    btn.disabled = false; btn.textContent = '讀取名單';
  }
});
$('#pasteRead').addEventListener('click', async () => {
  try {
    const { rows } = await api('/api/admin/parse', { method: 'POST', body: { text: $('#pasteText').value } });
    if (!rows.length) return ($('#addMsg').textContent = '沒有找到車號（車號要有「-」，例如 ABC-1234）');
    pendingSource = '';
    showPreview(rows, `整理出 ${rows.length} 筆，欄位如果放錯可以存完再改`);
  } catch (e) {
    $('#addMsg').textContent = e.message;
  }
});

$('#saveRentals').addEventListener('click', async () => {
  const common = { ticket: $('#cTicket').value.trim(), period: $('#cPeriod').value.trim(), start_date: $('#cStart').value, end_date: $('#cEnd').value, status: $('#cStatus').value, note: $('#cNote').value.trim() };
  let rows;
  if (addMode === 'one') {
    const f = $('#oneForm');
    const one = Object.fromEntries(['plate', 'name', 'phone', 'kind', 'lot_no'].map((k) => [k, f.elements[k].value.trim()]));
    if (!one.plate) return ($('#addMsg').textContent = '請填車號');
    rows = [one];
  } else {
    rows = pending.filter((r) => r._on).map(({ _on, _dup, ...r }) => r);
    if (!rows.length) return ($('#addMsg').textContent = pending.length ? '沒有勾選任何一筆' : '請先讀取或整理名單');
  }
  rows = rows.map((r) => ({ ...r, ...common, source: pendingSource }));
  try {
    const { added } = await api('/api/admin/rentals', { method: 'POST', body: { station: current.id, rows } });
    clearPreview();
    if (addMode === 'one') $('#oneForm').reset();
    $('#addMsg').textContent = `已存 ${added} 筆`;
    await loadRentals(); await loadStations();
  } catch (e) {
    $('#addMsg').textContent = e.message;
  }
});
