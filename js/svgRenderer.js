import { clamp, mmToMil } from './math.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEW_W = 640;
const VIEW_H = 320;
const ETCH_SLOPE = 0.25; // Top width = W - 2 * ETCH_SLOPE * T (clamped safely)

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, val] of Object.entries(attrs)) {
    el.setAttribute(key, String(val));
  }
  return el;
}

function setAttrs(el, attrs) {
  for (const [key, val] of Object.entries(attrs)) {
    el.setAttribute(key, String(val));
  }
}

function formatDim(mm, unit) {
  if (unit === 'mil') {
    return `${mmToMil(mm).toFixed(2)} mil`;
  }
  return `${mm.toFixed(4)} mm`;
}

/**
 * Interactive SVG Cross-Section Renderer.
 * Allocates SVG DOM nodes once during initialization and updates attributes in-place
 * to guarantee smooth 60fps updates without DOM churn.
 */
export function createSvgCrossSectionRenderer(container, badgeEl = null) {
  container.innerHTML = '';

  const svg = createSvgEl('svg', {
    viewBox: `0 0 ${VIEW_W} ${VIEW_H}`,
    role: 'img',
    'aria-label': 'Mặt cắt ngang đường truyền Microstrip',
  });

  // Reusable <defs>: engineering grid, prepreg hatch, copper gradient, arrowheads
  const defs = createSvgEl('defs');

  const gridPattern = createSvgEl('pattern', {
    id: 'cad-grid',
    width: 24,
    height: 24,
    patternUnits: 'userSpaceOnUse',
  });
  gridPattern.appendChild(
    createSvgEl('path', {
      d: 'M 24 0 L 0 0 0 24',
      fill: 'none',
      stroke: '#16202e',
      'stroke-width': 1,
    })
  );

  const prepregPattern = createSvgEl('pattern', {
    id: 'prepreg-weave',
    width: 14,
    height: 14,
    patternUnits: 'userSpaceOnUse',
    patternTransform: 'rotate(35)',
  });
  prepregPattern.appendChild(
    createSvgEl('line', {
      x1: 0,
      y1: 0,
      x2: 0,
      y2: 14,
      stroke: 'rgba(148, 163, 184, 0.14)',
      'stroke-width': 1.2,
    })
  );

  const copperGrad = createSvgEl('linearGradient', {
    id: 'copper-grad',
    x1: '0%',
    y1: '0%',
    x2: '0%',
    y2: '100%',
  });
  copperGrad.appendChild(createSvgEl('stop', { offset: '0%', 'stop-color': '#f7c165' }));
  copperGrad.appendChild(createSvgEl('stop', { offset: '100%', 'stop-color': '#c7741a' }));

  const createArrowMarker = (id, color, orient = 'auto') => {
    const marker = createSvgEl('marker', {
      id,
      viewBox: '0 0 10 10',
      refX: 8,
      refY: 5,
      markerWidth: 6,
      markerHeight: 6,
      orient,
    });
    marker.appendChild(createSvgEl('path', { d: 'M 0 1.5 L 9 5 L 0 8.5 z', fill: color }));
    return marker;
  };

  defs.appendChild(gridPattern);
  defs.appendChild(prepregPattern);
  defs.appendChild(copperGrad);
  defs.appendChild(createArrowMarker('arrow-cyan', '#38bdf8', 'auto-start-reverse'));
  defs.appendChild(createArrowMarker('arrow-amber', '#f5b95b', 'auto-start-reverse'));
  defs.appendChild(createArrowMarker('arrow-emerald', '#34d399', 'auto-start-reverse'));
  svg.appendChild(defs);

  // Background grid
  svg.appendChild(
    createSvgEl('rect', { x: 0, y: 0, width: VIEW_W, height: VIEW_H, fill: '#0b1017' })
  );
  svg.appendChild(
    createSvgEl('rect', { x: 0, y: 0, width: VIEW_W, height: VIEW_H, fill: 'url(#cad-grid)' })
  );

  // Layer geometries
  const maskPath = createSvgEl('path', {
    fill: 'rgba(22, 163, 74, 0.34)',
    stroke: '#22c55e',
    'stroke-width': 1.4,
    'stroke-linejoin': 'round',
  });

  const prepregRect = createSvgEl('rect', {
    fill: '#1e2c3d',
    stroke: '#334761',
    'stroke-width': 1.2,
  });
  const prepregOverlay = createSvgEl('rect', {
    fill: 'url(#prepreg-weave)',
    'pointer-events': 'none',
  });

  const gndRect = createSvgEl('rect', {
    fill: 'url(#copper-grad)',
    stroke: '#8c5210',
    'stroke-width': 1,
  });

  const trace1Poly = createSvgEl('polygon', {
    fill: 'url(#copper-grad)',
    stroke: '#ffd085',
    'stroke-width': 1,
  });
  const trace2Poly = createSvgEl('polygon', {
    fill: 'url(#copper-grad)',
    stroke: '#ffd085',
    'stroke-width': 1,
  });

  // Labels inside substrate & GND
  const gndLabel = createSvgEl('text', {
    fill: '#0b0f14',
    'font-family': 'var(--font-mono)',
    'font-size': 11,
    'font-weight': 700,
    'text-anchor': 'middle',
  });
  gndLabel.textContent = 'REFERENCE GND PLANE';

  const erLabel = createSvgEl('text', {
    fill: '#93c5fd',
    'font-family': 'var(--font-mono)',
    'font-size': 11,
    'font-weight': 600,
  });

  // Dimension line groups (W, S, H, T, t_sm)
  const dimGroup = createSvgEl('g', {
    'font-family': 'var(--font-mono)',
    'font-size': 11,
    'font-weight': 600,
  });

  const makeDimSet = (color, markerId) => {
    const ext1 = createSvgEl('line', { stroke: color, 'stroke-width': 0.9, 'stroke-dasharray': '2 2', opacity: 0.75 });
    const ext2 = createSvgEl('line', { stroke: color, 'stroke-width': 0.9, 'stroke-dasharray': '2 2', opacity: 0.75 });
    const line = createSvgEl('line', {
      stroke: color,
      'stroke-width': 1.25,
      'marker-start': `url(#${markerId})`,
      'marker-end': `url(#${markerId})`,
    });
    const bg = createSvgEl('rect', {
      fill: '#0b1017',
      stroke: color,
      'stroke-width': 0.7,
      rx: 3,
      opacity: 0.92,
    });
    const text = createSvgEl('text', {
      fill: color,
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
    });
    dimGroup.append(ext1, ext2, line, bg, text);
    return { ext1, ext2, line, bg, text };
  };

  const dimW = makeDimSet('#f5b95b', 'arrow-amber');
  const dimS = makeDimSet('#38bdf8', 'arrow-cyan');
  const dimH = makeDimSet('#38bdf8', 'arrow-cyan');
  const dimT = makeDimSet('#f5b95b', 'arrow-amber');

  const maskTagBg = createSvgEl('rect', {
    fill: '#0b1017',
    stroke: '#34d399',
    'stroke-width': 0.7,
    rx: 3,
    opacity: 0.92,
  });
  const maskTagText = createSvgEl('text', {
    fill: '#34d399',
    'text-anchor': 'start',
    'dominant-baseline': 'central',
    'font-family': 'var(--font-mono)',
    'font-size': 10.5,
    'font-weight': 600,
  });
  dimGroup.append(maskTagBg, maskTagText);

  svg.append(
    prepregRect,
    prepregOverlay,
    maskPath,
    gndRect,
    trace1Poly,
    trace2Poly,
    gndLabel,
    erLabel,
    dimGroup
  );
  container.appendChild(svg);

  function setDimVisibility(dim, visible) {
    const val = visible ? 'visible' : 'hidden';
    dim.ext1.setAttribute('visibility', val);
    dim.ext2.setAttribute('visibility', val);
    dim.line.setAttribute('visibility', val);
    dim.bg.setAttribute('visibility', val);
    dim.text.setAttribute('visibility', val);
  }

  function placeLabel(bg, textEl, cx, cy, label) {
    textEl.textContent = label;
    const width = Math.max(46, label.length * 6.8 + 12);
    const height = 18;
    setAttrs(textEl, { x: cx, y: cy });
    setAttrs(bg, { x: cx - width / 2, y: cy - height / 2, width, height });
  }

  /** Build trapezoidal points string centered at cx with bottom width wPx, top width wTopPx, bottom yBot, height tPx. */
  function trapezoidPoints(cx, yBot, wPx, wTopPx, tPx) {
    const xBL = cx - wPx / 2;
    const xBR = cx + wPx / 2;
    const xTL = cx - wTopPx / 2;
    const xTR = cx + wTopPx / 2;
    const yTop = yBot - tPx;
    return `${xBL.toFixed(2)},${yBot.toFixed(2)} ${xBR.toFixed(2)},${yBot.toFixed(2)} ${xTR.toFixed(2)},${yTop.toFixed(2)} ${xTL.toFixed(2)},${yTop.toFixed(2)}`;
  }

  function update(params, unit) {
    const {
      mode,
      widthMm,
      spacingMm,
      heightMm,
      thicknessMm,
      er,
      maskEnabled,
      maskThicknessMm,
      maskEr,
    } = params;

    const isDiff = mode === 'diff';
    const yGndTop = 252;
    const gndHeight = 24;
    const boardLeft = 52;
    const boardRight = 562;
    const boardWidth = boardRight - boardLeft;
    const centerX = (boardLeft + boardRight) / 2 - 14;

    // Smart Auto-Scale
    const featureSpanMm = isDiff ? 2 * widthMm + spacingMm : widthMm;
    const spanBudgetMm = Math.max(featureSpanMm * 1.75, widthMm + 2.2 * heightMm, 0.45);
    const vertBudgetMm = heightMm + thicknessMm + (maskEnabled ? maskThicknessMm : 0);

    const isoScale = Math.min(390 / spanBudgetMm, 145 / Math.max(0.03, vertBudgetMm));
    let pxPerMmX = clamp(isoScale, 18, 950, 200);
    if (featureSpanMm * pxPerMmX > 360) {
      pxPerMmX = 360 / featureSpanMm;
    }

    let pxPerMmY = pxPerMmX;
    let hPx = heightMm * pxPerMmY;
    let tPx = thicknessMm * pxPerMmY;

    // Clamp extreme aspect ratios so thin substrates / thick traces remain readable
    const minHPx = 28;
    const maxHPx = 154;
    if (hPx < minHPx || hPx > maxHPx) {
      hPx = clamp(hPx, minHPx, maxHPx, 60);
      pxPerMmY = hPx / heightMm;
      tPx = thicknessMm * pxPerMmY;
    }
    const minTPx = thicknessMm > 0 ? 11 : 0;
    tPx = clamp(tPx, minTPx, 42, minTPx);

    // Ensure total stack height fits inside top margin
    if (hPx + tPx > 176) {
      const shrink = 176 / (hPx + tPx);
      hPx *= shrink;
      tPx *= shrink;
      pxPerMmY = hPx / heightMm;
    }

    const maskPx = maskEnabled ? clamp(maskThicknessMm * pxPerMmY, 5, 22, 8) : 0;

    if (badgeEl) {
      const ratioDiff = Math.abs(pxPerMmY - pxPerMmX) / Math.max(1e-6, pxPerMmX);
      badgeEl.textContent = ratioDiff < 0.08 ? '1:1 ASPECT' : 'AUTO-FIT SCALE';
    }

    const wPx = Math.max(10, widthMm * pxPerMmX);
    const wTopMm = Math.max(widthMm * 0.55, widthMm - 2 * ETCH_SLOPE * thicknessMm);
    const wTopPx = Math.max(6, wPx * (wTopMm / widthMm));
    const sPx = isDiff ? Math.max(8, spacingMm * pxPerMmX) : 0;

    const yDielectricTop = yGndTop - hPx;
    const yTraceTop = yDielectricTop - tPx;

    // Update Prepreg & GND Plane
    setAttrs(prepregRect, {
      x: boardLeft,
      y: yDielectricTop,
      width: boardWidth,
      height: hPx,
    });
    setAttrs(prepregOverlay, {
      x: boardLeft,
      y: yDielectricTop,
      width: boardWidth,
      height: hPx,
    });
    setAttrs(gndRect, {
      x: boardLeft,
      y: yGndTop,
      width: boardWidth,
      height: gndHeight,
    });
    setAttrs(gndLabel, {
      x: boardLeft + boardWidth / 2,
      y: yGndTop + gndHeight / 2 + 4,
    });

    erLabel.textContent = `Prepreg  εᵣ = ${er.toFixed(2)}`;
    setAttrs(erLabel, {
      x: boardLeft + 10,
      y: yDielectricTop + Math.min(hPx / 2 + 4, hPx - 6),
    });

    // Trace positions
    const cx1 = isDiff ? centerX - (sPx + wPx) / 2 : centerX;
    const cx2 = centerX + (sPx + wPx) / 2;

    setAttrs(trace1Poly, {
      points: trapezoidPoints(cx1, yDielectricTop, wPx, wTopPx, tPx),
    });

    if (isDiff) {
      trace2Poly.setAttribute('visibility', 'visible');
      setAttrs(trace2Poly, {
        points: trapezoidPoints(cx2, yDielectricTop, wPx, wTopPx, tPx),
      });
    } else {
      trace2Poly.setAttribute('visibility', 'hidden');
    }

    // Conformal Solder Mask polygon path
    if (maskEnabled && maskPx > 0) {
      maskPath.setAttribute('visibility', 'visible');
      maskTagBg.setAttribute('visibility', 'visible');
      maskTagText.setAttribute('visibility', 'visible');

      const pad = Math.max(6, maskPx * 0.75);
      const yMaskBase = yDielectricTop - maskPx;
      const yMaskPeak = yTraceTop - maskPx;

      let dPath = `M ${boardLeft} ${yDielectricTop} L ${boardLeft} ${yMaskBase}`;
      const t1L = cx1 - wPx / 2;
      const t1R = cx1 + wPx / 2;
      const t1TopL = cx1 - wTopPx / 2;
      const t1TopR = cx1 + wTopPx / 2;

      dPath += ` L ${(t1L - pad).toFixed(2)} ${yMaskBase.toFixed(2)}`;
      dPath += ` L ${(t1TopL - pad * 0.35).toFixed(2)} ${yMaskPeak.toFixed(2)}`;
      dPath += ` L ${(t1TopR + pad * 0.35).toFixed(2)} ${yMaskPeak.toFixed(2)}`;

      if (isDiff) {
        const t2L = cx2 - wPx / 2;
        const t2R = cx2 + wPx / 2;
        const t2TopL = cx2 - wTopPx / 2;
        const t2TopR = cx2 + wTopPx / 2;
        const gapCenter = (t1R + t2L) / 2;
        // If spacing is narrow, solder mask bridges smoothly across the gap
        const dipY = sPx < pad * 2.2 ? Math.max(yMaskPeak + 2, yMaskBase - maskPx * 0.35) : yMaskBase;
        if (sPx < pad * 2.2) {
          dPath += ` Q ${gapCenter.toFixed(2)} ${dipY.toFixed(2)} ${(t2TopL - pad * 0.35).toFixed(2)} ${yMaskPeak.toFixed(2)}`;
        } else {
          dPath += ` L ${(t1R + pad).toFixed(2)} ${yMaskBase.toFixed(2)}`;
          dPath += ` L ${(t2L - pad).toFixed(2)} ${yMaskBase.toFixed(2)}`;
          dPath += ` L ${(t2TopL - pad * 0.35).toFixed(2)} ${yMaskPeak.toFixed(2)}`;
        }
        dPath += ` L ${(t2TopR + pad * 0.35).toFixed(2)} ${yMaskPeak.toFixed(2)}`;
        dPath += ` L ${(t2R + pad).toFixed(2)} ${yMaskBase.toFixed(2)}`;
      } else {
        dPath += ` L ${(t1R + pad).toFixed(2)} ${yMaskBase.toFixed(2)}`;
      }

      dPath += ` L ${boardRight} ${yMaskBase.toFixed(2)} L ${boardRight} ${yDielectricTop.toFixed(2)} Z`;
      maskPath.setAttribute('d', dPath);

      const smLabel = `Solder Mask εᵣ=${maskEr.toFixed(1)} (${formatDim(maskThicknessMm, unit)})`;
      const smW = smLabel.length * 6.4 + 12;
      setAttrs(maskTagBg, { x: boardLeft + 8, y: 14, width: smW, height: 18 });
      setAttrs(maskTagText, { x: boardLeft + 14, y: 23 });
      maskTagText.textContent = smLabel;
    } else {
      maskPath.setAttribute('visibility', 'hidden');
      maskTagBg.setAttribute('visibility', 'hidden');
      maskTagText.setAttribute('visibility', 'hidden');
    }

    // Dimension W (Trace 1)
    const yDimW = Math.max(46, yTraceTop - maskPx - 20);
    const xW1 = cx1 - wPx / 2;
    const xW2 = cx1 + wPx / 2;
    setAttrs(dimW.ext1, { x1: xW1, y1: yDielectricTop, x2: xW1, y2: yDimW - 6 });
    setAttrs(dimW.ext2, { x1: xW2, y1: yDielectricTop, x2: xW2, y2: yDimW - 6 });
    setAttrs(dimW.line, { x1: xW1, y1: yDimW, x2: xW2, y2: yDimW });
    placeLabel(dimW.bg, dimW.text, cx1, yDimW - 14, `W = ${formatDim(widthMm, unit)}`);

    // Dimension S (Differential Gap)
    if (isDiff) {
      setDimVisibility(dimS, true);
      const xS1 = cx1 + wPx / 2;
      const xS2 = cx2 - wPx / 2;
      const yDimS = Math.max(24, yDimW - 22);
      setAttrs(dimS.ext1, { x1: xS1, y1: yDielectricTop, x2: xS1, y2: yDimS - 6 });
      setAttrs(dimS.ext2, { x1: xS2, y1: yDielectricTop, x2: xS2, y2: yDimS - 6 });
      setAttrs(dimS.line, { x1: xS1, y1: yDimS, x2: xS2, y2: yDimS });
      // Shift S label right if tight so it never collides with W label
      const labelCenterS = Math.max((xS1 + xS2) / 2, cx1 + 88);
      placeLabel(dimS.bg, dimS.text, labelCenterS, yDimS - 14, `S = ${formatDim(spacingMm, unit)}`);
    } else {
      setDimVisibility(dimS, false);
    }

    // Dimension H (Dielectric Height on right margin)
    const xDimH = boardRight + 16;
    setAttrs(dimH.ext1, { x1: boardRight, y1: yDielectricTop, x2: xDimH + 6, y2: yDielectricTop });
    setAttrs(dimH.ext2, { x1: boardRight, y1: yGndTop, x2: xDimH + 6, y2: yGndTop });
    setAttrs(dimH.line, { x1: xDimH, y1: yDielectricTop, x2: xDimH, y2: yGndTop });
    const labelH = `H = ${formatDim(heightMm, unit)}`;
    const hBoxW = Math.max(62, labelH.length * 6.5 + 10);
    const hCenterY = (yDielectricTop + yGndTop) / 2;
    setAttrs(dimH.bg, {
      x: Math.min(VIEW_W - hBoxW - 6, xDimH - hBoxW / 2),
      y: hCenterY - 9,
      width: hBoxW,
      height: 18,
    });
    setAttrs(dimH.text, {
      x: Math.min(VIEW_W - hBoxW / 2 - 6, xDimH),
      y: hCenterY,
    });
    dimH.text.textContent = labelH;

    // Dimension T (Copper Thickness on left of Trace 1)
    if (thicknessMm > 0) {
      setDimVisibility(dimT, true);
      const xDimT = Math.max(boardLeft + 6, cx1 - wPx / 2 - 16);
      setAttrs(dimT.ext1, { x1: cx1 - wTopPx / 2, y1: yTraceTop, x2: xDimT - 5, y2: yTraceTop });
      setAttrs(dimT.ext2, { x1: cx1 - wPx / 2, y1: yDielectricTop, x2: xDimT - 5, y2: yDielectricTop });
      setAttrs(dimT.line, { x1: xDimT, y1: yTraceTop, x2: xDimT, y2: yDielectricTop });
      const labelT = `T = ${formatDim(thicknessMm, unit)}`;
      const tBoxW = Math.max(58, labelT.length * 6.5 + 10);
      const tLabelX = Math.max(tBoxW / 2 + 6, xDimT - tBoxW / 2 - 8);
      const tLabelY = Math.min(yDielectricTop - 11, (yTraceTop + yDielectricTop) / 2);
      setAttrs(dimT.bg, { x: tLabelX - tBoxW / 2, y: tLabelY - 9, width: tBoxW, height: 18 });
      setAttrs(dimT.text, { x: tLabelX, y: tLabelY });
      dimT.text.textContent = labelT;
    } else {
      setDimVisibility(dimT, false);
    }
  }

  return { update };
}
