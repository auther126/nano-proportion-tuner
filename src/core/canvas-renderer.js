import { MAGENTA_HEX, sampleBackgroundColor } from './geometry.js';

export function createOffscreenCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

export function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(new Error(`图片加载失败: ${err?.message || src?.slice(0, 60)}`));
    img.src = src;
  });
}

export function imageToCanvas(img) {
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const canvas = createOffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const bgColor = sampleBackgroundColor(rgba, width, height);
  return { canvas, rgba, bgColor, width, height };
}

export function getCanvasRgba(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

export function cloneCanvas(sourceCanvas) {
  const copy = createOffscreenCanvas(sourceCanvas.width, sourceCanvas.height);
  const ctx = copy.getContext('2d');
  ctx.drawImage(sourceCanvas, 0, 0);
  return copy;
}

export function renderUnifiedTransformToCanvas(baseCanvas, bgColor, plan) {
  const out = createOffscreenCanvas(plan.canvas.width, plan.canvas.height);
  const ctx = out.getContext('2d');

  // 1. Fill sampled studio background color
  ctx.fillStyle = bgColor.css;
  ctx.fillRect(0, 0, out.width, out.height);

  // 2. For local selection transform, paint untouched base image, clear source footprint, and mark gaps
  if (!plan.isFullImage) {
    ctx.drawImage(baseCanvas, plan.canvas.offsetX, plan.canvas.offsetY);

    ctx.fillStyle = bgColor.css;
    ctx.fillRect(plan.clearRect.x, plan.clearRect.y, plan.clearRect.w, plan.clearRect.h);

    if (plan.gapMode === 'magenta' && Array.isArray(plan.gapRects) && plan.gapRects.length) {
      ctx.fillStyle = MAGENTA_HEX;
      for (const gap of plan.gapRects) {
        ctx.fillRect(gap.x, gap.y, gap.w, gap.h);
      }
    }
  }

  // 3. Paint transformed (stretched / moved / rotated) region on top at full resolution
  const { cx, cy, w, h, angleDeg } = plan.drawTransform;
  ctx.save();
  ctx.translate(cx, cy);
  if (angleDeg) {
    ctx.rotate((angleDeg * Math.PI) / 180);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    baseCanvas,
    plan.sourceRect.x,
    plan.sourceRect.y,
    plan.sourceRect.w,
    plan.sourceRect.h,
    -w / 2,
    -h / 2,
    w,
    h
  );
  ctx.restore();

  return out;
}

export function renderStretchToCanvas(baseCanvas, bgColor, plan) {
  const out = createOffscreenCanvas(plan.canvas.width, plan.canvas.height);
  const ctx = out.getContext('2d');

  ctx.fillStyle = bgColor.css;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(baseCanvas, plan.canvas.offsetX, plan.canvas.offsetY);

  ctx.fillStyle = bgColor.css;
  ctx.fillRect(plan.clearRect.x, plan.clearRect.y, plan.clearRect.w, plan.clearRect.h);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    baseCanvas,
    plan.sourceRect.x,
    plan.sourceRect.y,
    plan.sourceRect.w,
    plan.sourceRect.h,
    plan.drawRect.x,
    plan.drawRect.y,
    plan.drawRect.w,
    plan.drawRect.h
  );

  return out;
}

export function renderMoveGapToCanvas(baseCanvas, bgColor, plan) {
  const out = createOffscreenCanvas(plan.canvas.width, plan.canvas.height);
  const ctx = out.getContext('2d');

  ctx.fillStyle = bgColor.css;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(baseCanvas, plan.canvas.offsetX, plan.canvas.offsetY);

  ctx.fillStyle = bgColor.css;
  ctx.fillRect(plan.clearRect.x, plan.clearRect.y, plan.clearRect.w, plan.clearRect.h);

  if (plan.gapMode === 'magenta' && Array.isArray(plan.gapRects)) {
    ctx.fillStyle = MAGENTA_HEX;
    for (const gap of plan.gapRects) {
      ctx.fillRect(gap.x, gap.y, gap.w, gap.h);
    }
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    baseCanvas,
    plan.sourceRect.x,
    plan.sourceRect.y,
    plan.sourceRect.w,
    plan.sourceRect.h,
    plan.drawRect.x,
    plan.drawRect.y,
    plan.drawRect.w,
    plan.drawRect.h
  );

  return out;
}

export function renderFreeTransformToCanvas(baseCanvas, bgColor, plan) {
  const out = createOffscreenCanvas(plan.canvas.width, plan.canvas.height);
  const ctx = out.getContext('2d');

  ctx.fillStyle = bgColor.css;
  ctx.fillRect(0, 0, out.width, out.height);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    baseCanvas,
    0,
    0,
    baseCanvas.width,
    baseCanvas.height,
    plan.drawRect.x,
    plan.drawRect.y,
    plan.drawRect.w,
    plan.drawRect.h
  );

  return out;
}

export function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('无法将画布导出为 PNG'));
    }, 'image/png');
  });
}
