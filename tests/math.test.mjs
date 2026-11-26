import assert from 'node:assert/strict';
import {
  MM_PER_MIL,
  mmToMil,
  milToMm,
  calcSingleEnded,
  calcDifferential,
  calculateImpedance,
  solveTraceWidth,
  evaluateDFM,
  sweepImpedanceOverWidth,
} from '../js/math.js';

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}\n  ${err.message}`);
  }
}

// 1. Strict Monotonicity in W (Single-Ended & Differential, bare & masked)
runTest('1. Monotonicity: increasing W strictly decreases Z0 and Zdiff', () => {
  const widths = [0.05, 0.08, 0.12, 0.17, 0.25, 0.4, 0.7, 1.2, 2.0];
  for (const maskEnabled of [false, true]) {
    let prevZ0 = Infinity;
    let prevZdiff = Infinity;
    for (const widthMm of widths) {
      const se = calcSingleEnded({
        widthMm,
        heightMm: 0.0994,
        er: 4.1,
        thicknessMm: 0.035,
        maskEnabled,
      });
      const diff = calcDifferential({
        widthMm,
        spacingMm: 0.15,
        heightMm: 0.0994,
        er: 4.1,
        thicknessMm: 0.035,
        maskEnabled,
      });
      assert.ok(se.z0 < prevZ0, `SE Z0 not strictly decreasing at W=${widthMm} (mask=${maskEnabled})`);
      assert.ok(diff.zDiff < prevZdiff, `Diff Zdiff not strictly decreasing at W=${widthMm} (mask=${maskEnabled})`);
      prevZ0 = se.z0;
      prevZdiff = diff.zDiff;
    }
  }
});

// 2. Asymptotic Differential Limit when S = 20 * H
runTest('2. Asymptotic limit: at S = 20 * H, Zodd ~ Z0, Zeven ~ Z0, Zdiff ~ 2*Z0 (< 1% error)', () => {
  const testCases = [
    { widthMm: 0.17, heightMm: 0.0994, er: 4.1, thicknessMm: 0.035, maskEnabled: false },
    { widthMm: 0.17, heightMm: 0.0994, er: 4.1, thicknessMm: 0.035, maskEnabled: true },
    { widthMm: 0.35, heightMm: 0.2104, er: 4.6, thicknessMm: 0.035, maskEnabled: false },
  ];

  for (const tc of testCases) {
    const spacingMm = 20 * tc.heightMm;
    const se = calcSingleEnded(tc);
    const diff = calcDifferential({ ...tc, spacingMm });

    const errOdd = Math.abs(diff.zOdd - se.z0) / se.z0;
    const errEven = Math.abs(diff.zEven - se.z0) / se.z0;
    const errDiff = Math.abs(diff.zDiff - 2 * se.z0) / (2 * se.z0);

    assert.ok(errOdd < 0.01, `Zodd err ${(errOdd * 100).toFixed(3)}% >= 1%`);
    assert.ok(errEven < 0.01, `Zeven err ${(errEven * 100).toFixed(3)}% >= 1%`);
    assert.ok(errDiff < 0.01, `Zdiff err ${(errDiff * 100).toFixed(3)}% >= 1%`);
    assert.ok(diff.zEven >= diff.zOdd, 'Zeven must be >= Zodd');
  }
});

// 3. Reverse Solver (Bisection) Consistency: 50 Ohm SE & 90 Ohm Diff
runTest('3. Reverse solver consistency: 50 Ohm SE and 90 Ohm Diff roundtrip < 0.05 Ohm (and < 0.01 Ohm)', () => {
  const seSolve = solveTraceWidth({
    mode: 'single',
    targetZ: 50,
    heightMm: 0.0994,
    er: 4.1,
    thicknessMm: 0.035,
    maskEnabled: false,
  });
  assert.equal(seSolve.ok, true);
  assert.equal(seSolve.dfmFeasible, true);
  const seVerify = calcSingleEnded({
    widthMm: seSolve.widthMm,
    heightMm: 0.0994,
    er: 4.1,
    thicknessMm: 0.035,
    maskEnabled: false,
  });
  assert.ok(Math.abs(seVerify.z0 - 50) < 0.01, `50 Ohm SE error ${Math.abs(seVerify.z0 - 50)} >= 0.01`);

  const diffSolve = solveTraceWidth({
    mode: 'diff',
    targetZ: 90,
    spacingMm: 0.15,
    heightMm: 0.0994,
    er: 4.1,
    thicknessMm: 0.035,
    maskEnabled: false,
  });
  assert.equal(diffSolve.ok, true);
  assert.equal(diffSolve.dfmFeasible, true);
  const diffVerify = calcDifferential({
    widthMm: diffSolve.widthMm,
    spacingMm: 0.15,
    heightMm: 0.0994,
    er: 4.1,
    thicknessMm: 0.035,
    maskEnabled: false,
  });
  assert.ok(Math.abs(diffVerify.zDiff - 90) < 0.01, `90 Ohm Diff error ${Math.abs(diffVerify.zDiff - 90)} >= 0.01`);

  // Also test with Solder Mask enabled for 100 Ohm Diff
  const maskedSolve = solveTraceWidth({
    mode: 'diff',
    targetZ: 100,
    spacingMm: 0.15,
    heightMm: 0.0994,
    er: 4.1,
    thicknessMm: 0.035,
    maskEnabled: true,
  });
  assert.equal(maskedSolve.ok, true);
  assert.ok(maskedSolve.errorOhm < 0.01, `Masked 100 Ohm Diff error ${maskedSolve.errorOhm} >= 0.01`);
});

// 4. JLCPCB JLC04161H-3313 Benchmark Check
runTest('4. Real-world benchmark: JLC04161H-3313 with W=0.17 mm yields Z0 ~ 50 Ohm (±5 Ohm)', () => {
  const res = calcSingleEnded({
    widthMm: 0.17,
    heightMm: 0.0994,
    er: 4.1,
    thicknessMm: 0.035,
    maskEnabled: false,
  });
  assert.ok(
    res.z0 >= 45 && res.z0 <= 55,
    `Expected Z0 in [45, 55] Ohm, got ${res.z0.toFixed(3)} Ohm`
  );
});

// 5. Additional Physical, Unit, Mask, DFM, and Safety Invariants
runTest('5. Unit roundtrip, Solder Mask drop, DFM tiers, unfeasible solver, and NaN safety', () => {
  // Unit conversion exactness
  const originalMm = 0.123456;
  const roundtripMm = milToMm(mmToMil(originalMm));
  assert.ok(Math.abs(roundtripMm - originalMm) < 1e-12);
  assert.equal(milToMm(1), MM_PER_MIL);

  // Solder mask lowers impedance
  const bare = calcSingleEnded({ widthMm: 0.17, heightMm: 0.0994, er: 4.1, thicknessMm: 0.035, maskEnabled: false });
  const coated = calcSingleEnded({ widthMm: 0.17, heightMm: 0.0994, er: 4.1, thicknessMm: 0.035, maskEnabled: true });
  assert.ok(coated.z0 < bare.z0, 'Solder mask must reduce Z0');
  assert.ok(coated.deltaZMask < 0, 'deltaZMask must be negative');

  // Solvable mathematically, but infeasible under DFM (< 3.5 mil): 85 Ohm SE on 3313 prepreg
  const dfmHardTarget = solveTraceWidth({
    mode: 'single',
    targetZ: 85,
    heightMm: 0.0994,
    er: 4.1,
    thicknessMm: 0.035,
  });
  assert.equal(dfmHardTarget.ok, true);
  assert.equal(dfmHardTarget.dfmFeasible, false);
  assert.ok(dfmHardTarget.widthMm < 0.0889);

  // Out of physical bounds target (> Z at W=0.01 mm)
  const impossible = solveTraceWidth({
    mode: 'single',
    targetZ: 150,
    heightMm: 0.0994,
    er: 4.1,
    thicknessMm: 0.035,
  });
  assert.equal(impossible.ok, false);
  assert.equal(impossible.dfmFeasible, false);

  // DFM Error (< 3.5 mil)
  const dfmErr = evaluateDFM({ mode: 'diff', widthMm: 0.08, spacingMm: 0.15, heightMm: 0.0994, thicknessMm: 0.035, er: 4.1 });
  assert.equal(dfmErr.overall, 'error');
  assert.equal(dfmErr.dfmFeasible, false);

  // DFM Warning (2oz < 5 mil, W < T, S < W)
  const dfmWarn2oz = evaluateDFM({ mode: 'single', widthMm: 0.11, heightMm: 0.0994, thicknessMm: 0.070, er: 4.1 });
  assert.equal(dfmWarn2oz.overall, 'warning');
  assert.equal(dfmWarn2oz.dfmFeasible, true);

  const dfmWarnTight = evaluateDFM({ mode: 'diff', widthMm: 0.18, spacingMm: 0.12, heightMm: 0.0994, thicknessMm: 0.035, er: 4.1 });
  assert.equal(dfmWarnTight.overall, 'warning');

  // NaN / negative / garbage inputs never produce NaN or Infinity
  const weird = calculateImpedance({ mode: 'diff', widthMm: NaN, spacingMm: -5, heightMm: 0, er: -2, thicknessMm: Infinity });
  assert.ok(Number.isFinite(weird.zDiff) && weird.zDiff > 0);
  const sweep = sweepImpedanceOverWidth({ mode: 'single', widthMm: 0.17, heightMm: 0.0994, er: 4.1, thicknessMm: 0.035 });
  assert.ok(sweep.points.length >= 15 && sweep.sensitivityOhmPerMm < 0);
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) {
  process.exit(1);
}
