export const MIN_SELECTION_SIZE = 8;
export const MAX_CANVAS_EDGE = 4096;
export const MAGENTA_HEX = '#FF00FF';

export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function normalizeRect(rect) {
  const x = rect.w >= 0 ? rect.x : rect.x + rect.w;
  const y = rect.h >= 0 ? rect.y : rect.y + rect.h;
  const w = Math.abs(rect.w);
  const h = Math.abs(rect.h);
  return { x, y, w, h };
}

export function clampRectToBounds(rect, width, height) {
  const n = normalizeRect(rect);
  const x0 = clamp(Math.round(n.x), 0, width);
  const y0 = clamp(Math.round(n.y), 0, height);
  const x1 = clamp(Math.round(n.x + n.w), 0, width);
  const y1 = clamp(Math.round(n.y + n.h), 0, height);
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

function median(values) {
  if (!values.length) return 255;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
    : sorted[mid];
}

export function sampleBackgroundColor(rgba, width, height) {
  const blockSize = clamp(Math.floor(Math.min(width, height) * 0.05), 4, 16);
  const corners = [
    { x0: 0, y0: 0 },
    { x0: Math.max(0, width - blockSize), y0: 0 },
    { x0: 0, y0: Math.max(0, height - blockSize) },
    { x0: Math.max(0, width - blockSize), y0: Math.max(0, height - blockSize) },
  ];

  const rs = [];
  const gs = [];
  const bs = [];

  for (const c of corners) {
    const xEnd = Math.min(width, c.x0 + blockSize);
    const yEnd = Math.min(height, c.y0 + blockSize);
    for (let y = c.y0; y < yEnd; y++) {
      for (let x = c.x0; x < xEnd; x++) {
        const idx = (y * width + x) * 4;
        if (rgba[idx + 3] < 16) continue;
        rs.push(rgba[idx]);
        gs.push(rgba[idx + 1]);
        bs.push(rgba[idx + 2]);
      }
    }
  }

  const r = median(rs);
  const g = median(gs);
  const b = median(bs);
  return { r, g, b, css: `rgb(${r}, ${g}, ${b})` };
}

export function computeSafetyMargin(origW, origH) {
  return Math.max(16, Math.round(Math.min(origW, origH) * 0.04));
}

export function computeExpandedCanvas(origW, origH, contentBounds) {
  const margin = computeSafetyMargin(origW, origH);
  const maxW = Math.min(MAX_CANVAS_EDGE, Math.max(origW, Math.round(origW * 2.0)));
  const maxH = Math.min(MAX_CANVAS_EDGE, Math.max(origH, Math.round(origH * 2.0)));

  let addLeft = contentBounds.x < 0 ? Math.ceil(-contentBounds.x) + margin : 0;
  let addRight =
    contentBounds.x + contentBounds.w > origW
      ? Math.ceil(contentBounds.x + contentBounds.w - origW) + margin
      : 0;
  let addTop = contentBounds.y < 0 ? Math.ceil(-contentBounds.y) + margin : 0;
  let addBottom =
    contentBounds.y + contentBounds.h > origH
      ? Math.ceil(contentBounds.y + contentBounds.h - origH) + margin
      : 0;

  const extraW = addLeft + addRight;
  const maxExtraW = Math.max(0, maxW - origW);
  if (extraW > maxExtraW && extraW > 0) {
    const scale = maxExtraW / extraW;
    addLeft = Math.floor(addLeft * scale);
    addRight = maxExtraW - addLeft;
  }

  const extraH = addTop + addBottom;
  const maxExtraH = Math.max(0, maxH - origH);
  if (extraH > maxExtraH && extraH > 0) {
    const scale = maxExtraH / extraH;
    addTop = Math.floor(addTop * scale);
    addBottom = maxExtraH - addTop;
  }

  const width = origW + addLeft + addRight;
  const height = origH + addTop + addBottom;
  const expanded = addLeft > 0 || addRight > 0 || addTop > 0 || addBottom > 0;

  return {
    width,
    height,
    offsetX: addLeft,
    offsetY: addTop,
    expanded,
  };
}

/**
 * Computes disjoint rectangles covering `a \ b` (areas inside `a` not covered by `b`).
 */
export function subtractRect(a, b) {
  const ix0 = Math.max(a.x, b.x);
  const iy0 = Math.max(a.y, b.y);
  const ix1 = Math.min(a.x + a.w, b.x + b.w);
  const iy1 = Math.min(a.y + a.h, b.y + b.h);

  if (ix0 >= ix1 || iy0 >= iy1) {
    return a.w > 0 && a.h > 0 ? [{ ...a }] : [];
  }

  const result = [];
  // Top strip
  if (iy0 > a.y) {
    result.push({ x: a.x, y: a.y, w: a.w, h: iy0 - a.y });
  }
  // Bottom strip
  if (iy1 < a.y + a.h) {
    result.push({ x: a.x, y: iy1, w: a.w, h: a.y + a.h - iy1 });
  }
  // Left middle strip
  if (ix0 > a.x) {
    result.push({ x: a.x, y: iy0, w: ix0 - a.x, h: iy1 - iy0 });
  }
  // Right middle strip
  if (ix1 < a.x + a.w) {
    result.push({ x: ix1, y: iy0, w: a.x + a.w - ix1, h: iy1 - iy0 });
  }

  return result.filter((r) => r.w > 0 && r.h > 0);
}

export function detectForegroundBoundsInRegion(
  rgba,
  width,
  height,
  rect,
  bgColor,
  threshold = 28
) {
  if (!rgba || !bgColor) return null;
  const clamped = clampRectToBounds(rect, width, height);
  if (clamped.w <= 0 || clamped.h <= 0) return null;

  const thresholdSq = threshold * threshold;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;

  for (let y = clamped.y; y < clamped.y + clamped.h; y++) {
    for (let x = clamped.x; x < clamped.x + clamped.w; x++) {
      const idx = (y * width + x) * 4;
      if (rgba[idx + 3] < 16) continue;
      const dr = rgba[idx] - bgColor.r;
      const dg = rgba[idx + 1] - bgColor.g;
      const db = rgba[idx + 2] - bgColor.b;
      if (dr * dr + dg * dg + db * db > thresholdSq) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return {
    x: minX,
    y: minY,
    w: maxX - minX + 1,
    h: maxY - minY + 1,
  };
}

export function snapDelta(dx, dy, { lockAxis = false, snapThreshold = 8 } = {}) {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);

  if (lockAxis) {
    if (absX >= absY) return { dx, dy: 0, snappedAxis: 'x' };
    return { dx: 0, dy, snappedAxis: 'y' };
  }

  if (absX >= absY && absY <= snapThreshold) {
    return { dx, dy: 0, snappedAxis: 'x' };
  }
  if (absY > absX && absX <= snapThreshold) {
    return { dx: 0, dy, snappedAxis: 'y' };
  }
  return { dx, dy, snappedAxis: null };
}

export function describeRegionHint(rect, origW, origH) {
  const cx = (rect.x + rect.w / 2) / Math.max(1, origW);
  const cy = (rect.y + rect.h / 2) / Math.max(1, origH);

  const horiz = cx < 0.38 ? '左侧' : cx > 0.62 ? '右侧' : '';
  const vert = cy < 0.35 ? '上部' : cy > 0.65 ? '下部' : '';

  if (horiz && vert) return `${horiz}${vert}局部`;
  if (horiz) return `${horiz}局部`;
  if (vert) return `${vert}局部`;
  return '中部局部';
}

export function computeStretchPlan(origW, origH, selection, targetRect) {
  const src = clampRectToBounds(selection, origW, origH);
  const rawTarget = normalizeRect(targetRect);

  const minW = Math.max(MIN_SELECTION_SIZE, Math.round(src.w * 0.2));
  const maxW = Math.round(src.w * 3.0);
  const minH = Math.max(MIN_SELECTION_SIZE, Math.round(src.h * 0.2));
  const maxH = Math.round(src.h * 3.0);

  const clampedW = clamp(Math.round(rawTarget.w), minW, maxW);
  const clampedH = clamp(Math.round(rawTarget.h), minH, maxH);

  // Preserve whichever edge remained anchored
  const rightDelta = Math.abs(rawTarget.x + rawTarget.w - (src.x + src.w));
  const leftDelta = Math.abs(rawTarget.x - src.x);
  const targetX =
    leftDelta > rightDelta ? Math.round(src.x + src.w - clampedW) : Math.round(rawTarget.x);

  const bottomDelta = Math.abs(rawTarget.y + rawTarget.h - (src.y + src.h));
  const topDelta = Math.abs(rawTarget.y - src.y);
  const targetY =
    topDelta > bottomDelta ? Math.round(src.y + src.h - clampedH) : Math.round(rawTarget.y);

  const boundedTarget = { x: targetX, y: targetY, w: clampedW, h: clampedH };
  const canvas = computeExpandedCanvas(origW, origH, boundedTarget);

  const deltaXPercent = Math.round(((clampedW - src.w) / Math.max(1, src.w)) * 100);
  const deltaYPercent = Math.round(((clampedH - src.h) / Math.max(1, src.h)) * 100);

  return {
    canvas,
    sourceRect: src,
    clearRect: {
      x: src.x + canvas.offsetX,
      y: src.y + canvas.offsetY,
      w: src.w,
      h: src.h,
    },
    drawRect: {
      x: boundedTarget.x + canvas.offsetX,
      y: boundedTarget.y + canvas.offsetY,
      w: boundedTarget.w,
      h: boundedTarget.h,
    },
    record: {
      type: 'stretch',
      regionHint: describeRegionHint(src, origW, origH),
      deltaXPercent,
      deltaYPercent,
    },
  };
}

function describeMoveDirection(dx, dy) {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX >= absY * 2) return dx < 0 ? '向左' : '向右';
  if (absY >= absX * 2) return dy < 0 ? '向上' : '向下';
  const h = dx < 0 ? '左' : '右';
  const v = dy < 0 ? '上' : '下';
  return `向${h}${v}`;
}

export function computeMoveGapPlan(
  origW,
  origH,
  selection,
  dx,
  dy,
  { rgba = null, bgColor = null, gapMode = 'magenta' } = {}
) {
  const src = clampRectToBounds(selection, origW, origH);
  const rdx = Math.round(dx);
  const rdy = Math.round(dy);

  const movedRect = {
    x: src.x + rdx,
    y: src.y + rdy,
    w: src.w,
    h: src.h,
  };

  const canvas = computeExpandedCanvas(origW, origH, movedRect);
  const rawGaps = subtractRect(src, movedRect);

  const fgBounds =
    rgba && bgColor
      ? detectForegroundBoundsInRegion(rgba, origW, origH, src, bgColor)
      : null;

  const isHorizontalDominant = Math.abs(rdx) >= Math.abs(rdy);

  const trimmedGaps = rawGaps
    .map((gap) => {
      if (!fgBounds) return gap;
      if (isHorizontalDominant) {
        const pad = Math.max(4, Math.round(fgBounds.h * 0.02));
        const y0 = Math.max(gap.y, fgBounds.y - pad);
        const y1 = Math.min(gap.y + gap.h, fgBounds.y + fgBounds.h + pad);
        if (y1 <= y0) return gap;
        return { x: gap.x, y: y0, w: gap.w, h: y1 - y0 };
      } else {
        const pad = Math.max(4, Math.round(fgBounds.w * 0.02));
        const x0 = Math.max(gap.x, fgBounds.x - pad);
        const x1 = Math.min(gap.x + gap.w, fgBounds.x + fgBounds.w + pad);
        if (x1 <= x0) return gap;
        return { x: x0, y: gap.y, w: x1 - x0, h: gap.h };
      }
    })
    .map((gap) => ({
      x: gap.x + canvas.offsetX,
      y: gap.y + canvas.offsetY,
      w: gap.w,
      h: gap.h,
    }));

  const shiftPercent = Math.round(
    (Math.hypot(rdx, rdy) / Math.max(1, isHorizontalDominant ? origW : origH)) * 100
  );

  return {
    canvas,
    sourceRect: src,
    clearRect: {
      x: src.x + canvas.offsetX,
      y: src.y + canvas.offsetY,
      w: src.w,
      h: src.h,
    },
    drawRect: {
      x: movedRect.x + canvas.offsetX,
      y: movedRect.y + canvas.offsetY,
      w: movedRect.w,
      h: movedRect.h,
    },
    gapRects: trimmedGaps,
    gapMode,
    record: {
      type: 'move_gap',
      regionHint: describeRegionHint(src, origW, origH),
      direction: describeMoveDirection(rdx, rdy),
      deltaX: rdx,
      deltaY: rdy,
      shiftPercent,
      gapMode,
    },
  };
}

export function computeFreeTransformPlan(origW, origH, targetRect) {
  const n = normalizeRect(targetRect);
  const scaleX = clamp(n.w / Math.max(1, origW), 0.35, 2.5);
  const scaleY = clamp(n.h / Math.max(1, origH), 0.35, 2.5);

  const margin = computeSafetyMargin(origW, origH);
  const maxW = Math.min(MAX_CANVAS_EDGE, Math.max(origW, Math.round(origW * 2.0)));
  const maxH = Math.min(MAX_CANVAS_EDGE, Math.max(origH, Math.round(origH * 2.0)));

  let drawW = Math.round(origW * scaleX);
  let drawH = Math.round(origH * scaleY);

  const outW = drawW > origW ? Math.min(maxW, drawW + margin * 2) : origW;
  const outH = drawH > origH ? Math.min(maxH, drawH + margin * 2) : origH;

  if (drawW > outW) drawW = outW;
  if (drawH > outH) drawH = outH;

  const drawX = Math.round((outW - drawW) / 2);
  const drawY = Math.round((outH - drawH) / 2);

  return {
    canvas: {
      width: outW,
      height: outH,
      offsetX: 0,
      offsetY: 0,
      expanded: outW > origW || outH > origH,
    },
    drawRect: { x: drawX, y: drawY, w: drawW, h: drawH },
    scaleX: Number(scaleX.toFixed(3)),
    scaleY: Number(scaleY.toFixed(3)),
    record: {
      type: 'free_transform',
      scaleX: Number(scaleX.toFixed(2)),
      scaleY: Number(scaleY.toFixed(2)),
      widthPercentChange: Math.round((scaleX - 1) * 100),
      heightPercentChange: Math.round((scaleY - 1) * 100),
    },
  };
}

export function normalizeAngleDeg(angleDeg) {
  let a = ((angleDeg + 180) % 360 + 360) % 360 - 180;
  if (a === -180) a = 180;
  return a;
}

export function snapAngle(angleDeg, { stepLock = false, snapZeroThreshold = 2.2 } = {}) {
  const norm = normalizeAngleDeg(angleDeg);
  if (stepLock) {
    return normalizeAngleDeg(Math.round(norm / 15) * 15);
  }
  if (Math.abs(norm) <= snapZeroThreshold) {
    return 0;
  }
  return Number(norm.toFixed(1));
}

export function getRotatedCorners(cx, cy, w, h, angleDeg) {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = w / 2;
  const hh = h / 2;
  const localCorners = [
    { x: -hw, y: -hh }, // nw
    { x: hw, y: -hh }, // ne
    { x: hw, y: hh }, // se
    { x: -hw, y: hh }, // sw
  ];
  return localCorners.map((p) => ({
    x: cx + p.x * cos - p.y * sin,
    y: cy + p.x * sin + p.y * cos,
  }));
}

export function getPointsBounds(points) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, w: Math.max(0, maxX - minX), h: Math.max(0, maxY - minY) };
}

export function worldToBoxLocal(px, py, box) {
  const rad = ((box.angleDeg || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const vx = px - box.cx;
  const vy = py - box.cy;
  return {
    x: vx * cos + vy * sin,
    y: -vx * sin + vy * cos,
  };
}

export function isPointInRotatedBox(px, py, box) {
  const local = worldToBoxLocal(px, py, box);
  return Math.abs(local.x) <= box.w / 2 && Math.abs(local.y) <= box.h / 2;
}

export function applyRotatedHandleDrag(
  startTransform,
  handle,
  dxWorld,
  dyWorld,
  { lockAspect = false, minW = MIN_SELECTION_SIZE, maxW = Infinity, minH = MIN_SELECTION_SIZE, maxH = Infinity } = {}
) {
  const { cx, cy, w, h, angleDeg = 0 } = startTransform;
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const localDx = dxWorld * cos + dyWorld * sin;
  const localDy = -dxWorld * sin + dyWorld * cos;

  let nextW = w;
  let nextH = h;
  let shiftLocalX = 0;
  let shiftLocalY = 0;

  if (handle.includes('e')) {
    nextW = clamp(w + localDx, minW, maxW);
    shiftLocalX = (nextW - w) / 2;
  } else if (handle.includes('w')) {
    nextW = clamp(w - localDx, minW, maxW);
    shiftLocalX = -(nextW - w) / 2;
  }

  if (handle.includes('s')) {
    nextH = clamp(h + localDy, minH, maxH);
    shiftLocalY = (nextH - h) / 2;
  } else if (handle.includes('n')) {
    nextH = clamp(h - localDy, minH, maxH);
    shiftLocalY = -(nextH - h) / 2;
  }

  if (lockAspect && handle.length === 2) {
    const scaleW = nextW / Math.max(1, w);
    const scaleH = nextH / Math.max(1, h);
    let scale = Math.abs(scaleW - 1) >= Math.abs(scaleH - 1) ? scaleW : scaleH;
    const minScale = Math.max(minW / Math.max(1, w), minH / Math.max(1, h));
    const maxScale = Math.min(maxW / Math.max(1, w), maxH / Math.max(1, h));
    scale = clamp(scale, minScale, maxScale);
    nextW = w * scale;
    nextH = h * scale;
    shiftLocalX = (handle.includes('e') ? 1 : -1) * ((nextW - w) / 2);
    shiftLocalY = (handle.includes('s') ? 1 : -1) * ((nextH - h) / 2);
  }

  const nextCx = cx + shiftLocalX * cos - shiftLocalY * sin;
  const nextCy = cy + shiftLocalX * sin + shiftLocalY * cos;

  return {
    cx: nextCx,
    cy: nextCy,
    w: nextW,
    h: nextH,
    angleDeg,
  };
}

export function computeUnifiedTransformPlan(
  origW,
  origH,
  selection,
  transform,
  { rgba = null, bgColor = null, gapMode = 'magenta', isFullImage = false } = {}
) {
  const src = isFullImage
    ? { x: 0, y: 0, w: origW, h: origH }
    : clampRectToBounds(selection, origW, origH);

  const minFactor = isFullImage ? 0.35 : 0.2;
  const maxFactor = isFullImage ? 2.5 : 3.0;
  const clampedW = clamp(
    Math.round(transform.w),
    Math.max(MIN_SELECTION_SIZE, Math.round(src.w * minFactor)),
    Math.round(src.w * maxFactor)
  );
  const clampedH = clamp(
    Math.round(transform.h),
    Math.max(MIN_SELECTION_SIZE, Math.round(src.h * minFactor)),
    Math.round(src.h * maxFactor)
  );
  const angleDeg = normalizeAngleDeg(transform.angleDeg || 0);
  const cx = Math.round(transform.cx);
  const cy = Math.round(transform.cy);

  const origCx = src.x + src.w / 2;
  const origCy = src.y + src.h / 2;
  const rawDx = Math.round(cx - origCx);
  const rawDy = Math.round(cy - origCy);

  const deltaXPercent = Math.round(((clampedW - src.w) / Math.max(1, src.w)) * 100);
  const deltaYPercent = Math.round(((clampedH - src.h) / Math.max(1, src.h)) * 100);

  const corners = getRotatedCorners(cx, cy, clampedW, clampedH, angleDeg);
  const transformedBounds = getPointsBounds(corners);
  const canvas = computeExpandedCanvas(origW, origH, transformedBounds);

  const hasRotate = Math.abs(angleDeg) >= 1.5;
  const hasStretch = Math.abs(deltaXPercent) >= 2 || Math.abs(deltaYPercent) >= 2;

  // Distinguish true translation from center-shift caused by single-edge stretch/shrink
  let dx = rawDx;
  let dy = rawDy;
  if (!hasRotate) {
    const movedLeft = cx - clampedW / 2;
    const movedRight = cx + clampedW / 2;
    const movedTop = cy - clampedH / 2;
    const movedBottom = cy + clampedH / 2;
    if (Math.abs(movedLeft - src.x) <= 2 || Math.abs(movedRight - (src.x + src.w)) <= 2) {
      dx = 0;
    }
    if (Math.abs(movedTop - src.y) <= 2 || Math.abs(movedBottom - (src.y + src.h)) <= 2) {
      dy = 0;
    }
  }

  const hasMove = Math.hypot(dx, dy) >= 4;

  let gapRects = [];
  if (!isFullImage && (hasMove || hasRotate)) {
    const fgBounds =
      rgba && bgColor
        ? detectForegroundBoundsInRegion(rgba, origW, origH, src, bgColor)
        : null;

    if (hasRotate) {
      // For rotation (with or without move/stretch), mark foreground footprint in source;
      // the rotated selection is painted on top so only truly exposed seam wedges stay magenta.
      if (fgBounds) {
        const padX = Math.max(2, Math.round(fgBounds.w * 0.02));
        const padY = Math.max(2, Math.round(fgBounds.h * 0.02));
        const gx0 = Math.max(src.x, fgBounds.x - padX);
        const gy0 = Math.max(src.y, fgBounds.y - padY);
        const gx1 = Math.min(src.x + src.w, fgBounds.x + fgBounds.w + padX);
        const gy1 = Math.min(src.y + src.h, fgBounds.y + fgBounds.h + padY);
        gapRects = [{ x: gx0, y: gy0, w: Math.max(1, gx1 - gx0), h: Math.max(1, gy1 - gy0) }];
      } else {
        gapRects = [{ ...src }];
      }
    } else {
      const movedRect = {
        x: Math.round(cx - clampedW / 2),
        y: Math.round(cy - clampedH / 2),
        w: clampedW,
        h: clampedH,
      };
      const rawGaps = subtractRect(src, movedRect);
      const isHorizontalDominant = Math.abs(dx) >= Math.abs(dy);
      gapRects = rawGaps.map((gap) => {
        if (!fgBounds) return gap;
        if (isHorizontalDominant) {
          const pad = Math.max(4, Math.round(fgBounds.h * 0.02));
          const y0 = Math.max(gap.y, fgBounds.y - pad);
          const y1 = Math.min(gap.y + gap.h, fgBounds.y + fgBounds.h + pad);
          if (y1 <= y0) return gap;
          return { x: gap.x, y: y0, w: gap.w, h: y1 - y0 };
        }
        const pad = Math.max(4, Math.round(fgBounds.w * 0.02));
        const x0 = Math.max(gap.x, fgBounds.x - pad);
        const x1 = Math.min(gap.x + gap.w, fgBounds.x + fgBounds.w + pad);
        if (x1 <= x0) return gap;
        return { x: x0, y: gap.y, w: x1 - x0, h: gap.h };
      });
    }

    gapRects = gapRects.map((g) => ({
      x: g.x + canvas.offsetX,
      y: g.y + canvas.offsetY,
      w: g.w,
      h: g.h,
    }));
  }

  const isHorizontalDominant = Math.abs(dx) >= Math.abs(dy);
  const shiftPercent = hasMove
    ? Math.round((Math.hypot(dx, dy) / Math.max(1, isHorizontalDominant ? origW : origH)) * 100)
    : 0;

  return {
    canvas,
    isFullImage,
    sourceRect: src,
    clearRect: {
      x: src.x + canvas.offsetX,
      y: src.y + canvas.offsetY,
      w: src.w,
      h: src.h,
    },
    drawTransform: {
      cx: cx + canvas.offsetX,
      cy: cy + canvas.offsetY,
      w: clampedW,
      h: clampedH,
      angleDeg,
    },
    gapRects,
    gapMode,
    hasActualChange: hasMove || hasRotate || hasStretch,
    record: {
      type: 'transform',
      isFullImage,
      regionHint: isFullImage ? '整张产品图' : describeRegionHint(src, origW, origH),
      deltaX: dx,
      deltaY: dy,
      direction: hasMove ? describeMoveDirection(dx, dy) : '',
      shiftPercent,
      deltaXPercent,
      deltaYPercent,
      angleDeg: Number(angleDeg.toFixed(1)),
      hasGap: !isFullImage && gapRects.length > 0,
      gapMode,
    },
  };
}
