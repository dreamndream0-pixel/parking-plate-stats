import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feeFor, billOf, summarizeFees, dailyReport, holidayChecker } from '../lib/fees.js';

const tw = (x) => new Date(Date.parse(x + '+08:00')).toISOString();
const twMs = (x) => Date.parse(x + '+08:00');
const OPT = { rate: 30, freeMin: 15, holidayRate: 40, isHoliday: holidayChecker(480), capWeekday: 200, capHoliday: 350 };

test('白天員工短暫離開：直接用拍照時間，不再推估', () => {
  // 12/2 09:00 進場，員工 10:00～10:20 離開期間出場，盤點記 10:20 → 停 80 分，3 段 × 30
  const s = [{ plate: 'S', status: 'done', entry_time: tw('2026-12-02T09:00'), exit_time: tw('2026-12-02T10:20'), exit_estimated_from: tw('2026-12-02T10:00'), monthly: null }];
  const r = summarizeFees(s, { now: twMs('2026-12-02T12:00'), ...OPT });
  assert.deepEqual(r.exited, { count: 1, amount: 90, free: 0, avgFee: 90, avgMin: 80 });
  assert.equal(r.estimated.count, 0);
});

test('晚上出場（早上盤點時已不在）→ 出場記員工離開 + 1 小時', () => {
  // 12/2 19:00 進場；員工 21:00 下班，12/3 08:50 盤點時不在 → 出場 12/2 22:00，3 小時 = 6 段 × 30 = 180
  const s = [{ plate: 'N', status: 'done', entry_time: tw('2026-12-02T19:00'), exit_time: tw('2026-12-03T08:50'), exit_estimated_from: tw('2026-12-02T21:00'), monthly: null }];
  const r = summarizeFees(s, { now: twMs('2026-12-03T12:00'), ...OPT });
  assert.equal(r.rows[0].exit_time, tw('2026-12-02T22:00'));
  assert.equal(r.rows[0].fee, 180);
  assert.equal(r.rows[0].rule, 'night');
  // 員工半夜才按離開（00:30）→ 記 01:30
  const s2 = [{ ...s[0], exit_estimated_from: tw('2026-12-03T00:30') }];
  assert.equal(billOf(s2[0], OPT).end, twMs('2026-12-03T01:30'));
  const d = dailyReport(s, { now: twMs('2026-12-03T12:00'), ...OPT });
  assert.deepEqual(d.map((x) => [x.date, x.revenue]), [['2026-12-02', 180], ['2026-12-03', 0]]);
});

test('過夜、早上盤點還在：進場那天算到 24:00，之後每天收上限', () => {
  // 週五 12/4 20:00 進場，週六早上盤點還在，週日 12/6 10:00 出場
  // 12/4：20:00～24:00 = 8 段 × 30 = 240 → 平日上限 200；12/5 假日上限 350；12/6 假日上限 350
  const s = { plate: 'O', status: 'done', entry_time: tw('2026-12-04T20:00'), exit_time: tw('2026-12-06T10:00'), monthly: null };
  const b = billOf(s, OPT);
  assert.deepEqual(b.perDay, { '2026-12-04': 200, '2026-12-05': 350, '2026-12-06': 350 });
  assert.equal(b.fee, 900);
  assert.equal(b.overnight, true);
  const d = dailyReport([s], { now: twMs('2026-12-06T12:00'), ...OPT });
  assert.deepEqual(d.map((x) => x.revenue), [200, 350, 350]);
  const r = summarizeFees([s], { now: twMs('2026-12-06T12:00'), ...OPT });
  assert.deepEqual(r.byDay, { holiday: 700, weekday: 200 });
});

test('下班時還在、之後沒再拍到 → 記當晚 22:00 出場；還沒到 22:00 就照算到現在', () => {
  const s = { plate: 'C', status: 'inside', entry_time: tw('2026-12-06T18:00'), last_seen: tw('2026-12-06T18:00'), exit_time: null, monthly: null };
  const before = summarizeFees([s], { now: twMs('2026-12-06T20:00'), ...OPT });
  assert.deepEqual(before.inside, { count: 1, amount: 160 }); // 2 小時假日 4 × 40
  const after = summarizeFees([s], { now: twMs('2026-12-07T08:00'), ...OPT });
  assert.equal(after.inside.count, 0);
  assert.equal(after.exited.count, 1);
  assert.equal(after.rows[0].exit_time, tw('2026-12-06T22:00'));
  assert.equal(after.rows[0].fee, 320); // 4 小時 × 80 → 假日上限 350 以內
  assert.equal(after.rows[0].rule, 'closing');
});

test('盤點才出現的車：拍照當下就是進場時間', () => {
  const s = { plate: 'E', status: 'done', entry_time: tw('2026-12-03T08:50'), entry_estimated_from: tw('2026-12-02T21:00'), exit_time: tw('2026-12-03T10:00'), monthly: null };
  const b = billOf(s, OPT);
  assert.equal(b.start, twMs('2026-12-03T08:50'));
  assert.equal(b.fee, 90); // 70 分 → 3 段
});

test('每天收入與使用率', () => {
  // 台灣 11/18：A 09:00–10:00（臨停 $30）、B 09:30–10:30（月租）、C 10:00 進場還在（現在 11:00，應收 $30）
  const now = Date.parse('2026-11-18T03:00:00Z');
  const sessions = [
    { plate: 'A', status: 'done', entry_time: '2026-11-18T01:00:00Z', exit_time: '2026-11-18T02:00:00Z', monthly: null },
    { plate: 'B', status: 'done', entry_time: '2026-11-18T01:30:00Z', exit_time: '2026-11-18T02:30:00Z', monthly: { mask: 'x' } },
    { plate: 'C', status: 'inside', entry_time: '2026-11-18T02:00:00Z', exit_time: null, monthly: null },
  ];
  const [d] = dailyReport(sessions, { from: '2026-11-17T16:00:00Z', to: '2026-11-18T16:00:00Z', now });
  assert.equal(d.date, '2026-11-18');
  assert.equal(d.today, true);
  assert.equal(d.entries, 3);
  assert.equal(d.monthlyEntries, 1);
  assert.equal(d.revenue, 30);
  assert.equal(d.pending, 30);
  assert.equal(d.peak, 2); // 09:30–10:00 A+B；10:00 A 走 C 進，仍 2 台
  assert.deepEqual(d.hourly.slice(9, 11), [1.5, 1.5]);
  assert.equal(d.openFrom, 9);
  assert.equal(d.openTo, 11);
  assert.equal(d.avgInside, 1.5);
});

test('每半小時收費，15 分鐘內免費', () => {
  assert.equal(feeFor(10), 0);
  assert.equal(feeFor(15), 0);
  assert.equal(feeFor(16), 15);
  assert.equal(feeFor(30), 15);
  assert.equal(feeFor(31), 30);
  assert.equal(feeFor(40, { rate: 10 }), 20);
});

test('合計：月租不收、在場算到現在', () => {
  const now = Date.parse('2026-11-18T08:00:00Z');
  const sessions = [
    { plate: 'AAA-1111', status: 'done', entry_time: '2026-11-18T01:00:00Z', exit_time: '2026-11-18T02:10:00Z', monthly: null },
    { plate: 'BBB-2222', status: 'done', entry_time: '2026-11-18T01:00:00Z', exit_time: '2026-11-18T01:10:00Z', monthly: null },
    { plate: 'CCC-3333', status: 'done', entry_time: '2026-11-18T01:00:00Z', exit_time: '2026-11-18T05:00:00Z', monthly: { mask: 'CC***33' } },
    { plate: 'DDD-4444', status: 'inside', entry_time: '2026-11-18T07:00:00Z', exit_time: null, monthly: null },
    { plate: 'EEE-5555', status: 'missing_entry', entry_time: null, exit_time: '2026-11-18T03:00:00Z', monthly: null },
  ];
  const r = summarizeFees(sessions, { now });
  assert.deepEqual(r.exited, { count: 2, amount: 45, free: 1, avgFee: 23, avgMin: 40 });
  assert.deepEqual(r.inside, { count: 1, amount: 30 });
  assert.equal(r.total, 75);
  assert.equal(r.monthly, 1);
  assert.equal(r.missingEntry, 1);
});

test('假日費率：六日與國定假日，跨日分段算', () => {
  const opts = { rate: 15, holidayRate: 20, isHoliday: holidayChecker(480, ['2026-12-25']) };
  const at = (s) => Date.parse(s + '+08:00');
  assert.equal(feeFor(60, opts, at('2026-12-02T10:00')), 30); // 週三
  assert.equal(feeFor(60, opts, at('2026-12-05T10:00')), 40); // 週六
  assert.equal(feeFor(60, opts, at('2026-12-06T22:00')), 40); // 週日
  assert.equal(feeFor(60, opts, at('2026-12-25T10:00')), 40); // 指定國定假日（週五）
  assert.equal(feeFor(15, opts, at('2026-12-05T10:00')), 0);
  assert.equal(feeFor(120, opts, at('2026-12-04T23:00')), 70); // 週五 23 點停 2 小時：30＋40
  assert.equal(feeFor(120, opts, at('2026-12-06T23:00')), 70); // 週日 → 週一
  const iso = (s) => new Date(at(s)).toISOString();
  const sessions = [
    { plate: 'A', status: 'done', entry_time: iso('2026-12-04T23:00'), exit_time: iso('2026-12-05T01:00'), monthly: null },
    { plate: 'B', status: 'inside', entry_time: iso('2026-12-05T10:00'), exit_time: null, monthly: null },
  ];
  const now = at('2026-12-05T11:00');
  const r = summarizeFees(sessions, { now, ...opts });
  assert.equal(r.total, 110);
  assert.deepEqual(r.byDay, { holiday: 80, weekday: 30 });
  const days = dailyReport(sessions, { now, ...opts });
  assert.deepEqual(days.map((d) => [d.date, d.holiday, d.revenue, d.pending]), [['2026-12-04', false, 30, 0], ['2026-12-05', true, 40, 40]]);
  assert.equal(summarizeFees(sessions, { now }).byDay, null);
});

test('每日最高上限：平日、假日分開，半夜 12 點重新算', () => {
  const opts = { rate: 15, holidayRate: 20, isHoliday: holidayChecker(480), capWeekday: 200, capHoliday: 250 };
  const at = (s) => Date.parse(s + '+08:00');
  assert.equal(feeFor(6 * 60, opts, at('2026-12-02T08:00')), 180); // 沒到上限
  assert.equal(feeFor(10 * 60, opts, at('2026-12-02T08:00')), 200); // 平日 300 → 200
  assert.equal(feeFor(10 * 60, opts, at('2026-12-05T08:00')), 250); // 假日 400 → 250
  assert.equal(feeFor(26 * 60, opts, at('2026-12-02T08:00')), 400); // 兩個平日：200＋200
  assert.equal(feeFor(26 * 60, opts, at('2026-12-04T08:00')), 450); // 週五 200＋週六 250
  assert.equal(feeFor(10 * 60, { ...opts, capWeekday: 0 }, at('2026-12-02T08:00')), 300); // 沒填
  // 沒有假日費率的場地，假日上限一樣有效
  assert.equal(feeFor(10 * 60, { ...opts, holidayRate: undefined, capHoliday: 220 }, at('2026-12-05T08:00')), 220);
  const iso = (s) => new Date(at(s)).toISOString();
  const s = [{ plate: 'A', status: 'done', entry_time: iso('2026-12-02T08:00'), exit_time: iso('2026-12-02T18:00'), monthly: null }];
  const r = summarizeFees(s, { now: at('2026-12-02T20:00'), ...opts });
  assert.equal(r.total, 200);
  assert.equal(r.rows[0].capped, true);
  assert.equal(dailyReport(s, { now: at('2026-12-02T20:00'), ...opts })[0].revenue, 200);
});

test('推估車的停車時間範圍：最短（拍到進場到出場）～最長（員工離開時就進場）', async () => {
  const { durationRange } = await import('../lib/fees.js');
  const s = { entry_time: '2026-12-04T00:54:28Z', exit_time: '2026-12-04T01:08:50Z', entry_estimated_from: '2026-12-03T13:00:04Z' };
  assert.deepEqual(durationRange(s), { min: 14, max: 729 });
  assert.equal(durationRange({ entry_time: s.entry_time, exit_time: s.exit_time }), null);
});

test('員工 20:30 下班：晚上出場記 21:30，不是 22:00', () => {
  const leaves = [{ start_at: tw('2026-12-02T20:30'), end_at: tw('2026-12-03T08:50'), audit_done: true }];
  // 盤點記的 estimated_from 是最後一次拍到（20:40），員工實際 20:30 離開 → 21:30
  const s = { plate: 'L', status: 'done', entry_time: tw('2026-12-02T19:00'), exit_time: tw('2026-12-03T08:50'), exit_estimated_from: tw('2026-12-02T20:40'), monthly: null };
  const b = billOf(s, { ...OPT, leaves });
  assert.equal(b.end, twMs('2026-12-02T21:30'));
  assert.equal(b.rule, 'night');
  assert.equal(b.leave, twMs('2026-12-02T20:30'));
  assert.equal(b.fee, 150); // 2.5 小時 = 5 段 × 30
  const r = summarizeFees([s], { now: twMs('2026-12-03T12:00'), ...OPT, leaves });
  assert.equal(r.rows[0].exit_time, tw('2026-12-02T21:30'));
  assert.equal(r.rows[0].leave_at, tw('2026-12-02T20:30'));
  // 員工 17:00 就離開、隔天早上才盤點 → 18:00
  const early = [{ start_at: tw('2026-12-02T17:00'), end_at: tw('2026-12-03T08:50'), audit_done: true }];
  const s2 = { ...s, entry_time: tw('2026-12-02T15:00'), exit_estimated_from: tw('2026-12-02T17:00') };
  assert.equal(billOf(s2, { ...OPT, leaves: early }).end, twMs('2026-12-02T18:00'));
  // 出場不會晚於盤點拍到不在的時間
  const short = { ...s, exit_time: tw('2026-12-02T21:10'), exit_estimated_from: tw('2026-12-02T20:45') };
  assert.equal(billOf(short, { ...OPT, leaves: [{ start_at: tw('2026-12-02T20:45'), end_at: tw('2026-12-02T21:10'), audit_done: true }] }).end, twMs('2026-12-02T21:10'));
});

test('下班時還在、員工 20:30 離開還沒盤點 → 21:30 起記出場', () => {
  const s = { plate: 'K', status: 'inside', entry_time: tw('2026-12-02T18:00'), last_seen: tw('2026-12-02T18:00'), exit_time: null, monthly: null };
  const leaves = [{ start_at: tw('2026-12-02T20:30'), end_at: null, audit_done: false }];
  const at2100 = billOf(s, { ...OPT, leaves }, twMs('2026-12-02T21:00'));
  assert.equal(at2100.closed, false); // 還沒到 21:30，照算到現在
  const b = billOf(s, { ...OPT, leaves }, twMs('2026-12-02T21:40'));
  assert.equal(b.closed, true);
  assert.equal(b.end, twMs('2026-12-02T21:30'));
  assert.equal(b.rule, 'closing');
  assert.equal(b.leave, twMs('2026-12-02T20:30'));
});

test('白天短暫離開不算下班；離開到 22:00 還沒回來就算下班', () => {
  const s = { plate: 'D', status: 'inside', entry_time: tw('2026-12-02T09:00'), last_seen: tw('2026-12-02T09:00'), exit_time: null, monthly: null };
  const lunch = [{ start_at: tw('2026-12-02T12:00'), end_at: null, audit_done: false }];
  assert.equal(billOf(s, { ...OPT, leaves: lunch }, twMs('2026-12-02T14:00')).closed, false);
  const b = billOf(s, { ...OPT, leaves: [{ start_at: tw('2026-12-02T17:00'), end_at: null, audit_done: false }] }, twMs('2026-12-02T22:05'));
  assert.equal(b.end, twMs('2026-12-02T18:00'));
  // 已經盤點完的空檔不再用（車還在場內＝盤點時有拍到）
  const done = [{ start_at: tw('2026-12-02T20:30'), end_at: tw('2026-12-02T20:50'), audit_done: true }];
  assert.equal(billOf(s, { ...OPT, leaves: done }, twMs('2026-12-03T08:00')).end, twMs('2026-12-02T22:00'));
});
