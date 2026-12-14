import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parkbossFlow, fetchParkboss } from '../lib/parkboss.js';

const at = (hm) => new Date(`2026-12-11T${hm}:00+08:00`).toISOString();

test('剩餘車位變少算進場、變多算出場', () => {
  const rows = [
    { t: at('08:00'), car: 50 },
    { t: at('08:03'), car: 47 }, // 進 3
    { t: at('08:06'), car: 49 }, // 出 2
    { t: at('09:00'), car: 49 },
    { t: at('09:03'), car: 40 }, // 進 9
  ];
  const r = parkbossFlow(rows, { total: 222 });
  assert.equal(r.in, 12);
  assert.equal(r.out, 2);
  assert.equal(r.count, 5);
  assert.deepEqual(r.days.map((d) => [d.date, d.in, d.out, d.maxInside, d.minInside]), [['2026-12-11', 12, 2, 182, 172]]);
  assert.deepEqual(r.hours.map((h) => [h.hour, h.in, h.out]), [[8, 3, 2], [9, 9, 0]]);
  assert.equal(r.rows[1].inside, 175);
});

test('有前一筆時，第一筆也跟前一筆比', () => {
  const r = parkbossFlow([{ t: at('00:00'), car: 30 }], { total: 100, prev: { t: at('23:57'), car: 35 } });
  assert.equal(r.in, 5);
});

test('讀 parkboss API 格式', async () => {
  const fake = async () => ({ ok: true, json: async () => [[1796918958, 43, 1, 0], ['x', 1], [1796919138, 42, 1, 0]] });
  const rows = await fetchParkboss('txg-1465', fake);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { t: new Date(1796918958e3).toISOString(), car: 43, ev: 1 });
});

test('讀 parkboss 頁面的即時數字', async () => {
  const { parseParkbossPage, mergeParkboss } = await import('../lib/parkboss.js');
  const html = '<tbody> <tr> <td> 汽車 </td> <td><strong class="w3-text-teal">9</strong></td> <td>22</td> <td>2026-12-14 23:12:25</td> </tr> <tr> <td> 電動汽車 </td> <td><strong class="w3-text-teal">-</strong></td>';
  assert.deepEqual(parseParkbossPage(html), { t: '2026-12-14T15:12:25.000Z', car: 9, total: 22, ev: null });
  assert.equal(parseParkbossPage('<p>沒有</p>'), null);
  const rows = [{ t: 'a', car: 1, src: 'history' }, { t: 'b', car: 2, src: 'live' }, { t: 'c', car: 3, src: 'history' }, { t: 'd', car: 4, src: 'live' }];
  assert.deepEqual(mergeParkboss(rows).map((r) => r.t), ['a', 'c', 'd']);
});

test('中間缺資料超過 20 分鐘不算進出', () => {
  const r = parkbossFlow([{ t: at('08:00'), car: 50 }, { t: at('10:00'), car: 20 }, { t: at('10:03'), car: 19 }], { total: 100 });
  assert.equal(r.in, 1);
});
