# Nano 比例微调（Nano Proportion Tuner）设计规格文档

- **日期**：2026-12-24
- **目标平台**：Chrome / Edge 浏览器扩展（Manifest V3），主要适配 `https://gemini.google.com/*`
- **项目目录**：`nano-proportion-tuner/`（独立自包含文件夹）

---

## 1. 产品定位与核心目标

为工业设计师在 **Gemini 网页版（`gemini.google.com`）** 使用 Nano 生产品图（以白底/纯色棚拍图、正侧视图为主）后的比例微调提供**极简、极快、不离开网页、直接复用网页额度**的闭环插件。

核心解决三类微调操作：
1. **局部拉伸（Stretch）**：矩形框选局部区域（如车头）拉长或压缩，回传给 Nano 消除畸变并自然衔接。
2. **平移补空（Move & Gap Fill）**：矩形框选不希望变形的部件整体移位，在原位与新位之间留出待填补缝隙，回传给 Nano 自然补全衔接。
3. **自由变换（Free Transform）**：对整张产品图快速拉宽/拉窄、压扁/抬高，调整整体长宽比与姿态，回传给 Nano 按新比例重构精修。

**核心交互原则**：
- 三秒上手，零复杂 PS 图层/套索负担；
- 全程按原图真实分辨率导出，不降低画质；
- 自动把「原图 + 修改引导图」与自动生成的中文提示词填入 Gemini 输入框，**不自动发送**，由用户确认或补充说明后再按回车。

---

## 2. 总体架构与目录结构

采用**原生 ES Modules + Canvas 2D API**，无重型前端框架与构建步骤，修改代码后在扩展管理页刷新即可直接运行测试。纯数学/像素算子与 DOM/网页适配完全解耦，便于单元测试与抗网页改版维护。

```text
nano-proportion-tuner/
├── manifest.json                         # Manifest V3 清单与最小权限声明
├── icons/
│   ├── icon16.png                        # 扩展图标（16x16）
│   ├── icon48.png                        # 扩展图标（48x48）
│   └── icon128.png                       # 扩展图标（128x128）
├── src/
│   ├── background.js                     # Service Worker：右键菜单 + 带凭证抓图代理（绕过 CORS）
│   ├── content/
│   │   ├── entry.js                      # 内容脚本入口：悬停胶囊按钮调度 + 右键消息接收 + 按需挂载编辑器
│   │   └── gemini-bridge.js              # Gemini DOM 适配层：大图识别 + 三级回填输入框 + 文本写入
│   ├── core/
│   │   ├── geometry.js                   # 纯算法模块（无 DOM 依赖，可 Node 单测）：底色采样、主体边界、外扩、缝隙、变换计算
│   │   ├── canvas-renderer.js            # Canvas 2D 渲染层：按原分辨率执行三类操作合成并导出 PNG Blob
│   │   └── prompt-builder.js             # 纯函数模块（可 Node 单测）：根据操作历史动态生成精准中文衔接 Prompt
│   └── ui/
│       ├── editor-modal.js               # Shadow DOM 隔离居中浮层工作台：画布交互、手柄、撤销栈、对比原图、兜底栏
│       └── editor.css                    # 浮层暗色工业风样式（仅作用于 Shadow DOM）
├── test/
│   ├── geometry.test.js                  # geometry.js 自动化单元测试（node:test）
│   ├── prompt-builder.test.js            # prompt-builder.js 自动化单元测试（node:test）
│   └── harness.html                      # 离线交互沙盒页（模拟 Gemini 图片与输入框，用于快速手工验收）
└── docs/
    └── superpowers/
        └── specs/
            └── 2026-12-24-nano-proportion-tuner-design.md
```

### 权限最小化（`manifest.json`）
- `permissions`：`["contextMenus", "clipboardWrite"]`
- `host_permissions`：
  - `https://gemini.google.com/*`
  - `https://*.googleusercontent.com/*`
  - `https://*.gstatic.com/*`
- `content_scripts`：仅注入 `https://gemini.google.com/*`，运行 `src/content/entry.js`。
- `web_accessible_resources`：仅向 `https://gemini.google.com/*` 开放 `src/*`，支持入口脚本按需动态 `import()` 与读取 `editor.css`。

---

## 3. 界面布局与交互规范

### 3.1 入口与零 DOM 污染设计
- **悬停触发**：在 `document.body` 上挂载一个独立的 Shadow DOM 浮层容器，监听鼠标移入 Gemini 生成图（显示尺寸 `>= 160 × 160px` 且非用户头像/小图标）时，根据目标图片的 `getBoundingClientRect()` 在图片右上角浮现半透明胶囊按钮 `调比例`。不向 Gemini 自身的组件 DOM 树内部插入节点，避免干扰页面框架渲染。
- **右键备用触发**：扩展后台注册图片右键菜单 `用 Nano 比例微调编辑`，点击即可对任意图片打开编辑器。

### 3.2 居中大画布浮层（Shadow DOM 隔离）
点击入口后居中弹出暗色半透明工作台（占视口约 `85% 宽 × 88% 高`，按 `Esc` 或点击关闭退出），分为三区：
1. **顶部工具栏**：
   - 左侧 3 个主模式切换按钮：`局部拉伸` | `平移补空` | `自由变换`
   - 中部实时数值标签：动态显示当前比例变化（如 `局部拉伸 +18%`、`水平平移 +72px`、`整图比例 1.12× / 0.94×`）
   - 右侧操作组：`撤销 (Ctrl+Z)`、`重做 (Ctrl+Y)`、`重置原图`、按住 **`对比原图`**（同时支持非输入状态下按住 `Space` 实时切换查看最初原图）、关闭按钮 `×`
2. **主画布工作区**：
   - 居中显示高清晰度画布，支持滚轮缩放与自适应视图居中（`双击空白处` 复位缩放）；
   - 编辑框具备清晰高亮边框与 8 个易抓取控制点，移动时距水平/垂直轴 `< 8px` 自动吸附并显示细辅助线，按住 `Shift` 强制锁定单轴（自由变换四角拖动时按 `Shift` 锁定等比）。
3. **底部操作栏**：
   - 左侧配置：`[✓] 附带原图参考`（默认开启，可切单图模式）、缝隙标记模式切换（`洋红标区` / `纯底留白`，默认洋红标区，在平移补空模式下高亮显示）
   - 右侧按钮：次按钮 `仅复制` + 主按钮 **`填入 Gemini 输入框`**

### 3.3 连续微调与撤销栈
- 允许在一次会话中连续叠加多种调整（例如先用 `平移补空` 拉出车头，再切到 `自由变换` 压低车身 5%）：
  - 在「局部拉伸」或「平移补空」中，完成选区拖拽后可通过点击「应用此步」或直接切换模式/框选新区域自动将当前结果落盘为新基图，同时把快照压入 Undo 栈（上限 15 步），并追加一条 `OperationRecord` 操作记录；
  - `Ctrl+Z` / `Ctrl+Y` 同步回滚/重做画布基图与操作记录列表；「重置原图」一键回到最初原图并清空操作记录。

---

## 4. 核心图像算法与像素渲染规范

所有几何坐标计算在 `src/core/geometry.js` 中完成，真实像素绘制在 `src/core/canvas-renderer.js` 中按**原图真实像素分辨率**执行。

### 4.1 自动底色采样（`sampleBackgroundColor`）
- 在图像四个角落各取 `size × size` 采样块（`size = clamp(floor(min(w, h) * 0.05), 4, 16)`）。
- 汇总四角所有像素的 R、G、B 通道值并分别取**中位数**，输出 `{ r, g, b, css }`。中位数对局部水印、边缘微阴影有良好鲁棒性。

### 4.2 防裁切自动外扩（`computeExpandedCanvas`）
- 定义默认安全边距：`margin = max(16, round(min(origW, origH) * 0.04))`。
- 每次变换算出需保留的内容外接框 `contentBounds`（包含未移动的主体部分以及拉伸/移位后的新选区框）。
- 若 `contentBounds` 超出原画布 `[0, 0, origW, origH]` 或超出后无余量，则按超出量 + 安全边距动态扩展输出画布 `(outW, outH)` 并计算原图落点偏移 `(offsetX, offsetY)`，空白区以采样底色填充。
- 尺寸上限保护：单边输出尺寸不超过 `origDim * 2.0`（且绝对像素边长不超过 `4096px`），防止极端误拖导致内存溢出。

### 4.3 三大工具精确行为

1. **局部拉伸（`stretch`）**
   - 用户拉出矩形选区 `selection`（有效最小尺寸 `8 × 8` 原图像素，小于阈值忽略以防误触）。
   - 拖动四边手柄得到新矩形 `targetRect`（缩放比例限制在 `0.2x ~ 3.0x`）。
   - 渲染流程：计算外扩画布 → 采样底色铺底 → 绘制原图 → 用采样底色清空原 `selection` 区域（保证向内缩短时外缘干净） → 以高质量插值将原图 `selection` 像素拉伸绘制到 `targetRect`。
   - **关键防污染规则**：不在输出引导图上绘制任何选区框线或文字，避免 Nano 将线条画进最终成品。

2. **平移补空（`move_gap`）**
   - 用户拉出矩形选区 `selection` 并拖动至 `targetRect`（保持与 `selection` 宽高完全一致，像素 1:1 不变形）。
   - 计算原位被掏空且未被新位覆盖的缝隙矩形集合：`gapRects = subtractRect(selection, targetRect)`（水平/垂直移动产生 1 个矩形，斜向移动产生 2 个不相交矩形）。
   - **主体包围盒智能缩边**：
     - 像素与采样底色的欧氏颜色距离 `> 28` 判定为产品主体像素；
     - 扫描原图中 `selection` 内的主体包围盒 `fgBounds`，在非移动轴方向上按 `fgBounds`（两端各加 `pad = max(4, round(fgDim * 0.02))` 安全余量）对 `gapRects` 进行收窄裁剪（若选区内无明显前景像素则保留原始 `gapRects`）；
     - 渲染流程：计算外扩画布 → 采样底色铺底 → 绘制原图 → 清空原 `selection` 区域为采样底色 → 若为 `magenta` 模式则在收窄后的缝隙区填充 `#FF00FF`（`clean` 模式则保留采样底色） → 将原图 `selection` 像素 1:1 绘制到 `targetRect`。

3. **自由变换（`free_transform`）**
   - 作用于当前整张基图，8 控制点调节缩放比 `scaleX`、`scaleY`（均限制在 `0.35 ~ 2.5`），拖动任意边或角手柄时以**对侧边/角为锚点**伸缩（拖角手柄时按 `Shift` 锁定等比）。
   - 变换结果统一经由 `computeExpandedCanvas` 计算输出尺寸：放大超出原画布时自动按采样底色外扩并保留安全边距；缩小时保持原画布对应边长并居中补采样底色，防止产品被裁切。

---

## 5. 自动提示词与 Gemini 网页回传机制

### 5.1 动态 Prompt 构建（`src/core/prompt-builder.js`）
根据 `operations[]`、`includeOriginal`（默认 `true`）和 `gapMode`（`'magenta' | 'clean'`）自动生成简洁精准的中文指令：

- **双图对照模式（默认）**：
  - 声明图 1 为原始产品设计图，图 2 为调整比例后的构图引导图；
  - 逐条列出具体几何变动（如：“左侧局部横向拉长约 18%”、“将右侧局部向右平移约 12% 并留出待补全缝隙”、“整体横向拉长约 10%、纵向压低约 6%”）；
  - 针对包含的操作类型注入核心约束：
    - 含 `stretch`：按图 2 的新轮廓与比例重绘拉伸区域及接缝，参考图 1 消除边缘拉伸模糊与局部几何畸变，实现无缝衔接；
    - 含 `move_gap` + `magenta`：将图 2 中的洋红色（`#FF00FF`）缝隙区域按两侧产品造型自然延展补全、平滑衔接，彻底清除所有洋红色，不要改动其他未移动区域；
    - 含 `move_gap` + `clean`：将图 2 中平移留出的断开空隙按两侧产品结构自然延展衔接补全；
    - 含 `free_transform`：严格按图 2 的整体新比例重构产品外形，并参考图 1 修正直接拉伸引起的几何畸变（如保持圆形轮毂/部件为正圆）；
  - 末尾统一锁定：保持图 1 原有的材质质感、光影方向、拍摄视角与纯色棚拍背景不变。
- **单图模式（关闭「附带原图参考」）**：自动切换为单图口吻，只引用当前发出的这一张修改图，保留上述对应衔接/补全约束。

### 5.2 无损抓图与三级回填（`src/background.js` + `src/content/gemini-bridge.js`）
1. **无损拉图**：若目标图片 `src` 为 `data:` 或 `blob:` URL，在内容脚本内直接读取；若为跨源 `http(s):` URL，则由 `entry.js` 发消息给 `background.js`，由 Service Worker 通过 `fetch(url, { credentials: 'include' })` 读取二进制并转换为 DataURL 返回，彻底规避网页 `<img>` 的 CORS 污染问题；若因特殊场景抓取失败，在浮层提示并支持用户直接拖入本地图片文件继续编辑。
2. **图片注入（三级回退 + 状态确认，防重复插入）**：
   - 将原图（开启双图时）和引导图打包为 `File` 对象数组（`original.png`、`proportion-guide.png`）；
   - 记录当前输入框附近已有上传缩略图数量 `beforeCount`；
   - **第 1 级**：聚焦 Gemini 富文本输入区（依次匹配 `.ql-editor[contenteditable="true"]`、`rich-textarea [contenteditable="true"]`、`[role="textbox"][contenteditable="true"]`），派发携带 `DataTransfer` 的 `ClipboardEvent('paste')`，等待 `400ms` 检测预览区附件数是否增加；
   - **第 2 级**：若第 1 级未触发附件挂载，向输入容器派发 `DragEvent('dragenter')` → `DragEvent('dragover')` → `DragEvent('drop')`，再检测 `400ms`；
   - **第 3 级**：若仍未挂载，查找页面隐藏的 `<input type="file">` 并赋值 `files` 触发 `change` 事件。
3. **提示词写入**：
   - 定位富文本输入区并聚焦；优先使用 `document.execCommand('insertText', false, prompt)` 写入（保留光标与框架状态同步），失败则写入文本并派发 `InputEvent('input', { bubbles: true })`。
   - **严禁自动点击发送按钮**，完成后自动关闭浮层并在页面右下角轻提示「已填入 Gemini 输入框，检查后按回车发送」。
4. **终极降级兜底**：若上述自动注入因 Gemini 网页大改版全部失败，不关闭浮层，直接在底栏展开兜底提示条，提供一键「复制引导图」「下载原图与引导图」「复制提示词」，保证工作流随时可用。

---

## 6. 错误处理与验证计划

### 6.1 关键边界与容错
- 小于 `8 × 8` 像素的误点不创建选区；
- 未做任何有效修改直接点「填入 Gemini 输入框」时提示用户先拖拽调整；
- 图片加载中显示简洁 Loading 态，加载失败支持本地拖拽图片回退；
- 浮层打开时锁定背景页面滚动，关闭时恢复并释放临时 `ObjectURL` / 离屏 Canvas 引用，防止内存泄漏。

### 6.2 验证与验收步骤
1. **核心模块自动化单元测试（Node 24 `node:test`）**：
   - 覆盖 `geometry.js`：四角中位色采样抗噪、防裁切外扩与 2.0x 上限、局部拉伸坐标与压缩清理、平移差集计算、主体包围盒智能缩边洋红区、自由变换缩放；
   - 覆盖 `prompt-builder.js`：三种单一模式 + 连续组合模式 + 单/双图模式 + 洋红/纯底模式输出文本断言。
2. **离线沙盒交互验证（`test/harness.html`）**：
   - 内置纯白底侧视示例产品图和模拟 Gemini 输入框，直接测试三类工具交互、吸附辅助线、按住对比原图、撤销/重做、原分辨率导出及粘贴/拖拽回填链路。
3. **真实环境加载实测**：
   - 在 Chrome / Edge 打开 `chrome://extensions` → 开启「开发者模式」→「加载已解压的扩展程序」选中 `nano-proportion-tuner` 文件夹；
   - 访问 `https://gemini.google.com` 对真实 Nano 生成的产品图进行端到端实测与选择器校对。
