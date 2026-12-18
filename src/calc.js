/*!
 * DishCalc 皿算 — pure calculation engine.
 * Works in the browser (window.DishCalc) and Node.js (module.exports).
 * No DOM, network, clock, random or storage access belongs in this file.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.DishCalc = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LIMITS = Object.freeze({
    seed: Object.freeze({
      targetPerWell: Object.freeze({ min: 1, max: 1e8 }),
      wells: Object.freeze({ min: 1, max: 1000 }),
      wellVolumeUl: Object.freeze({ min: 0.1, max: 100000 }),
      stockConcentration: Object.freeze({ min: 1, max: 1e9 }),
      // 这是相对目标的额外加配余量，不是实际损耗率。
      overagePercent: Object.freeze({ min: 0, max: 50 }),
      availableUl: Object.freeze({ min: 0, max: 1e7 }),
    }),
    split: Object.freeze({
      stockConcentration: Object.freeze({ min: 1, max: 1e9 }),
      stockVolumeMl: Object.freeze({ min: 0.01, max: 1000 }),
      splitRatio: Object.freeze({ min: 1.01, max: 100 }),
      volumePerFlaskMl: Object.freeze({ min: 0.01, max: 1000 }),
      flasks: Object.freeze({ min: 1, max: 1000 }),
    }),
    growth: Object.freeze({
      startCount: Object.freeze({ min: 1, max: 1e15 }),
      endCount: Object.freeze({ min: 1, max: 1e15 }),
      hours: Object.freeze({ min: 0.1, max: 1000000 }),
    }),
  });

  const DEFAULTS = Object.freeze({
    seed: Object.freeze({
      targetPerWell: '10000',
      wells: '6',
      wellVolumeUl: '500',
      stockConcentration: '1000000',
      overagePercent: '10',
      availableUl: '2000',
    }),
    split: Object.freeze({
      stockConcentration: '1000000',
      stockVolumeMl: '6',
      splitRatio: '3',
      volumePerFlaskMl: '5',
      flasks: '2',
    }),
    growth: Object.freeze({
      startCount: '100000',
      endCount: '800000',
      hours: '48',
    }),
  });

  const TOLERANCE = 1e-10;

  function defaultsFor(mode) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULTS, mode)) {
      throw new TypeError('未知的计算模式：' + mode);
    }
    return { ...DEFAULTS[mode] };
  }

  function parseNumeric(raw) {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
    if (typeof raw !== 'string' || raw.trim() === '') return null;
    const value = Number(raw.trim());
    return Number.isFinite(value) ? value : null;
  }

  function readField(raw, label, limits, options, errors, key) {
    const value = parseNumeric(raw);
    if (value === null) {
      errors[key] = label + '需要填写一个有效数字。';
      return null;
    }
    if (options.integer && !Number.isInteger(value)) {
      errors[key] = label + '必须是整数。';
      return null;
    }
    if (value < limits.min || value > limits.max) {
      errors[key] = label + '应在 ' + formatPlain(limits.min) + '–' + formatPlain(limits.max) + ' 之间。';
      return null;
    }
    return value;
  }

  function formatNumber(value, maxFractionDigits) {
    if (!Number.isFinite(value)) return '—';
    if (Object.is(value, -0)) value = 0;
    const digits = maxFractionDigits === undefined ? 4 : maxFractionDigits;
    if (value !== 0 && Math.abs(value) < 1e-7) return value.toExponential(3);
    return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: digits }).format(value);
  }

  function formatPlain(value) {
    if (!Number.isFinite(value)) return '—';
    if (value !== 0 && (Math.abs(value) < 0.001 || Math.abs(value) >= 1e9)) {
      return value.toExponential(2).replace('e+', ' × 10^').replace('e-', ' × 10^-');
    }
    return String(Number(value.toFixed(8)));
  }

  function formatVolume(ml) {
    if (!Number.isFinite(ml)) return '—';
    const abs = Math.abs(ml);
    let digits = 4;
    if (abs >= 100) digits = 2;
    else if (abs >= 1) digits = 3;
    else if (abs >= 0.0001) digits = 4;
    else digits = 6;
    return formatNumber(ml, digits) + ' mL';
  }

  function formatVolumePair(ml) {
    if (!Number.isFinite(ml)) return '—';
    if (ml > 0 && ml < 1) return formatVolume(ml) + '（' + formatNumber(ml * 1000, 4) + ' µL）';
    return formatVolume(ml);
  }

  function formatCells(value) {
    if (!Number.isFinite(value)) return '—';
    return formatNumber(value, value >= 1 && Math.abs(value - Math.round(value)) < 1e-7 ? 0 : 1) + ' 个';
  }

  function formatConcentration(value) {
    if (!Number.isFinite(value)) return '—';
    return formatNumber(value, 3) + ' 个/mL';
  }

  function formatHours(value) {
    if (!Number.isFinite(value)) return '—';
    return formatNumber(value, 2) + ' h';
  }

  function failure(mode, errors, inputs, warnings) {
    return {
      ok: false,
      mode,
      inputs: inputs || null,
      errors,
      warnings: warnings || [],
      values: null,
      steps: [],
    };
  }

  function calculateSeed(raw) {
    const input = raw || {};
    const mode = 'seed';
    const errors = {};
    const limits = LIMITS.seed;
    const targetPerWell = readField(input.targetPerWell, '每孔目标活细胞数', limits.targetPerWell, {}, errors, 'targetPerWell');
    const wells = readField(input.wells, '孔数', limits.wells, { integer: true }, errors, 'wells');
    const wellVolumeUl = readField(input.wellVolumeUl, '每孔终体积', limits.wellVolumeUl, {}, errors, 'wellVolumeUl');
    const stockConcentration = readField(input.stockConcentration, '细胞悬液浓度', limits.stockConcentration, {}, errors, 'stockConcentration');
    const overagePercent = readField(input.overagePercent, '额外加配余量', limits.overagePercent, {}, errors, 'overagePercent');
    let availableUl = null;
    if (input.availableUl !== undefined && input.availableUl !== null && String(input.availableUl).trim() !== '') {
      availableUl = readField(input.availableUl, '现有悬液体积', limits.availableUl, {}, errors, 'availableUl');
    }
    if (Object.keys(errors).length) return failure(mode, errors);

    const inputs = { targetPerWell, wells, wellVolumeUl, stockConcentration, overagePercent, availableUl };
    const factor = 1 + overagePercent / 100;
    const totalCells = targetPerWell * wells * factor;
    const totalFinalVolumeMl = (wellVolumeUl * wells * factor) / 1000;
    const stockVolumeMl = totalCells / stockConcentration;
    if (stockVolumeMl > totalFinalVolumeMl + TOLERANCE * Math.max(1, totalFinalVolumeMl)) {
      errors.form = '按当前浓度，所需细胞悬液 ' + formatVolume(stockVolumeMl) + ' 超过配制总体积 ' + formatVolume(totalFinalVolumeMl) + '。请提高悬液浓度或降低每孔目标细胞数。';
      return failure(mode, errors, inputs);
    }

    const mediumVolumeMl = Math.max(0, totalFinalVolumeMl - stockVolumeMl);
    const perWellStockUl = (targetPerWell / stockConcentration) * 1000;
    const warnings = [];
    let available = null;
    if (availableUl !== null) {
      const availableMl = availableUl / 1000;
      const shortfallMl = stockVolumeMl - availableMl;
      available = {
        availableUl,
        availableMl,
        shortfallMl: Math.max(0, shortfallMl),
        remainingMl: Math.max(0, availableMl - stockVolumeMl),
        sufficient: shortfallMl <= TOLERANCE * Math.max(1, stockVolumeMl),
      };
      if (!available.sufficient) {
        warnings.push({
          code: 'limited-stock',
          message: '现有悬液约 ' + formatVolume(availableMl) + '，比所需少 ' + formatVolume(shortfallMl) + '。请提高浓度、补充悬液或减少铺板量。',
        });
      }
    }

    const values = {
      targetPerWell,
      wells,
      wellVolumeUl,
      stockConcentration,
      overagePercent,
      factor,
      totalCells,
      totalFinalVolumeMl,
      stockVolumeMl,
      mediumVolumeMl,
      perWellStockUl,
      perWellCells: targetPerWell,
      available,
    };
    const steps = [
      '总需活细胞 = 每孔目标 × 孔数 × (1 + 额外加配余量)',
      '　　　　　= ' + formatCells(targetPerWell) + ' × ' + formatNumber(wells, 0) + ' × ' + formatNumber(factor, 4) + ' = ' + formatCells(totalCells),
      '细胞悬液体积 = 总需活细胞 ÷ 悬液浓度',
      '　　　　　　　= ' + formatCells(totalCells) + ' ÷ ' + formatConcentration(stockConcentration) + ' = ' + formatVolumePair(stockVolumeMl),
      '配制总体积 = 每孔终体积 × 孔数 × (1 + 额外加配余量)',
      '　　　　　　= ' + formatNumber(wellVolumeUl, 4) + ' µL × ' + formatNumber(wells, 0) + ' × ' + formatNumber(factor, 4) + ' = ' + formatVolume(totalFinalVolumeMl),
      '补加完全培养基 = 配制总体积 − 细胞悬液体积',
      '　　　　　　　= ' + formatVolume(totalFinalVolumeMl) + ' − ' + formatVolume(stockVolumeMl) + ' = ' + formatVolume(mediumVolumeMl),
    ];
    return { ok: true, mode, inputs, errors: {}, warnings, values, steps };
  }

  function calculateSplit(raw) {
    const input = raw || {};
    const mode = 'split';
    const errors = {};
    const limits = LIMITS.split;
    const stockConcentration = readField(input.stockConcentration, '现有悬液浓度', limits.stockConcentration, {}, errors, 'stockConcentration');
    const stockVolumeMl = readField(input.stockVolumeMl, '现有悬液体积', limits.stockVolumeMl, {}, errors, 'stockVolumeMl');
    const splitRatio = readField(input.splitRatio, '传代比例分母 r', limits.splitRatio, {}, errors, 'splitRatio');
    const volumePerFlaskMl = readField(input.volumePerFlaskMl, '每个新容器终体积', limits.volumePerFlaskMl, {}, errors, 'volumePerFlaskMl');
    const flasks = readField(input.flasks, '新容器数', limits.flasks, { integer: true }, errors, 'flasks');
    if (Object.keys(errors).length) return failure(mode, errors);

    const inputs = { stockConcentration, stockVolumeMl, splitRatio, volumePerFlaskMl, flasks };
    const inoculumPerFlaskMl = volumePerFlaskMl / splitRatio;
    const mediumPerFlaskMl = volumePerFlaskMl - inoculumPerFlaskMl;
    const totalInoculumMl = inoculumPerFlaskMl * flasks;
    const totalMediumMl = mediumPerFlaskMl * flasks;
    const totalFinalVolumeMl = volumePerFlaskMl * flasks;
    if (totalInoculumMl > stockVolumeMl + TOLERANCE * Math.max(1, stockVolumeMl)) {
      errors.stockVolumeMl = '这些新容器需要旧悬液 ' + formatVolume(totalInoculumMl) + '，超过现有 ' + formatVolume(stockVolumeMl) + '。请减少新容器数或调整传代比例／终体积。';
      return failure(mode, errors, inputs);
    }

    const leftoverMl = Math.max(0, stockVolumeMl - totalInoculumMl);
    const warnings = [];
    if (leftoverMl <= TOLERANCE * Math.max(1, stockVolumeMl)) {
      warnings.push({ code: 'no-leftover', message: '会刚好用完全部旧悬液。实际操作请预留移液余量，并先核对实测浓度。' });
    }
    const cellsPerFlask = stockConcentration * inoculumPerFlaskMl;
    const totalInoculatedCells = stockConcentration * totalInoculumMl;
    const values = {
      stockConcentration,
      stockVolumeMl,
      splitRatio,
      volumePerFlaskMl,
      flasks,
      inoculumPerFlaskMl,
      mediumPerFlaskMl,
      totalInoculumMl,
      totalMediumMl,
      totalFinalVolumeMl,
      leftoverMl,
      cellsPerFlask,
      totalInoculatedCells,
    };
    const steps = [
      '每瓶接种旧悬液 = 每瓶终体积 ÷ r',
      '　　　　　　　= ' + formatVolume(volumePerFlaskMl) + ' ÷ ' + formatNumber(splitRatio, 4) + ' = ' + formatVolumePair(inoculumPerFlaskMl),
      '每瓶新鲜培养基 = 每瓶终体积 − 每瓶接种量',
      '　　　　　　　= ' + formatVolume(volumePerFlaskMl) + ' − ' + formatVolume(inoculumPerFlaskMl) + ' = ' + formatVolume(mediumPerFlaskMl),
      '合计旧悬液 = 每瓶接种量 × 新容器数 = ' + formatVolume(inoculumPerFlaskMl) + ' × ' + formatNumber(flasks, 0) + ' = ' + formatVolumePair(totalInoculumMl),
      '合计培养基 = 每瓶培养基 × 新容器数 = ' + formatVolume(mediumPerFlaskMl) + ' × ' + formatNumber(flasks, 0) + ' = ' + formatVolume(totalMediumMl),
      '合计终体积 = 每瓶终体积 × 新容器数 = ' + formatVolume(volumePerFlaskMl) + ' × ' + formatNumber(flasks, 0) + ' = ' + formatVolume(totalFinalVolumeMl),
      '每瓶接种细胞数 ≈ 悬液浓度 × 每瓶接种量 = ' + formatConcentration(stockConcentration) + ' × ' + formatVolume(inoculumPerFlaskMl) + ' = ' + formatCells(cellsPerFlask),
    ];
    return { ok: true, mode, inputs, errors: {}, warnings, values, steps };
  }

  function calculateGrowth(raw) {
    const input = raw || {};
    const mode = 'growth';
    const errors = {};
    const limits = LIMITS.growth;
    const startCount = readField(input.startCount, '起始细胞数 N₀', limits.startCount, {}, errors, 'startCount');
    const endCount = readField(input.endCount, '结束细胞数 Nₜ', limits.endCount, {}, errors, 'endCount');
    const hours = readField(input.hours, '培养间隔', limits.hours, {}, errors, 'hours');
    if (Object.keys(errors).length) return failure(mode, errors);

    const inputs = { startCount, endCount, hours };
    if (endCount <= startCount) {
      errors.endCount = endCount === startCount
        ? '结束细胞数与起始相同，没有净增长，无法估算正倍增时间。'
        : '结束细胞数低于起始细胞数，不能按指数增长模型估算倍增时间；请核对计数或培养状态。';
      return failure(mode, errors, inputs);
    }

    const fold = endCount / startCount;
    const populationDoublings = Math.log2(fold);
    const doublingTimeHours = hours / populationDoublings;
    const warning = {
      code: 'growth-model',
      message: '倍增时间只是该区间的指数增长模型估算：要求近似恒定速率、无明显细胞丢失或体积变化、取样具代表性且间隔准确。非指数期只能视为表观值，不能据此判断健康、污染或是否适合传代。',
    };
    const values = { startCount, endCount, hours, fold, populationDoublings, doublingTimeHours };
    const steps = [
      '扩增倍数 = 结束计数 ÷ 起始计数 = ' + formatNumber(endCount, 2) + ' ÷ ' + formatNumber(startCount, 2) + ' = ' + formatNumber(fold, 4) + ' ×',
      '群体倍增次数 PD = log₂(扩增倍数) = log₂(' + formatNumber(fold, 4) + ') = ' + formatNumber(populationDoublings, 4),
      '倍增时间 DT = 间隔小时数 ÷ PD = ' + formatHours(hours) + ' ÷ ' + formatNumber(populationDoublings, 4) + ' = ' + formatHours(doublingTimeHours),
    ];
    return { ok: true, mode, inputs, errors: {}, warnings: [warning], values, steps };
  }

  function calculate(mode, raw) {
    if (mode === 'seed') return calculateSeed(raw);
    if (mode === 'split') return calculateSplit(raw);
    if (mode === 'growth') return calculateGrowth(raw);
    throw new TypeError('未知的计算模式：' + mode);
  }

  function buildRecipeText(result) {
    if (!result || !result.ok) return '';
    const v = result.values;
    const lines = [];
    if (result.mode === 'seed') {
      lines.push('【皿算 · 铺板】');
      lines.push('每孔 ' + formatCells(v.targetPerWell) + ' × ' + formatNumber(v.wells, 0) + ' 孔，每孔终体积 ' + formatNumber(v.wellVolumeUl, 4) + ' µL，额外加配余量 ' + formatNumber(v.overagePercent, 4) + '%。');
      lines.push('需配活细胞：' + formatCells(v.totalCells));
      lines.push('所用细胞悬液：' + formatVolumePair(v.stockVolumeMl) + '（按 ' + formatConcentration(v.stockConcentration) + ' 计）');
      lines.push('补加完全培养基：' + formatVolume(v.mediumVolumeMl));
      lines.push('配制总体积：' + formatVolume(v.totalFinalVolumeMl));
      if (v.available) {
        lines.push('现有悬液：' + formatVolume(v.available.availableMl) + '；' + (v.available.sufficient ? '足够，剩余约 ' + formatVolume(v.available.remainingMl) + '。' : '不足，还差约 ' + formatVolume(v.available.shortfallMl) + '。'));
      }
    } else if (result.mode === 'split') {
      lines.push('【皿算 · 传代】');
      lines.push('按 1:' + formatNumber(v.splitRatio, 4) + ' 分装 ' + formatNumber(v.flasks, 0) + ' 个新容器，每个终体积 ' + formatVolume(v.volumePerFlaskMl) + '。');
      lines.push('每瓶旧悬液：' + formatVolumePair(v.inoculumPerFlaskMl) + '；每瓶新鲜培养基：' + formatVolume(v.mediumPerFlaskMl));
      lines.push('合计旧悬液：' + formatVolumePair(v.totalInoculumMl) + '；合计新鲜培养基：' + formatVolume(v.totalMediumMl));
      lines.push('现有悬液 ' + formatVolume(v.stockVolumeMl) + '，预计剩余 ' + formatVolume(v.leftoverMl) + '。');
      lines.push('每瓶接种细胞数约 ' + formatCells(v.cellsPerFlask) + '（按 ' + formatConcentration(v.stockConcentration) + ' 计）。');
    } else if (result.mode === 'growth') {
      lines.push('【皿算 · 生长】');
      lines.push(formatNumber(v.startCount, 2) + ' → ' + formatNumber(v.endCount, 2) + '，间隔 ' + formatHours(v.hours) + '。');
      lines.push('扩增 ' + formatNumber(v.fold, 4) + ' 倍；群体倍增 ' + formatNumber(v.populationDoublings, 4) + ' 次；倍增时间 ' + formatHours(v.doublingTimeHours) + '。');
    }
    if (result.warnings.length) {
      for (const warning of result.warnings) lines.push('注意：' + warning.message);
    }
    lines.push('仅为按输入与页面公式得到的算术估算，不替代实验方案；请按实验室 SOP、试剂说明、实测浓度和移液习惯复核，不构成医疗建议。');
    return lines.join('\n');
  }

  return Object.freeze({
    VERSION: '1.0.0',
    LIMITS,
    DEFAULTS,
    defaultsFor,
    calculate,
    calculateSeed,
    calculateSplit,
    calculateGrowth,
    buildRecipeText,
    formatNumber,
    formatVolume,
    formatVolumePair,
    formatCells,
    formatConcentration,
    formatHours,
  });
});
