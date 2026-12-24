import {
  MIN_SELECTION_SIZE,
  applyRotatedHandleDrag,
  clamp,
  clampRectToBounds,
  computeUnifiedTransformPlan,
  isPointInRotatedBox,
  normalizeRect,
  snapAngle,
  snapDelta,
} from '../core/geometry.js';
import {
  canvasToPngBlob,
  cloneCanvas,
  getCanvasRgba,
  imageToCanvas,
  loadImageElement,
  renderUnifiedTransformToCanvas,
} from '../core/canvas-renderer.js';
import { buildProportionPrompt } from '../core/prompt-builder.js';

const MAX_HISTORY = 15;
const HANDLE_RADIUS = 6;
const ROTATE_STEM_PX = 28;

const MODE_HINTS = {
  selection: '拖出选框后可直接：拖框内移动 · 拖 8 点拉伸缩放 · 拖顶部圆柄或角外旋转（Shift 锁轴/15°/等比）',
  full_image: '整图自由变换：拖 8 点拉长/压低整车 · 拖顶部圆柄或角外旋转姿态（Shift 等比/15°）',
};

function createEditorMarkup(platformName = 'Gemini') {
  return `
    <div class="npt-backdrop" role="dialog" aria-modal="true" aria-label="AI 自由变换">
      <div class="npt-shell">
        <div class="npt-topbar">
          <div class="npt-mode-group" role="tablist">
            <button class="npt-mode-btn active" data-mode="selection" type="button">选区变形</button>
            <button class="npt-mode-btn" data-mode="full_image" type="button" title="快捷键 Ctrl+A">整图变形</button>
          </div>
          <div class="npt-status-pill" data-el="status">请直接拖出选框，同框支持拉伸、移动与旋转</div>
          <div class="npt-top-actions">
            <button class="npt-icon-btn" data-action="undo" type="button" title="撤销 (Ctrl+Z)" disabled>撤销</button>
            <button class="npt-icon-btn" data-action="redo" type="button" title="重做 (Ctrl+Y)" disabled>重做</button>
            <button class="npt-icon-btn" data-action="reset" type="button" title="还原为原图">重置</button>
            <button class="npt-icon-btn" data-action="compare" type="button" title="按住对比原图（或按住空格键）">按住对比原图</button>
            <button class="npt-icon-btn npt-close-btn" data-action="close" type="button" title="关闭 (Esc)">×</button>
          </div>
        </div>

        <div class="npt-stage" data-el="stage">
          <canvas class="npt-canvas" data-el="canvas"></canvas>
          <div class="npt-hint-banner" data-el="hint">${MODE_HINTS.selection}</div>

          <div class="npt-draft-bar hidden" data-el="draftBar">
            <span style="font-size:12px;color:#b8c4d8;">选框变换中（可继续拉伸/移动/旋转）</span>
            <button class="npt-mini-btn accent" data-action="commitDraft" type="button">应用并框选下一处</button>
            <button class="npt-mini-btn" data-action="discardDraft" type="button">取消本次</button>
          </div>

          <button class="npt-zoom-badge" data-action="fitView" type="button" title="点击复位视图缩放">100%</button>

          <div class="npt-overlay-state" data-el="overlay">
            <div class="npt-spinner" data-el="spinner"></div>
            <div data-el="overlayText" style="font-size:13px;color:#cbd5e1;">正在加载无损原图…</div>
            <div class="npt-drop-zone hidden" data-el="dropZone">
              <div>无法直接抓取该网页图片，可直接将本地图片拖拽到此处继续编辑</div>
              <input type="file" accept="image/*" data-el="filePicker" style="margin-top:10px;color:#94a3b8;" />
            </div>
          </div>

          <div class="npt-toast hidden" data-el="toast"></div>
        </div>

        <div class="npt-footer">
          <div class="npt-fallback-bar hidden" data-el="fallbackBar">
            <span data-el="fallbackMsg">未能自动写入 ${platformName} 输入框，可使用下方一键兜底：</span>
            <div class="npt-fallback-actions">
              <button class="npt-mini-btn" data-action="copyGuide" type="button">复制引导图</button>
              <button class="npt-mini-btn" data-action="downloadPair" type="button">下载图片</button>
              <button class="npt-mini-btn accent" data-action="copyPrompt" type="button">复制提示词</button>
            </div>
          </div>

          <div class="npt-footer-row">
            <div class="npt-options">
              <label class="npt-checkbox-label" title="同时传入原图与引导图，可显著提升 AI 保持材质与细节的准确度">
                <input type="checkbox" data-el="includeOriginal" checked />
                <span>附带原图参考（推荐）</span>
              </label>

              <div class="npt-seg-group" data-el="gapModeGroup" title="选区移位或旋转露出断口缝隙时的标记方式">
                <span>移位/旋转缝隙：</span>
                <div class="npt-seg-control">
                  <button class="npt-seg-btn active magenta" data-gap-mode="magenta" type="button">洋红标区</button>
                  <button class="npt-seg-btn" data-gap-mode="clean" type="button">纯底留白</button>
                </div>
              </div>
            </div>

            <div class="npt-cta-group">
              <button class="npt-btn-secondary" data-action="copyGuide" type="button">仅复制图片</button>
              <button class="npt-btn-primary" data-action="submit" type="button">填入 ${platformName} 输入框</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

const ROTATE_CURSOR = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='22' height='22' viewBox='0 0 24 24' fill='none' stroke='%23ffffff' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M21 12a9 9 0 1 1-3-6.7L21 8'/%3E%3Cpath d='M21 3v5h-5'/%3E%3C/svg%3E") 11 11, grab`;

export class ProportionEditorModal {
  constructor({ cssText, onSubmit, onClose, platformName = 'Gemini' }) {
    this.cssText = cssText;
    this.onSubmit = onSubmit;
    this.onClose = onClose;
    this.platformName = platformName;

    this.host = null;
    this.shadow = null;
    this.els = {};
    this.ctx = null;

    // Image state (full original resolution)
    this.originalCanvas = null;
    this.baseCanvas = null;
    this.baseRgba = null;
    this.bgColor = { r: 255, g: 255, b: 255, css: 'rgb(255, 255, 255)' };

    // History stack of { canvas, operations }
    this.undoStack = [];
    this.redoStack = [];
    this.operations = [];

    // Active scope & options
    this.mode = 'selection'; // 'selection' | 'full_image'
    this.includeOriginal = true;
    this.gapMode = 'magenta';
    this.comparing = false;

    // Unified PS transform box state (always in baseCanvas coordinate space!)
    this.selection = null; // { x, y, w, h } in baseCanvas coords
    this.transform = null; // { cx, cy, w, h, angleDeg } in baseCanvas coords
    this.snappedAxis = null; // 'x' | 'y' | null during move
    this.draftPlan = null;
    this.draftPreviewCanvas = null;
    this.hasPendingDraft = false;

    // Pointer drag state
    this.dragState = null;

    // Viewport transform (anchors baseCanvas (0,0) to (viewOffsetX, viewOffsetY))
    this.viewScale = 1;
    this.viewOffsetX = 0;
    this.viewOffsetY = 0;

    this.lastExport = null;

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onResize = this._onResize.bind(this);
    this._prevBodyOverflow = '';
    this._toastTimer = null;
  }

  mount() {
    this.host = document.createElement('div');
    this.host.setAttribute('data-npt-root', 'true');
    this.shadow = this.host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = this.cssText;
    this.shadow.appendChild(style);

    const wrapper = document.createElement('div');
    wrapper.innerHTML = createEditorMarkup(this.platformName);
    this.shadow.appendChild(wrapper.firstElementChild);

    this._prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.body.appendChild(this.host);

    this._bindElements();
    this._bindEvents();
    this._resizeCanvas();
  }

  destroy() {
    window.removeEventListener('keydown', this._onKeyDown, true);
    window.removeEventListener('keyup', this._onKeyUp, true);
    window.removeEventListener('resize', this._onResize);
    if (this._toastTimer) clearTimeout(this._toastTimer);
    document.body.style.overflow = this._prevBodyOverflow;
    if (this.host && this.host.parentNode) {
      this.host.parentNode.removeChild(this.host);
    }
    this.originalCanvas = null;
    this.baseCanvas = null;
    this.draftPreviewCanvas = null;
    this.undoStack = [];
    this.redoStack = [];
    if (this.onClose) this.onClose();
  }

  async loadFromSrc(src) {
    this._showOverlay('正在加载无损原图…', true, false);
    try {
      const img = await loadImageElement(src);
      this._initWithImage(img);
      this._hideOverlay();
    } catch (err) {
      this._showOverlay(err.message || '图片加载失败', false, true);
    }
  }

  showLoadError(message) {
    this._showOverlay(message || '无法抓取原图，可拖入本地图片继续编辑', false, true);
  }

  _initWithImage(img) {
    const loaded = imageToCanvas(img);
    this.originalCanvas = cloneCanvas(loaded.canvas);
    this.baseCanvas = loaded.canvas;
    this.baseRgba = loaded.rgba;
    this.bgColor = loaded.bgColor;
    this.undoStack = [];
    this.redoStack = [];
    this.operations = [];
    this._clearDraft();
    this._setMode('selection', false);
    this._fitToStage();
    this._updateButtons();
    this._updateStatus(`已载入 ${loaded.width} × ${loaded.height}px · 拖出选框即可拉伸/移动/旋转`);
    this._render();
  }

  _bindElements() {
    const q = (sel) => this.shadow.querySelector(sel);
    this.els = {
      backdrop: q('.npt-backdrop'),
      stage: q('[data-el="stage"]'),
      canvas: q('[data-el="canvas"]'),
      status: q('[data-el="status"]'),
      hint: q('[data-el="hint"]'),
      draftBar: q('[data-el="draftBar"]'),
      zoomBadge: q('[data-action="fitView"]'),
      overlay: q('[data-el="overlay"]'),
      spinner: q('[data-el="spinner"]'),
      overlayText: q('[data-el="overlayText"]'),
      dropZone: q('[data-el="dropZone"]'),
      filePicker: q('[data-el="filePicker"]'),
      toast: q('[data-el="toast"]'),
      fallbackBar: q('[data-el="fallbackBar"]'),
      fallbackMsg: q('[data-el="fallbackMsg"]'),
      includeOriginal: q('[data-el="includeOriginal"]'),
      gapModeGroup: q('[data-el="gapModeGroup"]'),
      undoBtn: q('[data-action="undo"]'),
      redoBtn: q('[data-action="redo"]'),
      compareBtn: q('[data-action="compare"]'),
      submitBtn: q('[data-action="submit"]'),
      modeBtns: Array.from(this.shadow.querySelectorAll('.npt-mode-btn')),
      gapBtns: Array.from(this.shadow.querySelectorAll('[data-gap-mode]')),
    };
    this.ctx = this.els.canvas.getContext('2d');
  }

  _bindEvents() {
    window.addEventListener('keydown', this._onKeyDown, true);
    window.addEventListener('keyup', this._onKeyUp, true);
    window.addEventListener('resize', this._onResize);

    for (const btn of this.els.modeBtns) {
      btn.addEventListener('click', () => this._setMode(btn.dataset.mode, true));
    }

    for (const btn of this.els.gapBtns) {
      btn.addEventListener('click', () => {
        this.gapMode = btn.dataset.gapMode;
        for (const b of this.els.gapBtns) {
          b.classList.toggle('active', b.dataset.gapMode === this.gapMode);
        }
        if (this.hasPendingDraft) {
          this._recomputeTransformDraft();
          this._render();
        }
      });
    }

    this.els.includeOriginal.addEventListener('change', (e) => {
      this.includeOriginal = Boolean(e.target.checked);
    });

    this.shadow.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'close') this.destroy();
      else if (action === 'undo') this._undo();
      else if (action === 'redo') this._redo();
      else if (action === 'reset') this._resetToOriginal();
      else if (action === 'fitView') this._fitToStage();
      else if (action === 'commitDraft') this._commitDraft();
      else if (action === 'discardDraft') this._discardDraft();
      else if (action === 'submit') this._handleSubmit();
      else if (action === 'copyGuide') this._copyGuideToClipboard();
      else if (action === 'downloadPair') this._downloadOutputs();
      else if (action === 'copyPrompt') this._copyPromptToClipboard();
    });

    const startCompare = () => {
      if (!this.originalCanvas) return;
      this.comparing = true;
      this.els.compareBtn.classList.add('comparing');
      this._render();
    };
    const endCompare = () => {
      if (!this.comparing) return;
      this.comparing = false;
      this.els.compareBtn.classList.remove('comparing');
      this._render();
    };
    this.els.compareBtn.addEventListener('pointerdown', startCompare);
    this.els.compareBtn.addEventListener('pointerup', endCompare);
    this.els.compareBtn.addEventListener('pointerleave', endCompare);
    this.els.compareBtn.addEventListener('pointercancel', endCompare);

    this.els.filePicker.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) this._loadLocalFile(file);
    });
    this.els.stage.addEventListener('dragover', (e) => e.preventDefault());
    this.els.stage.addEventListener('drop', (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('image/')) {
        this._loadLocalFile(file);
      }
    });

    const canvas = this.els.canvas;
    canvas.addEventListener('pointerdown', (e) => this._onPointerDown(e));
    canvas.addEventListener('pointermove', (e) => this._onPointerMove(e));
    canvas.addEventListener('pointerup', (e) => this._onPointerUp(e));
    canvas.addEventListener('pointercancel', (e) => this._onPointerUp(e));
    canvas.addEventListener('dblclick', () => this._fitToStage());
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.baseCanvas) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const oldScale = this.viewScale;
        const nextScale = clamp(oldScale * factor, 0.2, 5.0);
        this.viewOffsetX = mx - ((mx - this.viewOffsetX) / oldScale) * nextScale;
        this.viewOffsetY = my - ((my - this.viewOffsetY) / oldScale) * nextScale;
        this.viewScale = nextScale;
        this._updateZoomBadge();
        this._render();
      },
      { passive: false }
    );
  }

  _loadLocalFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        this.loadFromSrc(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  _onKeyDown(e) {
    if (!this.host) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (this.hasPendingDraft || (this.mode === 'selection' && this.selection)) {
        this._discardDraft();
      } else {
        this.destroy();
      }
      return;
    }
    if (e.key === 'Enter' && this.hasPendingDraft) {
      e.preventDefault();
      e.stopPropagation();
      this._commitDraft();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      e.stopPropagation();
      this._setMode('full_image', true);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) this._redo();
      else this._undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      e.stopPropagation();
      this._redo();
      return;
    }
    if (e.code === 'Space' && !e.repeat && this.originalCanvas) {
      e.preventDefault();
      e.stopPropagation();
      this.comparing = true;
      this.els.compareBtn.classList.add('comparing');
      this._render();
    }
  }

  _onKeyUp(e) {
    if (e.code === 'Space' && this.comparing) {
      e.preventDefault();
      e.stopPropagation();
      this.comparing = false;
      this.els.compareBtn.classList.remove('comparing');
      this._render();
    }
  }

  _onResize() {
    this._resizeCanvas();
    this._fitToStage();
  }

  _resizeCanvas() {
    const rect = this.els.stage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.els.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.els.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._render();
  }

  _fitToStage() {
    if (!this.baseCanvas) return;
    const rect = this.els.stage.getBoundingClientRect();
    const padX = 96;
    const padY = 120;
    const availW = Math.max(100, rect.width - padX);
    const availH = Math.max(100, rect.height - padY);
    this.viewScale = Math.min(
      availW / this.baseCanvas.width,
      availH / this.baseCanvas.height,
      1.5
    );
    this.viewOffsetX = (rect.width - this.baseCanvas.width * this.viewScale) / 2;
    this.viewOffsetY = (rect.height - this.baseCanvas.height * this.viewScale) / 2;
    this._updateZoomBadge();
    this._render();
  }

  _updateZoomBadge() {
    this.els.zoomBadge.textContent = `${Math.round(this.viewScale * 100)}%`;
  }

  _initFullImageTransform() {
    if (!this.baseCanvas) return;
    this.selection = {
      x: 0,
      y: 0,
      w: this.baseCanvas.width,
      h: this.baseCanvas.height,
    };
    this.transform = {
      cx: this.baseCanvas.width / 2,
      cy: this.baseCanvas.height / 2,
      w: this.baseCanvas.width,
      h: this.baseCanvas.height,
      angleDeg: 0,
    };
  }

  _setMode(nextMode, commitExisting = true) {
    if (commitExisting && this.hasPendingDraft) {
      this._commitDraft();
    } else {
      this._clearDraft();
    }

    this.mode = nextMode;
    for (const btn of this.els.modeBtns) {
      btn.classList.toggle('active', btn.dataset.mode === nextMode);
    }
    this.els.hint.textContent = MODE_HINTS[nextMode] || '';
    this.els.gapModeGroup.style.opacity = nextMode === 'selection' ? '1' : '0.45';

    if (nextMode === 'full_image') {
      this._initFullImageTransform();
      this._updateStatus('整图变形就绪 · 拖动 8 控制点缩放或顶部旋转柄调姿态');
    } else {
      this._updateStatus('请直接拖出选框，同框支持拉伸、移动与旋转');
    }

    this._render();
  }

  _clearDraft() {
    this.selection = null;
    this.transform = null;
    this.snappedAxis = null;
    this.draftPlan = null;
    this.draftPreviewCanvas = null;
    this.hasPendingDraft = false;
    this.dragState = null;
    if (this.els.draftBar) this.els.draftBar.classList.add('hidden');
  }

  _discardDraft() {
    this._clearDraft();
    if (this.mode === 'full_image') {
      this._initFullImageTransform();
    }
    this._updateButtons();
    this._updateStatus('已取消当前选框变换');
    this._render();
  }

  _commitDraft() {
    if (!this.hasPendingDraft || !this.draftPreviewCanvas || !this.draftPlan) return false;

    this.undoStack.push({
      canvas: cloneCanvas(this.baseCanvas),
      operations: this.operations.slice(),
    });
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];

    this.baseCanvas = this.draftPreviewCanvas;
    this.baseRgba = getCanvasRgba(this.baseCanvas);
    this.operations.push(this.draftPlan.record);

    this._clearDraft();
    if (this.mode === 'full_image') {
      this._initFullImageTransform();
    }
    this._updateButtons();
    this._fitToStage();
    this._showToast(`已应用第 ${this.operations.length} 步变形，可继续框选下一处或填入 ${this.platformName}`);
    return true;
  }

  _undo() {
    if (this.hasPendingDraft) {
      this._discardDraft();
      return;
    }
    if (!this.undoStack.length) return;
    this.redoStack.push({
      canvas: cloneCanvas(this.baseCanvas),
      operations: this.operations.slice(),
    });
    const prev = this.undoStack.pop();
    this.baseCanvas = prev.canvas;
    this.baseRgba = getCanvasRgba(this.baseCanvas);
    this.operations = prev.operations;
    this._clearDraft();
    if (this.mode === 'full_image') this._initFullImageTransform();
    this._updateButtons();
    this._fitToStage();
    this._updateStatus(`已撤销（当前累计 ${this.operations.length} 步）`);
  }

  _redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push({
      canvas: cloneCanvas(this.baseCanvas),
      operations: this.operations.slice(),
    });
    const next = this.redoStack.pop();
    this.baseCanvas = next.canvas;
    this.baseRgba = getCanvasRgba(this.baseCanvas);
    this.operations = next.operations;
    this._clearDraft();
    if (this.mode === 'full_image') this._initFullImageTransform();
    this._updateButtons();
    this._fitToStage();
    this._updateStatus(`已重做（当前累计 ${this.operations.length} 步）`);
  }

  _resetToOriginal() {
    if (!this.originalCanvas) return;
    if (this.operations.length || this.hasPendingDraft) {
      this.undoStack.push({
        canvas: cloneCanvas(this.baseCanvas),
        operations: this.operations.slice(),
      });
      this.redoStack = [];
    }
    this.baseCanvas = cloneCanvas(this.originalCanvas);
    this.baseRgba = getCanvasRgba(this.baseCanvas);
    this.operations = [];
    this._clearDraft();
    if (this.mode === 'full_image') this._initFullImageTransform();
    this._updateButtons();
    this._fitToStage();
    this._updateStatus('已重置为原图');
  }

  _updateButtons() {
    this.els.undoBtn.disabled = !this.undoStack.length && !this.hasPendingDraft;
    this.els.redoBtn.disabled = !this.redoStack.length;
  }

  _updateStatus(htmlOrText) {
    this.els.status.innerHTML = htmlOrText;
  }

  _showToast(msg) {
    this.els.toast.textContent = msg;
    this.els.toast.classList.remove('hidden');
    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.els.toast.classList.add('hidden');
    }, 2600);
  }

  _showOverlay(text, loading, showDrop) {
    this.els.overlayText.textContent = text;
    this.els.spinner.style.display = loading ? 'block' : 'none';
    this.els.dropZone.classList.toggle('hidden', !showDrop);
    this.els.overlay.classList.remove('hidden');
  }

  _hideOverlay() {
    this.els.overlay.classList.add('hidden');
  }

  // Coordinate conversions anchored stably to baseCanvas (0,0) -> (viewOffsetX, viewOffsetY)
  _screenToBase(clientX, clientY) {
    const rect = this.els.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - this.viewOffsetX) / this.viewScale,
      y: (sy - this.viewOffsetY) / this.viewScale,
      screenX: sx,
      screenY: sy,
    };
  }

  _baseToScreen(bx, by) {
    return {
      x: this.viewOffsetX + bx * this.viewScale,
      y: this.viewOffsetY + by * this.viewScale,
    };
  }

  _getScreenBoxGeometry() {
    if (!this.transform) return null;
    const center = this._baseToScreen(this.transform.cx, this.transform.cy);
    const w = this.transform.w * this.viewScale;
    const h = this.transform.h * this.viewScale;
    const angleDeg = this.transform.angleDeg || 0;
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    const toScreen = (lx, ly) => ({
      x: center.x + lx * cos - ly * sin,
      y: center.y + lx * sin + ly * cos,
    });

    const hw = w / 2;
    const hh = h / 2;

    const handles = [
      { id: 'nw', ...toScreen(-hw, -hh), baseAngle: 45 },
      { id: 'n', ...toScreen(0, -hh), baseAngle: 90 },
      { id: 'ne', ...toScreen(hw, -hh), baseAngle: 135 },
      { id: 'e', ...toScreen(hw, 0), baseAngle: 0 },
      { id: 'se', ...toScreen(hw, hh), baseAngle: 45 },
      { id: 's', ...toScreen(0, hh), baseAngle: 90 },
      { id: 'sw', ...toScreen(-hw, hh), baseAngle: 135 },
      { id: 'w', ...toScreen(-hw, 0), baseAngle: 0 },
    ];

    const topMid = toScreen(0, -hh);
    const rotateHandle = toScreen(0, -hh - ROTATE_STEM_PX);

    return {
      cx: center.x,
      cy: center.y,
      w,
      h,
      angleDeg,
      corners: [handles[0], handles[2], handles[4], handles[6]],
      handles,
      topMid,
      rotateHandle,
    };
  }

  _cursorForRotatedHandle(baseAngle, boxAngleDeg) {
    const a = (((baseAngle + boxAngleDeg) % 180) + 180) % 180;
    if (a < 22.5 || a >= 157.5) return 'ew-resize';
    if (a < 67.5) return 'nwse-resize';
    if (a < 112.5) return 'ns-resize';
    return 'nesw-resize';
  }

  _hitTestTransformBox(screenX, screenY) {
    const geom = this._getScreenBoxGeometry();
    if (!geom) return null;

    // 1. Top rotation handle knob
    if (Math.hypot(screenX - geom.rotateHandle.x, screenY - geom.rotateHandle.y) <= HANDLE_RADIUS + 8) {
      return { type: 'rotate', cursor: ROTATE_CURSOR };
    }

    // 2. Eight resize handles
    for (const h of geom.handles) {
      if (Math.hypot(screenX - h.x, screenY - h.y) <= HANDLE_RADIUS + 6) {
        return {
          type: 'handle',
          handle: h.id,
          cursor: this._cursorForRotatedHandle(h.baseAngle, geom.angleDeg),
        };
      }
    }

    // 3. Inside rotated box -> move
    const inside = isPointInRotatedBox(screenX, screenY, geom);
    if (inside) {
      return { type: 'move', cursor: 'move' };
    }

    // 4. PS-style outer corner rotation zone (10..34px outside any corner)
    for (const c of geom.corners) {
      const dist = Math.hypot(screenX - c.x, screenY - c.y);
      if (dist > HANDLE_RADIUS + 6 && dist <= 34) {
        return { type: 'rotate', cursor: ROTATE_CURSOR };
      }
    }

    return null;
  }

  _onPointerDown(e) {
    if (!this.baseCanvas || this.comparing) return;
    if (e.button !== 0) return;
    this.els.canvas.setPointerCapture(e.pointerId);

    const pt = this._screenToBase(e.clientX, e.clientY);

    if (this.transform) {
      const hit = this._hitTestTransformBox(pt.screenX, pt.screenY);
      if (hit) {
        if (hit.type === 'rotate') {
          const startPointerAngle =
            (Math.atan2(pt.y - this.transform.cy, pt.x - this.transform.cx) * 180) / Math.PI;
          this.dragState = {
            kind: 'rotate',
            startPointerAngle,
            startBoxAngle: this.transform.angleDeg || 0,
          };
          return;
        }
        if (hit.type === 'handle') {
          this.dragState = {
            kind: 'resize_handle',
            handle: hit.handle,
            startX: pt.x,
            startY: pt.y,
            startTransform: { ...this.transform },
          };
          return;
        }
        if (hit.type === 'move') {
          this.dragState = {
            kind: 'move_box',
            startX: pt.x,
            startY: pt.y,
            startTransform: { ...this.transform },
          };
          return;
        }
      }
    }

    // Clicked outside in full_image mode -> ignore (keep full-image transform active)
    if (this.mode === 'full_image') return;

    // Clicked outside in selection mode -> commit existing transform if modified, then start fresh box
    if (this.hasPendingDraft) {
      this._commitDraft();
    } else {
      this._clearDraft();
    }

    const startX = clamp(pt.x, 0, this.baseCanvas.width);
    const startY = clamp(pt.y, 0, this.baseCanvas.height);
    this.selection = { x: startX, y: startY, w: 0, h: 0 };
    this.transform = null;
    this.dragState = { kind: 'draw_selection', startX, startY };
    this._render();
  }

  _onPointerMove(e) {
    if (!this.baseCanvas || this.comparing) return;
    const pt = this._screenToBase(e.clientX, e.clientY);

    if (!this.dragState) {
      this._updateHoverCursor(pt.screenX, pt.screenY);
      return;
    }

    if (this.dragState.kind === 'draw_selection') {
      const curX = clamp(pt.x, 0, this.baseCanvas.width);
      const curY = clamp(pt.y, 0, this.baseCanvas.height);
      this.selection = normalizeRect({
        x: this.dragState.startX,
        y: this.dragState.startY,
        w: curX - this.dragState.startX,
        h: curY - this.dragState.startY,
      });
      this._updateStatus(
        `框选区域 <strong>${Math.round(this.selection.w)} × ${Math.round(this.selection.h)}px</strong>`
      );
      this._render();
      return;
    }

    if (this.dragState.kind === 'move_box') {
      const origCx = this.selection.x + this.selection.w / 2;
      const origCy = this.selection.y + this.selection.h / 2;
      const targetCx = this.dragState.startTransform.cx + (pt.x - this.dragState.startX);
      const targetCy = this.dragState.startTransform.cy + (pt.y - this.dragState.startY);

      const snapped = snapDelta(targetCx - origCx, targetCy - origCy, {
        lockAxis: e.shiftKey,
        snapThreshold: 8,
      });
      this.snappedAxis = snapped.snappedAxis;
      this.transform = {
        ...this.dragState.startTransform,
        cx: origCx + snapped.dx,
        cy: origCy + snapped.dy,
      };
      this._recomputeTransformDraft();
      this._render();
      return;
    }

    if (this.dragState.kind === 'resize_handle') {
      const dx = pt.x - this.dragState.startX;
      const dy = pt.y - this.dragState.startY;
      const isFull = this.mode === 'full_image';
      const minF = isFull ? 0.35 : 0.2;
      const maxF = isFull ? 2.5 : 3.0;
      this.snappedAxis = null;
      this.transform = applyRotatedHandleDrag(
        this.dragState.startTransform,
        this.dragState.handle,
        dx,
        dy,
        {
          lockAspect: e.shiftKey,
          minW: Math.max(MIN_SELECTION_SIZE, this.selection.w * minF),
          maxW: this.selection.w * maxF,
          minH: Math.max(MIN_SELECTION_SIZE, this.selection.h * minF),
          maxH: this.selection.h * maxF,
        }
      );
      this._recomputeTransformDraft();
      this._render();
      return;
    }

    if (this.dragState.kind === 'rotate') {
      const curPointerAngle =
        (Math.atan2(pt.y - this.transform.cy, pt.x - this.transform.cx) * 180) / Math.PI;
      const rawAngle =
        this.dragState.startBoxAngle + (curPointerAngle - this.dragState.startPointerAngle);
      const nextAngle = snapAngle(rawAngle, { stepLock: e.shiftKey });
      this.snappedAxis = null;
      this.transform = {
        ...this.transform,
        angleDeg: nextAngle,
      };
      this._recomputeTransformDraft();
      this._render();
    }
  }

  _onPointerUp(e) {
    if (!this.dragState) return;
    try {
      this.els.canvas.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture already released
    }

    const kind = this.dragState.kind;
    this.dragState = null;
    this.snappedAxis = null;

    if (kind === 'draw_selection') {
      if (
        !this.selection ||
        this.selection.w < MIN_SELECTION_SIZE ||
        this.selection.h < MIN_SELECTION_SIZE
      ) {
        this.selection = null;
        this.transform = null;
        this._updateStatus('选区过小已忽略，请重新拖出选框');
      } else {
        this.selection = clampRectToBounds(
          this.selection,
          this.baseCanvas.width,
          this.baseCanvas.height
        );
        this.transform = {
          cx: this.selection.x + this.selection.w / 2,
          cy: this.selection.y + this.selection.h / 2,
          w: this.selection.w,
          h: this.selection.h,
          angleDeg: 0,
        };
        this._updateStatus('选框就绪 · 拖框内移动 · 拖 8 点拉伸 · 拖顶部圆柄/角外旋转');
      }
    }

    this._updateButtons();
    this._render();
  }

  _recomputeTransformDraft() {
    if (!this.selection || !this.transform) return;
    const isFullImage = this.mode === 'full_image';
    const plan = computeUnifiedTransformPlan(
      this.baseCanvas.width,
      this.baseCanvas.height,
      this.selection,
      this.transform,
      {
        rgba: this.baseRgba,
        bgColor: this.bgColor,
        gapMode: this.gapMode,
        isFullImage,
      }
    );

    if (!plan.hasActualChange) {
      this.draftPlan = null;
      this.draftPreviewCanvas = null;
      this.hasPendingDraft = false;
      this.els.draftBar.classList.add('hidden');
      this._updateStatus(isFullImage ? '整图变形 · 0%' : '选框已归位 · 无变动');
      this._updateButtons();
      return;
    }

    this.draftPlan = plan;
    this.draftPreviewCanvas = renderUnifiedTransformToCanvas(this.baseCanvas, this.bgColor, plan);
    this.hasPendingDraft = true;
    this.els.draftBar.classList.remove('hidden');

    const { deltaXPercent, deltaYPercent, direction, deltaX, deltaY, angleDeg } = plan.record;
    const parts = [];
    if (Math.abs(deltaXPercent) >= 1) {
      parts.push(`宽 ${deltaXPercent > 0 ? '+' : ''}${deltaXPercent}%`);
    }
    if (Math.abs(deltaYPercent) >= 1) {
      parts.push(`高 ${deltaYPercent > 0 ? '+' : ''}${deltaYPercent}%`);
    }
    if (!isFullImage && direction && Math.hypot(deltaX, deltaY) >= 4) {
      parts.push(`${direction} ${Math.round(Math.hypot(deltaX, deltaY))}px`);
    }
    if (Math.abs(angleDeg) >= 0.5) {
      parts.push(`${angleDeg > 0 ? '顺时针' : '逆时针'} ${Math.abs(angleDeg)}°`);
    }

    const prefix = isFullImage ? '整图变形' : '选区变形';
    this._updateStatus(`${prefix} · <strong>${parts.join(' · ') || '微调中'}</strong>`);
    this._updateButtons();
  }

  _updateHoverCursor(screenX, screenY) {
    if (this.transform) {
      const hit = this._hitTestTransformBox(screenX, screenY);
      if (hit) {
        this.els.canvas.style.cursor = hit.cursor;
        return;
      }
    }
    this.els.canvas.style.cursor = this.mode === 'full_image' ? 'default' : 'crosshair';
  }

  _render() {
    if (!this.ctx || !this.els.canvas) return;
    const rect = this.els.stage.getBoundingClientRect();
    const ctx = this.ctx;
    ctx.clearRect(0, 0, rect.width, rect.height);

    const imgCanvas = this.comparing
      ? this.originalCanvas
      : this.hasPendingDraft && this.draftPreviewCanvas
      ? this.draftPreviewCanvas
      : this.baseCanvas;
    if (!imgCanvas) return;

    // Anchor baseCanvas (0,0) stably so expanding canvas on left/top never jumps on screen
    const expandOffX =
      !this.comparing && this.hasPendingDraft && this.draftPlan ? this.draftPlan.canvas.offsetX : 0;
    const expandOffY =
      !this.comparing && this.hasPendingDraft && this.draftPlan ? this.draftPlan.canvas.offsetY : 0;

    const drawX = this.viewOffsetX - expandOffX * this.viewScale;
    const drawY = this.viewOffsetY - expandOffY * this.viewScale;
    const drawW = imgCanvas.width * this.viewScale;
    const drawH = imgCanvas.height * this.viewScale;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 24;
    ctx.fillStyle = this.bgColor.css;
    ctx.fillRect(drawX, drawY, drawW, drawH);
    ctx.restore();

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(imgCanvas, drawX, drawY, drawW, drawH);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    ctx.strokeRect(drawX + 0.5, drawY + 0.5, drawW - 1, drawH - 1);

    if (this.comparing) {
      ctx.save();
      ctx.fillStyle = 'rgba(255, 46, 178, 0.9)';
      ctx.fillRect(drawX + 12, drawY + 12, 74, 24);
      ctx.fillStyle = '#fff';
      ctx.font = '600 12px sans-serif';
      ctx.fillText('原图对比', drawX + 24, drawY + 28);
      ctx.restore();
      return;
    }

    // Drawing initial marquee selection rectangle
    if (this.dragState?.kind === 'draw_selection' && this.selection) {
      const p0 = this._baseToScreen(this.selection.x, this.selection.y);
      const sw = this.selection.w * this.viewScale;
      const sh = this.selection.h * this.viewScale;
      ctx.save();
      ctx.fillStyle = 'rgba(79, 140, 255, 0.12)';
      ctx.fillRect(p0.x, p0.y, sw, sh);
      ctx.strokeStyle = '#4f8cff';
      ctx.lineWidth = 1.75;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(p0.x, p0.y, sw, sh);
      ctx.restore();
      return;
    }

    // Axis snap guide line while moving
    if (this.snappedAxis && this.transform) {
      const center = this._baseToScreen(this.transform.cx, this.transform.cy);
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      if (this.snappedAxis === 'x') {
        ctx.moveTo(drawX, center.y);
        ctx.lineTo(drawX + drawW, center.y);
      } else {
        ctx.moveTo(center.x, drawY);
        ctx.lineTo(center.x, drawY + drawH);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Draw unified PS transform box (rotated outline + 8 handles + top rotation stem & knob + center pivot)
    const geom = this._getScreenBoxGeometry();
    if (geom && geom.w > 1 && geom.h > 1) {
      ctx.save();
      const accent = '#4f8cff';

      // Outline polygon
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      ctx.moveTo(geom.corners[0].x, geom.corners[0].y);
      ctx.lineTo(geom.corners[1].x, geom.corners[1].y);
      ctx.lineTo(geom.corners[2].x, geom.corners[2].y);
      ctx.lineTo(geom.corners[3].x, geom.corners[3].y);
      ctx.closePath();
      ctx.stroke();

      // Rotation stem line
      ctx.beginPath();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.moveTo(geom.topMid.x, geom.topMid.y);
      ctx.lineTo(geom.rotateHandle.x, geom.rotateHandle.y);
      ctx.stroke();

      // Rotation handle circle (distinct warm highlight ring so it's unmistakable)
      ctx.beginPath();
      ctx.fillStyle = '#1b2230';
      ctx.strokeStyle = '#ff4dc4';
      ctx.lineWidth = 2.2;
      ctx.arc(geom.rotateHandle.x, geom.rotateHandle.y, HANDLE_RADIUS + 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Small curved rotation indicator inside knob
      ctx.beginPath();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.arc(geom.rotateHandle.x, geom.rotateHandle.y, 3.2, -Math.PI * 0.75, Math.PI * 0.55);
      ctx.stroke();

      // Center pivot crosshair
      ctx.strokeStyle = 'rgba(79, 140, 255, 0.75)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(geom.cx - 6, geom.cy);
      ctx.lineTo(geom.cx + 6, geom.cy);
      ctx.moveTo(geom.cx, geom.cy - 6);
      ctx.lineTo(geom.cx, geom.cy + 6);
      ctx.stroke();

      // Eight resize handles
      for (const h of geom.handles) {
        const isCorner = h.id.length === 2;
        ctx.beginPath();
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        if (isCorner) {
          ctx.arc(h.x, h.y, HANDLE_RADIUS, 0, Math.PI * 2);
        } else {
          ctx.arc(h.x, h.y, HANDLE_RADIUS - 0.5, 0, Math.PI * 2);
        }
        ctx.fill();
        ctx.stroke();
      }

      // Live angle badge next to rotation handle when rotated
      if (Math.abs(geom.angleDeg) >= 0.5) {
        const label = `${geom.angleDeg > 0 ? '+' : ''}${geom.angleDeg}°`;
        ctx.font = '600 11px sans-serif';
        const tw = ctx.measureText(label).width;
        const bx = geom.rotateHandle.x + 14;
        const by = geom.rotateHandle.y - 11;
        ctx.fillStyle = 'rgba(20, 24, 34, 0.9)';
        ctx.strokeStyle = '#ff4dc4';
        ctx.lineWidth = 1;
        ctx.fillRect(bx, by, tw + 12, 20);
        ctx.strokeRect(bx, by, tw + 12, 20);
        ctx.fillStyle = '#fff';
        ctx.fillText(label, bx + 6, by + 14);
      }

      ctx.restore();
    }
  }

  async _prepareExportPayload() {
    const finalCanvas =
      this.hasPendingDraft && this.draftPreviewCanvas ? this.draftPreviewCanvas : this.baseCanvas;
    const allOps =
      this.hasPendingDraft && this.draftPlan
        ? [...this.operations, this.draftPlan.record]
        : this.operations.slice();

    if (!allOps.length) {
      return null;
    }

    const [originalBlob, guideBlob] = await Promise.all([
      canvasToPngBlob(this.originalCanvas),
      canvasToPngBlob(finalCanvas),
    ]);

    const prompt = buildProportionPrompt(allOps, {
      includeOriginal: this.includeOriginal,
      gapMode: this.gapMode,
    });

    const payload = {
      originalBlob,
      guideBlob,
      prompt,
      includeOriginal: this.includeOriginal,
      operations: allOps,
    };
    this.lastExport = payload;
    return payload;
  }

  async _handleSubmit() {
    if (!this.baseCanvas) return;
    const payload = await this._prepareExportPayload();
    if (!payload) {
      this._showToast(`请先拖出选框并调整比例、位置或角度，再填入 ${this.platformName}`);
      return;
    }

    this.els.submitBtn.disabled = true;
    this.els.submitBtn.textContent = '正在填入…';
    try {
      const result = await this.onSubmit(payload);
      if (result?.ok) {
        this.destroy();
      } else {
        this.els.fallbackMsg.textContent =
          result?.reason || `未能自动写入 ${this.platformName} 输入框，请用右侧一键兜底操作：`;
        this.els.fallbackBar.classList.remove('hidden');
      }
    } catch (err) {
      this.els.fallbackMsg.textContent = `自动填入失败（${err?.message || '页面结构变更'}），请使用一键兜底：`;
      this.els.fallbackBar.classList.remove('hidden');
    } finally {
      if (this.els.submitBtn) {
        this.els.submitBtn.disabled = false;
        this.els.submitBtn.textContent = `填入 ${this.platformName} 输入框`;
      }
    }
  }

  async _copyGuideToClipboard() {
    if (!this.baseCanvas) return;
    const targetCanvas =
      this.hasPendingDraft && this.draftPreviewCanvas ? this.draftPreviewCanvas : this.baseCanvas;
    try {
      const blob = await canvasToPngBlob(targetCanvas);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      this._showToast(`已复制当前引导图，可直接到 ${this.platformName} 输入框按 Ctrl+V`);
    } catch {
      this._showToast('浏览器限制剪贴板写入，请改用“下载图片”');
    }
  }

  async _copyPromptToClipboard() {
    const payload = this.lastExport || (await this._prepareExportPayload());
    if (!payload) {
      this._showToast('请先进行一次比例或角度调整');
      return;
    }
    try {
      await navigator.clipboard.writeText(payload.prompt);
      this._showToast('已复制自动衔接提示词');
    } catch {
      this._showToast('复制提示词失败，请检查剪贴板权限');
    }
  }

  async _downloadOutputs() {
    const payload = this.lastExport || (await this._prepareExportPayload());
    if (!payload) return;
    const triggerDownload = (blob, filename) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    if (payload.includeOriginal) {
      triggerDownload(payload.originalBlob, '01-original.png');
    }
    triggerDownload(payload.guideBlob, '02-proportion-guide.png');
    this._showToast('已触发图片下载');
  }
}
