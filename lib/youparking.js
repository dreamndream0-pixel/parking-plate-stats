// 俥亭停車（youparking.com.tw）抽籤登記名單：enroll-info.php?id=… 的表格是公開頁面，直接讀 HTML
const strip = (s) => String(s).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// 民國年度 → 西元起訖，例如「116年度」→ 2027-01-01 ～ 2027-12-31
export function rocPeriod(text) {
  const m = String(text || '').match(/(\d{2,3})\s*年度/);
  if (!m) return { period: '', start_date: null, end_date: null };
  const y = Number(m[1]) + 1911;
  return { period: `${m[1]}年度`, start_date: `${y}-01-01`, end_date: `${y}-12-31` };
}

// 標題猜月票種類
export function ticketOf(title) {
  const t = String(title || '');
  for (const k of ['平日', '假日', '全日', '夜間', '日間', '機車']) if (t.includes(k)) return k;
  return '';
}

// 標題猜場站名稱，例如「116年度台中西屯區綠美圖停車場小客車平日租…」→ 綠美圖停車場、台中西屯區
export function stationOf(title) {
  const t = String(title || '').replace(/^\d{2,3}\s*年度/, '');
  const m = t.match(/^(.*?[市縣]?.*?區)?(.+?停車場)/);
  if (!m) return { name: '', area: '' };
  return { name: m[2].trim(), area: (m[1] || '').trim() };
}

export function parseEnrollInfo(html) {
  const h1 = String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = h1 ? strip(h1[1]) : '';
  const rows = [];
  const body = String(html).match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  for (const tr of (body ? body[1] : '').match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const cell = {};
    for (const m of tr.matchAll(/<td[^>]*data-label="([^"]*)"[^>]*>([\s\S]*?)<\/td>/gi)) cell[m[1]] = strip(m[2]);
    const plate = (cell['承租車號'] || '').toUpperCase();
    if (!plate) continue;
    rows.push({ lot_no: (cell['籤號'] || '').replace(/號$/, ''), name: cell['欲承租人'] || '', plate, phone: cell['聯絡電話'] || '', kind: cell['身分'] || '' });
  }
  return { title, rows };
}

export function isYouparkingUrl(u) {
  try {
    const x = new URL(u);
    return /(^|\.)youparking\.com\.tw$/.test(x.hostname) && /^\/enroll-(info|status)\.php$/.test(x.pathname) && /^\d+$/.test(x.searchParams.get('id') || '');
  } catch { return false; }
}

export async function fetchEnrollInfo(u, fetchImpl = fetch) {
  const id = new URL(u).searchParams.get('id');
  const url = `https://www.youparking.com.tw/enroll-info.php?id=${id}`;
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`俥亭網站回應 ${res.status}`);
  return { url, ...parseEnrollInfo(await res.text()) };
}

// 貼上的文字（從網頁表格複製、或 Excel）：每行找車號，其餘欄位照順序猜
const PLATE_RE = /\b([A-Z0-9]{2,4}-[A-Z0-9]{2,4})\b/i;
export function parsePasted(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(PLATE_RE);
    if (!m) continue;
    const plate = m[1].toUpperCase();
    const parts = line.split(/\t|\s{2,}|,|，/).map((s) => s.trim()).filter(Boolean);
    const rest = parts.filter((p) => p.toUpperCase() !== plate);
    const lot_no = (rest.find((p) => /^\d{1,5}號?$/.test(p)) || '').replace(/號$/, '');
    const phone = rest.find((p) => /^[0-9*＊]{8,12}$/.test(p) && p !== lot_no) || '';
    const kind = rest.find((p) => /^(一般|身障|身心障礙|低收|在地|里民|優先)/.test(p)) || '';
    const name = rest.find((p) => p !== phone && p !== kind && !/^\d{1,5}號?$/.test(p)) || '';
    out.push({ plate, name, phone, kind, lot_no });
  }
  return out;
}
