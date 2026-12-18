'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const calc = require('../src/calc.js');

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
}

test('铺板默认示例：含额外加配余量的总细胞、总体积、悬液和培养基自洽', () => {
  const result = calc.calculateSeed(calc.defaultsFor('seed'));
  assert.equal(result.ok, true);
  close(result.values.totalCells, 66000);
  close(result.values.totalFinalVolumeMl, 3.3);
  close(result.values.stockVolumeMl, 0.066);
  close(result.values.mediumVolumeMl, 3.234);
  close(result.values.stockVolumeMl + result.values.mediumVolumeMl, result.values.totalFinalVolumeMl);
  assert.equal(result.values.available.sufficient, true);
  close(result.values.available.remainingMl, 1.934);
  assert.match(result.steps.join('\n'), /66 µL/);
  assert.match(calc.buildRecipeText(result), /3\.234 mL/);
});

test('铺板 96 孔不加配余量的示例计算正确', () => {
  const result = calc.calculateSeed({
    targetPerWell: '10000', wells: '96', wellVolumeUl: '100',
    stockConcentration: '1000000', overagePercent: '0', availableUl: '',
  });
  assert.equal(result.ok, true);
  close(result.values.totalCells, 960000);
  close(result.values.totalFinalVolumeMl, 9.6);
  close(result.values.stockVolumeMl, 0.96);
  close(result.values.mediumVolumeMl, 8.64);
  assert.equal(result.values.available, null);
  assert.deepEqual(result.warnings, []);
});

test('铺板加配余量同时作用于所需细胞和配制总体积', () => {
  const result = calc.calculateSeed({
    targetPerWell: '20000', wells: '12', wellVolumeUl: '250',
    stockConcentration: '500000', overagePercent: '20', availableUl: '5000',
  });
  assert.equal(result.ok, true);
  close(result.values.totalCells, 288000);
  close(result.values.totalFinalVolumeMl, 3.6);
  close(result.values.stockVolumeMl, 0.576);
  close(result.values.mediumVolumeMl, 3.024);
  assert.equal(result.values.available.sufficient, true);
});

test('铺板现有悬液不足给出差额而不是悄悄改配方', () => {
  const result = calc.calculateSeed({
    targetPerWell: '10000', wells: '6', wellVolumeUl: '500',
    stockConcentration: '1000000', overagePercent: '10', availableUl: '50',
  });
  assert.equal(result.ok, true);
  assert.equal(result.values.available.sufficient, false);
  close(result.values.available.shortfallMl, 0.016);
  assert.equal(result.warnings[0].code, 'limited-stock');
  assert.match(result.warnings[0].message, /少 0\.016 mL/);
});

test('铺板目标浓度过高导致悬液体积大于终体积时报错', () => {
  const result = calc.calculateSeed({
    targetPerWell: '1000000', wells: '1', wellVolumeUl: '100',
    stockConcentration: '1000000', overagePercent: '0', availableUl: '',
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.form, /超过配制总体积/);
  assert.equal(result.values, null);
});

test('铺板恰好用满终体积允许，微量正差用容差处理', () => {
  const exact = calc.calculateSeed({
    targetPerWell: '100000', wells: '1', wellVolumeUl: '100',
    stockConcentration: '1000000', overagePercent: '0', availableUl: '',
  });
  assert.equal(exact.ok, true);
  close(exact.values.stockVolumeMl, 0.1);
  close(exact.values.mediumVolumeMl, 0);
});

test('传代默认示例：1:3、每瓶 5 mL、两瓶', () => {
  const result = calc.calculateSplit(calc.defaultsFor('split'));
  assert.equal(result.ok, true);
  close(result.values.inoculumPerFlaskMl, 5 / 3);
  close(result.values.mediumPerFlaskMl, 10 / 3);
  close(result.values.totalInoculumMl, 10 / 3);
  close(result.values.totalMediumMl, 20 / 3);
  close(result.values.totalFinalVolumeMl, 10);
  close(result.values.leftoverMl, 8 / 3);
  close(result.values.cellsPerFlask, 1666666.6666666665);
  close(result.values.totalInoculatedCells, 3333333.333333333);
  close(result.values.inoculumPerFlaskMl + result.values.mediumPerFlaskMl, 5);
  assert.match(calc.buildRecipeText(result), /每瓶旧悬液/);
});

test('传代 1:r 表示终体系中有 1/r 旧悬液，r 越大接种越稀', () => {
  const oneToTwo = calc.calculateSplit({
    stockConcentration: '800000', stockVolumeMl: '10',
    splitRatio: '2', volumePerFlaskMl: '10', flasks: '2',
  });
  const oneToFive = calc.calculateSplit({
    stockConcentration: '800000', stockVolumeMl: '10',
    splitRatio: '5', volumePerFlaskMl: '10', flasks: '2',
  });
  assert.equal(oneToTwo.ok, true);
  assert.equal(oneToFive.ok, true);
  close(oneToTwo.values.inoculumPerFlaskMl, 5);
  close(oneToFive.values.inoculumPerFlaskMl, 2);
  assert.ok(oneToFive.values.cellsPerFlask < oneToTwo.values.cellsPerFlask);
  close(oneToTwo.values.totalInoculumMl, 10);
  assert.equal(oneToTwo.warnings[0].code, 'no-leftover');
});

test('传代旧悬液不足时报错并指明所需与现有', () => {
  const result = calc.calculateSplit({
    stockConcentration: '1000000', stockVolumeMl: '5',
    splitRatio: '2', volumePerFlaskMl: '10', flasks: '2',
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.stockVolumeMl, /需要旧悬液 10 mL/);
  assert.match(result.errors.stockVolumeMl, /超过现有 5 mL/);
});

test('倍增时间：8 倍增长用 48 h，PD=3、DT=16 h', () => {
  const result = calc.calculateGrowth({ startCount: '100000', endCount: '800000', hours: '48' });
  assert.equal(result.ok, true);
  close(result.values.fold, 8);
  close(result.values.populationDoublings, 3);
  close(result.values.doublingTimeHours, 16);
  assert.match(calc.buildRecipeText(result), /倍增时间 16 h/);
});

test('倍增时间：非整数扩增按对数计算，起始浓度为 0 会拒绝', () => {
  const result = calc.calculateGrowth({ startCount: '2', endCount: '5', hours: '24' });
  assert.equal(result.ok, true);
  close(result.values.populationDoublings, Math.log2(2.5));
  close(result.values.doublingTimeHours, 24 / Math.log2(2.5));
  const zeroStart = calc.calculateGrowth({ startCount: '0', endCount: '5', hours: '24' });
  assert.equal(zeroStart.ok, false);
  assert.ok(zeroStart.errors.startCount);
});

test('生长输入不支持零增长或负增长来估算倍增时间', () => {
  const equal = calc.calculateGrowth({ startCount: '100', endCount: '100', hours: '24' });
  const declined = calc.calculateGrowth({ startCount: '100', endCount: '80', hours: '24' });
  assert.equal(equal.ok, false);
  assert.match(equal.errors.endCount, /没有净增长/);
  assert.equal(declined.ok, false);
  assert.match(declined.errors.endCount, /低于起始/);
});

test('空值、NaN、Infinity、非整数孔数与越界值逐字段报错', () => {
  const missing = calc.calculateSeed({});
  assert.equal(missing.ok, false);
  // availableUl 是可选项；其余五个必填项逐字段报错。
  assert.equal(Object.keys(missing.errors).length, 5);
  for (const message of Object.values(missing.errors)) assert.match(message, /需要填写一个有效数字/);

  const badNumbers = calc.calculateSeed({
    targetPerWell: 'NaN', wells: '1.5', wellVolumeUl: '-1',
    stockConcentration: 'Infinity', overagePercent: '51', availableUl: 'abc',
  });
  assert.equal(badNumbers.ok, false);
  assert.equal(Object.keys(badNumbers.errors).length, 6);
  assert.match(badNumbers.errors.wells, /整数/);
  assert.match(badNumbers.errors.wellVolumeUl, /应在/);
  assert.match(badNumbers.errors.overagePercent, /0–50/);
  assert.match(calc.calculateSplit({ ...calc.defaultsFor('split'), splitRatio: '1' }).errors.splitRatio, /1\.01–100/);
  assert.match(calc.calculateGrowth({ ...calc.defaultsFor('growth'), hours: '0' }).errors.hours, /0\.1/);
});

test('可选现有悬液留空不算错误，填 0 则按不足提示', () => {
  const blank = calc.calculateSeed({ ...calc.defaultsFor('seed'), availableUl: '   ' });
  assert.equal(blank.ok, true);
  assert.equal(blank.values.available, null);
  const zero = calc.calculateSeed({ ...calc.defaultsFor('seed'), availableUl: '0' });
  assert.equal(zero.ok, true);
  assert.equal(zero.values.available.sufficient, false);
  close(zero.values.available.shortfallMl, 0.066);
});

test('所有默认值都是字符串、可独立复制，不改写冻结表', () => {
  const seed = calc.defaultsFor('seed');
  assert.notEqual(seed, calc.DEFAULTS.seed);
  assert.notEqual(seed, calc.defaultsFor('seed'));
  seed.wells = '99';
  assert.equal(calc.defaultsFor('seed').wells, '6');
  for (const mode of Object.keys(calc.DEFAULTS)) {
    assert.equal(calc.calculate(mode, calc.defaultsFor(mode)).ok, true);
  }
  assert.throws(() => calc.defaultsFor('other'), /未知/);
  assert.throws(() => calc.calculate('other', {}), /未知/);
});

test('报告文字是纯文本且不含 HTML 或正文数据上传逻辑', () => {
  for (const mode of Object.keys(calc.DEFAULTS)) {
    const result = calc.calculate(mode, calc.defaultsFor(mode));
    const text = calc.buildRecipeText(result);
    assert.ok(text.startsWith('【皿算'));
    assert.ok(text.includes('请按实验室 SOP'));
    assert.ok(text.includes('不构成医疗建议'));
    assert.ok(!/[<>]/.test(text));
  }
  assert.equal(calc.buildRecipeText({ ok: false }), '');
});

test('加配余量的名称与口径：50% 可用，超过 50% 判错，不把它误称为实际损耗率', () => {
  const atLimit = calc.calculateSeed({
    targetPerWell: '10000', wells: '1', wellVolumeUl: '1000',
    stockConcentration: '1000000', overagePercent: '50', availableUl: '',
  });
  assert.equal(atLimit.ok, true);
  close(atLimit.values.factor, 1.5);
  close(atLimit.values.totalCells, 15000);
  close(atLimit.values.totalFinalVolumeMl, 1.5);
  close(atLimit.values.stockVolumeMl, 0.015);
  close(atLimit.values.mediumVolumeMl, 1.485);
  assert.match(atLimit.steps.join('\n'), /额外加配余量/);
  assert.match(calc.buildRecipeText(atLimit), /额外加配余量 50%/);
  const over = calc.calculateSeed({ ...calc.defaultsFor('seed'), overagePercent: '50.1' });
  assert.equal(over.ok, false);
  assert.match(over.errors.overagePercent, /额外加配余量应在 0–50 之间/);
});

test('评审边界：传代 1:2 每瓶 2000 µL、3 瓶、现有 5 mL 时各体积与细胞数', () => {
  const result = calc.calculateSplit({
    stockConcentration: '1000000', stockVolumeMl: '5',
    splitRatio: '2', volumePerFlaskMl: '2', flasks: '3',
  });
  assert.equal(result.ok, true);
  close(result.values.inoculumPerFlaskMl, 1);
  close(result.values.mediumPerFlaskMl, 1);
  close(result.values.totalInoculumMl, 3);
  close(result.values.totalMediumMl, 3);
  close(result.values.leftoverMl, 2);
  close(result.values.cellsPerFlask, 1000000);
  close(result.values.totalInoculatedCells, 3000000);
});

test('评审边界：传代按三瓶合计判断旧悬液不足，并报告缺口', () => {
  const result = calc.calculateSplit({
    stockConcentration: '1000000', stockVolumeMl: '1.2',
    splitRatio: '4', volumePerFlaskMl: '2', flasks: '3',
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.stockVolumeMl, /需要旧悬液 1\.5 mL/);
  assert.match(result.errors.stockVolumeMl, /超过现有 1\.2 mL/);
});

test('生长结果附带指数增长模型适用边界，不把它包装成健康判断', () => {
  const result = calc.calculateGrowth(calc.defaultsFor('growth'));
  assert.equal(result.ok, true);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings[0].code, 'growth-model');
  assert.match(result.warnings[0].message, /指数增长模型估算/);
  assert.match(result.warnings[0].message, /不能据此判断健康/);
  assert.match(calc.buildRecipeText(result), /注意：倍增时间只是/);
});
