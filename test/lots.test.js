import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('兩個場地的資料互不影響', async () => {
  delete process.env.SUPABASE_URL;
  const { createStore } = await import('../lib/store.js');
  const root = await createStore(fs.mkdtempSync(path.join(os.tmpdir(), 'lots-')));
  const a = root.forLot('ground'), b = root.forLot('basement');
  const ev = { plate: 'ABC1234', direction: 'in', taken_at: '2026-11-29T01:00:00.000Z', time_source: 'camera', photo: '' };
  await a.insertEvent(ev);
  await b.insertEvent({ ...ev, plate: 'XYZ9999' });
  assert.deepEqual((await a.allEvents()).map((e) => e.plate), ['ABC1234']);
  assert.deepEqual((await b.allEvents()).map((e) => e.plate), ['XYZ9999']);
  assert.equal((await root.allEvents()).length, 0);
  const g = await a.insertGap({ start_at: ev.taken_at });
  assert.equal((await a.openGap()).id, g.id);
  assert.equal(await b.openGap(), null);
  assert.equal(await b.getGap(g.id), null);
  await a.replaceMonthly([{ mask: 'AQ***26', name: 'A' }]);
  await b.replaceMonthly([{ mask: 'AU***00', name: 'B' }]);
  await a.replaceMonthly([]);
  assert.equal((await b.listMonthly()).length, 1);
});

test('機車進場台數：各場分開、可取消', async () => {
  const { createStore } = await import('../lib/store.js');
  const root = await createStore(fs.mkdtempSync(path.join(os.tmpdir(), 'moto-')));
  const a = root.forLot('ground'), b = root.forLot('basement');
  await b.insertMoto({ n: 1, taken_at: '2026-12-01T01:00:00.000Z' });
  const x = await b.insertMoto({ n: 5, taken_at: '2026-12-01T02:00:00.000Z' });
  assert.equal((await b.allMotos()).reduce((s, m) => s + m.n, 0), 6);
  assert.equal((await a.allMotos()).length, 0);
  assert.equal(await a.deleteMoto(x.id), false);
  assert.equal(await b.deleteMoto(x.id), true);
  assert.equal((await b.allMotos()).length, 1);
});
