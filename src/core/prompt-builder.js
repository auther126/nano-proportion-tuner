function formatRotationPhrase(angleDeg) {
  if (!angleDeg || Math.abs(angleDeg) < 1) return '';
  const absAngle = Number(Math.abs(angleDeg).toFixed(1));
  const dir = angleDeg > 0 ? '顺时针' : '逆时针';
  return `${dir}旋转约 ${absAngle}°`;
}

export function formatOperationSummary(operations = []) {
  const summaries = [];

  for (const op of operations) {
    if (!op || !op.type) continue;

    if (op.type === 'transform') {
      const parts = [];
      if (op.deltaXPercent >= 2) parts.push(`横向拉长约 ${op.deltaXPercent}%`);
      else if (op.deltaXPercent <= -2) parts.push(`横向缩短约 ${Math.abs(op.deltaXPercent)}%`);

      if (op.deltaYPercent >= 2) parts.push(`纵向拉高约 ${op.deltaYPercent}%`);
      else if (op.deltaYPercent <= -2) parts.push(`纵向压低约 ${Math.abs(op.deltaYPercent)}%`);

      if (!op.isFullImage && op.direction && Math.hypot(op.deltaX || 0, op.deltaY || 0) >= 4) {
        const pct = op.shiftPercent > 0 ? `约 ${op.shiftPercent}%` : '一段距离';
        parts.push(`${op.direction}平移${pct}`);
      }

      const rotPhrase = formatRotationPhrase(op.angleDeg);
      if (rotPhrase) parts.push(rotPhrase);

      if (parts.length) {
        if (op.isFullImage) {
          summaries.push(`整体${parts.join('、')}`);
        } else {
          const suffix = op.hasGap ? '并留出待补全衔接缝隙' : '';
          summaries.push(`将${op.regionHint || '选中局部'}${parts.join('、')}${suffix}`);
        }
      }
      continue;
    }

    if (op.type === 'stretch') {
      const parts = [];
      if (op.deltaXPercent > 0) parts.push(`横向拉长约 ${op.deltaXPercent}%`);
      else if (op.deltaXPercent < 0) parts.push(`横向缩短约 ${Math.abs(op.deltaXPercent)}%`);

      if (op.deltaYPercent > 0) parts.push(`纵向拉高约 ${op.deltaYPercent}%`);
      else if (op.deltaYPercent < 0) parts.push(`纵向压低约 ${Math.abs(op.deltaYPercent)}%`);

      if (parts.length) {
        summaries.push(`将${op.regionHint || '选中局部'}${parts.join('、')}`);
      }
    } else if (op.type === 'move_gap') {
      const pct = op.shiftPercent > 0 ? `约 ${op.shiftPercent}%` : '一段距离';
      summaries.push(
        `将${op.regionHint || '选中局部'}${op.direction || ''}平移${pct}并在原位置留出待补全缝隙`
      );
    } else if (op.type === 'free_transform') {
      const parts = [];
      if (op.widthPercentChange > 0) parts.push(`横向拉长约 ${op.widthPercentChange}%`);
      else if (op.widthPercentChange < 0) parts.push(`横向收窄约 ${Math.abs(op.widthPercentChange)}%`);

      if (op.heightPercentChange > 0) parts.push(`纵向拉高约 ${op.heightPercentChange}%`);
      else if (op.heightPercentChange < 0) parts.push(`纵向压低约 ${Math.abs(op.heightPercentChange)}%`);

      if (parts.length) {
        summaries.push(`整体${parts.join('、')}`);
      }
    }
  }

  return summaries;
}

export function buildProportionPrompt(
  operations = [],
  { includeOriginal = true, gapMode = 'magenta' } = {}
) {
  const summaries = formatOperationSummary(operations);

  const hasLocalStretch = operations.some(
    (op) =>
      op?.type === 'stretch' ||
      (op?.type === 'transform' &&
        !op.isFullImage &&
        (Math.abs(op.deltaXPercent || 0) >= 2 || Math.abs(op.deltaYPercent || 0) >= 2))
  );

  const gapOps = operations.filter(
    (op) => op?.type === 'move_gap' || (op?.type === 'transform' && !op.isFullImage && op.hasGap)
  );
  const hasGap = gapOps.length > 0;
  const usesMagenta =
    hasGap && (gapMode === 'magenta' || gapOps.some((op) => op.gapMode === 'magenta'));

  const hasLocalRotate = operations.some(
    (op) => op?.type === 'transform' && !op.isFullImage && Math.abs(op.angleDeg || 0) >= 1.5
  );

  const hasFullTransform = operations.some(
    (op) => op?.type === 'free_transform' || (op?.type === 'transform' && op.isFullImage)
  );

  const guideRef = includeOriginal ? '图2' : '该构图引导图';
  const origRef = includeOriginal ? '图1' : '原产品';

  const lines = [];

  if (includeOriginal) {
    lines.push('图1是原始产品设计图，图2是我调整比例后的构图引导图。');
  } else {
    lines.push('这张图片是我调整过比例的产品构图引导图。');
  }

  if (summaries.length) {
    lines.push(`本次比例调整内容：${summaries.join('；')}。`);
  }

  if (hasLocalStretch) {
    lines.push(
      `请严格按照${guideRef}的新轮廓与比例重新生成，重点对拉伸区域及接缝处进行自然重绘与平滑无缝衔接，参考${origRef}消除拉伸造成的边缘模糊与局部几何畸变。`
    );
  }

  if (hasLocalRotate) {
    lines.push(
      `请按${guideRef}中旋转后的部件朝向与角度进行重构，自然理顺旋转部件与相邻主体连接处的结构线条、光影过渡与透视关系，避免生硬折角或拼接穿帮。`
    );
  }

  if (hasGap) {
    if (usesMagenta) {
      lines.push(
        `${guideRef}中的洋红色（#FF00FF）区域为待补全缝隙，请顺着两侧产品造型自然延展结构并无缝衔接，将该区域内属于背景的部分还原为周围一致的纯色背景，并彻底清除所有洋红色（成品中不得残留任何品红/洋红色块）。`
      );
    } else {
      lines.push(
        `${guideRef}中部件平移或旋转后留出的断开空隙，请顺着两侧产品造型自然延展补全并平滑衔接。`
      );
    }
  }

  if (hasFullTransform) {
    lines.push(
      `请严格按照${guideRef}的整体新比例与姿态重构产品外观，并参考${origRef}修正直接缩放拉伸或旋转导致的局部几何畸变（例如保持圆形轮毂、圆角与细节结构为正常几何形态且清晰锐利）。`
    );
  }

  lines.push(
    `未改动区域的造型结构，以及${origRef}原本的材质质感、光影方向、拍摄视角与纯色棚拍背景请保持完全一致。`
  );

  return lines.join('\n');
}
