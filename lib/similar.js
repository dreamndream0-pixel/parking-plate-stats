// 找出可能讀錯的車牌：①兩個車牌太像（可能是同一台） ②照片模糊、AI 沒把握

const LOOKALIKE = ['0ODQ', '1IL7', '8B3', '5S6', '2Z', 'CG6', 'UV', 'MN', 'KX', 'EF', 'PR', 'VY'];
const alike = (x, y) => LOOKALIKE.some((g) => g.includes(x) && g.includes(y));
const bare = (p) => p.replaceAll('-', '');

// 只差一個字（換一個、多一個、少一個）或相鄰兩字對調
export function near(a, b) {
  a = bare(a);
  b = bare(b);
  if (a === b) return true;
  if (a.length < b.length) [a, b] = [b, a];
  if (a.length - b.length > 1) return false;
  let i = 0;
  while (i < b.length && a[i] === b[i]) i++;
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i);
  return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

// 差兩個字：兩個字都是容易看錯的，或其中一張照片 AI 沒什麼把握
export const LOW = 0.85;
function similar(x, y) {
  if (near(x.plate, y.plate)) return true;
  const a = bare(x.plate), b = bare(y.plate);
  if (a.length !== b.length) return false;
  const diff = [...a].map((_, i) => i).filter((i) => a[i] !== b[i]);
  if (diff.length !== 2) return false;
  return diff.every((i) => alike(a[i], b[i])) || Math.min(x.confidence, y.confidence) <= LOW;
}

// 台灣車牌：英數兩段、共 6～7 碼
const odd = (p) => !/^[A-Z0-9]{2,4}-[A-Z0-9]{2,4}$/.test(p) || bare(p).length < 6;

const HOURS = 24;
// 只看最近 hours 小時。回傳 { pairs: [[a, b]], unsure: [a] }，a = { plate, confidence, ids, photo, time, vehicle, sure }
export function findSuspects(events, { now = Date.now(), hours = HOURS } = {}) {
  const by = new Map();
  for (const e of events) {
    if (!e.plate || now - Date.parse(e.taken_at) > hours * 3600e3) continue;
    const g = by.get(e.plate) || { plate: e.plate, confidence: 0, ids: [], photo: '', time: '', vehicle: '', direction: '' };
    by.set(e.plate, g);
    g.ids.push(e.id);
    // 用看得最清楚的那張照片代表這個車牌（系統推估的出場沒有照片）
    if (e.photo && (e.confidence ?? 0) >= g.confidence) {
      Object.assign(g, { confidence: e.confidence ?? 0, photo: e.photo, time: e.taken_at, vehicle: e.vehicle || '', direction: e.direction });
    }
    if (!e.photo && !g.photo) { g.time = e.taken_at; g.direction = e.direction; if (e.time_source === 'typed') g.confidence = 1; }
  }
  const list = [...by.values()].sort((a, b) => a.time.localeCompare(b.time));
  const pairs = [];
  const inPair = new Set();
  list.forEach((a, i) => {
    for (const b of list.slice(i + 1)) {
      if (!similar(a, b)) continue;
      pairs.push([a, b]);
      inPair.add(a.plate).add(b.plate);
    }
  });
  const unsure = list.filter((g) => g.photo && !inPair.has(g.plate) && g.confidence < 1 && (g.confidence < LOW || odd(g.plate)));
  return { pairs, unsure };
}
