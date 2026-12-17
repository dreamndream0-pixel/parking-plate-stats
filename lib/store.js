// 資料存放：有設定 SUPABASE_URL 就存 Supabase（上線用），否則存本機 SQLite＋照片資料夾（開發用）。
import fs from 'node:fs';
import path from 'node:path';

const iso = (v) => (v ? new Date(v).toISOString() : v);
const normalize = (e) =>
  e
    ? {
        ...e,
        id: Number(e.id),
        gap_id: e.gap_id == null ? null : Number(e.gap_id),
        taken_at: iso(e.taken_at),
        estimated_from: iso(e.estimated_from) ?? null,
        altob_entry_at: iso(e.altob_entry_at) ?? null,
        created_at: iso(e.created_at),
      }
    : e;
const normGap = (g) =>
  g ? { ...g, id: Number(g.id), start_at: iso(g.start_at), end_at: iso(g.end_at) ?? null, audit_done: !!g.audit_done } : null;

// 場站加上月租筆數：total 全部、active 今天有效（沒填結束日也算）
const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const normStation = (s, rentals) => {
  const mine = rentals.filter((r) => Number(r.station_id) === Number(s.id));
  const d = today();
  return { ...s, id: Number(s.id), created_at: iso(s.created_at), total: mine.length, active: mine.filter((r) => !r.end_date || String(r.end_date).slice(0, 10) >= d).length };
};
const normRental = (r) => ({ ...r, id: Number(r.id), station_id: Number(r.station_id), start_date: r.start_date ? String(r.start_date).slice(0, 10) : null, end_date: r.end_date ? String(r.end_date).slice(0, 10) : null, created_at: iso(r.created_at) });
export const STATION_FIELDS = ['name', 'area', 'operator', 'source_url', 'note'];
export const RENTAL_FIELDS = ['plate', 'name', 'phone', 'kind', 'ticket', 'lot_no', 'period', 'start_date', 'end_date', 'status', 'source', 'note'];

const normMoto = (m) => ({ id: Number(m.id), n: Number(m.n), taken_at: iso(m.taken_at) });
// 繳費機收款紀錄
const normPay = (p) => (p ? {
  id: Number(p.id), plate: p.plate, entry_time: iso(p.entry_time), exit_time: iso(p.exit_time),
  minutes: Number(p.minutes), fee: Number(p.fee), cash: Number(p.cash), change_amt: Number(p.change_amt),
  monthly: p.monthly || '', event_id: p.event_id == null ? null : Number(p.event_id), voided: !!p.voided,
} : null);
const PAY_COLS = ['plate', 'entry_time', 'exit_time', 'minutes', 'fee', 'cash', 'change_amt', 'monthly', 'event_id'];

export async function createStore(dataDir) {
  if (process.env.SUPABASE_URL) return supabaseStore();
  return sqliteStore(dataDir);
}

// ---------- Supabase（PostgREST） ----------
function supabaseStore() {
  const base = process.env.SUPABASE_URL.replace(/\/$/, '') + '/rest/v1';
  const key = process.env.SUPABASE_KEY;
  const secret = process.env.SUPABASE_APP_SECRET;
  if (!key || !secret) throw new Error('使用 Supabase 需要 SUPABASE_KEY 和 SUPABASE_APP_SECRET');

  async function rest(pathAndQuery, { method = 'GET', body, headers = {} } = {}) {
    const res = await fetch(base + pathAndQuery, {
      method,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'x-app-secret': secret,
        'Content-Type': 'application/json',
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  }

  // lot：只讀寫這個場地的資料；單筆紀錄（用 id 找）不分場地
  const make = (lot) => ({
    kind: 'supabase',
    forLot: make,
    async ping() {
      await rest('/events?select=id&limit=1');
    },
    async insertEvent(row) {
      const [e] = await rest('/events', { method: 'POST', body: { ...row, lot }, headers: { Prefer: 'return=representation' } });
      return normalize(e);
    },
    async getEvent(id) {
      const [e] = await rest(`/events?id=eq.${Number(id)}&select=*`);
      return normalize(e);
    },
    async allEvents() {
      const out = [];
      const page = 1000; // PostgREST 一次最多回 1000 筆
      for (let offset = 0; ; offset += page) {
        const rows = await rest(`/events?lot=eq.${lot}&select=*&order=taken_at.asc,id.asc&limit=${page}&offset=${offset}`);
        out.push(...rows.map(normalize));
        if (rows.length < page) return out;
      }
    },
    // 這張照片是不是已經記過（重傳時用）
    async eventsByPhoto(photo) {
      return (await rest(`/events?lot=eq.${lot}&photo=eq.${encodeURIComponent(photo)}&select=*`)).map(normalize);
    },
    async updateEvent(id, fields) {
      await rest(`/events?id=eq.${Number(id)}`, { method: 'PATCH', body: fields });
    },
    async deleteEvent(id) {
      const rows = await rest(`/events?id=eq.${Number(id)}`, { method: 'DELETE', headers: { Prefer: 'return=representation' } });
      return normalize(rows[0]);
    },
    async savePhoto(name, buf) {
      await rest('/rpc/put_photo', { method: 'POST', body: { p_name: name, p_b64: buf.toString('base64') } });
    },
    async getPhoto(name) {
      const b64 = await rest('/rpc/get_photo', { method: 'POST', body: { p_name: name } });
      return b64 ? Buffer.from(b64, 'base64') : null;
    },
    async deletePhotoIfUnused(name) {
      if (!name) return;
      await rest('/rpc/delete_photo_if_unused', { method: 'POST', body: { p_name: name } });
    },
    // 員工暫時離開（空檔）
    async openGap() {
      const [g] = await rest(`/gaps?lot=eq.${lot}&audit_done=eq.false&select=*&order=id.desc&limit=1`);
      return normGap(g);
    },
    async getGap(id) {
      const [g] = await rest(`/gaps?lot=eq.${lot}&id=eq.${Number(id)}&select=*`);
      return normGap(g);
    },
    async allGaps() {
      return (await rest(`/gaps?lot=eq.${lot}&select=*&order=start_at.asc`)).map(normGap);
    },
    async insertGap(row) {
      const [g] = await rest('/gaps', { method: 'POST', body: { ...row, lot }, headers: { Prefer: 'return=representation' } });
      return normGap(g);
    },
    async updateGap(id, fields) {
      await rest(`/gaps?id=eq.${Number(id)}`, { method: 'PATCH', body: fields });
    },
    // 機車進場台數
    async allMotos() {
      const out = [];
      const page = 1000;
      for (let offset = 0; ; offset += page) {
        const rows = await rest(`/motos?lot=eq.${lot}&select=id,n,taken_at&order=taken_at.asc,id.asc&limit=${page}&offset=${offset}`);
        out.push(...rows.map(normMoto));
        if (rows.length < page) return out;
      }
    },
    async insertMoto(r) {
      const [x] = await rest('/motos', { method: 'POST', body: { ...r, lot }, headers: { Prefer: 'return=representation' } });
      return normMoto(x);
    },
    async addPayment(r) {
      const body = { lot };
      for (const k of PAY_COLS) body[k] = r[k] ?? null;
      const [x] = await rest('/payments', { method: 'POST', body, headers: { Prefer: 'return=representation' } });
      return normPay(x);
    },
    async listPayments(from, to) {
      const q = [`lot=eq.${lot}`];
      if (from) q.push(`exit_time=gte.${encodeURIComponent(from)}`);
      if (to) q.push(`exit_time=lt.${encodeURIComponent(to)}`);
      return (await rest(`/payments?${q.join('&')}&select=*&order=exit_time.desc,id.desc&limit=1000`)).map(normPay);
    },
    async getPayment(id) {
      const [p] = await rest(`/payments?lot=eq.${lot}&id=eq.${Number(id)}&select=*`);
      return normPay(p);
    },
    async voidPayment(id) {
      const [p] = await rest(`/payments?lot=eq.${lot}&id=eq.${Number(id)}`, { method: 'PATCH', body: { voided: true }, headers: { Prefer: 'return=representation' } });
      return normPay(p);
    },
    async deleteMoto(id) {
      const rows = await rest(`/motos?lot=eq.${lot}&id=eq.${Number(id)}`, { method: 'DELETE', headers: { Prefer: 'return=representation' } });
      return rows.length > 0;
    },
    // 月租名單
    async listMonthly() {
      return (await rest(`/monthly?lot=eq.${lot}&select=id,mask,name&order=id.asc`)).map((r) => ({ ...r, id: Number(r.id) }));
    },
    async replaceMonthly(rows) {
      await rest(`/monthly?lot=eq.${lot}`, { method: 'DELETE' });
      if (rows.length) await rest('/monthly', { method: 'POST', body: rows.map((r) => ({ ...r, lot })) });
    },
    // 加幾筆到月租名單（不動原本的）
    async addMonthly(rows) {
      if (rows.length) await rest('/monthly', { method: 'POST', body: rows.map((r) => ({ mask: r.mask, name: r.name || '', lot })) });
    },
    // ---------- 後台：場站與長期月租（不分場地） ----------
    async listStations() {
      const rows = await rest('/stations?select=*&order=id.asc');
      const counts = await rest('/rentals?select=station_id,end_date');
      return rows.map((s) => normStation(s, counts));
    },
    async addStation(s) {
      const [x] = await rest('/stations', { method: 'POST', body: s, headers: { Prefer: 'return=representation' } });
      return normStation(x, []);
    },
    async updateStation(id, s) {
      await rest(`/stations?id=eq.${Number(id)}`, { method: 'PATCH', body: s });
    },
    async deleteStation(id) {
      await rest(`/stations?id=eq.${Number(id)}`, { method: 'DELETE' });
    },
    async listRentals(stationId) {
      const out = [];
      for (let offset = 0; ; offset += 1000) {
        const rows = await rest(`/rentals?station_id=eq.${Number(stationId)}&select=*&order=start_date.desc.nullslast,lot_no.asc,id.asc&limit=1000&offset=${offset}`);
        out.push(...rows.map(normRental));
        if (rows.length < 1000) return out;
      }
    },
    async addRentals(rows) {
      for (let i = 0; i < rows.length; i += 500) await rest('/rentals', { method: 'POST', body: rows.slice(i, i + 500) });
    },
    async updateRental(id, r) {
      await rest(`/rentals?id=eq.${Number(id)}`, { method: 'PATCH', body: r });
    },
    async deleteRental(id) {
      await rest(`/rentals?id=eq.${Number(id)}`, { method: 'DELETE' });
    },
    // 費率、上限等設定（每個場地一份，所有裝置共用）
    async getSettings() {
      const [r] = await rest(`/settings?lot=eq.${lot}&select=data`);
      return r ? r.data : null;
    },
    async saveSettings(data) {
      await rest('/settings?on_conflict=lot', { method: 'POST', body: { lot, data, updated_at: new Date().toISOString() }, headers: { Prefer: 'resolution=merge-duplicates' } });
    },
    // parkboss 剩餘車位紀錄（同一時間已存過就略過）
    async addParkboss(rows) {
      for (let i = 0; i < rows.length; i += 500) {
        await rest('/parkboss?on_conflict=lot,t', { method: 'POST', body: rows.slice(i, i + 500).map((r) => ({ lot, t: r.t, car: r.car, ev: r.ev ?? null, src: r.src || 'history' })), headers: { Prefer: 'resolution=ignore-duplicates' } });
      }
    },
    async listParkboss(from, to) {
      const out = [];
      const q = [`lot=eq.${lot}`, from && `t=gte.${encodeURIComponent(from)}`, to && `t=lt.${encodeURIComponent(to)}`].filter(Boolean).join('&');
      for (let offset = 0; ; offset += 1000) {
        const rows = await rest(`/parkboss?${q}&select=t,car,ev,src&order=t.asc&limit=1000&offset=${offset}`);
        out.push(...rows.map((r) => ({ t: iso(r.t), car: r.car, ev: r.ev, src: r.src })));
        if (rows.length < 1000) return out;
      }
    },
    async lastParkboss() {
      const [r] = await rest(`/parkboss?lot=eq.${lot}&src=eq.history&select=t&order=t.desc&limit=1`);
      return r ? iso(r.t) : null;
    },
  });
  return make('legacy');
}

// ---------- 本機 SQLite ----------
async function sqliteStore(dataDir) {
  const { DatabaseSync } = await import('node:sqlite');
  const photos = path.join(dataDir, 'photos');
  fs.mkdirSync(photos, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'parking.db'));
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plate TEXT NOT NULL,
      direction TEXT NOT NULL CHECK (direction IN ('in','out','auto')),
      taken_at TEXT NOT NULL,
      time_source TEXT NOT NULL,
      photo TEXT NOT NULL,
      confidence REAL,
      vehicle TEXT,
      ai_plate TEXT,
      gate TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX IF NOT EXISTS idx_events_plate ON events(plate, taken_at);
    CREATE INDEX IF NOT EXISTS idx_events_time ON events(taken_at);
    CREATE TABLE IF NOT EXISTS monthly (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mask TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE IF NOT EXISTS motos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lot TEXT NOT NULL,
      n INTEGER NOT NULL DEFAULT 1,
      taken_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS parkboss (
      lot TEXT NOT NULL,
      t TEXT NOT NULL,
      car INTEGER NOT NULL,
      ev INTEGER,
      src TEXT NOT NULL DEFAULT 'history',
      PRIMARY KEY (lot, t)
    );
    CREATE TABLE IF NOT EXISTS settings (
      lot TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS stations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      area TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE IF NOT EXISTS rentals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      station_id INTEGER NOT NULL,
      plate TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT '',
      ticket TEXT NOT NULL DEFAULT '',
      lot_no TEXT NOT NULL DEFAULT '',
      period TEXT NOT NULL DEFAULT '',
      start_date TEXT,
      end_date TEXT,
      status TEXT NOT NULL DEFAULT '租用中',
      source TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lot TEXT NOT NULL,
      plate TEXT NOT NULL,
      entry_time TEXT,
      exit_time TEXT NOT NULL,
      minutes INTEGER NOT NULL DEFAULT 0,
      fee INTEGER NOT NULL DEFAULT 0,
      cash INTEGER NOT NULL DEFAULT 0,
      change_amt INTEGER NOT NULL DEFAULT 0,
      monthly TEXT NOT NULL DEFAULT '',
      event_id INTEGER,
      voided INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE IF NOT EXISTS gaps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      start_at TEXT NOT NULL,
      end_at TEXT,
      audit_done INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
  `);
  // 舊的本機資料庫補上新欄位
  const cols = db.prepare('PRAGMA table_info(events)').all().map((c) => c.name);
  if (!cols.includes('gap_id')) db.exec('ALTER TABLE events ADD COLUMN gap_id INTEGER');
  if (!cols.includes('estimated_from')) db.exec('ALTER TABLE events ADD COLUMN estimated_from TEXT');
  if (!db.prepare('PRAGMA table_info(parkboss)').all().some((c) => c.name === 'src')) db.exec("ALTER TABLE parkboss ADD COLUMN src TEXT NOT NULL DEFAULT 'history'");
  for (const t of ['events', 'gaps', 'monthly']) {
    const has = db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'lot');
    if (!has) db.exec(`ALTER TABLE ${t} ADD COLUMN lot TEXT NOT NULL DEFAULT 'legacy'`);
  }
  const photoPath = (name) => {
    const p = path.normalize(path.join(photos, name));
    if (!p.startsWith(photos)) throw new Error('bad photo name');
    return p;
  };
  const get = (id) => normalize(db.prepare('SELECT * FROM events WHERE id = ?').get(Number(id)));

  const make = (lot) => ({
    kind: 'sqlite',
    forLot: make,
    async ping() {
      db.prepare('SELECT 1').get();
    },
    async insertEvent(r) {
      const res = db
        .prepare('INSERT INTO events (plate, direction, taken_at, time_source, photo, confidence, vehicle, ai_plate, gate, gap_id, estimated_from, lot) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(r.plate, r.direction, r.taken_at, r.time_source, r.photo, r.confidence ?? null, r.vehicle ?? '', r.ai_plate ?? '', r.gate ?? '', r.gap_id ?? null, r.estimated_from ?? null, lot);
      return get(res.lastInsertRowid);
    },
    async getEvent(id) {
      return get(id);
    },
    async allEvents() {
      return db.prepare('SELECT * FROM events WHERE lot = ? ORDER BY taken_at, id').all(lot).map(normalize);
    },
    async eventsByPhoto(photo) {
      return db.prepare('SELECT * FROM events WHERE lot = ? AND photo = ?').all(lot, photo).map(normalize);
    },
    async updateEvent(id, f) {
      const cols = Object.keys(f);
      if (!cols.length) return;
      db.prepare(`UPDATE events SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => f[c]), Number(id));
    },
    async deleteEvent(id) {
      const e = get(id);
      db.prepare('DELETE FROM events WHERE id = ?').run(Number(id));
      return e;
    },
    async savePhoto(name, buf) {
      const p = photoPath(name);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, buf);
    },
    async getPhoto(name) {
      const p = photoPath(name);
      return fs.existsSync(p) ? fs.readFileSync(p) : null;
    },
    async deletePhotoIfUnused(name) {
      if (!name) return;
      const used = db.prepare('SELECT 1 FROM events WHERE photo = ? LIMIT 1').get(name);
      if (!used) fs.rmSync(photoPath(name), { force: true });
    },
    async openGap() {
      return normGap(db.prepare('SELECT * FROM gaps WHERE lot = ? AND audit_done = 0 ORDER BY id DESC LIMIT 1').get(lot));
    },
    async getGap(id) {
      return normGap(db.prepare('SELECT * FROM gaps WHERE lot = ? AND id = ?').get(lot, Number(id)));
    },
    async allGaps() {
      return db.prepare('SELECT * FROM gaps WHERE lot = ? ORDER BY start_at').all(lot).map(normGap);
    },
    async insertGap(r) {
      const res = db.prepare('INSERT INTO gaps (start_at, lot) VALUES (?, ?)').run(r.start_at, lot);
      return normGap(db.prepare('SELECT * FROM gaps WHERE id = ?').get(res.lastInsertRowid));
    },
    async updateGap(id, f) {
      const cols = Object.keys(f);
      if (!cols.length) return;
      const val = (v) => (typeof v === 'boolean' ? Number(v) : v);
      db.prepare(`UPDATE gaps SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => val(f[c])), Number(id));
    },
    async allMotos() {
      return db.prepare('SELECT id, n, taken_at FROM motos WHERE lot = ? ORDER BY taken_at, id').all(lot).map(normMoto);
    },
    async insertMoto(r) {
      const res = db.prepare('INSERT INTO motos (lot, n, taken_at) VALUES (?,?,?)').run(lot, r.n, r.taken_at);
      return { id: Number(res.lastInsertRowid), n: r.n, taken_at: r.taken_at };
    },
    async addPayment(r) {
      const res = db.prepare(`INSERT INTO payments (lot, ${PAY_COLS.join(', ')}) VALUES (?${',?'.repeat(PAY_COLS.length)})`)
        .run(lot, ...PAY_COLS.map((k) => r[k] ?? (k === 'monthly' ? '' : null)));
      return normPay(db.prepare('SELECT * FROM payments WHERE id = ?').get(res.lastInsertRowid));
    },
    async listPayments(from, to) {
      return db.prepare('SELECT * FROM payments WHERE lot = ? AND exit_time >= ? AND exit_time < ? ORDER BY exit_time DESC, id DESC LIMIT 1000')
        .all(lot, from || '', to || '9999').map(normPay);
    },
    async getPayment(id) {
      return normPay(db.prepare('SELECT * FROM payments WHERE lot = ? AND id = ?').get(lot, Number(id)));
    },
    async voidPayment(id) {
      db.prepare('UPDATE payments SET voided = 1 WHERE lot = ? AND id = ?').run(lot, Number(id));
      return normPay(db.prepare('SELECT * FROM payments WHERE lot = ? AND id = ?').get(lot, Number(id)));
    },
    async deleteMoto(id) {
      return db.prepare('DELETE FROM motos WHERE lot = ? AND id = ?').run(lot, Number(id)).changes > 0;
    },
    async listMonthly() {
      return db.prepare('SELECT id, mask, name FROM monthly WHERE lot = ? ORDER BY id').all(lot).map((r) => ({ ...r, id: Number(r.id) }));
    },
    async replaceMonthly(rows) {
      db.prepare('DELETE FROM monthly WHERE lot = ?').run(lot);
      const ins = db.prepare('INSERT INTO monthly (mask, name, lot) VALUES (?, ?, ?)');
      for (const r of rows) ins.run(r.mask, r.name || '', lot);
    },
    async addMonthly(rows) {
      const ins = db.prepare('INSERT INTO monthly (mask, name, lot) VALUES (?, ?, ?)');
      for (const r of rows) ins.run(r.mask, r.name || '', lot);
    },
    // ---------- 後台：場站與長期月租（不分場地） ----------
    async listStations() {
      const counts = db.prepare('SELECT station_id, end_date FROM rentals').all();
      return db.prepare('SELECT * FROM stations ORDER BY id').all().map((s) => normStation(s, counts));
    },
    async addStation(s) {
      const res = db.prepare(`INSERT INTO stations (${STATION_FIELDS.join(',')}) VALUES (${STATION_FIELDS.map(() => '?').join(',')})`).run(...STATION_FIELDS.map((k) => s[k] ?? ''));
      return normStation(db.prepare('SELECT * FROM stations WHERE id = ?').get(res.lastInsertRowid), []);
    },
    async updateStation(id, s) {
      const ks = Object.keys(s).filter((k) => STATION_FIELDS.includes(k));
      if (ks.length) db.prepare(`UPDATE stations SET ${ks.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...ks.map((k) => s[k]), Number(id));
    },
    async deleteStation(id) {
      db.prepare('DELETE FROM rentals WHERE station_id = ?').run(Number(id));
      db.prepare('DELETE FROM stations WHERE id = ?').run(Number(id));
    },
    async listRentals(stationId) {
      return db.prepare("SELECT * FROM rentals WHERE station_id = ? ORDER BY start_date IS NULL, start_date DESC, lot_no, id").all(Number(stationId)).map(normRental);
    },
    async addRentals(rows) {
      const ks = ['station_id', ...RENTAL_FIELDS];
      const ins = db.prepare(`INSERT INTO rentals (${ks.join(',')}) VALUES (${ks.map(() => '?').join(',')})`);
      for (const r of rows) ins.run(...ks.map((k) => r[k] ?? (k.endsWith('_date') ? null : '')));
    },
    async updateRental(id, r) {
      const ks = Object.keys(r).filter((k) => RENTAL_FIELDS.includes(k));
      if (ks.length) db.prepare(`UPDATE rentals SET ${ks.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...ks.map((k) => r[k]), Number(id));
    },
    async deleteRental(id) {
      db.prepare('DELETE FROM rentals WHERE id = ?').run(Number(id));
    },
    async getSettings() {
      const r = db.prepare('SELECT data FROM settings WHERE lot = ?').get(lot);
      return r ? JSON.parse(r.data) : null;
    },
    async saveSettings(data) {
      db.prepare('INSERT INTO settings (lot, data) VALUES (?, ?) ON CONFLICT(lot) DO UPDATE SET data = excluded.data').run(lot, JSON.stringify(data));
    },
    async addParkboss(rows) {
      const ins = db.prepare('INSERT OR IGNORE INTO parkboss (lot, t, car, ev, src) VALUES (?,?,?,?,?)');
      for (const r of rows) ins.run(lot, r.t, r.car, r.ev ?? null, r.src || 'history');
    },
    async listParkboss(from, to) {
      return db.prepare('SELECT t, car, ev, src FROM parkboss WHERE lot = ? AND t >= ? AND t < ? ORDER BY t').all(lot, from || '', to || '9999');
    },
    async lastParkboss() {
      return db.prepare('SELECT max(t) t FROM parkboss WHERE lot = ? AND src = \'history\'').get(lot)?.t || null;
    },
  });
  return make('legacy');
}
