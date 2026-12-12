/**
 * 黄金测试：守住「数字只有一份口径」这条红线。
 *
 * 用手写的迷你 XML 跑完整的 analyze → range 链路，不依赖真实导出包。
 *   npm test   （或 node --test tests/）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAggregator, feedLine, finalize } from '../js/analyze.js';
import { pick, spanOf } from '../js/range.js';
import { attr, lines, parseDate, sleepNightKey } from '../js/parse.js';
import { openZip } from '../js/zip.js';

const Q = 'HKQuantityTypeIdentifier';

function rec(type, value, start, unit) {
  return '<Record type="' + Q + type + '" value="' + value + '"' +
    (unit ? ' unit="' + unit + '"' : '') +
    ' startDate="' + start + '" endDate="' + start + '" sourceName="Watch"/>';
}

const XML = [
  rec('HeartRate', 65, '2026-10-01 08:00:00 +0800', 'count/min'),
  rec('HeartRate', 60, '2026-11-18 08:00:00 +0800', 'count/min'),
  rec('HeartRate', 80, '2026-11-18 09:00:00 +0800', 'count/min'),
  rec('HeartRate', 100, '2026-11-19 08:00:00 +0800', 'count/min'),
  rec('RestingHeartRate', 55, '2026-11-18 07:00:00 +0800', 'count/min'),
  rec('RestingHeartRate', 65, '2026-11-18 09:00:00 +0800', 'count/min'),
  rec('RestingHeartRate', 72, '2026-11-19 07:00:00 +0800', 'count/min'),
  rec('HeartRateVariabilitySDNN', 40, '2026-11-18 07:00:00 +0800', 'ms'),
  rec('HeartRateVariabilitySDNN', 80, '2026-11-18 09:00:00 +0800', 'ms'),
  rec('HeartRateVariabilitySDNN', 30, '2026-11-19 07:00:00 +0800', 'ms'),
  rec('PhysicalEffort', 2.0, '2026-11-18 08:00:00 +0800', 'kcal/(hr·kg)'),
  rec('PhysicalEffort', 4.0, '2026-11-18 09:00:00 +0800', 'kcal/(hr·kg)'),
  rec('PhysicalEffort', 6.0, '2026-11-19 08:00:00 +0800', 'kcal/(hr·kg)'),
  rec('OxygenSaturation', 0.98, '2026-11-18 02:00:00 +0800', '%'),
  rec('OxygenSaturation', 0.91, '2026-11-19 02:00:00 +0800', '%'),
  rec('StepCount', 3000, '2026-11-18 12:00:00 +0800', 'count'),
  rec('StepCount', 5000, '2026-11-19 12:00:00 +0800', 'count'),
  rec('DistanceWalkingRunning', 2.5, '2026-11-18 12:00:00 +0800', 'km'),
  rec('ActiveEnergyBurned', 300, '2026-11-18 12:00:00 +0800', 'kcal'),
  rec('HeadphoneAudioExposure', 70, '2026-11-18 10:00:00 +0800', 'dB(A)'),
  rec('HeadphoneAudioExposure', 88, '2026-11-18 11:00:00 +0800', 'dB(A)'),
  rec('BodyMass', 70, '2026-11-18 07:00:00 +0800', 'kg'),
  // 故意放一个当前不认识的类型，验证它会被记下来而不是消失
  rec('SomeBrandNewType', 1, '2026-11-18 07:00:00 +0800', ''),
].join('\n');

function build() {
  const agg = createAggregator();
  for (const line of XML.split('\n')) feedLine(agg, line);
  return finalize(agg);
}

const sum = (byDay, key) => Object.values(byDay).reduce((a, o) => a + (o[key] || 0), 0);

test('byDay 求和 = 顶层值（心率 / 血氧 / 步数）', () => {
  const r = build();
  assert.equal(sum(r.byDay, 'hrN'), r.hr.n);
  assert.equal(sum(r.byDay, 'spo2N'), r.spo2.n);
  assert.equal(Math.round(sum(r.byDay, 'steps')), r.steps.total);
});

test('spo2.max 是真实最大值，不是「每日最低值里的最高」', () => {
  const r = build();
  assert.equal(r.spo2.max, 98);          // 0.98 * 100
  assert.equal(r.spo2.min, 91);
  const all = pick(r, r.firstDate, r.lastDate);
  assert.equal(all.spo2.max, 98);
});

test('pick(全量) 与 finalize 完全一致', () => {
  const r = build();
  const all = pick(r, r.firstDate, r.lastDate);
  assert.equal(all.days, r.days);
  assert.equal(all.hr.n, r.hr.n);
  assert.equal(all.hr.avg, r.hr.avg);
  assert.equal(all.hp.n, r.hp.n);
  assert.equal(all.hp.avg, r.hp.avg);
  assert.equal(all.steps.n, r.steps.n);
  assert.equal(all.steps.total, r.steps.total);
  assert.equal(all.dist.total, r.dist.total);
  assert.equal(all.rhr.n, r.rhr.n);
  assert.equal(all.rhr.avg, r.rhr.avg);
  assert.deepEqual(all.rhr.day, r.rhr.day);
  assert.equal(all.hrv.n, r.hrv.n);
  assert.equal(all.hrv.avg, r.hrv.avg);
  assert.deepEqual(all.effort.day, r.effort.day);
});

test('pick 兼容没有 rhrN/hrvN 的旧版 report.json', () => {
  const r = build();
  const legacy = structuredClone(r);
  for (const d in legacy.byDay) {
    delete legacy.byDay[d].rhrN;
    delete legacy.byDay[d].rhrS;
    delete legacy.byDay[d].hrvN;
    delete legacy.byDay[d].hrvS;
  }
  const sliced = pick(legacy, legacy.firstDate, legacy.lastDate);
  assert.equal(sliced.rhr.n, 2);
  assert.equal(sliced.hrv.n, 2);
  assert.ok(sliced.rhr.avg > 0 && sliced.hrv.avg > 0);
});

test('切范围只缩小假设成立的子集', () => {
  const r = build();
  const one = pick(r, '2026-11-19', '2026-11-19');
  assert.equal(one.days, 1);
  assert.equal(one.hr.n, 1);
  assert.equal(one.steps.total, 5000);
  assert.equal(one.spo2.max, 91);
  assert.equal(one.unknownTypes, r.unknownTypes); // 全量字段原样带过去
});

test('未识别的 Record 类型会被记下来', () => {
  const r = build();
  const hit = r.unknownTypes.find(([t]) => t === Q + 'SomeBrandNewType');
  assert.ok(hit, '未知类型应当出现在 unknownTypes 里');
  assert.equal(hit[1], 1);
});

test('预设范围的锚点是数据最后一天，不是系统今天', () => {
  const r = build();
  const week = spanOf(r, '7d');
  assert.equal(week.to, r.lastDate);
  assert.equal(week.from, '2026-11-13');
  const month = spanOf(r, '1m');
  assert.equal(month.from, '2026-10-21');
  const all = spanOf(r, 'all');
  assert.equal(all.from, r.firstDate);
});

test('parseDate 保留原始时区偏移', () => {
  assert.equal(parseDate('2026-11-19 08:00:00 +0800'), Date.UTC(2026, 10, 19, 0, 0, 0));
  assert.equal(parseDate('2026-11-19 08:00:00 -0500'), Date.UTC(2026, 10, 19, 13, 0, 0));
  assert.ok(Number.isNaN(parseDate('not a date')));
});

test('凌晨的睡眠归到前一天', () => {
  assert.equal(sleepNightKey('2026-11-19 03:00:00 +0800'), '2026-11-18');
  assert.equal(sleepNightKey('2026-11-19 23:30:00 +0800'), '2026-11-19');
  assert.equal(sleepNightKey('2026-11-01 01:00:00 +0800'), '2026-10-31');
});

test('attr 只匹配独立属性名，不误匹配后缀', () => {
  const tag = '<Record subtype="wrong" type="right" x_unit="bad" unit="km"/>';
  assert.equal(attr(tag, 'type'), 'right');
  assert.equal(attr(tag, 'unit'), 'km');
  assert.equal(attr('type="head"', 'type'), 'head');
});

test('lines 自动剔除 CRLF 里的回车符', async () => {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(enc.encode('line1\r\nline2\r\nline3\r'));
      c.close();
    },
  });
  const out = [];
  for await (const l of lines(stream)) out.push(l);
  assert.deepEqual(out, ['line1', 'line2', 'line3']);
});

test('openZip 对无效文件与 ZIP64 明确报错', async () => {
  await assert.rejects(() => openZip(new Blob(['not a zip'])), /不是有效的 ZIP/);
  // 构造一个最小 EOCD，把 cdOffset 设为 0xFFFFFFFF 触发 ZIP64 拒绝
  const eocd = new Uint8Array(22);
  const v = new DataView(eocd.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint32(16, 0xFFFFFFFF, true);
  await assert.rejects(() => openZip(new Blob([eocd])), /ZIP64/);
});