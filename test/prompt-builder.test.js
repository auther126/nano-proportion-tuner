import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProportionPrompt, formatOperationSummary } from '../src/core/prompt-builder.js';

test('buildProportionPrompt generates dual-image stretch prompt with fidelity locks', () => {
  const prompt = buildProportionPrompt(
    [{ type: 'stretch', regionHint: '左侧局部', deltaXPercent: 20, deltaYPercent: 0 }],
    { includeOriginal: true }
  );
  assert.match(prompt, /图1是原始产品设计图/);
  assert.match(prompt, /图2/);
  assert.match(prompt, /左侧局部横向拉长约 20%/);
  assert.match(prompt, /无缝衔接/);
  assert.match(prompt, /光影方向/);
});

test('buildProportionPrompt highlights magenta gap removal in move_gap mode', () => {
  const prompt = buildProportionPrompt(
    [
      {
        type: 'move_gap',
        regionHint: '左侧局部',
        direction: '向左',
        deltaX: -60,
        deltaY: 0,
        shiftPercent: 12,
        gapMode: 'magenta',
      },
    ],
    { includeOriginal: true, gapMode: 'magenta' }
  );
  assert.match(prompt, /洋红色/);
  assert.match(prompt, /#FF00FF/);
  assert.match(prompt, /向左平移/);
  assert.match(prompt, /彻底清除所有洋红色/);
});

test('buildProportionPrompt switches wording for clean background gap mode', () => {
  const prompt = buildProportionPrompt(
    [
      {
        type: 'move_gap',
        regionHint: '右侧局部',
        direction: '向右',
        deltaX: 50,
        deltaY: 0,
        shiftPercent: 10,
        gapMode: 'clean',
      },
    ],
    { includeOriginal: true, gapMode: 'clean' }
  );
  assert.doesNotMatch(prompt, /洋红色/);
  assert.match(prompt, /断开空隙/);
  assert.match(prompt, /自然延展补全/);
});

test('buildProportionPrompt adds geometry distortion correction for free_transform', () => {
  const prompt = buildProportionPrompt(
    [
      {
        type: 'free_transform',
        scaleX: 1.15,
        scaleY: 0.92,
        widthPercentChange: 15,
        heightPercentChange: -8,
      },
    ],
    { includeOriginal: true }
  );
  assert.match(prompt, /横向拉长约 15%/);
  assert.match(prompt, /纵向压低约 8%/);
  assert.match(prompt, /圆形轮毂/);
});

test('buildProportionPrompt supports single-image mode without referencing 图1/图2', () => {
  const prompt = buildProportionPrompt(
    [{ type: 'stretch', regionHint: '左侧局部', deltaXPercent: 15, deltaYPercent: 0 }],
    { includeOriginal: false }
  );
  assert.doesNotMatch(prompt, /图1/);
  assert.doesNotMatch(prompt, /图2/);
  assert.match(prompt, /左侧局部横向拉长约 15%/);
});

test('buildProportionPrompt combines multi-step operations cleanly', () => {
  const ops = [
    {
      type: 'move_gap',
      regionHint: '左侧局部',
      direction: '向左',
      deltaX: -48,
      deltaY: 0,
      shiftPercent: 10,
      gapMode: 'magenta',
    },
    {
      type: 'free_transform',
      scaleX: 1.0,
      scaleY: 0.94,
      widthPercentChange: 0,
      heightPercentChange: -6,
    },
  ];
  const prompt = buildProportionPrompt(ops, { includeOriginal: true, gapMode: 'magenta' });
  assert.match(prompt, /洋红色/);
  assert.match(prompt, /纵向压低约 6%/);
  assert.equal(formatOperationSummary(ops).length, 2);
});

test('buildProportionPrompt describes unified local transform with stretch + move + rotation', () => {
  const prompt = buildProportionPrompt(
    [
      {
        type: 'transform',
        isFullImage: false,
        regionHint: '左侧局部',
        deltaX: -40,
        deltaY: 0,
        direction: '向左',
        shiftPercent: 8,
        deltaXPercent: 20,
        deltaYPercent: 0,
        angleDeg: -10,
        hasGap: true,
        gapMode: 'magenta',
      },
    ],
    { includeOriginal: true, gapMode: 'magenta' }
  );
  assert.match(prompt, /左侧局部/);
  assert.match(prompt, /横向拉长约 20%/);
  assert.match(prompt, /向左平移约 8%/);
  assert.match(prompt, /逆时针旋转约 10°/);
  assert.match(prompt, /洋红色（#FF00FF）/);
  assert.match(prompt, /光影过渡/);
});

test('buildProportionPrompt describes full-image rotation and scaling cleanly', () => {
  const prompt = buildProportionPrompt(
    [
      {
        type: 'transform',
        isFullImage: true,
        regionHint: '整张产品图',
        deltaX: 0,
        deltaY: 0,
        direction: '',
        shiftPercent: 0,
        deltaXPercent: 12,
        deltaYPercent: -6,
        angleDeg: 4.5,
        hasGap: false,
        gapMode: 'magenta',
      },
    ],
    { includeOriginal: true }
  );
  assert.match(prompt, /整体横向拉长约 12%/);
  assert.match(prompt, /纵向压低约 6%/);
  assert.match(prompt, /顺时针旋转约 4\.5°/);
  assert.doesNotMatch(prompt, /洋红色/);
  assert.match(prompt, /圆形轮毂/);
});
