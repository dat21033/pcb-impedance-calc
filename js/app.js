import {
  DEFAULT_MASK_ER,
  DEFAULT_MASK_THICKNESS_MM,
  PARAM_BOUNDS_MM,
  calculateImpedance,
  clamp,
  evaluateDFM,
  milToMm,
  mmToMil,
  sanitizeParams,
  solveTraceWidth,
} from './math.js';
import {
  IMPEDANCE_TARGETS,
  STACKUP_PRESETS,
  getStackupPreset,
  matchesStackupPreset,
} from './presets.js';
import { createSvgCrossSectionRenderer } from './svgRenderer.js';
import { createSweepChartRenderer } from './chartRenderer.js';

const STORAGE_KEY = 'pcb-impedance-calc:state:v1';

const DEFAULT_STATE = Object.freeze({
  unit: 'mm',
  mode: 'single',
  solverMode: 'forward', // 'forward' | 'synthesis'
  presetId: 'jlc-3313-1oz',
  widthMm: 0.17,
  spacingMm: 0.15,
  heightMm: 0.0994,
  thicknessMm: 0.035,
  er: 4.1,
  maskEnabled: false,
  maskEr: DEFAULT_MASK_ER,
  maskThicknessMm: DEFAULT_MASK_THICKNESS_MM,
  targetZ: 50,
});

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw);
    const merged = {
      ...DEFAULT_STATE,
      ...parsed,
      unit: parsed.unit === 'mil' ? 'mil' : 'mm',
      solverMode: parsed.solverMode === 'synthesis' ? 'synthesis' : 'forward',
    };
    const cleanGeom = sanitizeParams(merged);
    return {
      ...merged,
      ...cleanGeom,
      targetZ: clamp(Number(merged.targetZ), PARAM_BOUNDS_MM.targetZ.min, PARAM_BOUNDS_MM.targetZ.max, 50),
      presetId: STACKUP_PRESETS.some((p) => p.id === merged.presetId) ? merged.presetId : 'custom',
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function formatUnitValue(mm, unit, kind = 'length') {
  if (kind === 'er' || kind === 'targetZ') {
    return Number(mm).toFixed(2);
  }
  if (unit === 'mil') {
    return mmToMil(mm).toFixed(2);
  }
  return Number(mm).toFixed(4);
}

function formatAltValue(mm, currentUnit, suffix = '') {
  if (currentUnit === 'mil') {
    return `${mm.toFixed(4)} mm${suffix}`;
  }
  return `${mmToMil(mm).toFixed(2)} mil${suffix}`;
}

function parseNumericDraft(text) {
  const normalized = text.trim().replace(',', '.');
  if (normalized === '' || normalized === '.' || normalized === '-' || normalized === '-.') {
    return { valid: false, value: NaN };
  }
  const num = Number(normalized);
  if (!Number.isFinite(num)) {
    return { valid: false, value: NaN };
  }
  return { valid: true, value: num };
}

function initApp() {
  let state = loadState();
  let lastSolverFeedback = null;
  let toastTimer = null;

  // DOM Elements
  const el = {
    unitMmBtn: document.getElementById('unit-mm-btn'),
    unitMilBtn: document.getElementById('unit-mil-btn'),
    resetBtn: document.getElementById('reset-btn'),
    copyRuleBtn: document.getElementById('copy-rule-btn'),
    copyRuleLabel: document.getElementById('copy-rule-label'),

    modeSingleBtn: document.getElementById('mode-single-btn'),
    modeDiffBtn: document.getElementById('mode-diff-btn'),
    solverForwardBtn: document.getElementById('solver-forward-btn'),
    solverSynthesisBtn: document.getElementById('solver-synthesis-btn'),
    solverBadge: document.getElementById('solver-badge'),

    targetPresets: document.getElementById('target-presets'),
    targetModeHint: document.getElementById('target-mode-hint'),
    inputTargetZ: document.getElementById('input-targetZ'),
    solveNowBtn: document.getElementById('solve-now-btn'),
    solverStatus: document.getElementById('solver-status'),

    stackupSelect: document.getElementById('stackup-select'),
    stackupDesc: document.getElementById('stackup-desc'),
    presetStatusBadge: document.getElementById('preset-status-badge'),
    unitIndicator: document.getElementById('unit-indicator'),

    rowWidth: document.getElementById('row-width'),
    rowSpacing: document.getElementById('row-spacing'),
    autoWBadge: document.getElementById('auto-w-badge'),
    spacingDisabledTag: document.getElementById('spacing-disabled-tag'),

    sliderWidth: document.getElementById('slider-width'),
    inputWidth: document.getElementById('input-width'),
    altWidth: document.getElementById('alt-width'),

    sliderSpacing: document.getElementById('slider-spacing'),
    inputSpacing: document.getElementById('input-spacing'),
    altSpacing: document.getElementById('alt-spacing'),

    sliderHeight: document.getElementById('slider-height'),
    inputHeight: document.getElementById('input-height'),
    altHeight: document.getElementById('alt-height'),

    sliderThickness: document.getElementById('slider-thickness'),
    inputThickness: document.getElementById('input-thickness'),
    altThickness: document.getElementById('alt-thickness'),

    sliderEr: document.getElementById('slider-er'),
    inputEr: document.getElementById('input-er'),
    altEr: document.getElementById('alt-er'),

    toggleMask: document.getElementById('toggle-mask'),
    maskFields: document.getElementById('mask-fields'),
    maskDeltaBadge: document.getElementById('mask-delta-badge'),
    inputMaskEr: document.getElementById('input-mask-er'),
    inputMaskThickness: document.getElementById('input-mask-thickness'),
    maskEffectNote: document.getElementById('mask-effect-note'),

    primaryLabel: document.getElementById('primary-label'),
    valPrimaryZ: document.getElementById('val-primary-z'),
    targetDiffPill: document.getElementById('target-diff-pill'),
    valMaskComparison: document.getElementById('val-mask-comparison'),

    lblM1: document.getElementById('lbl-m1'),
    valM1: document.getElementById('val-m1'),
    lblM2: document.getElementById('lbl-m2'),
    valM2: document.getElementById('val-m2'),
    lblM3: document.getElementById('lbl-m3'),
    valM3: document.getElementById('val-m3'),
    lblM4: document.getElementById('lbl-m4'),
    valM4: document.getElementById('val-m4'),
    lblM5: document.getElementById('lbl-m5'),
    valM5: document.getElementById('val-m5'),
    lblM6: document.getElementById('lbl-m6'),
    valM6: document.getElementById('val-m6'),

    svgContainer: document.getElementById('svg-cross-section-container'),
    svgAspectBadge: document.getElementById('svg-aspect-badge'),
    chartContainer: document.getElementById('sweep-chart-container'),
    sensitivityBadge: document.getElementById('sensitivity-badge'),

    dfmOverallBadge: document.getElementById('dfm-overall-badge'),
    dfmList: document.getElementById('dfm-list'),
    toast: document.getElementById('toast'),
  };

  // Populate stackup select & target preset chips once
  STACKUP_PRESETS.forEach((preset) => {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.name;
    el.stackupSelect.appendChild(opt);
  });

  const targetChipMap = new Map();
  IMPEDANCE_TARGETS.forEach((t) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip-btn';
    btn.dataset.targetId = t.id;
    btn.innerHTML = `<span class="chip-main">${t.label}</span><span class="chip-sub">${t.detail}</span>`;
    btn.addEventListener('click', () => {
      state.mode = t.mode;
      state.targetZ = t.targetZ;
      if (state.solverMode === 'synthesis') {
        runReverseSynthesis();
      } else {
        lastSolverFeedback = null;
      }
      renderAll({ syncInputs: true });
    });
    el.targetPresets.appendChild(btn);
    targetChipMap.set(t.id, btn);
  });

  // Renderers
  const svgRenderer = createSvgCrossSectionRenderer(el.svgContainer, el.svgAspectBadge);
  const chartRenderer = createSweepChartRenderer(el.chartContainer, el.sensitivityBadge);

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('visible'), 2200);
  }

  function runReverseSynthesis() {
    const solved = solveTraceWidth({
      ...state,
      targetZ: state.targetZ,
    });
    lastSolverFeedback = solved;
    if (solved.ok && Number.isFinite(solved.widthMm)) {
      state.widthMm = clamp(
        solved.widthMm,
        PARAM_BOUNDS_MM.widthMm.min,
        PARAM_BOUNDS_MM.widthMm.max,
        state.widthMm
      );
    }
    return solved;
  }

  function getStackupLabelInfo() {
    if (state.presetId === 'custom') {
      return { text: 'Custom', isModified: false };
    }
    const preset = getStackupPreset(state.presetId);
    const isExact = matchesStackupPreset(state.presetId, state);
    return {
      text: isExact ? preset.name : `${preset.shortName} · Modified`,
      isModified: !isExact,
    };
  }

  function configureSliderBounds(slider, minMm, maxMm, stepMm, valMm, isEr = false) {
    if (isEr) {
      slider.min = '1.5';
      slider.max = '10.0';
      slider.step = '0.05';
      slider.value = String(clamp(valMm, 1.5, 10.0, 4.1));
      return;
    }
    if (state.unit === 'mil') {
      slider.min = mmToMil(minMm).toFixed(2);
      slider.max = mmToMil(maxMm).toFixed(2);
      slider.step = mmToMil(stepMm).toFixed(2);
      slider.value = String(clamp(mmToMil(valMm), mmToMil(minMm), mmToMil(maxMm)));
    } else {
      slider.min = String(minMm);
      slider.max = String(maxMm);
      slider.step = String(stepMm);
      slider.value = String(clamp(valMm, minMm, maxMm));
    }
  }

  function syncTextInputs(forceAll = false) {
    const u = state.unit;
    const setIfUnfocused = (input, val) => {
      if (forceAll || document.activeElement !== input) {
        input.value = val;
      }
    };

    setIfUnfocused(el.inputWidth, formatUnitValue(state.widthMm, u));
    setIfUnfocused(el.inputSpacing, formatUnitValue(state.spacingMm, u));
    setIfUnfocused(el.inputHeight, formatUnitValue(state.heightMm, u));
    setIfUnfocused(el.inputThickness, formatUnitValue(state.thicknessMm, u));
    setIfUnfocused(el.inputEr, state.er.toFixed(2));
    setIfUnfocused(el.inputMaskEr, state.maskEr.toFixed(2));
    setIfUnfocused(el.inputMaskThickness, formatUnitValue(state.maskThicknessMm, u));
    setIfUnfocused(el.inputTargetZ, state.targetZ.toFixed(1));
  }

  function renderDFM(dfm) {
    const levelLabels = {
      error: { text: 'DFM ERROR', badgeClass: 'badge badge-error' },
      warning: { text: 'DFM WARNING', badgeClass: 'badge badge-warning' },
      info: { text: 'DFM PASS', badgeClass: 'badge badge-ok' },
    };
    const meta = levelLabels[dfm.overall] ?? levelLabels.info;
    el.dfmOverallBadge.className = meta.badgeClass;
    el.dfmOverallBadge.textContent = meta.text;

    el.dfmList.innerHTML = '';
    dfm.items.forEach((item) => {
      const li = document.createElement('li');
      li.className = `dfm-item level-${item.level}`;

      const tag = document.createElement('span');
      tag.className = 'dfm-tag';
      tag.textContent = item.level.toUpperCase();

      const body = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'dfm-body-title';
      title.textContent = item.title;

      const detail = document.createElement('div');
      detail.className = 'dfm-body-detail';
      detail.textContent = item.detail;

      body.append(title, detail);
      li.append(tag, body);
      el.dfmList.appendChild(li);
    });
  }

  function renderAll({ syncInputs = false } = {}) {
    state = { ...state, ...sanitizeParams(state) };
    saveState(state);

    const calc = calculateImpedance(state);
    const dfm = evaluateDFM(state, calc);
    const u = state.unit;
    const isDiff = state.mode === 'diff';
    const isSynth = state.solverMode === 'synthesis';

    // Top controls state
    el.unitMmBtn.setAttribute('aria-pressed', String(u === 'mm'));
    el.unitMilBtn.setAttribute('aria-pressed', String(u === 'mil'));
    el.modeSingleBtn.setAttribute('aria-pressed', String(!isDiff));
    el.modeDiffBtn.setAttribute('aria-pressed', String(isDiff));
    el.solverForwardBtn.setAttribute('aria-pressed', String(!isSynth));
    el.solverSynthesisBtn.setAttribute('aria-pressed', String(isSynth));

    el.solverBadge.textContent = isSynth ? 'Synthesis Mode (Z → W)' : 'Forward Mode (W → Z)';
    el.solverBadge.className = isSynth ? 'badge badge-accent' : 'badge badge-muted';
    el.autoWBadge.classList.toggle('hidden', !isSynth);
    el.unitIndicator.textContent = `Đơn vị: ${u}`;
    el.targetModeHint.textContent = isDiff ? 'Mode: Diff' : 'Mode: SE';

    document.querySelectorAll('.unit-dynamic').forEach((node) => {
      node.textContent = u;
    });

    // Target chips highlight
    targetChipMap.forEach((btn, id) => {
      const t = IMPEDANCE_TARGETS.find((item) => item.id === id);
      const isActive = t && t.mode === state.mode && Math.abs(t.targetZ - state.targetZ) < 0.05;
      btn.classList.toggle('active', Boolean(isActive));
    });

    // Solver status message
    if (lastSolverFeedback) {
      el.solverStatus.textContent = lastSolverFeedback.message;
      if (!lastSolverFeedback.ok || !lastSolverFeedback.dfmFeasible) {
        el.solverStatus.className = 'solver-status status-error';
      } else if (lastSolverFeedback.dfmOverall === 'warning') {
        el.solverStatus.className = 'solver-status status-warning';
      } else {
        el.solverStatus.className = 'solver-status status-ok';
      }
    } else {
      el.solverStatus.textContent = isSynth
        ? 'Tự động tìm W khi thay đổi Target, S, H, T, Er hoặc Solder Mask.'
        : 'Kéo thanh trượt hoặc nhấn Solve W để tìm độ rộng cho mục tiêu.';
      el.solverStatus.className = 'solver-status';
    }

    // Stackup preset badge & description
    el.stackupSelect.value = state.presetId;
    const presetInfo = getStackupLabelInfo();
    el.presetStatusBadge.textContent = presetInfo.text;
    el.presetStatusBadge.className = presetInfo.isModified ? 'badge badge-warning' : 'badge';
    el.stackupDesc.textContent = getStackupPreset(state.presetId).description;

    // Spacing enable/disable
    el.rowSpacing.classList.toggle('is-disabled', !isDiff);
    el.sliderSpacing.disabled = !isDiff;
    el.inputSpacing.disabled = !isDiff;
    el.spacingDisabledTag.classList.toggle('hidden', isDiff);

    // Sliders (practical UI ranges; numeric text inputs allow wider bounds up to PARAM_BOUNDS_MM)
    configureSliderBounds(el.sliderWidth, 0.05, 1.5, 0.002, state.widthMm);
    configureSliderBounds(el.sliderSpacing, 0.05, 2.0, 0.002, state.spacingMm);
    configureSliderBounds(el.sliderHeight, 0.05, 1.6, 0.002, state.heightMm);
    configureSliderBounds(el.sliderThickness, 0.01, 0.14, 0.005, state.thicknessMm);
    configureSliderBounds(el.sliderEr, 1.5, 10.0, 0.05, state.er, true);

    syncTextInputs(syncInputs);

    // Secondary alternate-unit labels
    el.altWidth.textContent = formatAltValue(state.widthMm, u);
    el.altSpacing.textContent = formatAltValue(state.spacingMm, u);
    el.altHeight.textContent = formatAltValue(state.heightMm, u);
    const ozApprox = (state.thicknessMm / 0.035).toFixed(1).replace('.0', '');
    el.altThickness.textContent = formatAltValue(state.thicknessMm, u, ` (~${ozApprox} oz)`);
    el.altEr.textContent = state.er < 3.6 ? 'Low-Dk' : state.er > 5.0 ? 'High-Dk' : 'FR-4';

    // Solder Mask section
    el.toggleMask.checked = state.maskEnabled;
    el.maskFields.classList.toggle('is-collapsed', !state.maskEnabled);
    el.inputMaskEr.disabled = !state.maskEnabled;
    el.inputMaskThickness.disabled = !state.maskEnabled;

    const deltaStr = `${calc.deltaZMask.toFixed(2)} Ω (${calc.deltaZMaskPct.toFixed(1)}%)`;
    el.maskDeltaBadge.textContent = state.maskEnabled ? `ΔZ ${deltaStr}` : 'Off';
    el.maskDeltaBadge.className = state.maskEnabled ? 'badge badge-ok mono' : 'badge badge-muted mono';
    el.maskEffectNote.textContent = state.maskEnabled
      ? `Phủ xanh làm giảm trở kháng ${Math.abs(calc.deltaZMask).toFixed(2)} Ω (${Math.abs(calc.deltaZMaskPct).toFixed(1)}%) so với mạch trần.`
      : `Nếu bật phủ xanh (εᵣ = ${state.maskEr.toFixed(2)}, t = ${formatUnitValue(state.maskThicknessMm, u)} ${u}), trở kháng ước tính giảm ${Math.abs(calc.deltaZMask).toFixed(2)} Ω.`;

    // Primary Telemetry & Metrics Grid
    el.primaryLabel.textContent = isDiff
      ? 'Trở kháng vi sai Z_diff (Edge-Coupled Differential)'
      : 'Trở kháng đặc trưng Z₀ (Single-Ended Microstrip)';
    el.valPrimaryZ.textContent = calc.primaryZ.toFixed(2);

    const relErrPct = ((calc.primaryZ - state.targetZ) / Math.max(1e-6, state.targetZ)) * 100;
    const signPct = relErrPct >= 0 ? '+' : '';
    el.targetDiffPill.textContent = `${signPct}${relErrPct.toFixed(1)}% vs ${state.targetZ.toFixed(0)} Ω`;
    el.targetDiffPill.className =
      Math.abs(relErrPct) <= 10 ? 'tolerance-pill mono' : 'tolerance-pill is-warn mono';

    const whRatio = (state.widthMm / state.heightMm).toFixed(2);
    el.valMaskComparison.textContent = state.maskEnabled
      ? `Bare: ${calc.primaryZBare.toFixed(2)} Ω · Coated ΔZ: ${calc.deltaZMask.toFixed(2)} Ω · W/H = ${whRatio}`
      : `Bare (No Mask) · W/H = ${whRatio}${isDiff ? ` · S/H = ${(state.spacingMm / state.heightMm).toFixed(2)}` : ''}`;

    if (isDiff) {
      el.lblM1.textContent = 'Z_odd / Z_even';
      el.valM1.textContent = `${calc.zOdd.toFixed(2)} / ${calc.zEven.toFixed(2)} Ω`;

      el.lblM2.textContent = 'Z_comm (Z_even/2)';
      el.valM2.textContent = `${calc.zComm.toFixed(2)} Ω`;

      el.lblM3.textContent = 'Coupling Factor k';
      el.valM3.textContent = calc.couplingK.toFixed(4);

      el.lblM4.textContent = 'Diff Delay (ps/mm)';
      el.valM4.textContent = `${calc.delayPsPerMm.toFixed(2)} (${calc.delayPsPerInch.toFixed(1)} ps/in)`;

      el.lblM5.textContent = 'Phase Velocity (Odd)';
      el.valM5.textContent = `${calc.phaseVelocityPct.toFixed(1)}% c`;

      el.lblM6.textContent = 'ε_eff (Odd / Even)';
      el.valM6.textContent = `${calc.eeffOdd.toFixed(3)} / ${calc.eeffEven.toFixed(3)}`;
    } else {
      el.lblM1.textContent = 'ε_eff (Effective Dk)';
      el.valM1.textContent = calc.eeff.toFixed(3);

      el.lblM2.textContent = 'Delay (ps/mm)';
      el.valM2.textContent = `${calc.delayPsPerMm.toFixed(2)} ps/mm`;

      el.lblM3.textContent = 'Delay (ps/inch)';
      el.valM3.textContent = `${calc.delayPsPerInch.toFixed(1)} ps/in`;

      el.lblM4.textContent = 'Phase Velocity';
      el.valM4.textContent = `${calc.phaseVelocityPct.toFixed(1)}% c`;

      el.lblM5.textContent = 'Effective Width W_eff';
      el.valM5.textContent =
        u === 'mil'
          ? `${mmToMil(calc.effectiveWidthMm).toFixed(2)} mil`
          : `${calc.effectiveWidthMm.toFixed(4)} mm`;

      el.lblM6.textContent = 'Z₀ Air / Bare';
      el.valM6.textContent = `${calc.zAir.toFixed(1)} / ${calc.z0Bare.toFixed(2)} Ω`;
    }

    // Visual Renderers
    svgRenderer.update(state, u);
    chartRenderer.update(state, state.targetZ, u);
    renderDFM(dfm);
  }

  // Bind Numeric Input + Slider Pairs Safely
  function bindGeometryControl({
    sliderEl,
    inputEl,
    stateKey,
    minMm,
    maxMm,
    isUnitLength = true,
    isStackupParam = false,
    isWidthControl = false,
  }) {
    sliderEl.addEventListener('input', () => {
      const raw = Number(sliderEl.value);
      if (!Number.isFinite(raw)) return;
      const valMm = isUnitLength && state.unit === 'mil' ? milToMm(raw) : raw;
      state[stateKey] = clamp(valMm, minMm, maxMm, state[stateKey]);

      if (isWidthControl && state.solverMode === 'synthesis') {
        state.solverMode = 'forward';
        lastSolverFeedback = null;
      } else if (state.solverMode === 'synthesis' && !isWidthControl) {
        runReverseSynthesis();
      } else {
        lastSolverFeedback = null;
      }

      renderAll({ syncInputs: true });
    });

    inputEl.addEventListener('input', () => {
      const parsed = parseNumericDraft(inputEl.value);
      if (!parsed.valid) return;
      const valMm = isUnitLength && state.unit === 'mil' ? milToMm(parsed.value) : parsed.value;
      if (valMm < minMm || valMm > maxMm) return;

      state[stateKey] = valMm;
      if (isWidthControl && state.solverMode === 'synthesis') {
        state.solverMode = 'forward';
        lastSolverFeedback = null;
      } else if (state.solverMode === 'synthesis' && !isWidthControl) {
        runReverseSynthesis();
      } else if (isStackupParam) {
        lastSolverFeedback = null;
      }
      renderAll({ syncInputs: false });
    });

    const commitInput = () => {
      const parsed = parseNumericDraft(inputEl.value);
      if (parsed.valid) {
        const valMm = isUnitLength && state.unit === 'mil' ? milToMm(parsed.value) : parsed.value;
        state[stateKey] = clamp(valMm, minMm, maxMm, state[stateKey]);
        if (isWidthControl && state.solverMode === 'synthesis') {
          state.solverMode = 'forward';
          lastSolverFeedback = null;
        } else if (state.solverMode === 'synthesis' && !isWidthControl) {
          runReverseSynthesis();
        }
      }
      renderAll({ syncInputs: true });
    };

    inputEl.addEventListener('blur', commitInput);
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        commitInput();
        inputEl.blur();
      }
    });
  }

  bindGeometryControl({
    sliderEl: el.sliderWidth,
    inputEl: el.inputWidth,
    stateKey: 'widthMm',
    minMm: PARAM_BOUNDS_MM.widthMm.min,
    maxMm: PARAM_BOUNDS_MM.widthMm.max,
    isWidthControl: true,
  });

  bindGeometryControl({
    sliderEl: el.sliderSpacing,
    inputEl: el.inputSpacing,
    stateKey: 'spacingMm',
    minMm: PARAM_BOUNDS_MM.spacingMm.min,
    maxMm: PARAM_BOUNDS_MM.spacingMm.max,
  });

  bindGeometryControl({
    sliderEl: el.sliderHeight,
    inputEl: el.inputHeight,
    stateKey: 'heightMm',
    minMm: PARAM_BOUNDS_MM.heightMm.min,
    maxMm: PARAM_BOUNDS_MM.heightMm.max,
    isStackupParam: true,
  });

  bindGeometryControl({
    sliderEl: el.sliderThickness,
    inputEl: el.inputThickness,
    stateKey: 'thicknessMm',
    minMm: PARAM_BOUNDS_MM.thicknessMm.min,
    maxMm: PARAM_BOUNDS_MM.thicknessMm.max,
    isStackupParam: true,
  });

  bindGeometryControl({
    sliderEl: el.sliderEr,
    inputEl: el.inputEr,
    stateKey: 'er',
    minMm: PARAM_BOUNDS_MM.er.min,
    maxMm: PARAM_BOUNDS_MM.er.max,
    isUnitLength: false,
    isStackupParam: true,
  });

  // Target Z input
  el.inputTargetZ.addEventListener('input', () => {
    const parsed = parseNumericDraft(el.inputTargetZ.value);
    if (!parsed.valid) return;
    if (parsed.value < PARAM_BOUNDS_MM.targetZ.min || parsed.value > PARAM_BOUNDS_MM.targetZ.max) return;
    state.targetZ = parsed.value;
    if (state.solverMode === 'synthesis') {
      runReverseSynthesis();
    }
    renderAll({ syncInputs: false });
  });

  const commitTargetZ = () => {
    const parsed = parseNumericDraft(el.inputTargetZ.value);
    if (parsed.valid) {
      state.targetZ = clamp(
        parsed.value,
        PARAM_BOUNDS_MM.targetZ.min,
        PARAM_BOUNDS_MM.targetZ.max,
        state.targetZ
      );
      if (state.solverMode === 'synthesis') {
        runReverseSynthesis();
      }
    }
    renderAll({ syncInputs: true });
  };
  el.inputTargetZ.addEventListener('blur', commitTargetZ);
  el.inputTargetZ.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      commitTargetZ();
      el.inputTargetZ.blur();
    }
  });

  // Solder Mask Controls
  el.toggleMask.addEventListener('change', () => {
    state.maskEnabled = el.toggleMask.checked;
    if (state.solverMode === 'synthesis') {
      runReverseSynthesis();
    }
    renderAll({ syncInputs: true });
  });

  const bindMaskInput = (inputEl, key, min, max, isLength) => {
    inputEl.addEventListener('input', () => {
      const parsed = parseNumericDraft(inputEl.value);
      if (!parsed.valid) return;
      const val = isLength && state.unit === 'mil' ? milToMm(parsed.value) : parsed.value;
      if (val < min || val > max) return;
      state[key] = val;
      if (state.solverMode === 'synthesis') runReverseSynthesis();
      renderAll({ syncInputs: false });
    });
    const commit = () => {
      const parsed = parseNumericDraft(inputEl.value);
      if (parsed.valid) {
        const val = isLength && state.unit === 'mil' ? milToMm(parsed.value) : parsed.value;
        state[key] = clamp(val, min, max, state[key]);
        if (state.solverMode === 'synthesis') runReverseSynthesis();
      }
      renderAll({ syncInputs: true });
    };
    inputEl.addEventListener('blur', commit);
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        commit();
        inputEl.blur();
      }
    });
  };

  bindMaskInput(el.inputMaskEr, 'maskEr', PARAM_BOUNDS_MM.maskEr.min, PARAM_BOUNDS_MM.maskEr.max, false);
  bindMaskInput(
    el.inputMaskThickness,
    'maskThicknessMm',
    PARAM_BOUNDS_MM.maskThicknessMm.min,
    PARAM_BOUNDS_MM.maskThicknessMm.max,
    true
  );

  // Mode, Unit, Solver, Stackup Selectors
  const setUnit = (unit) => {
    if (state.unit === unit) return;
    state.unit = unit;
    renderAll({ syncInputs: true });
  };
  el.unitMmBtn.addEventListener('click', () => setUnit('mm'));
  el.unitMilBtn.addEventListener('click', () => setUnit('mil'));

  const setMode = (mode) => {
    if (state.mode === mode) return;
    state.mode = mode;
    if (mode === 'single' && Math.abs(state.targetZ - 90) < 0.1) state.targetZ = 50;
    if (mode === 'diff' && Math.abs(state.targetZ - 50) < 0.1) state.targetZ = 90;
    if (state.solverMode === 'synthesis') {
      runReverseSynthesis();
    } else {
      lastSolverFeedback = null;
    }
    renderAll({ syncInputs: true });
  };
  el.modeSingleBtn.addEventListener('click', () => setMode('single'));
  el.modeDiffBtn.addEventListener('click', () => setMode('diff'));

  const setSolverMode = (solverMode) => {
    state.solverMode = solverMode;
    if (solverMode === 'synthesis') {
      runReverseSynthesis();
    } else {
      lastSolverFeedback = null;
    }
    renderAll({ syncInputs: true });
  };
  el.solverForwardBtn.addEventListener('click', () => setSolverMode('forward'));
  el.solverSynthesisBtn.addEventListener('click', () => setSolverMode('synthesis'));

  el.solveNowBtn.addEventListener('click', () => {
    state.solverMode = 'synthesis';
    runReverseSynthesis();
    renderAll({ syncInputs: true });
  });

  el.stackupSelect.addEventListener('change', () => {
    const chosen = getStackupPreset(el.stackupSelect.value);
    state.presetId = chosen.id;
    if (chosen.id !== 'custom') {
      state.heightMm = chosen.heightMm;
      state.er = chosen.er;
      state.thicknessMm = chosen.thicknessMm;
    }
    if (state.solverMode === 'synthesis') {
      runReverseSynthesis();
    } else {
      lastSolverFeedback = null;
    }
    renderAll({ syncInputs: true });
  });

  el.resetBtn.addEventListener('click', () => {
    state = { ...DEFAULT_STATE };
    lastSolverFeedback = null;
    renderAll({ syncInputs: true });
    showToast('Đã khôi phục thông số mặc định');
  });

  // Copy Design Rule for Altium / Schematic Notes
  el.copyRuleBtn.addEventListener('click', async () => {
    const calc = calculateImpedance(state);
    const dfm = evaluateDFM(state, calc);
    const presetInfo = getStackupLabelInfo();
    const isDiff = state.mode === 'diff';

    const lines = [
      '=== PCB IMPEDANCE DESIGN RULE ===',
      `Stackup     : ${presetInfo.text}`,
      `Structure   : ${isDiff ? 'Edge-Coupled Differential Microstrip' : 'Single-Ended Microstrip'}`,
      `Target Z    : ${state.targetZ.toFixed(2)} Ohm (${isDiff ? 'Diff' : 'SE'})`,
      `Trace W     : ${state.widthMm.toFixed(4)} mm (${mmToMil(state.widthMm).toFixed(2)} mil)`,
    ];

    if (isDiff) {
      lines.push(`Spacing S   : ${state.spacingMm.toFixed(4)} mm (${mmToMil(state.spacingMm).toFixed(2)} mil)`);
    }

    lines.push(
      `Dielectric  : H = ${state.heightMm.toFixed(4)} mm (${mmToMil(state.heightMm).toFixed(2)} mil), Er = ${state.er.toFixed(2)}`,
      `Copper T    : ${state.thicknessMm.toFixed(4)} mm (${mmToMil(state.thicknessMm).toFixed(2)} mil)`,
      `Solder Mask : ${state.maskEnabled ? `Enabled (Er = ${state.maskEr.toFixed(2)}, t = ${state.maskThicknessMm.toFixed(3)} mm)` : 'Disabled (Bare Copper)'}`
    );

    if (isDiff) {
      lines.push(
        `Impedance   : Zdiff = ${calc.zDiff.toFixed(2)} Ohm | Zodd = ${calc.zOdd.toFixed(2)} Ohm | Zeven = ${calc.zEven.toFixed(2)} Ohm | Zcomm = ${calc.zComm.toFixed(2)} Ohm`,
        `Coupling k  : ${calc.couplingK.toFixed(4)}`
      );
    } else {
      lines.push(`Impedance   : Z0 = ${calc.z0.toFixed(2)} Ohm | Er_eff = ${calc.eeff.toFixed(3)}`);
    }

    lines.push(
      `Propagation : Delay = ${calc.delayPsPerMm.toFixed(2)} ps/mm (${calc.delayPsPerInch.toFixed(1)} ps/in) | Vp = ${calc.phaseVelocityPct.toFixed(1)}% c`,
      `DFM Status  : ${dfm.overall.toUpperCase()}`
    );

    const summaryText = lines.join('\n');
    let copied = false;

    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(summaryText);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (!copied) {
      const ta = document.createElement('textarea');
      ta.value = summaryText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      }
      document.body.removeChild(ta);
    }

    if (copied) {
      el.copyRuleLabel.textContent = 'Copied!';
      setTimeout(() => {
        el.copyRuleLabel.textContent = 'Copy Design Rule';
      }, 1800);
      showToast('Đã sao chép Design Rule vào clipboard');
    } else {
      showToast('Không thể truy cập clipboard tự động');
    }
  });

  // Initial Render
  if (state.solverMode === 'synthesis') {
    runReverseSynthesis();
  }
  renderAll({ syncInputs: true });
}

document.addEventListener('DOMContentLoaded', initApp);
