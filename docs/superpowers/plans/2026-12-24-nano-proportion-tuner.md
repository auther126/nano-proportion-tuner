# Nano 比例微调（Nano Proportion Tuner）实施计划

**Goal:** 构建面向 `https://gemini.google.com/*` 的 Manifest V3 浏览器扩展，实现白底/纯色棚拍产品图的「局部拉伸」「平移补空」「自由变换」三大比例微调，并将「原图 + 修改引导图 + 中文衔接提示词」自动填入 Gemini 输入框（不自动发送）。

**Architecture:** 采用零第三方依赖的原生 ES Modules + Canvas 2D 架构。纯几何与像素计算（`src/core/geometry.js`）及提示词构建（`src/core/prompt-builder.js`）完全脱离 DOM，使用 Node 24 内置 `node:test` 做 TDD 单元测试；Canvas 渲染（`src/core/canvas-renderer.js`）、Shadow DOM 居中大画布工作台（`src/ui/editor-modal.js`）、Gemini 网页三级回填适配层（`src/content/gemini-bridge.js`）和 Service Worker 抓图代理（`src/background.js`）各自解耦。

**Tech Stack:** Chrome/Edge Extension Manifest V3, Vanilla ES Modules, HTML5 Canvas 2D, Shadow DOM, Node.js 24 (`node:test`).

---

## 任务清单

### Task 1: 项目基础配置、Manifest V3 清单与图标
- Create: `package.json`（声明 `"type": "module"` 与 `npm test` 脚本）
- Create: `manifest.json`（MV3、最小权限 `contextMenus` + `clipboardWrite`、Gemini 与 Google 图片域名权限）
- Create: `icons/icon16.png`, `icons/icon48.png`, `icons/icon128.png`
- Verify: 校验 `manifest.json` JSON 合法性与图标文件存在。

### Task 2: 纯几何与像素算法引擎（TDD）
- Create: `test/geometry.test.js`
- Create: `src/core/geometry.js`
- 覆盖功能：
  1. `sampleBackgroundColor(rgba, width, height)`：四角中位色采样；
  2. `computeExpandedCanvas(origW, origH, contentBounds)`：防裁切安全边距与 2.0x / 4096px 上限；
  3. `computeStretchPlan(origW, origH, selection, targetRect)`：局部拉伸极值钳位、外扩参数与变动摘要；
  4. `subtractRect(a, b)` & `detectForegroundBoundsInRegion(rgba, width, height, rect, bgColor)` & `computeMoveGapPlan(...)`：平移差集、主体包围盒智能收窄洋红缝隙、方向吸附；
  5. `computeFreeTransformPlan(origW, origH, scaleX, scaleY)`：整体自由变换缩放与防裁切外扩。
- Verify: `node --test test/geometry.test.js` 全绿。

### Task 3: 动态中文衔接提示词生成器（TDD）
- Create: `test/prompt-builder.test.js`
- Create: `src/core/prompt-builder.js`
- 覆盖功能：
  1. 双图对照模式（默认）与单图模式自动切换语境；
  2. `stretch`、`move_gap`（`magenta` / `clean`）、`free_transform` 以及连续叠加操作的精确中文指令生成。
- Verify: `node --test test/prompt-builder.test.js` 全绿。

### Task 4: Canvas 2D 原分辨率渲染层与 Shadow DOM 浮层编辑器 UI
- Create: `src/core/canvas-renderer.js`：把 `geometry.js` 计算计划真实绘制到原图分辨率离屏 Canvas，导出 PNG `Blob` / `File`。
- Create: `src/ui/editor.css`：暗色工业设计风工作台样式，严格隔离在 Shadow DOM 内。
- Create: `src/ui/editor-modal.js`：
  - 顶栏三模式切换、实时比例数值浮标、撤销/重做栈（15 步）、重置原图、按住对比原图（按钮 + 空格键）；
  - 中部画布：滚轮缩放、拖拽选区、8 控制点、水平/垂直吸附辅助线、连续操作确认落盘；
  - 底栏：「附带原图参考」开关、「洋红标区 / 纯底留白」切换、「仅复制」与「填入 Gemini 输入框」按钮、失败降级兜底操作栏、支持本地拖拽图片救急。

### Task 5: Service Worker 抓图代理与 Gemini 网页桥接层
- Create: `src/background.js`：右键菜单注册 + `fetch(url, { credentials: 'include' })` 跨域无损抓图代理。
- Create: `src/content/gemini-bridge.js`：
  - 大图识别过滤（`>= 160x160` 且排除头像/小图标）；
  - Gemini 输入框定位与三级文件注入（`paste` → `drop` → `input[type=file]`，每级校验 400ms 附件挂载状态防重复）；
  - 兼容 Angular/Quill 富文本编辑器的提示词写入（不自动发送）。
- Create: `src/content/entry.js`：零 DOM 污染的 Shadow DOM 悬浮胶囊按钮 + 右键菜单响应 + 按需动态导入编辑器。

### Task 6: 离线沙盒调试页、使用文档与整体验收
- Create: `test/harness.html`：内置纯白底正侧视汽车 SVG/Canvas 示例图与模拟 Gemini 输入框，可在浏览器离线验证全套交互、导出与粘贴/拖拽回填。
- Create: `README.md`：Chrome/Edge 一键加载步骤与使用指南。
- Verify: 运行全部单元测试 + 浏览器加载离线沙盒页交互验收 + Git 提交。
