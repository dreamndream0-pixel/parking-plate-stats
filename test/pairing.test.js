import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pairSessions, normalizePlate } from '../lib/pairing.js';

let id = 0;
const ev = (plate, direction, t) => ({ id: ++id, plate, direction, taken_at: `2026-11-17T${t}:00.000Z`, photo: `${id}.jpg` });

test('明確進/出配對與停留時間', () => {
  const s = pairSessions([ev('ABC-1234', 'in', '01:00'), ev('ABC-1234', 'out', '03:30')]);
  assert.equal(s.length, 1);
  assert.equal(s[0].status, 'done');
  assert.equal(s[0].duration_min, 150);
});

test('自動模式：交替判斷，且不受上傳順序影響', () => {
  const s = pairSessions([ev('XY-88', 'auto', '05:00'), ev('XY-88', 'auto', '01:00'), ev('XY-88', 'auto', '02:00')]);
  const done = s.find((x) => x.status === 'done');
  const inside = s.find((x) => x.status === 'inside');
  assert.equal(done.duration_min, 60);
  assert.equal(inside.entry_time, '2026-11-17T05:00:00.000Z');
});

test('在場內重複拍進場：算確認在場，不另開一筆', () => {
  const s = pairSessions([ev('A-1', 'in', '01:00'), ev('A-1', 'in', '02:00'), ev('A-1', 'in', '04:00'), ev('A-1', 'out', '05:00')]);
  assert.equal(s.length, 1);
  assert.equal(s[0].status, 'done');
  assert.equal(s[0].entry_time, '2026-11-17T01:00:00.000Z');
  assert.equal(s[0].checks.length, 2);
  assert.equal(s[0].duration_min, 240);
});

test('出場後重複拍出場：掛在同一筆，不算缺進場', () => {
  const s = pairSessions([ev('C-3', 'in', '01:00'), ev('C-3', 'out', '02:00'), ev('C-3', 'out', '02:01')]);
  assert.equal(s.length, 1);
  assert.equal(s[0].repeat_exits.length, 1);
});

test('在場內超過 12 小時又拍進場：視為新的一次進場，上次缺出場', () => {
  const s = pairSessions([
    { id: 900, plate: 'D-4', direction: 'in', taken_at: '2026-11-17T01:00:00.000Z', photo: 'a' },
    { id: 901, plate: 'D-4', direction: 'in', taken_at: '2026-11-18T02:00:00.000Z', photo: 'b' },
  ]);
  assert.deepEqual(s.map((x) => x.status).sort(), ['inside', 'missing_exit']);
});

test('空檔推估時間會帶到停車紀錄', () => {
  const s = pairSessions([
    { id: 910, plate: 'E-5', direction: 'in', taken_at: '2026-11-18T03:05:00.000Z', estimated_from: '2026-11-18T02:00:00.000Z', photo: 'a' },
  ]);
  assert.equal(s[0].entry_estimated_from, '2026-11-18T02:00:00.000Z');
});

test('只拍到出場：缺進場紀錄', () => {
  const s = pairSessions([ev('B-2', 'out', '03:00')]);
  assert.equal(s[0].status, 'missing_entry');
});

test('車牌正規化', () => {
  assert.equal(normalizePlate('abc 1234'), 'ABC-1234');
  assert.equal(normalizePlate('ＡＢＣ－１２３４'), 'ABC-1234');
  assert.equal(normalizePlate('ABC1234'), 'ABC-1234');
  assert.equal(normalizePlate('1234AB'), '1234-AB');
  assert.equal(normalizePlate('RAA·5678'), 'RAA-5678');
});

test('盤點拍到的過夜車接回原本那筆，進場時間不重新起算', () => {
  const s = pairSessions([
    { id: 1, plate: 'RGC-2313', direction: 'in', taken_at: '2026-11-30T09:14:00.000Z', photo: 'a' },
    { id: 2, plate: 'RGC-2313', direction: 'in', taken_at: '2026-12-01T01:00:00.000Z', photo: 'b', gap_id: 5, estimated_from: null },
    { id: 3, plate: 'RGC-2313', direction: 'in', taken_at: '2026-12-02T01:00:00.000Z', photo: 'c', gap_id: 6, estimated_from: null },
  ]);
  assert.equal(s.length, 1);
  assert.equal(s[0].status, 'inside');
  assert.equal(s[0].entry_time, '2026-11-30T09:14:00.000Z');
  assert.equal(s[0].checks.length, 2);
  // 盤點才出現的車（推估進場）照舊：太久沒看到就另開一筆
  const t = pairSessions([
    { id: 1, plate: 'ABC-1234', direction: 'in', taken_at: '2026-11-30T09:14:00.000Z', photo: 'a' },
    { id: 2, plate: 'ABC-1234', direction: 'in', taken_at: '2026-12-02T01:00:00.000Z', photo: 'b', gap_id: 6, estimated_from: '2026-12-01T13:00:00.000Z' },
  ]);
  assert.deepEqual(t.map((x) => x.status).sort(), ['inside', 'missing_exit']);
});

test('繳費網站查到更早的進場時間就用它', () => {
  const ev = [
    { id: 1, plate: 'AHU-0197', direction: 'in', taken_at: '2026-12-15T01:02:34.000Z', photo: 'a.jpg', gap_id: 5, estimated_from: '2026-12-14T13:00:00.000Z', altob_entry_at: '2026-12-01T07:37:28.000Z' },
    { id: 2, plate: 'AHU-0197', direction: 'in', taken_at: '2026-12-16T01:00:00.000Z', photo: 'b.jpg', gap_id: 6 },
  ];
  const [s] = pairSessions(ev);
  assert.equal(s.entry_time, '2026-12-01T07:37:28.000Z');
  assert.equal(s.entry_altob, true);
  assert.equal(s.entry_estimated_from, null);
  assert.equal(s.entry_photo, 'a.jpg');
  assert.equal(s.status, 'inside');
});
