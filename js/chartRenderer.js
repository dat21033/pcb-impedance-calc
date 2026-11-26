import { mmToMil, sweepImpedanceOverWidth } from './math.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEW_W = 640;
const VIEW_H = 320;
const PAD = { left: 56, right: 20, top: 24, bottom: 42 };
const PLOT_W = VIEW_W - PAD.left - PAD.right;
const PLOT_H = VIEW_H - PAD.top - PAD.bottom;

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function setAttrs(el, attrs) {
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
}

/**
 * Interactive Impedance Sensitivity Chart (Z vs Trace Width W over ±50% range).
 * Pre-allocates SVG primitives and updates attributes for smooth 60fps feedback.
 */
export function createSweepChartRenderer(container, sensitivityBadgeEl = null) {
  container.innerHTML = '';

  const svg = createSvgEl('svg', {
    viewBox: `0 0 ${VIEW_W} ${VIEW_H}`,
    role: 'img',
    'aria-label': 'Đồ thị độ nhạy trở kháng theo độ rộng dây W',
  });

  const defs = createSvgEl('defs');
  const clip = createSvgEl('clipPath', { id: 'chart-plot-clip' });
  clip.appendChild(
    createSvgEl('rect', { x: PAD.left, y: PAD.top, width: PLOT_W, height: PLOT_H })
  );

  const areaGrad = createSvgEl('linearGradient', {
    id: 'curve-area-grad',
    x1: '0%',
    y1: '0%',
    x2: '0%',
    y2: '100%',
  });
  areaGrad.appendChild(createSvgEl('stop', { offset: '0%', 'stop-color': 'rgba(229, 152, 56, 0.28)' }));
  areaGrad.appendChild(createSvgEl('stop', { offset: '100%', 'stop-color': 'rgba(229, 152, 56, 0.01)' }));

  defs.append(clip, areaGrad);
  svg.appendChild(defs);

  // Chart Background
  svg.appendChild(createSvgEl('rect', { x: 0, y: 0, width: VIEW_W, height: VIEW_H, fill: '#0b1017' }));
  svg.appendChild(
    createSvgEl('rect', {
      x: PAD.left,
      y: PAD.top,
      width: PLOT_W,
      height: PLOT_H,
      fill: '#0e141d',
      stroke: '#243042',
      'stroke-width': 1,
    })
  );

  // Grid & Axis Ticks (5 Y ticks, 5 X ticks)
  const gridGroup = createSvgEl('g');
  const yTicks = [];
  const xTicks = [];
  for (let i = 0; i < 5; i++) {
    const line = createSvgEl('line', { stroke: '#1a2433', 'stroke-width': 1 });
    const label = createSvgEl('text', {
      fill: '#7e90a8',
      'font-family': 'var(--font-mono)',
      'font-size': 10.5,
      'text-anchor': 'end',
      'dominant-baseline': 'central',
    });
    gridGroup.append(line, label);
    yTicks.push({ line, label });
  }
  for (let i = 0; i < 5; i++) {
    const line = createSvgEl('line', { stroke: '#1a2433', 'stroke-width': 1 });
    const label = createSvgEl('text', {
      fill: '#7e90a8',
      'font-family': 'var(--font-mono)',
      'font-size': 10.5,
      'text-anchor': 'middle',
    });
    gridGroup.append(line, label);
    xTicks.push({ line, label });
  }

  const xAxisTitle = createSvgEl('text', {
    x: PAD.left + PLOT_W / 2,
    y: VIEW_H - 8,
    fill: '#98a8be',
    'font-family': 'var(--font-mono)',
    'font-size': 11,
    'text-anchor': 'middle',
  });
  const yAxisTitle = createSvgEl('text', {
    x: 15,
    y: PAD.top + PLOT_H / 2,
    fill: '#98a8be',
    'font-family': 'var(--font-mono)',
    'font-size': 11,
    'text-anchor': 'middle',
    transform: `rotate(-90 15 ${PAD.top + PLOT_H / 2})`,
  });
  yAxisTitle.textContent = 'Impedance Z (Ω)';
  gridGroup.append(xAxisTitle, yAxisTitle);
  svg.appendChild(gridGroup);

  // Clipped Plot Group
  const plotGroup = createSvgEl('g', { 'clip-path': 'url(#chart-plot-clip)' });

  const tolBand = createSvgEl('rect', {
    fill: 'rgba(16, 185, 129, 0.14)',
    stroke: 'rgba(16, 185, 129, 0.32)',
    'stroke-width': 0.8,
  });
  const targetLine = createSvgEl('line', {
    stroke: '#10b981',
    'stroke-width': 1.2,
    'stroke-dasharray': '5 4',
  });
  const areaPath = createSvgEl('path', { fill: 'url(#curve-area-grad)' });
  const curvePath = createSvgEl('path', {
    fill: 'none',
    stroke: '#f5b95b',
    'stroke-width': 2.2,
    'stroke-linejoin': 'round',
  });

  // Operating point crosshairs
  const opVLine = createSvgEl('line', {
    stroke: 'rgba(56, 189, 248, 0.55)',
    'stroke-width': 1,
    'stroke-dasharray': '3 3',
  });
  const opHLine = createSvgEl('line', {
    stroke: 'rgba(56, 189, 248, 0.55)',
    'stroke-width': 1,
    'stroke-dasharray': '3 3',
  });

  plotGroup.append(tolBand, targetLine, areaPath, curvePath, opVLine, opHLine);
  svg.appendChild(plotGroup);

  // Tolerance label & operating marker (unclipped so dot never gets cut at edge)
  const tolLabel = createSvgEl('text', {
    fill: '#34d399',
    'font-family': 'var(--font-mono)',
    'font-size': 10.5,
    'font-weight': 600,
    'text-anchor': 'end',
  });

  const opHalo = createSvgEl('circle', {
    r: 8,
    fill: 'rgba(56, 189, 248, 0.22)',
  });
  const opDot = createSvgEl('circle', {
    r: 4.5,
    fill: '#38bdf8',
    stroke: '#0b0f14',
    'stroke-width': 1.5,
  });

  // Hover inspection group
  const hoverLine = createSvgEl('line', {
    y1: PAD.top,
    y2: PAD.top + PLOT_H,
    stroke: 'rgba(230, 237, 245, 0.35)',
    'stroke-width': 1,
    visibility: 'hidden',
  });
  const hoverDot = createSvgEl('circle', {
    r: 3.8,
    fill: '#e6edf5',
    stroke: '#0b0f14',
    'stroke-width': 1.2,
    visibility: 'hidden',
  });
  const hoverTipBg = createSvgEl('rect', {
    fill: '#121821',
    stroke: '#33435c',
    'stroke-width': 1,
    rx: 4,
    visibility: 'hidden',
  });
  const hoverTipText = createSvgEl('text', {
    fill: '#e6edf5',
    'font-family': 'var(--font-mono)',
    'font-size': 10.5,
    'dominant-baseline': 'central',
    visibility: 'hidden',
  });

  // Transparent interaction hit-area
  const hitRect = createSvgEl('rect', {
    x: PAD.left,
    y: PAD.top,
    width: PLOT_W,
    height: PLOT_H,
    fill: 'transparent',
    style: 'cursor: crosshair;',
  });

  svg.append(tolLabel, opHalo, opDot, hoverLine, hoverDot, hoverTipBg, hoverTipText, hitRect);
  container.appendChild(svg);

  let latestChartState = null;

  function toX(w, minW, maxW) {
    return PAD.left + ((w - minW) / Math.max(1e-9, maxW - minW)) * PLOT_W;
  }

  function toY(z, minZ, maxZ) {
    return PAD.top + PLOT_H - ((z - minZ) / Math.max(1e-9, maxZ - minZ)) * PLOT_H;
  }

  function update(params, targetZ, unit) {
    const sweep = sweepImpedanceOverWidth(params, 73);
    const { points, minW, maxW, operatingW, operatingZ, sensitivityOhmPerMm, sensitivityOhmPerMil } = sweep;

    if (sensitivityBadgeEl) {
      sensitivityBadgeEl.textContent =
        unit === 'mil'
          ? `dZ/dW: ${sensitivityOhmPerMil.toFixed(2)} Ω/mil`
          : `dZ/dW: ${sensitivityOhmPerMm.toFixed(1)} Ω/mm`;
    }

    const tolLow = targetZ * 0.9;
    const tolHigh = targetZ * 1.1;

    // Ensure Y scale cleanly frames both the curve and the ±10% target zone
    const rawMinZ = Math.min(sweep.minZ, tolLow * 0.96);
    const rawMaxZ = Math.max(sweep.maxZ, tolHigh * 1.04);
    const padZ = Math.max(2, (rawMaxZ - rawMinZ) * 0.08);
    const yMin = Math.max(0, rawMinZ - padZ);
    const yMax = rawMaxZ + padZ;

    // Update Grid & Ticks
    for (let i = 0; i < 5; i++) {
      const frac = i / 4;
      const zVal = yMin + frac * (yMax - yMin);
      const y = toY(zVal, yMin, yMax);
      setAttrs(yTicks[i].line, { x1: PAD.left, y1: y, x2: PAD.left + PLOT_W, y2: y });
      setAttrs(yTicks[i].label, { x: PAD.left - 8, y });
      yTicks[i].label.textContent = zVal.toFixed(1);

      const wVal = minW + frac * (maxW - minW);
      const x = toX(wVal, minW, maxW);
      setAttrs(xTicks[i].line, { x1: x, y1: PAD.top, x2: x, y2: PAD.top + PLOT_H });
      setAttrs(xTicks[i].label, { x, y: PAD.top + PLOT_H + 16 });
      xTicks[i].label.textContent = unit === 'mil' ? mmToMil(wVal).toFixed(2) : wVal.toFixed(3);
    }
    xAxisTitle.textContent = `Trace Width W (${unit}) — Quét ±50%`;

    // Tolerance Band ±10%
    const yTolTop = toY(tolHigh, yMin, yMax);
    const yTolBot = toY(tolLow, yMin, yMax);
    setAttrs(tolBand, {
      x: PAD.left,
      y: yTolTop,
      width: PLOT_W,
      height: Math.max(1, yTolBot - yTolTop),
    });

    const yTarget = toY(targetZ, yMin, yMax);
    setAttrs(targetLine, {
      x1: PAD.left,
      y1: yTarget,
      x2: PAD.left + PLOT_W,
      y2: yTarget,
    });
    setAttrs(tolLabel, {
      x: PAD.left + PLOT_W - 8,
      y: Math.max(PAD.top + 12, Math.min(PAD.top + PLOT_H - 6, yTolTop + 13)),
    });
    tolLabel.textContent = `Target ${targetZ.toFixed(1)} Ω (±10%: ${tolLow.toFixed(1)}–${tolHigh.toFixed(1)} Ω)`;

    // Build SVG curve path
    let lineD = '';
    for (let i = 0; i < points.length; i++) {
      const px = toX(points[i].widthMm, minW, maxW);
      const py = toY(points[i].z, yMin, yMax);
      lineD += `${i === 0 ? 'M' : 'L'}${px.toFixed(2)} ${py.toFixed(2)} `;
    }
    const bottomY = (PAD.top + PLOT_H).toFixed(2);
    const firstX = toX(points[0].widthMm, minW, maxW).toFixed(2);
    const lastX = toX(points[points.length - 1].widthMm, minW, maxW).toFixed(2);
    curvePath.setAttribute('d', lineD.trim());
    areaPath.setAttribute('d', `${lineD}L${lastX} ${bottomY} L${firstX} ${bottomY} Z`);

    // Operating point
    const opX = toX(operatingW, minW, maxW);
    const opY = toY(operatingZ, yMin, yMax);
    setAttrs(opVLine, { x1: opX, y1: PAD.top, x2: opX, y2: PAD.top + PLOT_H });
    setAttrs(opHLine, { x1: PAD.left, y1: opY, x2: PAD.left + PLOT_W, y2: opY });
    setAttrs(opHalo, { cx: opX, cy: opY });
    setAttrs(opDot, { cx: opX, cy: opY });

    latestChartState = { points, minW, maxW, yMin, yMax, unit };
  }

  function hideHover() {
    hoverLine.setAttribute('visibility', 'hidden');
    hoverDot.setAttribute('visibility', 'hidden');
    hoverTipBg.setAttribute('visibility', 'hidden');
    hoverTipText.setAttribute('visibility', 'hidden');
  }

  hitRect.addEventListener('mousemove', (evt) => {
    if (!latestChartState) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;

    const svgX = ((evt.clientX - rect.left) / rect.width) * VIEW_W;
    const { points, minW, maxW, yMin, yMax, unit } = latestChartState;
    const frac = Math.max(0, Math.min(1, (svgX - PAD.left) / PLOT_W));
    const idx = Math.min(points.length - 1, Math.max(0, Math.round(frac * (points.length - 1))));
    const pt = points[idx];

    const px = toX(pt.widthMm, minW, maxW);
    const py = toY(pt.z, yMin, yMax);

    hoverLine.setAttribute('visibility', 'visible');
    hoverDot.setAttribute('visibility', 'visible');
    hoverTipBg.setAttribute('visibility', 'visible');
    hoverTipText.setAttribute('visibility', 'visible');

    setAttrs(hoverLine, { x1: px, x2: px });
    setAttrs(hoverDot, { cx: px, cy: py });

    const wLabel = unit === 'mil' ? `${mmToMil(pt.widthMm).toFixed(2)} mil` : `${pt.widthMm.toFixed(4)} mm`;
    const tipStr = `W=${wLabel}  Z=${pt.z.toFixed(2)} Ω`;
    const tipW = tipStr.length * 6.5 + 14;
    const tipX = px + tipW + 14 > PAD.left + PLOT_W ? px - tipW - 10 : px + 10;
    const tipY = Math.max(PAD.top + 14, Math.min(PAD.top + PLOT_H - 14, py - 12));

    setAttrs(hoverTipBg, { x: tipX, y: tipY - 11, width: tipW, height: 22 });
    setAttrs(hoverTipText, { x: tipX + 7, y: tipY });
    hoverTipText.textContent = tipStr;
  });

  hitRect.addEventListener('mouseleave', hideHover);

  return { update };
}
