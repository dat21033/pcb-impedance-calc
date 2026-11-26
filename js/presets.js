/**
 * Standard 4-Layer JLCPCB Stackups and High-Speed Impedance Targets.
 * All length values are stored in the canonical internal unit: millimeters (mm).
 */

export const STACKUP_PRESETS = Object.freeze([
  {
    id: 'jlc-3313-1oz',
    name: 'JLC04161H-3313 (1oz)',
    shortName: '3313 · 1oz',
    description: 'JLCPCB 4L 1.6mm · Prepreg 3313 · 1oz Outer Copper',
    heightMm: 0.0994,
    er: 4.1,
    thicknessMm: 0.035,
  },
  {
    id: 'jlc-7628-1oz',
    name: 'JLC04161H-7628 (1oz)',
    shortName: '7628 · 1oz',
    description: 'JLCPCB 4L 1.6mm · Prepreg 7628 · 1oz Outer Copper',
    heightMm: 0.2104,
    er: 4.6,
    thicknessMm: 0.035,
  },
  {
    id: 'jlc-3313-2oz',
    name: 'JLC04161H-3313 (2oz)',
    shortName: '3313 · 2oz',
    description: 'JLCPCB 4L 1.6mm · Prepreg 3313 · 2oz Heavy Copper',
    heightMm: 0.0994,
    er: 4.1,
    thicknessMm: 0.070,
  },
  {
    id: 'custom',
    name: 'Custom',
    shortName: 'Custom',
    description: 'Tùy chỉnh tự do toàn bộ thông số stackup',
    heightMm: null,
    er: null,
    thicknessMm: null,
  },
]);

export const IMPEDANCE_TARGETS = Object.freeze([
  {
    id: 'se-50',
    label: '50 Ω SE',
    detail: 'RF / CMOS / DDR / Single-Ended',
    mode: 'single',
    targetZ: 50,
  },
  {
    id: 'diff-85',
    label: '85 Ω Diff',
    detail: 'PCIe Gen3/4/5 · DDR Clock',
    mode: 'diff',
    targetZ: 85,
  },
  {
    id: 'diff-90',
    label: '90 Ω Diff',
    detail: 'USB 2.0 / USB 3.x High-Speed',
    mode: 'diff',
    targetZ: 90,
  },
  {
    id: 'diff-100',
    label: '100 Ω Diff',
    detail: 'Ethernet / MIPI / HDMI / LVDS',
    mode: 'diff',
    targetZ: 100,
  },
]);

/** Look up a stackup preset by id. */
export function getStackupPreset(id) {
  return STACKUP_PRESETS.find((preset) => preset.id === id) ?? STACKUP_PRESETS[0];
}

/** Check whether numeric stackup parameters still match the given preset within tolerance. */
export function matchesStackupPreset(presetId, { heightMm, er, thicknessMm }) {
  const preset = STACKUP_PRESETS.find((p) => p.id === presetId);
  if (!preset || preset.id === 'custom') return false;
  return (
    Math.abs(heightMm - preset.heightMm) < 1e-5 &&
    Math.abs(er - preset.er) < 1e-4 &&
    Math.abs(thicknessMm - preset.thicknessMm) < 1e-5
  );
}
