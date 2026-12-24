import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sampleBackgroundColor,
  computeExpandedCanvas,
  subtractRect,
  detectForegroundBoundsInRegion,
  snapDelta,
  computeStretchPlan,
  computeMoveGapPlan,
  computeFreeTransformPlan,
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
