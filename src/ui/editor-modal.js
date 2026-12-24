import {
  MIN_SELECTION_SIZE,
  clamp,
  clampRectToBounds,
  computeFreeTransformPlan,
  computeMoveGapPlan,
  computeStretchPlan,
  normalizeRect,
  snapDelta,
} from '../core/geometry.js';
import {
  canvasToPngBlob,
  cloneCanvas,
  getCanvasRgba,
  imageToCanvas,
  loadImageElement,
  renderFreeTransformToCanvas,
  renderMoveGapToCanvas,
  renderStretchToCanvas,
} from '../core/canvas-renderer.js';
import { buildProportionPrompt } from '../core/prompt-builder.js';

const MAX_HISTORY = 15;
const HANDLE_RADIUS = 7;

const MODE_HINTS = {
  stretch: '拖出矩形框选部位（如车头），再拖动四边手柄拉长或缩短',
  move_gap: '拖出矩形框选部位，再拖移位置（按住 Shift 锁定水平/垂直轴）',
  free_transform: '拖动四周 8 个控制点快速调整整图比例（拖角按 Shift 等比）',
};

function createEditorMarkup() {
  return `
    <div class="npt-backdrop" role="dialog" aria-modal="true" aria-label="Nano 比例微调">
      <div class="npt-shell">
        <div class="npt-topbar">
          <div class="npt-mode-group" role="tablist">
            <button class="npt-mode-btn active" data-mode="stretch" type="button">1. 局部拉伸</button>
            <button class="npt-mode-btn" data-mode="move_gap" type="button">2. 平移补空</button>
            <button class="npt-mode-btn" data-mode="free_transform" type="button">3. 自由变换</button>
          </div>
          <div class="npt-status-pill" data-el="status">准备就绪 · 请在画布上框选调整区域</div>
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
          <div class="npt-hint-banner" data-el="hint">${MODE_HINTS.stretch}</div>

          <div class="npt-draft-bar hidden" data-el="draftBar">
            <span style="font-size:12px;color:#b8c4d8;">当前调整预览中</span>
            <button class="npt-mini-btn accent" data-action="commitDraft" type="button">确认并叠加下一步</button>
            <button class="npt-mini-btn" data-action="discardDraft" type="button">取消本次拖拽</button>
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
            <span data-el="fallbackMsg">未能自动写入 Gemini 输入框，可使用下方一键兜底：</span>
            <div class="npt-fallback-actions">
              <button class="npt-mini-btn" data-action="copyGuide" type="button">复制引导图</button>
              <button class="npt-mini-btn" data-action="downloadPair" type="button">下载图片</button>
              <button class="npt-mini-btn accent" data-action="copyPrompt" type="button">复制提示词</button>
            </div>
          </div>

          <div class="npt-footer-row">
            <div class="npt-options">
              <label class="npt-checkbox-label" title="同时传入原图与引导图，可显著提升 Nano 保持材质与细节的准确度">
                <input type="checkbox" data-el="includeOriginal" checked />
                <span>附带原图参考（推荐）</span>
              </label>

              <div class="npt-seg-group" data-el="gapModeGroup">
                <span>缝隙标记：</span>
                <div class="npt-seg-control">
                  <button class="npt-seg-btn active magenta" data-gap-mode="magenta" type="button">洋红标区</button>
                  <button class="npt-seg-btn" data-gap-mode="clean" type="button">纯底留白</button>
                </div>
              </div>
            </div>

            <div class="npt-cta-group">
              <button class="npt-btn-secondary" data-action="copyGuide" type="button">仅复制图片</button>
              <button class="npt-btn-primary" data-action="submit" type="button">填入 Gemini 输入框</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

export class ProportionEditorModal {
  constructor({ cssText, onSubmit, onClose }) {
    this.cssText = cssText;
    this.onSubmit = onSubmit;
    this.onClose = onClose;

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

    // Active mode & options
    this.mode = 'stretch'; // 'stretch' | 'move_gap' | 'free_transform'
    this.includeOriginal = true;
    this.gapMode = 'magenta';
    this.comparing = false;

    // Draft interaction state
    this.selection = null; // in baseCanvas coordinates
    this.draftTargetRect = null; // for stretch or free_transform
    this.draftDelta = { dx: 0, dy: 0, snappedAxis: null }; // for move_gap
    this.draftPlan = null;
    this.draftPreviewCanvas = null;
    this.hasPendingDraft = false;

    // Pointer drag state
    this.dragState = null;

    // Viewport transform
    this.viewScale = 1;
    this.viewOffsetX = 0;
    this.viewOffsetY = 0;

    // Cached last export for fallback buttons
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
    wrapper.innerHTML = createEditorMarkup();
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
    this._setMode('stretch', false);
    this._fitToStage();
    this._updateButtons();
    this._updateStatus(`已载入原图 ${loaded.width} × ${loaded.height}px`);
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

    // Mode switching
    for (const btn of this.els.modeBtns) {
      btn.addEventListener('click', () => this._setMode(btn.dataset.mode, true));
    }

    // Gap mode toggle
    for (const btn of this.els.gapBtns) {
      btn.addEventListener('click', () => {
        this.gapMode = btn.dataset.gapMode;
        for (const b of this.els.gapBtns) {
          b.classList.toggle('active', b.dataset.gapMode === this.gapMode);
        }
        if (this.mode === 'move_gap' && this.hasPendingDraft) {
          this._recomputeMoveDraft();
          this._render();
        }
      });
    }

    this.els.includeOriginal.addEventListener('change', (e) => {
      this.includeOriginal = Boolean(e.target.checked);
    });

    // Action buttons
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

    // Hold-to-compare button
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

    // Local image drop / file picker fallback
    this.els.filePicker.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) this._loadLocalFile(file);
    });
    this.els.stage.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    this.els.stage.addEventListener('drop', (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('image/')) {
        this._loadLocalFile(file);
      }
    });

    // Canvas pointer interactions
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
      this.destroy();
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
    const active = this._getDisplayCanvas();
    if (!active) return;
    const rect = this.els.stage.getBoundingClientRect();
    const padX = 80;
    const padY = 100;
    const availW = Math.max(100, rect.width - padX);
    const availH = Math.max(100, rect.height - padY);
    this.viewScale = Math.min(availW / active.width, availH / active.height, 1.5);
    this.viewOffsetX = (rect.width - active.width * this.viewScale) / 2;
    this.viewOffsetY = (rect.height - active.height * this.viewScale) / 2;
    this._updateZoomBadge();
    this._render();
  }

  _updateZoomBadge() {
    this.els.zoomBadge.textContent = `${Math.round(this.viewScale * 100)}%`;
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
    this.els.gapModeGroup.style.opacity = nextMode === 'move_gap' ? '1' : '0.55';

    if (nextMode === 'free_transform' && this.baseCanvas) {
      this.draftTargetRect = {
        x: 0,
        y: 0,
        w: this.baseCanvas.width,
        h: this.baseCanvas.height,
      };
    }

    this._render();
  }

  _clearDraft() {
    this.selection = null;
    this.draftTargetRect = null;
    this.draftDelta = { dx: 0, dy: 0, snappedAxis: null };
    this.draftPlan = null;
    this.draftPreviewCanvas = null;
    this.hasPendingDraft = false;
    this.dragState = null;
    if (this.els.draftBar) this.els.draftBar.classList.add('hidden');
  }

  _discardDraft() {
    this._clearDraft();
    if (this.mode === 'free_transform' && this.baseCanvas) {
      this.draftTargetRect = {
        x: 0,
        y: 0,
        w: this.baseCanvas.width,
        h: this.baseCanvas.height,
      };
    }
    this._updateStatus('已取消本次拖拽');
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
    if (this.mode === 'free_transform') {
      this.draftTargetRect = {
        x: 0,
        y: 0,
        w: this.baseCanvas.width,
        h: this.baseCanvas.height,
      };
    }
    this._updateButtons();
    this._fitToStage();
    this._showToast(`已应用第 ${this.operations.length} 步微调，可继续叠加或填入 Gemini`);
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
    if (this.mode === 'free_transform') {
      this.draftTargetRect = { x: 0, y: 0, w: this.baseCanvas.width, h: this.baseCanvas.height };
    }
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
    if (this.mode === 'free_transform') {
      this.draftTargetRect = { x: 0, y: 0, w: this.baseCanvas.width, h: this.baseCanvas.height };
    }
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
    if (this.mode === 'free_transform') {
      this.draftTargetRect = { x: 0, y: 0, w: this.baseCanvas.width, h: this.baseCanvas.height };
    }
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

  // Coordinate conversions between screen (stage CSS px) and active display image px
  _getDisplayCanvas() {
    if (this.comparing && this.originalCanvas) return this.originalCanvas;
    if (this.hasPendingDraft && this.draftPreviewCanvas) return this.draftPreviewCanvas;
    return this.baseCanvas;
  }

  _screenToBase(clientX, clientY) {
    const rect = this.els.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const dispX = (sx - this.viewOffsetX) / this.viewScale;
    const dispY = (sy - this.viewOffsetY) / this.viewScale;
    const offX = this.hasPendingDraft && this.draftPlan ? this.draftPlan.canvas.offsetX : 0;
    const offY = this.hasPendingDraft && this.draftPlan ? this.draftPlan.canvas.offsetY : 0;
    return {
      x: dispX - offX,
      y: dispY - offY,
      screenX: sx,
      screenY: sy,
    };
  }

  _baseRectToScreen(rect) {
    const offX = this.hasPendingDraft && this.draftPlan ? this.draftPlan.canvas.offsetX : 0;
    const offY = this.hasPendingDraft && this.draftPlan ? this.draftPlan.canvas.offsetY : 0;
    return {
      x: this.viewOffsetX + (rect.x + offX) * this.viewScale,
      y: this.viewOffsetY + (rect.y + offY) * this.viewScale,
      w: rect.w * this.viewScale,
      h: rect.h * this.viewScale,
    };
  }

  _displayRectToScreen(rect) {
    return {
      x: this.viewOffsetX + rect.x * this.viewScale,
      y: this.viewOffsetY + rect.y * this.viewScale,
      w: rect.w * this.viewScale,
      h: rect.h * this.viewScale,
    };
  }

  _getControlHandles(screenRect, includeCorners = true) {
    const { x, y, w, h } = screenRect;
    const mx = x + w / 2;
    const my = y + h / 2;
    const handles = [
      { id: 'w', x, y: my, cursor: 'ew-resize' },
      { id: 'e', x: x + w, y: my, cursor: 'ew-resize' },
      { id: 'n', x: mx, y, cursor: 'ns-resize' },
      { id: 's', x: mx, y: y + h, cursor: 'ns-resize' },
    ];
    if (includeCorners) {
      handles.push(
        { id: 'nw', x, y, cursor: 'nwse-resize' },
        { id: 'ne', x: x + w, y, cursor: 'nesw-resize' },
        { id: 'sw', x, y: y + h, cursor: 'nesw-resize' },
        { id: 'se', x: x + w, y: y + h, cursor: 'nwse-resize' }
      );
    }
    return handles;
  }

  _hitTestHandles(screenX, screenY, screenRect, includeCorners = true) {
    const handles = this._getControlHandles(screenRect, includeCorners);
    const hitR = HANDLE_RADIUS + 6;
    for (const h of handles) {
      if (Math.hypot(screenX - h.x, screenY - h.y) <= hitR) {
        return h;
      }
    }
    return null;
  }

  _pointInRect(px, py, r) {
    return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
  }

  _getActiveBoxScreenRect() {
    if (this.mode === 'free_transform' && this.baseCanvas) {
      if (this.hasPendingDraft && this.draftPlan) {
        return this._displayRectToScreen(this.draftPlan.drawRect);
      }
      return this._displayRectToScreen({
        x: 0,
        y: 0,
        w: this.baseCanvas.width,
        h: this.baseCanvas.height,
      });
    }

    if (this.mode === 'stretch') {
      const rect = this.hasPendingDraft && this.draftTargetRect ? this.draftTargetRect : this.selection;
      return rect ? this._baseRectToScreen(rect) : null;
    }

    if (this.mode === 'move_gap' && this.selection) {
      const moved = {
        x: this.selection.x + this.draftDelta.dx,
        y: this.selection.y + this.draftDelta.dy,
        w: this.selection.w,
        h: this.selection.h,
      };
      return this._baseRectToScreen(moved);
    }

    return null;
  }

  _onPointerDown(e) {
    if (!this.baseCanvas || this.comparing) return;
    if (e.button !== 0) return;
    this.els.canvas.setPointerCapture(e.pointerId);

    const pt = this._screenToBase(e.clientX, e.clientY);

    if (this.mode === 'free_transform') {
      const boxScreen = this._getActiveBoxScreenRect();
      const hit = boxScreen ? this._hitTestHandles(pt.screenX, pt.screenY, boxScreen, true) : null;
      if (hit) {
        const startRect = this.draftTargetRect
          ? { ...this.draftTargetRect }
          : { x: 0, y: 0, w: this.baseCanvas.width, h: this.baseCanvas.height };
        this.dragState = {
          kind: 'free_handle',
          handle: hit.id,
          startScreenX: pt.screenX,
          startScreenY: pt.screenY,
          startRect,
        };
      }
      return;
    }

    if (this.mode === 'stretch') {
      const boxScreen = this._getActiveBoxScreenRect();
      if (boxScreen) {
        const hit = this._hitTestHandles(pt.screenX, pt.screenY, boxScreen, false);
        if (hit) {
          const baseTarget = this.draftTargetRect
            ? { ...this.draftTargetRect }
            : { ...this.selection };
          this.dragState = {
            kind: 'stretch_handle',
            handle: hit.id,
            startX: pt.x,
            startY: pt.y,
            startRect: baseTarget,
          };
          return;
        }
        if (!this.hasPendingDraft && this._pointInRect(pt.screenX, pt.screenY, boxScreen)) {
          this.dragState = {
            kind: 'move_selection_frame',
            startX: pt.x,
            startY: pt.y,
            startSelection: { ...this.selection },
          };
          return;
        }
      }

      // Start fresh selection (auto-commit existing draft if user starts a new box)
      if (this.hasPendingDraft) this._commitDraft();
      const clampedStart = {
        x: clamp(pt.x, 0, this.baseCanvas.width),
        y: clamp(pt.y, 0, this.baseCanvas.height),
      };
      this.selection = { x: clampedStart.x, y: clampedStart.y, w: 0, h: 0 };
      this.draftTargetRect = null;
      this.dragState = { kind: 'draw_selection', startX: clampedStart.x, startY: clampedStart.y };
      this._render();
      return;
    }

    if (this.mode === 'move_gap') {
      const boxScreen = this._getActiveBoxScreenRect();
      if (boxScreen) {
        if (!this.hasPendingDraft) {
          const hit = this._hitTestHandles(pt.screenX, pt.screenY, boxScreen, true);
          if (hit) {
            this.dragState = {
              kind: 'resize_selection_frame',
              handle: hit.id,
              startX: pt.x,
              startY: pt.y,
              startSelection: { ...this.selection },
            };
            return;
          }
        }
        if (this._pointInRect(pt.screenX, pt.screenY, boxScreen)) {
          this.dragState = {
            kind: 'move_gap_drag',
            startX: pt.x,
            startY: pt.y,
            startDelta: { ...this.draftDelta },
          };
          return;
        }
      }

      // Start fresh selection
      if (this.hasPendingDraft) this._commitDraft();
      const clampedStart = {
        x: clamp(pt.x, 0, this.baseCanvas.width),
        y: clamp(pt.y, 0, this.baseCanvas.height),
      };
      this.selection = { x: clampedStart.x, y: clampedStart.y, w: 0, h: 0 };
      this.draftDelta = { dx: 0, dy: 0, snappedAxis: null };
      this.dragState = { kind: 'draw_selection', startX: clampedStart.x, startY: clampedStart.y };
      this._render();
    }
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

    if (this.dragState.kind === 'move_selection_frame') {
      const dx = pt.x - this.dragState.startX;
      const dy = pt.y - this.dragState.startY;
      const s = this.dragState.startSelection;
      this.selection = {
        x: clamp(Math.round(s.x + dx), 0, this.baseCanvas.width - s.w),
        y: clamp(Math.round(s.y + dy), 0, this.baseCanvas.height - s.h),
        w: s.w,
        h: s.h,
      };
      this._render();
      return;
    }

    if (this.dragState.kind === 'resize_selection_frame') {
      const r = this._applyRectHandleDrag(
        this.dragState.startSelection,
        this.dragState.handle,
        pt.x - this.dragState.startX,
        pt.y - this.dragState.startY,
        false
      );
      const clamped = clampRectToBounds(r, this.baseCanvas.width, this.baseCanvas.height);
      if (clamped.w >= MIN_SELECTION_SIZE && clamped.h >= MIN_SELECTION_SIZE) {
        this.selection = clamped;
      }
      this._render();
      return;
    }

    if (this.dragState.kind === 'stretch_handle') {
      const dx = pt.x - this.dragState.startX;
      const dy = pt.y - this.dragState.startY;
      this.draftTargetRect = this._applyRectHandleDrag(
        this.dragState.startRect,
        this.dragState.handle,
        dx,
        dy,
        false
      );
      this._recomputeStretchDraft();
      this._render();
      return;
    }

    if (this.dragState.kind === 'move_gap_drag') {
      const rawDx = this.dragState.startDelta.dx + (pt.x - this.dragState.startX);
      const rawDy = this.dragState.startDelta.dy + (pt.y - this.dragState.startY);
      this.draftDelta = snapDelta(rawDx, rawDy, { lockAxis: e.shiftKey, snapThreshold: 8 });
      this._recomputeMoveDraft();
      this._render();
      return;
    }

    if (this.dragState.kind === 'free_handle') {
      const dxImg = (pt.screenX - this.dragState.startScreenX) / this.viewScale;
      const dyImg = (pt.screenY - this.dragState.startScreenY) / this.viewScale;
      this.draftTargetRect = this._applyRectHandleDrag(
        this.dragState.startRect,
        this.dragState.handle,
        dxImg,
        dyImg,
        e.shiftKey
      );
      this._recomputeFreeTransformDraft();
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

    if (kind === 'draw_selection') {
      if (
        !this.selection ||
        this.selection.w < MIN_SELECTION_SIZE ||
        this.selection.h < MIN_SELECTION_SIZE
      ) {
        this.selection = null;
        this._updateStatus('选区过小已忽略，请重新拖动框选');
      } else {
        this.selection = clampRectToBounds(
          this.selection,
          this.baseCanvas.width,
          this.baseCanvas.height
        );
        this._updateStatus(
          this.mode === 'stretch'
            ? '选区已建立 · 请拖动四边蓝色手柄拉长或压缩'
            : '选区已建立 · 请按住选区内部往外拖动移位'
        );
      }
      this._render();
    }

    this._updateButtons();
  }

  _applyRectHandleDrag(startRect, handle, dx, dy, lockAspect) {
    let { x, y, w, h } = startRect;
    const aspect = startRect.w / Math.max(1, startRect.h);

    if (handle.includes('e')) w = Math.max(MIN_SELECTION_SIZE, startRect.w + dx);
    if (handle.includes('s')) h = Math.max(MIN_SELECTION_SIZE, startRect.h + dy);
    if (handle.includes('w')) {
      const newW = Math.max(MIN_SELECTION_SIZE, startRect.w - dx);
      x = startRect.x + (startRect.w - newW);
      w = newW;
    }
    if (handle.includes('n')) {
      const newH = Math.max(MIN_SELECTION_SIZE, startRect.h - dy);
      y = startRect.y + (startRect.h - newH);
      h = newH;
    }

    if (lockAspect && handle.length === 2) {
      const scaleW = w / startRect.w;
      const scaleH = h / startRect.h;
      const scale = Math.abs(scaleW - 1) >= Math.abs(scaleH - 1) ? scaleW : scaleH;
      const nextW = Math.max(MIN_SELECTION_SIZE, startRect.w * scale);
      const nextH = Math.max(MIN_SELECTION_SIZE, nextW / aspect);
      if (handle.includes('w')) x = startRect.x + (startRect.w - nextW);
      if (handle.includes('n')) y = startRect.y + (startRect.h - nextH);
      w = nextW;
      h = nextH;
    }

    return { x, y, w, h };
  }

  _recomputeStretchDraft() {
    if (!this.selection || !this.draftTargetRect) return;
    const plan = computeStretchPlan(
      this.baseCanvas.width,
      this.baseCanvas.height,
      this.selection,
      this.draftTargetRect
    );
    this.draftPlan = plan;
    this.draftPreviewCanvas = renderStretchToCanvas(this.baseCanvas, this.bgColor, plan);
    this.hasPendingDraft = true;
    this.els.draftBar.classList.remove('hidden');

    const { deltaXPercent, deltaYPercent } = plan.record;
    const parts = [];
    if (deltaXPercent !== 0) parts.push(`宽度 ${deltaXPercent > 0 ? '+' : ''}${deltaXPercent}%`);
    if (deltaYPercent !== 0) parts.push(`高度 ${deltaYPercent > 0 ? '+' : ''}${deltaYPercent}%`);
    this._updateStatus(
      parts.length ? `局部拉伸 · <strong>${parts.join(' · ')}</strong>` : '局部拉伸 · 0%'
    );
    this._updateButtons();
  }

  _recomputeMoveDraft() {
    if (!this.selection) return;
    if (Math.abs(this.draftDelta.dx) < 2 && Math.abs(this.draftDelta.dy) < 2) {
      this.hasPendingDraft = false;
      this.draftPreviewCanvas = null;
      this.draftPlan = null;
      this.els.draftBar.classList.add('hidden');
      this._updateStatus('平移补空 · 0px');
      return;
    }

    const plan = computeMoveGapPlan(
      this.baseCanvas.width,
      this.baseCanvas.height,
      this.selection,
      this.draftDelta.dx,
      this.draftDelta.dy,
      { rgba: this.baseRgba, bgColor: this.bgColor, gapMode: this.gapMode }
    );
    this.draftPlan = plan;
    this.draftPreviewCanvas = renderMoveGapToCanvas(this.baseCanvas, this.bgColor, plan);
    this.hasPendingDraft = true;
    this.els.draftBar.classList.remove('hidden');

    const { direction, shiftPercent, deltaX, deltaY } = plan.record;
    const dist = Math.round(Math.hypot(deltaX, deltaY));
    this._updateStatus(
      `平移补空 · <strong>${direction} ${dist}px (${shiftPercent}%)</strong>`
    );
    this._updateButtons();
  }

  _recomputeFreeTransformDraft() {
    if (!this.draftTargetRect) return;
    const plan = computeFreeTransformPlan(
      this.baseCanvas.width,
      this.baseCanvas.height,
      this.draftTargetRect
    );
    this.draftPlan = plan;
    this.draftPreviewCanvas = renderFreeTransformToCanvas(this.baseCanvas, this.bgColor, plan);
    this.hasPendingDraft = true;
    this.els.draftBar.classList.remove('hidden');

    const { widthPercentChange, heightPercentChange } = plan.record;
    this._updateStatus(
      `自由变换 · <strong>宽 ${widthPercentChange >= 0 ? '+' : ''}${widthPercentChange}% · 高 ${
        heightPercentChange >= 0 ? '+' : ''
      }${heightPercentChange}%</strong>`
    );
    this._updateButtons();
  }

  _updateHoverCursor(screenX, screenY) {
    const box = this._getActiveBoxScreenRect();
    if (!box) {
      this.els.canvas.style.cursor = 'crosshair';
      return;
    }

    if (this.mode === 'free_transform') {
      const hit = this._hitTestHandles(screenX, screenY, box, true);
      this.els.canvas.style.cursor = hit ? hit.cursor : 'default';
      return;
    }

    if (this.mode === 'stretch') {
      const hit = this._hitTestHandles(screenX, screenY, box, false);
      if (hit) {
        this.els.canvas.style.cursor = hit.cursor;
      } else if (!this.hasPendingDraft && this._pointInRect(screenX, screenY, box)) {
        this.els.canvas.style.cursor = 'move';
      } else {
        this.els.canvas.style.cursor = 'crosshair';
      }
      return;
    }

    if (this.mode === 'move_gap') {
      if (!this.hasPendingDraft) {
        const hit = this._hitTestHandles(screenX, screenY, box, true);
        if (hit) {
          this.els.canvas.style.cursor = hit.cursor;
          return;
        }
      }
      this.els.canvas.style.cursor = this._pointInRect(screenX, screenY, box)
        ? 'grab'
        : 'crosshair';
    }
  }

  _render() {
    if (!this.ctx || !this.els.canvas) return;
    const rect = this.els.stage.getBoundingClientRect();
    const ctx = this.ctx;
    ctx.clearRect(0, 0, rect.width, rect.height);

    const imgCanvas = this._getDisplayCanvas();
    if (!imgCanvas) return;

    const drawW = imgCanvas.width * this.viewScale;
    const drawH = imgCanvas.height * this.viewScale;

    // Subtle elevation frame around artwork
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 24;
    ctx.fillStyle = this.bgColor.css;
    ctx.fillRect(this.viewOffsetX, this.viewOffsetY, drawW, drawH);
    ctx.restore();

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(imgCanvas, this.viewOffsetX, this.viewOffsetY, drawW, drawH);

    // Subtle canvas outline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    ctx.strokeRect(this.viewOffsetX + 0.5, this.viewOffsetY + 0.5, drawW - 1, drawH - 1);

    if (this.comparing) {
      ctx.save();
      ctx.fillStyle = 'rgba(255, 46, 178, 0.9)';
      ctx.fillRect(this.viewOffsetX + 12, this.viewOffsetY + 12, 74, 24);
      ctx.fillStyle = '#fff';
      ctx.font = '600 12px sans-serif';
      ctx.fillText('原图对比', this.viewOffsetX + 24, this.viewOffsetY + 28);
      ctx.restore();
      return;
    }

    // Draw snap axis guide line during move_gap
    if (this.mode === 'move_gap' && this.selection && this.draftDelta.snappedAxis) {
      const box = this._getActiveBoxScreenRect();
      if (box) {
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        if (this.draftDelta.snappedAxis === 'x') {
          const cy = box.y + box.h / 2;
          ctx.moveTo(this.viewOffsetX, cy);
          ctx.lineTo(this.viewOffsetX + drawW, cy);
        } else {
          const cx = box.x + box.w / 2;
          ctx.moveTo(cx, this.viewOffsetY);
          ctx.lineTo(cx, this.viewOffsetY + drawH);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // Draw interactive box & handles
    const box = this._getActiveBoxScreenRect();
    if (box && box.w > 1 && box.h > 1) {
      ctx.save();
      const borderColor = this.mode === 'move_gap' ? '#ff4dc4' : '#4f8cff';
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 1.75;
      ctx.setLineDash(this.mode === 'free_transform' ? [] : [6, 4]);
      ctx.strokeRect(box.x, box.y, box.w, box.h);
      ctx.setLineDash([]);

      const showCorners =
        this.mode === 'free_transform' || (this.mode === 'move_gap' && !this.hasPendingDraft);
      const handles = this._getControlHandles(box, showCorners);
      for (const h of handles) {
        ctx.beginPath();
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 2;
        ctx.arc(h.x, h.y, HANDLE_RADIUS - 1, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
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
      this._showToast('请先拖拽调整比例，再填入 Gemini 输入框');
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
          result?.reason || '未能自动写入 Gemini 输入框，请用右侧一键兜底操作：';
        this.els.fallbackBar.classList.remove('hidden');
      }
    } catch (err) {
      this.els.fallbackMsg.textContent = `自动填入失败（${err?.message || '页面结构变更'}），请使用一键兜底：`;
      this.els.fallbackBar.classList.remove('hidden');
    } finally {
      if (this.els.submitBtn) {
        this.els.submitBtn.disabled = false;
        this.els.submitBtn.textContent = '填入 Gemini 输入框';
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
      this._showToast('已复制当前引导图，可直接到 Gemini 输入框按 Ctrl+V');
    } catch {
      this._showToast('浏览器限制剪贴板写入，请改用“下载图片”');
    }
  }

  async _copyPromptToClipboard() {
    const payload = this.lastExport || (await this._prepareExportPayload());
    if (!payload) {
      this._showToast('请先进行一次比例调整');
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
