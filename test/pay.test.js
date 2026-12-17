import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { feeOpts, quote, changeOf } from '../lib/pay.js';

const T0 = Date.parse('2026-12-16T01:00:00.000Z'); // 星期三 09:00（台灣）
const car = { plate: 'ABC-1234', entry_time: new Date(T0).toISOString(), entry_photo: 'a.jpg', status: 'inside' };

test('繳費機：沒設定就用預設費率（每半小時 15、前 15 分免費）', () => {
  const o = feeOpts(null, { id: 'wenhua' });
  assert.equal(o.rate, 15);
  assert.equal(o.freeMin, 15);
  assert.equal(o.holidayRate, undefined);
  assert.equal(quote(car, o, T0 + 10 * 60e3).fee, 0);
  assert.equal(quote(car, o, T0 + 16 * 60e3).fee, 15);
  assert.equal(quote(car, o, T0 + 61 * 60e3).fee, 45);
  assert.equal(quote(car, o, T0 + 61 * 60e3).minutes, 61);
});

test('繳費機：照合計頁存的費率和上限算', () => {
  const o = feeOpts({ feeRate: '20', feeFree: '0', capWeekday: '100' }, { id: 'wenhua' });
  assert.equal(quote(car, o, T0 + 5 * 60e3).fee, 20);
  assert.equal(quote(car, o, T0 + 8 * 3600e3).fee, 100);
});

test('繳費機：月租車免費', () => {
  const q = quote(car, feeOpts(null, {}), T0 + 3 * 3600e3, { names: ['王先生'] });
  assert.equal(q.fee, 0);
  assert.equal(q.monthly, '王先生');
});

test('繳費機：找零', () => {
  assert.equal(changeOf(60, 100), 40);
  assert.equal(changeOf(60, 60), 0);
  assert.equal(changeOf(60, 50), null);
  assert.equal(changeOf(0, 0), 0);
});

test('繳費機收款紀錄：各場分開、可作廢', async () => {
  delete process.env.SUPABASE_URL;
  const { createStore } = await import('../lib/store.js');
  const root = await createStore(fs.mkdtempSync(path.join(os.tmpdir(), 'pay-')));
  const a = root.forLot('wenhua'), b = root.forLot('liyuan');
  const p = await a.addPayment({ plate: 'ABC-1234', entry_time: car.entry_time, exit_time: '2026-12-16T03:00:00.000Z', minutes: 120, fee: 60, cash: 100, change_amt: 40, monthly: '', event_id: 7 });
  assert.equal(p.fee, 60);
  assert.equal(p.change_amt, 40);
  assert.equal(p.voided, false);
  assert.equal((await a.listPayments('2026-12-15T16:00:00.000Z', '2026-12-16T16:00:00.000Z')).length, 1);
  assert.equal((await a.listPayments('2026-12-16T16:00:00.000Z', '2026-12-17T16:00:00.000Z')).length, 0);
  assert.equal((await b.listPayments()).length, 0);
  assert.equal(await b.getPayment(p.id), null);
  assert.equal((await a.voidPayment(p.id)).voided, true);
});
