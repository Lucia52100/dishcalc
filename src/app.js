/*!
 * DishCalc 皿算 — local-only UI layer.
 * No analytics, network requests, or third-party scripts.
 */
(function () {
  'use strict';

  const engine = window.DishCalc;
  const STORAGE_KEY = 'dishcalc.state.v1';
  const MODES = ['seed', 'split', 'growth'];
  const SAVE_DELAY_MS = 160;

  const META = {
    seed: {
      modeLabel: '铺板配方',
      invalidHeadline: '当前输入无法得到有效配方',
    },
    split: {
      modeLabel: '传代分装',
      invalidHeadline: '当前输入无法完成分装计算',
    },
    growth: {
      modeLabel: '生长估算',
      invalidHeadline: '当前数据无法估算倍增时间',
    },
  };

  const $ = (id) => document.getElementById(id);
  const tabs = Array.from(document.querySelectorAll('.mode-tab'));
  const panels = Array.from(document.querySelectorAll('.mode-panel'));

  const form = $('calcForm');
  const saveState = $('saveState');
  const resultCard = $('resultCard');
  const resultStatus = $('resultStatus');
  const resultMode = $('resultMode');
  const resultHeadline = $('resultHeadline');
  const resultSubline = $('resultSubline');
  const errorBox = $('errorBox');
  const errorList = $('errorList');
  const resultContent = $('resultContent');
  const warningList = $('warningList');
  const stepsPanel = $('stepsPanel');
  const stepsList = $('stepsList');
  const copyResult = $('copyResult');
  const resetMode = $('resetMode');
  const toast = $('toast');
  const toastText = $('toastText');
  const toastAction = $('toastAction');
  const openIntro = $('openIntro');
  const introDialog = $('introDialog');
  const closeIntro = $('closeIntro');
  const closeIntroBottom = $('closeIntroBottom');

  let state = loadState();
  let activeMode = state.mode;
  let lastResult = null;
  let saveTimer = null;
  let toastTimer = null;
  let toastUndo = null;
  let storageWorks = true;
  let introReturnFocus = null;

  function freshState() {
    const values = {};
    MODES.forEach((mode) => { values[mode] = engine.defaultsFor(mode); });
    return { version: 1, mode: 'seed', values };
  }

  function loadState() {
    const base = freshState();
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== 1) return base;
      if (MODES.includes(parsed.mode)) base.mode = parsed.mode;
      MODES.forEach((mode) => {
        const saved = parsed.values && parsed.values[mode];
        if (!saved || typeof saved !== 'object') return;
        Object.keys(base.values[mode]).forEach((field) => {
          const value = saved[field];
          if ((typeof value === 'string' || typeof value === 'number') && String(value).length <= 64) {
            base.values[mode][field] = String(value);
          }
        });
      });
    } catch (error) {
      // A blocked or damaged storage entry must never block the calculator.
    }
    return base;
  }

  function saveNow() {
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      storageWorks = true;
      const time = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
      saveState.textContent = '已保存到本机 · ' + time;
      return true;
    } catch (error) {
      storageWorks = false;
      saveState.textContent = '本机保存不可用，当前仍可计算';
      return false;
    }
  }

  function scheduleSave() {
    if (saveTimer !== null) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(saveNow, SAVE_DELAY_MS);
  }

  function flushPendingSave() {
    if (saveTimer !== null) saveNow();
  }

  function syncInputs(mode) {
    const panel = $('panel-' + mode);
    panel.querySelectorAll('input[data-field]').forEach((input) => {
      input.value = state.values[mode][input.dataset.field] ?? '';
    });
  }

  function syncModeChrome() {
    tabs.forEach((tab) => {
      const selected = tab.dataset.mode === activeMode;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    panels.forEach((panel) => { panel.hidden = panel.dataset.mode !== activeMode; });
  }

  function setMode(mode, shouldFocusTab) {
    if (!MODES.includes(mode)) return;
    activeMode = mode;
    state.mode = mode;
    syncModeChrome();
    render();
    scheduleSave();
    if (shouldFocusTab) tabs.find((tab) => tab.dataset.mode === mode).focus();
  }

  function numeric(value) {
    return engine.formatNumber(value, value >= 100 ? 0 : 4);
  }

  function metricHtml(label, value, note) {
    return '<article class="metric"><p class="metric-label">' + label + '</p>' +
      '<p class="metric-value">' + value + '</p>' +
      (note ? '<p class="metric-note">' + note + '</p>' : '') + '</article>';
  }

  function seedView(result) {
    const v = result.values;
    const stockShort = v.stockVolumeMl > 0 && v.stockVolumeMl < 1;
    const stockValue = stockShort
      ? engine.formatNumber(v.stockVolumeMl * 1000, 3) + ' µL'
      : engine.formatVolume(v.stockVolumeMl);
    const stockNote = (stockShort ? engine.formatVolume(v.stockVolumeMl) + ' · ' : '') +
      '按 ' + engine.formatConcentration(v.stockConcentration) + ' 计';
    const metrics = [
      metricHtml('需配活细胞总数', engine.formatCells(v.totalCells), '每孔目标 × 孔数 × ' + engine.formatNumber(v.factor, 4) + '（额外加配余量）'),
      metricHtml('所用细胞悬液', stockValue, stockNote),
      metricHtml('补加完全培养基', engine.formatVolume(v.mediumVolumeMl), '拟配总体积 ' + engine.formatVolume(v.totalFinalVolumeMl) + ' − 所用悬液'),
    ].join('');

    let check = '';
    if (v.available) {
      if (v.available.sufficient) {
        check = '<div class="stock-check stock-check--ok"><span aria-hidden="true">✓</span><p><strong>现有悬液够用。</strong>现有 ' +
          engine.formatVolume(v.available.availableMl) + '，预计剩余约 ' + engine.formatVolume(v.available.remainingMl) + '。</p></div>';
      } else {
        check = '<div class="stock-check stock-check--short"><span aria-hidden="true">!</span><p><strong>现有悬液不足。</strong>现有 ' +
          engine.formatVolume(v.available.availableMl) + '，还差约 ' + engine.formatVolume(v.available.shortfallMl) + '；请先补足或重新核对方案。</p></div>';
      }
    }

    const headline = v.available && !v.available.sufficient
      ? '配方自洽，现有悬液还差 ' + engine.formatVolume(v.available.shortfallMl)
      : '拟配 ' + engine.formatVolume(v.totalFinalVolumeMl) + ' 总体系';
    const subline = '细胞悬液 ' + engine.formatVolumePair(v.stockVolumeMl) + ' + 完全培养基 ' +
      engine.formatVolume(v.mediumVolumeMl) + '。每孔仍按 ' + engine.formatCells(v.targetPerWell) + '、' +
      engine.formatNumber(v.wellVolumeUl, 4) + ' µL 计；多配的余量不进孔。';
    return { headline, subline, metrics: metrics + check };
  }

  function splitView(result) {
    const v = result.values;
    const metrics = [
      metricHtml('每瓶旧悬液', engine.formatVolume(v.inoculumPerFlaskMl), engine.formatVolumePair(v.inoculumPerFlaskMl)),
      metricHtml('每瓶新鲜培养基', engine.formatVolume(v.mediumPerFlaskMl), '终体积 ' + engine.formatVolume(v.volumePerFlaskMl) + ' − 每瓶接种量'),
      metricHtml('合计旧悬液', engine.formatVolumePair(v.totalInoculumMl), engine.formatNumber(v.flasks, 0) + ' 个容器 × ' + engine.formatVolume(v.inoculumPerFlaskMl)),
      metricHtml('合计新鲜培养基', engine.formatVolume(v.totalMediumMl), engine.formatNumber(v.flasks, 0) + ' 个容器 × ' + engine.formatVolume(v.mediumPerFlaskMl)),
    ].join('');
    const check = '<div class="stock-check stock-check--ok"><span aria-hidden="true">✓</span><p><strong>旧悬液够用。</strong>现有 ' +
      engine.formatVolume(v.stockVolumeMl) + '，预计剩余约 ' + engine.formatVolume(v.leftoverMl) +
      '。按实测浓度估算，每瓶约接种 ' + engine.formatCells(v.cellsPerFlask) + '。</p></div>';
    return {
      headline: '每瓶取 ' + engine.formatVolume(v.inoculumPerFlaskMl) + ' 旧悬液',
      subline: '按 1:' + engine.formatNumber(v.splitRatio, 4) + ' 体积比分为 ' + engine.formatNumber(v.flasks, 0) +
        ' 瓶，每瓶补 ' + engine.formatVolume(v.mediumPerFlaskMl) + ' 新鲜培养基，终体积 ' + engine.formatVolume(v.volumePerFlaskMl) + '。',
      metrics: metrics + check,
    };
  }

  function growthView(result) {
    const v = result.values;
    const metrics = [
      metricHtml('扩增倍数', engine.formatNumber(v.fold, 3) + ' ×', '结束计数 ÷ 起始计数'),
      metricHtml('群体倍增次数 PD', engine.formatNumber(v.populationDoublings, 3) + ' 次', 'log₂(扩增倍数)'),
      metricHtml('倍增时间 DT', engine.formatHours(v.doublingTimeHours), '间隔小时数 ÷ 群体倍增次数'),
    ].join('');
    return {
      headline: '倍增时间约 ' + engine.formatHours(v.doublingTimeHours),
      subline: engine.formatCells(v.startCount) + ' → ' + engine.formatCells(v.endCount) + '，间隔 ' +
        engine.formatHours(v.hours) + '：扩增 ' + engine.formatNumber(v.fold, 3) + ' 倍，相当于 ' +
        engine.formatNumber(v.populationDoublings, 3) + ' 次群体倍增。',
      metrics,
    };
  }

  function clearFieldErrors() {
    panels.forEach((panel) => {
      panel.querySelectorAll('input[data-field]').forEach((input) => {
        input.removeAttribute('aria-invalid');
        const wrap = input.closest('[data-field-wrap]');
        if (wrap) wrap.classList.remove('has-error');
        const message = $(input.id + '-error');
        if (message) {
          message.hidden = true;
          message.textContent = '';
        }
      });
    });
  }

  function markFieldError(field, message) {
    const panel = $('panel-' + activeMode);
    const input = panel.querySelector('input[data-field="' + field + '"]');
    if (!input) return;
    input.setAttribute('aria-invalid', 'true');
    const wrap = input.closest('[data-field-wrap]');
    if (wrap) wrap.classList.add('has-error');
    const errorEl = $(input.id + '-error');
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.hidden = false;
    }
  }

  function renderSteps(result) {
    const items = result.steps.map((step) => {
      const item = document.createElement('li');
      item.textContent = step;
      return item;
    });
    stepsList.replaceChildren(...items);
  }

  function renderWarnings(result) {
    const items = result.warnings.map((warning) => {
      const item = document.createElement('div');
      item.className = 'warning-item';
      item.textContent = warning.message;
      return item;
    });
    warningList.replaceChildren(...items);
    warningList.hidden = items.length === 0;
  }

  function renderInvalid(result) {
    const meta = META[activeMode];
    resultCard.dataset.state = 'invalid';
    resultStatus.textContent = '需要核对输入';
    resultMode.textContent = meta.modeLabel;
    resultHeadline.textContent = meta.invalidHeadline;
    resultSubline.textContent = '请先修正标出的输入项；修正后结果与公式会自动更新。';
    resultContent.replaceChildren();
    errorList.replaceChildren();
    const entries = Object.entries(result.errors || {});
    if (!entries.length) entries.push(['form', '当前输入暂时无法计算，请核对数值。']);
    entries.forEach(([field, message]) => {
      if (field !== 'form') markFieldError(field, message);
      const item = document.createElement('li');
      item.textContent = message;
      errorList.appendChild(item);
    });
    errorBox.hidden = false;
    warningList.hidden = true;
    warningList.replaceChildren();
    stepsList.replaceChildren();
    stepsPanel.hidden = true;
    stepsPanel.open = false;
    copyResult.disabled = true;
  }

  function renderValid(result) {
    const meta = META[activeMode];
    let view;
    if (activeMode === 'seed') view = seedView(result);
    else if (activeMode === 'split') view = splitView(result);
    else view = growthView(result);

    const limitedStock = activeMode === 'seed' && result.values.available && !result.values.available.sufficient;
    resultCard.dataset.state = limitedStock ? 'attention' : 'ready';
    resultStatus.textContent = limitedStock ? '悬液不足' : '已按当前输入更新';
    resultMode.textContent = meta.modeLabel;
    resultHeadline.textContent = view.headline;
    resultSubline.textContent = view.subline;
    resultContent.innerHTML = '<div class="metric-grid">' + view.metrics + '</div>';
    errorBox.hidden = true;
    errorList.replaceChildren();
    renderWarnings(result);
    renderSteps(result);
    stepsPanel.hidden = false;
    copyResult.disabled = false;
  }

  function render() {
    const result = engine.calculate(activeMode, state.values[activeMode]);
    lastResult = result;
    resultCard.dataset.mode = activeMode;
    clearFieldErrors();
    if (!result.ok) renderInvalid(result);
    else renderValid(result);
  }

  function handleInput(event) {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.dataset.field) return;
    const mode = input.closest('.mode-panel').dataset.mode;
    if (!Object.prototype.hasOwnProperty.call(state.values[mode], input.dataset.field)) return;
    state.values[mode][input.dataset.field] = input.value;
    render();
    scheduleSave();
  }

  function handleTabKeydown(event) {
    const current = tabs.indexOf(event.target);
    if (current < 0) return;
    let next = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % tabs.length;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (current - 1 + tabs.length) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    if (next === null) return;
    event.preventDefault();
    setMode(tabs[next].dataset.mode, true);
  }

  function hideToast() {
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = null;
    toast.hidden = true;
    toast.classList.remove('is-visible');
    toastUndo = null;
  }

  function showToast(message, actionLabel, action) {
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastText.textContent = message;
    toastUndo = typeof action === 'function' ? action : null;
    toastAction.hidden = !toastUndo;
    toastAction.textContent = toastUndo ? (actionLabel || '撤销') : '';
    toast.hidden = false;
    requestAnimationFrame(() => toast.classList.add('is-visible'));
    toastTimer = window.setTimeout(hideToast, toastUndo ? 6500 : 3000);
  }

  function copyWithFallback(text) {
    const proxy = document.createElement('textarea');
    proxy.value = text;
    proxy.setAttribute('readonly', '');
    proxy.className = 'clipboard-proxy';
    proxy.setAttribute('aria-hidden', 'true');
    document.body.appendChild(proxy);
    proxy.focus();
    proxy.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch (error) { copied = false; }
    proxy.remove();
    copyResult.focus({ preventScroll: true });
    return copied;
  }

  async function copyRecipe() {
    if (!lastResult || !lastResult.ok) return;
    const text = engine.buildRecipeText(lastResult);
    let copied = false;
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch (error) {
        copied = copyWithFallback(text);
      }
    } else {
      copied = copyWithFallback(text);
    }
    showToast(copied ? '计算结果已复制为纯文本，可粘贴到实验记录。' : '复制没有成功，请手动选中结果文字。');
  }

  function resetCurrentMode() {
    const mode = activeMode;
    const previous = { ...state.values[mode] };
    state.values[mode] = engine.defaultsFor(mode);
    syncInputs(mode);
    render();
    saveNow();
    showToast('已恢复「' + (mode === 'seed' ? '铺板' : mode === 'split' ? '传代' : '生长') + '」的默认数值。', '撤销', () => {
      state.values[mode] = previous;
      syncInputs(mode);
      render();
      saveNow();
      showToast('已撤销，恢复刚才的数值。');
    });
  }

  function introIsOpen() {
    return Boolean(introDialog && introDialog.hasAttribute('open'));
  }

  function openIntroDialog() {
    if (!introDialog || !openIntro || introIsOpen()) return;
    introReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : openIntro;
    document.documentElement.classList.add('dialog-open');
    openIntro.setAttribute('aria-expanded', 'true');
    if (typeof introDialog.showModal === 'function') {
      if (!introDialog.open) introDialog.showModal();
    } else {
      introDialog.setAttribute('open', '');
    }
    if (closeIntro) closeIntro.focus();
  }

  function finishIntroClose() {
    if (!introDialog || introIsOpen()) return;
    const wasMarked = document.documentElement.classList.contains('dialog-open');
    const wasExpanded = Boolean(openIntro && openIntro.getAttribute('aria-expanded') === 'true');
    document.documentElement.classList.remove('dialog-open');
    if (openIntro) openIntro.setAttribute('aria-expanded', 'false');
    // The native close event arrives separately; only the first pass restores focus.
    if (!wasMarked && !wasExpanded) return;
    const target = introReturnFocus && introReturnFocus !== document.body && document.contains(introReturnFocus)
      ? introReturnFocus
      : openIntro;
    introReturnFocus = null;
    if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
  }

  function closeIntroDialog() {
    if (!introDialog || !introIsOpen()) return;
    if (typeof introDialog.close === 'function' && introDialog.open) {
      introDialog.close();
    } else {
      introDialog.removeAttribute('open');
    }
    finishIntroClose();
  }

  function setupIntroDialog() {
    if (!introDialog || !openIntro || !closeIntro) return;
    openIntro.addEventListener('click', openIntroDialog);
    closeIntro.addEventListener('click', closeIntroDialog);
    if (closeIntroBottom) closeIntroBottom.addEventListener('click', closeIntroDialog);
    introDialog.addEventListener('close', finishIntroClose);
    introDialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeIntroDialog();
    });
    introDialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && introIsOpen()) {
        event.preventDefault();
        closeIntroDialog();
        return;
      }
      if (event.key === 'Tab' && introIsOpen()) {
        const focusable = Array.from(introDialog.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'))
          .filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
        if (!focusable.length) {
          event.preventDefault();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        // Native modal dialogs can let focus visit the document between ends; keep it inside explicitly.
        if (event.shiftKey && (active === first || active === introDialog || !introDialog.contains(active))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (active === last || active === introDialog || !introDialog.contains(active))) {
          event.preventDefault();
          first.focus();
        }
      }
    });
    introDialog.addEventListener('click', (event) => {
      if (event.target === introDialog) closeIntroDialog();
    });
  }

  function init() {
    if (!engine) {
      resultHeadline.textContent = '计算模块没有载入';
      resultSubline.textContent = '请刷新页面；如果仍然空白，请确认 src/calc.js 与页面位于同一目录。';
      copyResult.disabled = true;
      return;
    }
    MODES.forEach(syncInputs);
    syncModeChrome();
    try { window.localStorage.getItem(STORAGE_KEY); } catch (error) { storageWorks = false; }
    if (!storageWorks) saveState.textContent = '本机保存不可用，当前仍可计算';
    render();

    form.addEventListener('input', handleInput);
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => setMode(tab.dataset.mode, false));
      tab.addEventListener('keydown', handleTabKeydown);
    });
    copyResult.addEventListener('click', copyRecipe);
    resetMode.addEventListener('click', resetCurrentMode);
    setupIntroDialog();
    toastAction.addEventListener('click', () => {
      const action = toastUndo;
      hideToast();
      if (action) action();
    });
    window.addEventListener('pagehide', flushPendingSave);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushPendingSave();
    });

    if ('serviceWorker' in navigator && window.isSecureContext) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {
          // Offline installation is an enhancement; all calculations still work online.
        });
      }, { once: true });
    }
  }

  init();
})();
