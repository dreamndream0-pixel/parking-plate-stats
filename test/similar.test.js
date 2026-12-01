import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSuspects, near } from '../lib/similar.js';

const now = Date.parse('2026-12-01T04:00:00.000Z');
let id = 0;
const ev = (plate, confidence = 0.95, x = {}) => ({ id: ++id, plate, confidence, direction: 'in', photo: `${plate}.jpg`, taken_at: '2026-12-01T02:00:00.000Z', ...x });
const pairsOf = (list) => findSuspects(list, { now }).pairs.map((p) => p.map((g) => g.plate).sort());

test('差一個字、多少一個字、相鄰對調都算相近', () => {
  assert.ok(near('BMF-7059', 'BMF-7159'));
  assert.ok(near('ABC-1234', 'ABC-123'));
  assert.ok(near('ABC-1234', 'ABC-1324'));
  assert.ok(!near('ABC-1234', 'ABC-5634'));
});
test('差兩個字：易混淆字或沒把握才列', () => {
  assert.deepEqual(pairsOf([ev('ABD-8001'), ev('ABD-B0O1')]).length, 1);
  assert.deepEqual(pairsOf([ev('BCT-0387'), ev('BKL-0387')]), []);
  assert.deepEqual(pairsOf([ev('BHG-1635', 0.85), ev('BHS-1235')]).length, 1);
});
test('同車牌多張不算相近；超過 24 小時不列', () => {
  assert.deepEqual(pairsOf([ev('BMF-7059'), ev('BMF-7059')]), []);
  assert.deepEqual(pairsOf([ev('BMF-7059', 0.9, { taken_at: '2026-11-29T02:00:00.000Z' }), ev('BMF-7159')]), []);
});
test('模糊或格式怪的單獨列出；人確認過（1）就不再問', () => {
  const u = (l) => findSuspects(l, { now }).unsure.map((g) => g.plate);
  assert.deepEqual(u([ev('AAA-1111', 0.8), ev('BBB-2222', 0.9), ev('AC-12', 0.95), ev('DDD-4444', 1)]), ['AAA-1111', 'AC-12']);
});
test('合併用的紀錄編號包含沒有照片的推估出場', () => {
  const a = ev('BMF-7059'), b = ev('BMF-7059', null, { photo: '', direction: 'out' }), c = ev('BMF-7159');
  const [[x, y]] = findSuspects([a, b, c], { now }).pairs;
  assert.deepEqual([...x.ids, ...y.ids].sort(), [a.id, b.id, c.id].sort());
});
