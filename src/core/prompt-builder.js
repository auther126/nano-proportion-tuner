export function formatOperationSummary(operations = []) {
  const summaries = [];

  for (const op of operations) {
    if (!op || !op.type) continue;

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
  const hasStretch = operations.some((op) => op?.type === 'stretch');
  const moveOps = operations.filter((op) => op?.type === 'move_gap');
  const hasMoveGap = moveOps.length > 0;
  const usesMagenta =
    hasMoveGap && (gapMode === 'magenta' || moveOps.some((op) => op.gapMode === 'magenta'));
  const hasFreeTransform = operations.some((op) => op?.type === 'free_transform');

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

  if (hasStretch) {
    lines.push(
      `请严格按照${guideRef}的新轮廓与比例重新生成，重点对拉伸区域及接缝处进行自然重绘与平滑无缝衔接，参考${origRef}消除拉伸造成的边缘模糊与局部几何畸变。`
    );
  }

  if (hasMoveGap) {
    if (usesMagenta) {
      lines.push(
        `${guideRef}中的洋红色（#FF00FF）区域为待补全缝隙，请顺着两侧产品造型自然延展结构并无缝衔接，将该区域内属于背景的部分还原为周围一致的纯色背景，并彻底清除所有洋红色（成品中不得残留任何品红/洋红色块）。`
      );
    } else {
      lines.push(
        `${guideRef}中部件平移后留出的断开空隙，请顺着两侧产品造型自然延展补全并平滑衔接。`
      );
    }
  }

  if (hasFreeTransform) {
    lines.push(
      `请严格按照${guideRef}的整体新比例重构产品外观姿态，并参考${origRef}修正直接缩放拉伸导致的局部几何畸变（例如保持圆形轮毂、圆角与细节结构为正常几何形态且清晰锐利）。`
    );
  }

  lines.push(
    `未改动区域的造型结构，以及${origRef}原本的材质质感、光影方向、拍摄视角与纯色棚拍背景请保持完全一致。`
  );

  return lines.join('\n');
}
