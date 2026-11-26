/**
 * Pure Physics & Numerical Engine for PCB Impedance Calculation.
 *
 * Internal Base Unit: millimeters (mm).
 * Strictly DOM-free (no window, document, or browser globals).
 *
 * Models implemented:
 *  - Single-Ended Microstrip: Hammerstad & Jensen (1980) with finite copper thickness correction.
 *  - Edge-Coupled Differential Microstrip: Kirschning & Jansen (1984) static modal model.
 *  - Solder Mask Overlay: Upper air-space filling factor perturbation model.
 *  - Reverse Synthesis: Bracketed Bisection solver on W with DFM feasibility checks.
 */

export const MM_PER_MIL = 0.0254;
export const MM_PER_INCH = 25.4;
export const ETA0 = 376.730313668; // Free-space wave impedance (Ohm)
export const C_MM_PER_PS = 0.299792458; // Speed of light in vacuum (mm/ps)

export const DEFAULT_MASK_ER = 3.5;
export const DEFAULT_MASK_THICKNESS_MM = 0.02;

export const DFM_LIMITS = Object.freeze({
  MIN_FEATURE_MM: 3.5 * MM_PER_MIL,      // 0.0889 mm (JLCPCB 4L 1oz min trace/space)
  MIN_FEATURE_2OZ_MM: 5.0 * MM_PER_MIL,  // 0.1270 mm (2oz copper recommended min)
  COPPER_2OZ_MM: 0.070,                  // 2oz nominal copper thickness
});

export const PARAM_BOUNDS_MM = Object.freeze({
  widthMm: { min: 0.01, max: 10.0 },
  spacingMm: { min: 0.01, max: 20.0 },
  heightMm: { min: 0.01, max: 10.0 },
  thicknessMm: { min: 0.0, max: 1.0 },
  er: { min: 1.0, max: 50.0 },
  maskThicknessMm: { min: 0.0, max: 0.5 },
  maskEr: { min: 1.0, max: 15.0 },
  targetZ: { min: 5.0, max: 300.0 },
});

export const SOLVER_LIMITS = Object.freeze({
  MIN_WIDTH_MM: 0.01,
  MAX_WIDTH_MM: 20.0,
  TOLERANCE_OHM: 0.001,
  MAX_ITERATIONS: 64,
});

/** Clamp numeric value safely to [min, max]; fallback on non-finite input. */
export function clamp(value, min, max, fallback = min) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/** Convert millimeters to mils (1 mil = 0.0254 mm). */
export function mmToMil(mm) {
  if (typeof mm !== 'number' || !Number.isFinite(mm)) return 0;
  return mm / MM_PER_MIL;
}

/** Convert mils to millimeters (1 mil = 0.0254 mm). */
export function milToMm(mil) {
  if (typeof mil !== 'number' || !Number.isFinite(mil)) return 0;
  return mil * MM_PER_MIL;
}

/** Sanitize and clamp all transmission line parameters into physically valid mm bounds. */
export function sanitizeParams(raw = {}) {
  const mode = raw.mode === 'diff' ? 'diff' : 'single';
  return {
    mode,
    widthMm: clamp(Number(raw.widthMm), PARAM_BOUNDS_MM.widthMm.min, PARAM_BOUNDS_MM.widthMm.max, 0.17),
    spacingMm: clamp(Number(raw.spacingMm), PARAM_BOUNDS_MM.spacingMm.min, PARAM_BOUNDS_MM.spacingMm.max, 0.15),
    heightMm: clamp(Number(raw.heightMm), PARAM_BOUNDS_MM.heightMm.min, PARAM_BOUNDS_MM.heightMm.max, 0.0994),
    thicknessMm: clamp(Number(raw.thicknessMm), PARAM_BOUNDS_MM.thicknessMm.min, PARAM_BOUNDS_MM.thicknessMm.max, 0.035),
    er: clamp(Number(raw.er), PARAM_BOUNDS_MM.er.min, PARAM_BOUNDS_MM.er.max, 4.1),
    maskEnabled: Boolean(raw.maskEnabled),
    maskEr: clamp(Number(raw.maskEr ?? DEFAULT_MASK_ER), PARAM_BOUNDS_MM.maskEr.min, PARAM_BOUNDS_MM.maskEr.max, DEFAULT_MASK_ER),
    maskThicknessMm: clamp(
      Number(raw.maskThicknessMm ?? DEFAULT_MASK_THICKNESS_MM),
      PARAM_BOUNDS_MM.maskThicknessMm.min,
      PARAM_BOUNDS_MM.maskThicknessMm.max,
      DEFAULT_MASK_THICKNESS_MM
    ),
  };
}

/** Hammerstad-Jensen strip-width dispersion exponent a(u). */
function hjFactorA(u) {
  const u4 = Math.pow(u, 4);
  const term1 = Math.log((u4 + Math.pow(u / 52, 2)) / (u4 + 0.432)) / 49;
  const term2 = Math.log1p(Math.pow(u / 18.1, 3)) / 18.7;
  return 1 + term1 + term2;
}

/** Hammerstad-Jensen substrate permittivity factor b(er). */
function hjFactorB(er) {
  return 0.564 * Math.pow((er - 0.9) / (er + 3), 0.053);
}

/** Hammerstad-Jensen homogeneous (air-filled) microstrip impedance Z0_air(u). */
function hjAirImpedance(u) {
  const f = 6 + (2 * Math.PI - 6) * Math.exp(-Math.pow(30.666 / u, 0.7528));
  return (ETA0 / (2 * Math.PI)) * Math.log(f / u + Math.sqrt(1 + Math.pow(2 / u, 2)));
}

/**
 * Overflow-safe evaluation of ln(g^10 / (1 + (g/C)^10)).
 * Avoids IEEE-754 Infinity/Infinity when g is large.
 */
function logG10Over1PlusRatio10(g, c) {
  const ratio = g / c;
  if (ratio <= 1) {
    return 10 * Math.log(g) - Math.log1p(Math.pow(ratio, 10));
  }
  return 10 * Math.log(c) - Math.log1p(Math.pow(c / g, 10));
}

/** Compute upper solder-mask saturation factor and modified permittivity. */
function applySolderMask(eeffBare, upperAirFraction, heightMm, maskThicknessMm, maskEr, gapFactor = 1) {
  if (maskThicknessMm <= 0 || maskEr <= 1) {
    return { eeffMasked: eeffBare, fMask: 0 };
  }
  const fMask = 1 - Math.exp(-3.0 * (maskThicknessMm / heightMm) * gapFactor);
  const deltaEeff = clamp(upperAirFraction, 0, 1, 0) * fMask * (maskEr - 1);
  return {
    eeffMasked: Math.max(1.0, eeffBare + deltaEeff),
    fMask,
  };
}

/**
 * Compute Single-Ended Microstrip parameters using Hammerstad-Jensen (1980).
 * Accepts dimensions in mm.
 */
export function calcSingleEnded(rawParams) {
  const p = sanitizeParams(rawParams);
  const u = p.widthMm / p.heightMm;
  const th = p.thicknessMm / p.heightMm;

  let du1 = 0;
  let dur = 0;
  if (th > 0) {
    // 1 / coth^2(x) === tanh^2(x), numerically stable as u -> 0
    const tanhVal = Math.tanh(Math.sqrt(6.517 * u));
    const tanhSq = tanhVal * tanhVal;
    du1 = (th / Math.PI) * Math.log1p((4 * Math.E * tanhSq) / th);
    dur = 0.5 * du1 * (1 + 1 / Math.cosh(Math.sqrt(Math.max(0, p.er - 1))));
  }

  const u1 = u + du1;
  const ur = u + dur;
  const effectiveWidthMm = ur * p.heightMm;

  const zAir = hjAirImpedance(ur);
  const a = hjFactorA(ur);
  const b = hjFactorB(p.er);
  const fillingFactorF = Math.pow(1 + 10 / ur, -a * b);
  const eeffBare = 0.5 * (p.er + 1) + 0.5 * (p.er - 1) * fillingFactorF;
  const z0Bare = zAir / Math.sqrt(eeffBare);

  const upperAirFraction = 0.5 * (1 - fillingFactorF);
  const { eeffMasked } = applySolderMask(
    eeffBare,
    upperAirFraction,
    p.heightMm,
    p.maskThicknessMm,
    p.maskEr,
    1
  );
  const z0Masked = z0Bare * Math.sqrt(eeffBare / eeffMasked);

  const eeff = p.maskEnabled ? eeffMasked : eeffBare;
  const z0 = p.maskEnabled ? z0Masked : z0Bare;

  const deltaZMask = z0Masked - z0Bare;
  const deltaZMaskPct = z0Bare > 0 ? (deltaZMask / z0Bare) * 100 : 0;

  const delayPsPerMm = Math.sqrt(eeff) / C_MM_PER_PS;
  const delayPsPerInch = delayPsPerMm * MM_PER_INCH;
  const phaseVelocityPct = 100 / Math.sqrt(eeff);

  return {
    mode: 'single',
    u,
    ur,
    u1,
    effectiveWidthMm,
    zAir,
    eeffBare,
    eeffMasked,
    eeff,
    z0Bare,
    z0Masked,
    z0,
    primaryZ: z0,
    primaryZBare: z0Bare,
    primaryZMasked: z0Masked,
    deltaZMask,
    deltaZMaskPct,
    delayPsPerMm,
    delayPsPerInch,
    phaseVelocityPct,
  };
}

/**
 * Compute Edge-Coupled Differential Microstrip parameters using Kirschning & Jansen (1984).
 * Accepts dimensions in mm.
 */
export function calcDifferential(rawParams) {
  const p = sanitizeParams({ ...rawParams, mode: 'diff' });
  const single = calcSingleEnded(p);

  const u = single.ur;
  const g = p.spacingMm / p.heightMm;
  const eg = Math.exp(-g);

  // Kirschning-Jansen (1984) Q1..Q10 intermediates
  const q1 = 0.8695 * Math.pow(u, 0.194);
  const q2 = 1 + 0.7519 * g + 0.189 * Math.pow(g, 2.31);
  const q3 =
    0.1975 +
    Math.pow(16.6 + Math.pow(8.4 / g, 6), -0.387) +
    logG10Over1PlusRatio10(g, 3.4) / 241;
  const q4 = (2 * q1) / (q2 * (eg * Math.pow(u, q3) + (2 - eg) * Math.pow(u, -q3)));

  const q5 = 1.794 + 1.14 * Math.log1p(0.638 / (g + 0.517 * Math.pow(g, 2.43)));
  const q6 =
    0.2305 +
    logG10Over1PlusRatio10(g, 5.8) / 281.3 +
    Math.log1p(0.598 * Math.pow(g, 1.154)) / 5.1;
  const q7 = (10 + 190 * g * g) / (1 + 82.3 * g * g * g);
  const q8 = g > 10 ? 0 : Math.exp(-6.5 - 0.95 * Math.log(g) - Math.pow(g / 0.15, 5));
  const q9 = Math.log(q7) * (q8 + 1 / 16.5);
  const q10 = (1 / q2) * (q2 * q4 - q5 * Math.exp(Math.log(u) * q6 * Math.pow(u, -q9)));

  // Even-mode effective permittivity
  const v = u * ((20 + g * g) / (10 + g * g)) + g * eg;
  const ae = hjFactorA(v);
  const be = hjFactorB(p.er);
  const fillingFactorEven = Math.pow(1 + 10 / v, -ae * be);
  const eeffEvenBare = 0.5 * (p.er + 1) + 0.5 * (p.er - 1) * fillingFactorEven;

  // Odd-mode effective permittivity
  const ao = 0.7287 * (single.eeffBare - 0.5 * (p.er + 1)) * (1 - Math.exp(-0.179 * u));
  const bo = (0.747 * p.er) / (0.15 + p.er);
  const co = bo - (bo - 0.207) * Math.exp(-0.414 * u);
  const do_ = 0.593 + 0.694 * Math.exp(-0.562 * u);
  const eeffOddBare =
    (0.5 * (p.er + 1) + ao - single.eeffBare) * Math.exp(-co * Math.pow(g, do_)) +
    single.eeffBare;

  // Bare modal impedances (safe denominators against extreme theoretical geometries)
  const z0Bare = single.z0Bare;
  const sqrtEeffBare = Math.sqrt(single.eeffBare);
  const evenDenom = Math.max(1e-6, 1 - (z0Bare / ETA0) * q4 * sqrtEeffBare);
  const oddDenom = Math.max(1e-6, 1 - (z0Bare / ETA0) * q10 * sqrtEeffBare);

  const zEvenBare = (z0Bare * Math.sqrt(single.eeffBare / eeffEvenBare)) / evenDenom;
  const zOddBare = (z0Bare * Math.sqrt(single.eeffBare / eeffOddBare)) / oddDenom;
  const zDiffBare = 2 * zOddBare;

  // Solder mask overlay for even and odd modes
  const upperAirEven = 0.5 * (1 - fillingFactorEven);
  const upperAirOdd =
    Math.abs(p.er - 1) > 1e-6
      ? clamp(1 - (eeffOddBare - 1) / (p.er - 1), 0, 1, upperAirEven)
      : upperAirEven;

  const { eeffMasked: eeffEvenMasked } = applySolderMask(
    eeffEvenBare,
    upperAirEven,
    p.heightMm,
    p.maskThicknessMm,
    p.maskEr,
    1
  );
  const { eeffMasked: eeffOddMasked } = applySolderMask(
    eeffOddBare,
    upperAirOdd,
    p.heightMm,
    p.maskThicknessMm,
    p.maskEr,
    1 + 0.5 / (1 + g)
  );

  const zEvenMasked = zEvenBare * Math.sqrt(eeffEvenBare / eeffEvenMasked);
  const zOddMasked = zOddBare * Math.sqrt(eeffOddBare / eeffOddMasked);
  const zDiffMasked = 2 * zOddMasked;

  const eeffEven = p.maskEnabled ? eeffEvenMasked : eeffEvenBare;
  const eeffOdd = p.maskEnabled ? eeffOddMasked : eeffOddBare;
  const zEven = p.maskEnabled ? zEvenMasked : zEvenBare;
  const zOdd = p.maskEnabled ? zOddMasked : zOddBare;
  const zDiff = 2 * zOdd;
  const zComm = zEven / 2;
  const couplingK = (zEven - zOdd) / (zEven + zOdd);

  const deltaZMask = zDiffMasked - zDiffBare;
  const deltaZMaskPct = zDiffBare > 0 ? (deltaZMask / zDiffBare) * 100 : 0;

  // Differential signal propagates in odd mode; also expose even-mode delay for reference
  const delayPsPerMm = Math.sqrt(eeffOdd) / C_MM_PER_PS;
  const delayPsPerInch = delayPsPerMm * MM_PER_INCH;
  const phaseVelocityPct = 100 / Math.sqrt(eeffOdd);
  const evenDelayPsPerMm = Math.sqrt(eeffEven) / C_MM_PER_PS;

  return {
    mode: 'diff',
    u,
    g,
    ur: single.ur,
    effectiveWidthMm: single.effectiveWidthMm,
    z0Single: single.z0,
    z0SingleBare: single.z0Bare,
    eeffSingle: single.eeff,
    eeffEvenBare,
    eeffOddBare,
    eeffEven,
    eeffOdd,
    eeff: eeffOdd,
    zEvenBare,
    zOddBare,
    zDiffBare,
    zEvenMasked,
    zOddMasked,
    zDiffMasked,
    zEven,
    zOdd,
    zDiff,
    zComm,
    couplingK,
    primaryZ: zDiff,
    primaryZBare: zDiffBare,
    primaryZMasked: zDiffMasked,
    deltaZMask,
    deltaZMaskPct,
    delayPsPerMm,
    delayPsPerInch,
    evenDelayPsPerMm,
    phaseVelocityPct,
  };
}

/** Unified forward solver dispatching by mode ('single' | 'diff'). */
export function calculateImpedance(rawParams) {
  const p = sanitizeParams(rawParams);
  return p.mode === 'diff' ? calcDifferential(p) : calcSingleEnded(p);
}

/**
 * Evaluate multi-level DFM diagnostics per GEMINI.md and JLCPCB 4-layer standards.
 * Returns { overall: 'error'|'warning'|'info', dfmFeasible: boolean, items: Array<{level, code, title, detail}> }.
 */
export function evaluateDFM(rawParams, calcResult = null) {
  const p = sanitizeParams(rawParams);
  const res = calcResult ?? calculateImpedance(p);
  const items = [];

  // Error-level checks (below 3.5 mil = 0.0889 mm)
  if (p.widthMm < DFM_LIMITS.MIN_FEATURE_MM) {
    items.push({
      level: 'error',
      code: 'MIN_WIDTH',
      title: 'Độ rộng dây W dưới giới hạn gia công (3.5 mil)',
      detail: `W = ${p.widthMm.toFixed(4)} mm (${mmToMil(p.widthMm).toFixed(2)} mil) < 3.50 mil (0.0889 mm). Vượt giới hạn chuẩn 4 lớp 1oz JLCPCB.`,
    });
  }

  if (p.mode === 'diff' && p.spacingMm < DFM_LIMITS.MIN_FEATURE_MM) {
    items.push({
      level: 'error',
      code: 'MIN_SPACING',
      title: 'Khoảng cách khe S dưới giới hạn gia công (3.5 mil)',
      detail: `S = ${p.spacingMm.toFixed(4)} mm (${mmToMil(p.spacingMm).toFixed(2)} mil) < 3.50 mil (0.0889 mm). Vượt giới hạn chuẩn 4 lớp 1oz JLCPCB.`,
    });
  }

  // Warning-level checks
  if (p.thicknessMm >= DFM_LIMITS.COPPER_2OZ_MM) {
    if (p.widthMm < DFM_LIMITS.MIN_FEATURE_2OZ_MM) {
      items.push({
        level: 'warning',
        code: '2OZ_MIN_WIDTH',
        title: 'Đồng 2oz yêu cầu W ≥ 5 mil (0.127 mm)',
        detail: `Với T = ${p.thicknessMm.toFixed(3)} mm (≥ 2oz), W = ${mmToMil(p.widthMm).toFixed(2)} mil dễ bị biến dạng hình thang do ăn mòn sâu.`,
      });
    }
    if (p.mode === 'diff' && p.spacingMm < DFM_LIMITS.MIN_FEATURE_2OZ_MM) {
      items.push({
        level: 'warning',
        code: '2OZ_MIN_SPACING',
        title: 'Đồng 2oz yêu cầu S ≥ 5 mil (0.127 mm)',
        detail: `Với T = ${p.thicknessMm.toFixed(3)} mm (≥ 2oz), khe hẹp S = ${mmToMil(p.spacingMm).toFixed(2)} mil có nguy cơ sót đồng (bridging).`,
      });
    }
  }

  if (p.widthMm < p.thicknessMm) {
    items.push({
      level: 'warning',
      code: 'ASPECT_W_LT_T',
      title: 'Tỷ lệ W < T (nguy cơ ăn mòn hỏng mạch)',
      detail: `W (${p.widthMm.toFixed(4)} mm) nhỏ hơn chiều dày đồng T (${p.thicknessMm.toFixed(3)} mm). Dễ xảy ra over-etching hoặc bong tróc trace.`,
    });
  }

  if (p.mode === 'diff' && p.spacingMm < p.widthMm) {
    items.push({
      level: 'warning',
      code: 'TIGHT_DIFF_COUPLING',
      title: 'Cặp vi sai S < W (ghép quá chặt)',
      detail: `S (${mmToMil(p.spacingMm).toFixed(2)} mil) < W (${mmToMil(p.widthMm).toFixed(2)} mil). Trở kháng vi sai nhạy cảm cao với sai số khắc khe S.`,
    });
  }

  // Info-level summary / engineering guidance
  const hasError = items.some((item) => item.level === 'error');
  const hasWarning = items.some((item) => item.level === 'warning');

  if (!hasError && !hasWarning) {
    const className = p.thicknessMm >= DFM_LIMITS.COPPER_2OZ_MM ? '2oz (≥ 5 mil)' : '4-Layer 1oz (≥ 3.5 mil)';
    items.push({
      level: 'info',
      code: 'DFM_PASS',
      title: `Đạt chuẩn gia công JLCPCB ${className}`,
      detail: 'Tất cả kích thước hình học W, S và tỷ lệ khắc nằm trong dải sản xuất an toàn.',
    });
  }

  if (p.maskEnabled) {
    items.push({
      level: 'info',
      code: 'MASK_EFFECT',
      title: `Hiệu ứng phủ xanh Solder Mask (εr = ${p.maskEr.toFixed(2)}, t = ${p.maskThicknessMm.toFixed(3)} mm)`,
      detail: `Trở kháng giảm ${Math.abs(res.deltaZMask).toFixed(2)} Ω (${Math.abs(res.deltaZMaskPct).toFixed(1)}%) so với đường mạch trần không phủ.`,
    });
  }

  const uRatio = p.widthMm / p.heightMm;
  if (uRatio < 0.1 || uRatio > 10) {
    items.push({
      level: 'info',
      code: 'MODEL_RANGE',
      title: 'Lưu ý biên mô hình giải tích',
      detail: `Tỷ lệ W/H = ${uRatio.toFixed(2)} nằm ngoài vùng tối ưu [0.1, 10] của mô hình Hammerstad/Kirschning-Jansen.`,
    });
  }

  const overall = hasError ? 'error' : hasWarning ? 'warning' : 'info';
  return {
    overall,
    dfmFeasible: !hasError,
    items,
  };
}

/**
 * Reverse / Synthesis Solver using Bisection on trace width W.
 * Solves for W such that |Z(W) - targetZ| < tolerance (default 0.001 Ohm << 0.01 Ohm).
 * In Differential mode, S is held constant while solving for W.
 */
export function solveTraceWidth(rawParams) {
  const p = sanitizeParams(rawParams);
  const targetZ = clamp(Number(rawParams.targetZ), PARAM_BOUNDS_MM.targetZ.min, PARAM_BOUNDS_MM.targetZ.max, 50);
  const tolerance = clamp(Number(rawParams.tolerance ?? SOLVER_LIMITS.TOLERANCE_OHM), 1e-6, 0.01, SOLVER_LIMITS.TOLERANCE_OHM);
  const minW = clamp(Number(rawParams.minWidthMm ?? SOLVER_LIMITS.MIN_WIDTH_MM), 0.005, 1.0, SOLVER_LIMITS.MIN_WIDTH_MM);
  const maxW = clamp(Number(rawParams.maxWidthMm ?? SOLVER_LIMITS.MAX_WIDTH_MM), 2.0, 50.0, SOLVER_LIMITS.MAX_WIDTH_MM);

  const evalZ = (w) => calculateImpedance({ ...p, widthMm: w }).primaryZ;

  const zAtMin = evalZ(minW);
  const zAtMax = evalZ(maxW);
  const zAtDfmMin = evalZ(DFM_LIMITS.MIN_FEATURE_MM);

  if (targetZ > zAtMin || targetZ < zAtMax) {
    const boundHint =
      targetZ > zAtMin
        ? `Mục tiêu ${targetZ.toFixed(2)} Ω vượt quá trở kháng tối đa ${zAtMin.toFixed(2)} Ω (tại W = ${minW} mm). Hãy tăng H hoặc giảm Er.`
        : `Mục tiêu ${targetZ.toFixed(2)} Ω thấp hơn trở kháng tối thiểu ${zAtMax.toFixed(2)} Ω (tại W = ${maxW} mm). Hãy giảm H hoặc tăng Er.`;
    return {
      ok: false,
      solvable: false,
      dfmFeasible: false,
      targetZ,
      widthMm: null,
      achievedZ: null,
      errorOhm: null,
      iterations: 0,
      zAtDfmMin,
      zAtMin,
      zAtMax,
      reason: 'out_of_physical_bounds',
      message: boundHint,
    };
  }

  let lo = minW;
  let hi = maxW;
  let mid = 0.5 * (lo + hi);
  let zMid = evalZ(mid);
  let iterations = 0;

  // Z(W) is strictly monotonically decreasing with W
  for (let i = 1; i <= SOLVER_LIMITS.MAX_ITERATIONS; i++) {
    iterations = i;
    mid = 0.5 * (lo + hi);
    zMid = evalZ(mid);

    if (Math.abs(zMid - targetZ) <= tolerance || hi - lo <= 1e-9) {
      break;
    }

    if (zMid > targetZ) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const solvedParams = { ...p, widthMm: mid };
  const result = calculateImpedance(solvedParams);
  const dfm = evaluateDFM(solvedParams, result);
  const errorOhm = Math.abs(result.primaryZ - targetZ);

  let message = `Đã hội tụ sau ${iterations} bước: W = ${mid.toFixed(4)} mm (${mmToMil(mid).toFixed(2)} mil), sai số ${errorOhm.toFixed(4)} Ω.`;
  if (!dfm.dfmFeasible) {
    if (mid < DFM_LIMITS.MIN_FEATURE_MM) {
      message = `Không có nghiệm khả thi trong dải DFM (≥ 3.5 mil): nghiệm lý thuyết W = ${mid.toFixed(4)} mm (${mmToMil(mid).toFixed(2)} mil) < 3.5 mil. Trở kháng tối đa tại W = 3.5 mil là ${zAtDfmMin.toFixed(2)} Ω — hãy tăng H hoặc giảm Er${p.mode === 'diff' ? ' / tăng S' : ''}.`;
    } else {
      message = `Không khả thi trong dải DFM: khoảng cách khe S = ${p.spacingMm.toFixed(4)} mm (${mmToMil(p.spacingMm).toFixed(2)} mil) < 3.5 mil.`;
    }
  }

  return {
    ok: true,
    solvable: true,
    dfmFeasible: dfm.dfmFeasible,
    dfmOverall: dfm.overall,
    targetZ,
    widthMm: mid,
    achievedZ: result.primaryZ,
    errorOhm,
    iterations,
    zAtDfmMin,
    result,
    dfm,
    message,
  };
}

/**
 * Generate impedance sensitivity sweep over W in [0.5 * W, 1.5 * W]
 * plus numerical derivative dZ/dW around the current operating width.
 */
export function sweepImpedanceOverWidth(rawParams, sampleCount = 73) {
  const p = sanitizeParams(rawParams);
  const count = Math.max(15, Math.floor(sampleCount));
  const minW = Math.max(PARAM_BOUNDS_MM.widthMm.min, p.widthMm * 0.5);
  const maxW = Math.min(PARAM_BOUNDS_MM.widthMm.max, Math.max(minW + 0.02, p.widthMm * 1.5));

  const points = [];
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const w = minW + t * (maxW - minW);
    const z = calculateImpedance({ ...p, widthMm: w }).primaryZ;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    points.push({ widthMm: w, z });
  }

  const opResult = calculateImpedance(p);
  const hStep = Math.max(1e-4, p.widthMm * 0.005);
  const wLo = Math.max(PARAM_BOUNDS_MM.widthMm.min, p.widthMm - hStep);
  const wHi = Math.min(PARAM_BOUNDS_MM.widthMm.max, p.widthMm + hStep);
  const zLo = calculateImpedance({ ...p, widthMm: wLo }).primaryZ;
  const zHi = calculateImpedance({ ...p, widthMm: wHi }).primaryZ;
  const sensitivityOhmPerMm = wHi > wLo ? (zHi - zLo) / (wHi - wLo) : 0;

  return {
    points,
    minW,
    maxW,
    minZ,
    maxZ,
    operatingW: p.widthMm,
    operatingZ: opResult.primaryZ,
    sensitivityOhmPerMm,
    sensitivityOhmPerMil: sensitivityOhmPerMm * MM_PER_MIL,
  };
}
