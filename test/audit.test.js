import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditReport } from '../lib/audit.js';

const gap = { id: 1, start_at: '2026-12-01T02:00:00.000Z', end_at: '2026-12-01T02:30:00.000Z' };
let id = 0;
const ev = (plate, hm, x = {}) => ({ id: ++id, plate, direction: 'in', taken_at: `2026-12-01T${hm}:00.000Z`, gap_id: null, estimated_from: null, ...x });

test('盤點有拍到的車不算出場（照片早於按回來也一樣）', () => {
  const r = auditReport([ev('AAA-1111', '01:00'), ev('BBB-2222', '01:00'), ev('AAA-1111', '02:20', { gap_id: 1 })], gap);
  assert.deepEqual(r.gone, ['BBB-2222']);
});
test('盤點照片誤用相簿進場上傳：離開後有拍到就算在場', () => {
  const r = auditReport([ev('AAA-1111', '01:00'), ev('AAA-1111', '02:20'), ev('BBB-2222', '01:00')], gap);
  assert.deepEqual(r.gone, ['BBB-2222']);
});
test('一張都沒拍：全部列出來讓人確認', () => {
  const r = auditReport([ev('AAA-1111', '01:00')], gap);
  assert.equal(r.audited, 0);
  assert.deepEqual(r.gone, ['AAA-1111']);
});
test('車牌差一個字：提示疑似讀錯', () => {
  const r = auditReport([ev('ABC-1230', '01:00'), ev('ABC-1280', '02:20', { gap_id: 1, estimated_from: gap.start_at })], gap);
  assert.deepEqual(r.similar, [['ABC-1230', 'ABC-1280']]);
});
