import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEnrollInfo, rocPeriod, ticketOf, stationOf, parsePasted, isYouparkingUrl } from '../lib/youparking.js';

const html = `<h1>116年度台中西屯區綠美圖停車場小客車平日租月票抽籤線上登記</h1><table class="info-table"><thead><tr><th>籤號</th></tr></thead><tbody><tr><td data-label="籤號">0001號</td><td data-label="欲承租人">詹○葳</td><td data-label="承租車號">BEF-9887</td><td data-label="聯絡電話">096****195</td><td data-label="身分">一般</td></tr><tr><td data-label="籤號">0014號</td><td data-label="欲承租人">吳○川</td><td data-label="承租車號">7050-f8</td><td data-label="聯絡電話">098****566</td><td data-label="身分">一般</td></tr></tbody></table>`;

test('讀俥亭登記名單', () => {
  const r = parseEnrollInfo(html);
  assert.equal(r.title, '116年度台中西屯區綠美圖停車場小客車平日租月票抽籤線上登記');
  assert.deepEqual(r.rows[0], { lot_no: '0001', name: '詹○葳', plate: 'BEF-9887', phone: '096****195', kind: '一般' });
  assert.equal(r.rows[1].plate, '7050-F8');
  assert.deepEqual(rocPeriod(r.title), { period: '116年度', start_date: '2027-01-01', end_date: '2027-12-31' });
  assert.equal(ticketOf(r.title), '平日');
  assert.deepEqual(stationOf(r.title), { name: '綠美圖停車場', area: '台中西屯區' });
});

test('貼上的名單', () => {
  const rows = parsePasted('籤號\t欲承租人\t承租車號\n0006號\t廖○毅\tBSH-6308\t097****717\t一般\n亂七八糟\n王小明, ABC-1234');
  assert.deepEqual(rows[0], { plate: 'BSH-6308', name: '廖○毅', phone: '097****717', kind: '一般', lot_no: '0006' });
  assert.equal(rows[1].plate, 'ABC-1234');
  assert.equal(rows[1].name, '王小明');
  assert.equal(rows.length, 2);
});

test('只接受俥亭網址', () => {
  assert.ok(isYouparkingUrl('https://www.youparking.com.tw/enroll-info.php?id=1230'));
  assert.ok(!isYouparkingUrl('https://evil.example/enroll-info.php?id=1230'));
  assert.ok(!isYouparkingUrl('https://www.youparking.com.tw/enroll-info.php?id=abc'));
});
