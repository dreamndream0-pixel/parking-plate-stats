import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitPlate, parseFee, fetchFee, isMonthlyFee, pickCandidates, checkKey } from '../lib/altob.js';

const OK = (amount, mins) => ({ StatusCode: 200, Msg: '成功', Data: { CalcDateTime: '2026-12-15T17:03:48+08:00', ResponseQueryParkingRecords: null, CalcTemporaryParkingFeeModel: { CarType: 'C', EntryDateTime: '2026-12-11T22:41:29', ParkingMins: mins, Amount: amount, TotalFee: 0 } } });

test('車牌拆成前後兩段', () => {
  assert.deepEqual(splitPlate('BRH-9221'), { carNo1: 'BRH', carNo2: '9221' });
  assert.deepEqual(splitPlate('5931-qn'), { carNo1: '5931', carNo2: 'QN' });
  assert.equal(splitPlate('BRH9221'), null);
  assert.equal(splitPlate(''), null);
});

test('讀 altob 回應的應繳金額', () => {
  assert.deepEqual(parseFee(OK(830, 5422)), { ok: true, amount: 830, mins: 5422, entry: '2026-12-11T22:41:29', msg: '成功' });
  assert.equal(parseFee({ StatusCode: 400, Msg: '查無進場資料，請洽服務人員', Data: null }).ok, false);
  assert.equal(parseFee({ StatusCode: 200, Msg: '成功', Data: null }).ok, false);
  assert.equal(parseFee(null).ok, false);
});

test('金額 0 而且停超過 15 分鐘才算月租', () => {
  assert.equal(isMonthlyFee(parseFee(OK(0, 300))), true);
  assert.equal(isMonthlyFee(parseFee(OK(0, 10))), false); // 還在免費時間內
  assert.equal(isMonthlyFee(parseFee(OK(30, 300))), false);
  assert.equal(isMonthlyFee({ ok: false }), false);
});

test('送出的內容跟繳費頁一樣', async () => {
  let sent;
  const fetchImpl = async (url, opt) => {
    sent = { url, opt };
    return new Response(JSON.stringify(OK(0, 100)));
  };
  const r = await fetchFee('BRH-9221', '40671', { fetchImpl });
  assert.equal(r.amount, 0);
  assert.equal(sent.opt.method, 'POST');
  assert.deepEqual(JSON.parse(sent.opt.body), { carNo1: 'BRH', carNo2: '9221', serialNumber: '', SiteId: '40671', PlateNo: 'BRH9221' });
  await assert.rejects(fetchFee('BRH-9221', '40671', { fetchImpl: async () => new Response('busy', { status: 503 }) }), /altob 503/);
});

test('只挑在場內、進場超過 15 分鐘、12 小時內、不是月租、還沒查過的車', () => {
  const now = Date.parse('2026-12-15T09:00:00Z');
  const ago = (min) => new Date(now - min * 60e3).toISOString();
  let id = 0;
  const ev = (plate, direction, min) => ({ id: ++id, plate, direction, taken_at: ago(min), photo: '' });
  const events = [
    ev('AAA-1111', 'in', 30), // 要查
    ev('BBB-2222', 'in', 10), // 還不到 15 分鐘
    ev('CCC-3333', 'in', 60), ev('CCC-3333', 'out', 20), // 已離場
    ev('DDD-4444', 'in', 30), // 已在月租名單
    ev('EEE-5555', 'in', 14 * 60), // 太久以前進場
    ev('FFF-6666', 'in', 40), // 查過了
    ev('GGG-7777', 'in', 40), // 查不到 3 次了
    ev('HHH-8888', 'in', 40), // 查不到 1 次，再試
    ev('IIII888', 'in', 40), // 車牌沒有 -，不查
  ];
  const key = (plate) => checkKey({ plate, entry_time: events.find((e) => e.plate === plate).taken_at });
  const checked = new Map([
    [key('FFF-6666'), { tries: 1, done: true }],
    [key('GGG-7777'), { tries: 3, done: false }],
    [key('HHH-8888'), { tries: 1, done: false }],
  ]);
  const picked = pickCandidates(events, { now, checked, isMonthly: (p) => p === 'DDD-4444' }).map((s) => s.plate).sort();
  assert.deepEqual(picked, ['AAA-1111', 'HHH-8888']);
});
