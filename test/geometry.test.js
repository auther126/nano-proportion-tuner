import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sampleBackgroundColor,
  computeExpandedCanvas,
  subtractRect,
  detectForegroundBoundsInRegion,
  snapDelta,
  snapAngle,
  getRotatedCorners,
  applyRotatedHandleDrag,
  computeStretchPlan,
  computeMoveGapPlan,
  computeFreeTransformPlan,
  computeUnifiedTransformPlan,
} from '../src/core/geometry.js';

function makeSolidRGBA(width, height, r, g, b, a = 255) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return data;
}

function fillRectRGBA(data, width, rect, r, g, b, a = 255) {
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(width, Math.ceil(rect.x + rect.w));
  const y1 = Math.ceil(rect.y + rect.h);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * width + x) * 4;
      if (idx + 3 < data.length) {
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = a;
      }
    }
  }
}

test('sampleBackgroundColor returns median corner color and ignores corner noise', () => {
  const rgba = makeSolidRGBA(200, 100, 248, 249, 250);
  // Inject a dark watermark artifact into one corner (still minority across 4 corners)
  fillRectRGBA(rgba, 200, { x: 192, y: 92, w: 8, h: 8 }, 20, 20, 20);
  const bg = sampleBackgroundColor(rgba, 200, 100);
  assert.deepEqual({ r: bg.r, g: bg.g, b: bg.b }, { r: 248, g: 249, b: 250 });
  assert.equal(bg.css, 'rgb(248, 249, 250)');
});

test('computeExpandedCanvas keeps original dimensions when content stays inside', () => {
  const res = computeExpandedCanvas(800, 400, { x: 50, y: 40, w: 700, h: 320 });
  assert.equal(res.width, 800);
  assert.equal(res.height, 400);
  assert.equal(res.offsetX, 0);
  assert.equal(res.offsetY, 0);
  assert.equal(res.expanded, false);
});

test('computeExpandedCanvas expands canvas with safety margin when stretching past left edge', () => {
  const res = computeExpandedCanvas(1000, 500, { x: -120, y: 0, w: 1120, h: 500 });
  assert.equal(res.expanded, true);
  assert.ok(res.offsetX >= 140, `expected offsetX >= 140, got ${res.offsetX}`);
  assert.ok(res.width >= 1140, `expected width >= 1140, got ${res.width}`);
  assert.equal(res.height, 500);
});

test('computeExpandedCanvas enforces 2.0x and 4096px safety cap', () => {
  const res = computeExpandedCanvas(1000, 500, { x: -3000, y: 0, w: 4000, h: 500 });
  assert.ok(res.width <= 2000, `expected width <= 2000, got ${res.width}`);
});

test('subtractRect computes clean non-overlapping gap for horizontal shift', () => {
  const a = { x: 100, y: 50, w: 120, h: 80 };
  const b = { x: 60, y: 50, w: 120, h: 80 }; // moved left by 40px
  const gaps = subtractRect(a, b);
  assert.equal(gaps.length, 1);
  assert.deepEqual(gaps[0], { x: 180, y: 50, w: 40, h: 80 });
});

test('subtractRect returns original rect when fully separated', () => {
  const a = { x: 100, y: 50, w: 60, h: 80 };
  const b = { x: 10, y: 50, w: 60, h: 80 };
  const gaps = subtractRect(a, b);
  assert.equal(gaps.length, 1);
  assert.deepEqual(gaps[0], a);
});

test('detectForegroundBoundsInRegion finds product silhouette inside white background', () => {
  const rgba = makeSolidRGBA(200, 120, 255, 255, 255);
  fillRectRGBA(rgba, 200, { x: 20, y: 40, w: 60, h: 45 }, 40, 80, 140);
  const bounds = detectForegroundBoundsInRegion(
    rgba,
    200,
    120,
    { x: 10, y: 10, w: 90, h: 100 },
    { r: 255, g: 255, b: 255 }
  );
  assert.deepEqual(bounds, { x: 20, y: 40, w: 60, h: 45 });
});

test('snapDelta snaps small perpendicular drift to axis and honors Shift lock', () => {
  const snapped = snapDelta(-65, 4, { lockAxis: false, snapThreshold: 8 });
  assert.equal(snapped.dx, -65);
  assert.equal(snapped.dy, 0);
  assert.equal(snapped.snappedAxis, 'x');

  const locked = snapDelta(30, 50, { lockAxis: true, snapThreshold: 8 });
  assert.equal(locked.dx, 0);
  assert.equal(locked.dy, 50);
  assert.equal(locked.snappedAxis, 'y');
});

test('computeStretchPlan produces accurate stretch record and clamps extreme ratios', () => {
  const plan = computeStretchPlan(
    1000,
    500,
    { x: 100, y: 150, w: 200, h: 200 },
    { x: 40, y: 150, w: 260, h: 200 }
  );
  assert.equal(plan.record.type, 'stretch');
  assert.equal(plan.record.deltaXPercent, 30);
  assert.equal(plan.record.deltaYPercent, 0);
  assert.equal(plan.record.regionHint, '左侧局部');
  assert.equal(plan.drawRect.w, 260);
});

test('computeMoveGapPlan trims magenta gap vertically to foreground car body bounds', () => {
  const rgba = makeSolidRGBA(400, 200, 255, 255, 255);
  // Car nose inside selection {x: 80, y: 20, w: 100, h: 160} occupies y: 80..140
  fillRectRGBA(rgba, 400, { x: 90, y: 80, w: 90, h: 60 }, 30, 35, 45);

  const plan = computeMoveGapPlan(
    400,
    200,
    { x: 80, y: 20, w: 100, h: 160 },
    -50,
    0,
    { rgba, bgColor: { r: 255, g: 255, b: 255 }, gapMode: 'magenta' }
  );

  assert.equal(plan.record.type, 'move_gap');
  assert.equal(plan.record.direction, '向左');
  assert.equal(plan.gapRects.length, 1);
  // Gap width should be 50px, and height should be trimmed around car body (60 + 2*pad) instead of full 160px
  assert.equal(plan.gapRects[0].w, 50);
  assert.ok(plan.gapRects[0].h < 80, `expected trimmed gap height < 80, got ${plan.gapRects[0].h}`);
  assert.ok(plan.gapRects[0].y >= 70 && plan.gapRects[0].y <= 80);
});

test('computeFreeTransformPlan expands canvas when scaling up and centers when scaling down', () => {
  const wider = computeFreeTransformPlan(1000, 500, { x: 0, y: 0, w: 1150, h: 460 });
  assert.equal(wider.record.type, 'free_transform');
  assert.equal(wider.record.widthPercentChange, 15);
  assert.equal(wider.record.heightPercentChange, -8);
  assert.ok(wider.canvas.width >= 1150);
  assert.equal(wider.canvas.height, 500);
  // Shrunk height (460) should be vertically centered inside 500px canvas
  assert.equal(wider.drawRect.y, 20);
});

test('snapAngle snaps near 0 degrees and locks 15-degree steps with Shift', () => {
  assert.equal(snapAngle(1.8, { stepLock: false }), 0);
  assert.equal(snapAngle(-1.9, { stepLock: false }), 0);
  assert.equal(snapAngle(12.4, { stepLock: false }), 12.4);
  assert.equal(snapAngle(12.4, { stepLock: true }), 15);
  assert.equal(snapAngle(-23, { stepLock: true }), -30);
});

test('applyRotatedHandleDrag keeps opposite edge anchored even when box is rotated 90 degrees', () => {
  // Box rotated 90 deg clockwise: local +X points straight down (+Y world)
  const start = { cx: 200, cy: 200, w: 100, h: 60, angleDeg: 90 };
  const next = applyRotatedHandleDrag(start, 'e', 0, 20, { lockAspect: false });
  assert.equal(Math.round(next.w), 120);
  assert.equal(Math.round(next.h), 60);
  assert.equal(Math.round(next.cx), 200);
  assert.equal(Math.round(next.cy), 210);
});

test('getRotatedCorners computes 4 accurate rotated vertices', () => {
  const corners = getRotatedCorners(100, 100, 40, 20, 90);
  assert.equal(corners.length, 4);
  // After 90 deg rotation, width 40 lies along Y (80..120), height 20 lies along X (90..110)
  const xs = corners.map((p) => Math.round(p.x));
  const ys = corners.map((p) => Math.round(p.y));
  assert.equal(Math.min(...xs), 90);
  assert.equal(Math.max(...xs), 110);
  assert.equal(Math.min(...ys), 80);
  assert.equal(Math.max(...ys), 120);
});

test('computeUnifiedTransformPlan combines stretch + move + rotate in one selection with magenta gap', () => {
  const rgba = makeSolidRGBA(500, 300, 255, 255, 255);
  // Car nose foreground inside selection {x: 80, y: 60, w: 120, h: 180} occupies y: 110..190
  fillRectRGBA(rgba, 500, { x: 90, y: 110, w: 110, h: 80 }, 40, 50, 70);

  const selection = { x: 80, y: 60, w: 120, h: 180 };
  const plan = computeUnifiedTransformPlan(
    500,
    300,
    selection,
    { cx: 100, cy: 150, w: 150, h: 180, angleDeg: -12 },
    { rgba, bgColor: { r: 255, g: 255, b: 255 }, gapMode: 'magenta', isFullImage: false }
  );

  assert.equal(plan.record.type, 'transform');
  assert.equal(plan.record.isFullImage, false);
  assert.equal(plan.record.deltaX, -40);
  assert.equal(plan.record.deltaXPercent, 25);
  assert.equal(plan.record.angleDeg, -12);
  assert.equal(plan.record.hasGap, true);
  assert.ok(plan.gapRects.length >= 1);
  // Trimmed magenta gap height should stay close to foreground (80px), not full 180px selection
  assert.ok(plan.gapRects[0].h <= 96, `expected trimmed gap height <= 96, got ${plan.gapRects[0].h}`);
});

test('computeUnifiedTransformPlan emits no magenta gap for pure in-place stretch or full-image transform', () => {
  const rgba = makeSolidRGBA(400, 200, 255, 255, 255);
  fillRectRGBA(rgba, 400, { x: 50, y: 50, w: 100, h: 100 }, 20, 30, 40);

  const pureStretch = computeUnifiedTransformPlan(
    400,
    200,
    { x: 50, y: 50, w: 100, h: 100 },
    { cx: 100, cy: 100, w: 130, h: 100, angleDeg: 0 },
    { rgba, bgColor: { r: 255, g: 255, b: 255 }, gapMode: 'magenta', isFullImage: false }
  );
  assert.equal(pureStretch.gapRects.length, 0);
  assert.equal(pureStretch.record.hasGap, false);

  const fullRotate = computeUnifiedTransformPlan(
    400,
    200,
    { x: 0, y: 0, w: 400, h: 200 },
    { cx: 200, cy: 100, w: 440, h: 180, angleDeg: 5 },
    { rgba, bgColor: { r: 255, g: 255, b: 255 }, gapMode: 'magenta', isFullImage: true }
  );
  assert.equal(fullRotate.gapRects.length, 0);
  assert.equal(fullRotate.record.isFullImage, true);
  assert.ok(fullRotate.canvas.width > 400);
});

test('computeUnifiedTransformPlan does not misclassify single-edge stretch as translation or gap', () => {
  const rgba = makeSolidRGBA(500, 300, 255, 255, 255);
  fillRectRGBA(rgba, 500, { x: 100, y: 100, w: 120, h: 100 }, 30, 40, 60);

  // Pull left edge outward by 40px while right edge stays anchored at x=220
  const plan = computeUnifiedTransformPlan(
    500,
    300,
    { x: 100, y: 100, w: 120, h: 100 },
    { cx: 140, cy: 150, w: 160, h: 100, angleDeg: 0 },
    { rgba, bgColor: { r: 255, g: 255, b: 255 }, gapMode: 'magenta', isFullImage: false }
  );

  assert.equal(plan.record.deltaX, 0);
  assert.equal(plan.record.direction, '');
  assert.equal(plan.record.deltaXPercent, 33);
  assert.equal(plan.gapRects.length, 0);
  assert.equal(plan.record.hasGap, false);
});
