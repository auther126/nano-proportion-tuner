(() => {
  if (window.__NPT_CONTENT_INITIALIZED__) return;
  window.__NPT_CONTENT_INITIALIZED__ = true;

  let activeModal = null;
  let hoveredImg = null;
  let hideTimer = null;
  let cachedModules = null;

  // Dedicated Shadow DOM host for hover pill & page toast (zero Gemini DOM mutation)
  const hoverHost = document.createElement('div');
  hoverHost.setAttribute('data-npt-hover-host', 'true');
  const hoverShadow = hoverHost.attachShadow({ mode: 'open' });

  hoverShadow.innerHTML = `
    <style>
      :host { all: initial; }
      .npt-pill {
        position: fixed;
        z-index: 2147483630;
        display: none;
        align-items: center;
        gap: 6px;
        padding: 7px 12px;
        border: 1px solid rgba(255, 255, 255, 0.22);
        border-radius: 999px;
        background: rgba(18, 22, 30, 0.88);
        color: #f3f6fc;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.38);
        backdrop-filter: blur(8px);
        transition: transform 0.14s ease, background 0.14s ease;
      }
      .npt-pill:hover {
        background: #2f6ef7;
        border-color: #6ea2ff;
        transform: translateY(-1px);
      }
      .npt-pill.visible {
        display: inline-flex;
      }
      .npt-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #ff38c4;
        box-shadow: 0 0 8px #ff38c4;
      }
      .npt-page-toast {
        position: fixed;
        right: 22px;
        bottom: 24px;
        z-index: 2147483635;
        background: rgba(18, 22, 30, 0.94);
        border: 1px solid #35415a;
        color: #eef4ff;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        font-size: 13px;
        padding: 10px 16px;
        border-radius: 10px;
        box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.2s ease;
      }
      .npt-page-toast.show {
        opacity: 1;
      }
    </style>
    <button class="npt-pill" type="button" title="打开 Nano 比例微调">
      <span class="npt-dot"></span>
      <span>调比例</span>
    </button>
    <div class="npt-page-toast" role="status"></div>
  `;

  const pillBtn = hoverShadow.querySelector('.npt-pill');
  const pageToast = hoverShadow.querySelector('.npt-page-toast');
  let toastTimer = null;

  function mountHoverHost() {
    if (!hoverHost.parentNode && document.body) {
      document.body.appendChild(hoverHost);
    }
  }

  function showPageToast(msg) {
    mountHoverHost();
    pageToast.textContent = msg;
    pageToast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      pageToast.classList.remove('show');
    }, 3200);
  }

  async function loadModules() {
    if (cachedModules) return cachedModules;
    const [bridgeMod, modalMod, cssResp] = await Promise.all([
      import(chrome.runtime.getURL('src/content/gemini-bridge.js')),
      import(chrome.runtime.getURL('src/ui/editor-modal.js')),
      fetch(chrome.runtime.getURL('src/ui/editor.css')),
    ]);
    const cssText = await cssResp.text();
    cachedModules = {
      bridge: bridgeMod,
      ProportionEditorModal: modalMod.ProportionEditorModal,
      cssText,
    };
    return cachedModules;
  }

  function positionPill(img) {
    if (!img || !img.isConnected) {
      hidePill();
      return;
    }
    const r = img.getBoundingClientRect();
    if (r.width < 160 || r.height < 160 || r.bottom < 0 || r.top > window.innerHeight) {
      hidePill();
      return;
    }
    mountHoverHost();
    const top = Math.max(8, r.top + 10);
    const left = Math.min(window.innerWidth - 96, Math.max(8, r.right - 88));
    pillBtn.style.top = `${top}px`;
    pillBtn.style.left = `${left}px`;
    pillBtn.classList.add('visible');
  }

  function hidePill() {
    pillBtn.classList.remove('visible');
    hoveredImg = null;
  }

  function scheduleHidePill() {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      hidePill();
    }, 220);
  }

  function cancelHidePill() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function isLikelyEditableImgQuick(target) {
    if (!(target instanceof HTMLImageElement)) return false;
    if (!target.src) return false;
    if (target.closest('[data-npt-root], [data-npt-hover-host], header, nav')) return false;
    const r = target.getBoundingClientRect();
    return r.width >= 160 && r.height >= 160;
  }

  document.addEventListener(
    'mouseover',
    (e) => {
      if (activeModal) return;
      const target = e.target;
      if (isLikelyEditableImgQuick(target)) {
        cancelHidePill();
        hoveredImg = target;
        positionPill(target);
      } else if (hoveredImg && target !== hoverHost && !hoverHost.contains(target)) {
        scheduleHidePill();
      }
    },
    true
  );

  pillBtn.addEventListener('mouseenter', cancelHidePill);
  pillBtn.addEventListener('mouseleave', scheduleHidePill);

  window.addEventListener(
    'scroll',
    () => {
      if (hoveredImg && pillBtn.classList.contains('visible')) {
        positionPill(hoveredImg);
      }
    },
    true
  );

  async function resolveImageDataUrl(srcUrl) {
    if (!srcUrl) throw new Error('无效图片地址');
    if (srcUrl.startsWith('data:')) return srcUrl;

    if (srcUrl.startsWith('blob:')) {
      const resp = await fetch(srcUrl);
      const blob = await resp.blob();
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('读取本地 Blob 图片失败'));
        reader.readAsDataURL(blob);
      });
    }

    const res = await chrome.runtime.sendMessage({
      type: 'NPT_FETCH_IMAGE',
      url: srcUrl,
    });
    if (res?.ok && res.dataUrl) {
      return res.dataUrl;
    }
    throw new Error(res?.error || '无法跨域抓取原图');
  }

  async function openEditorWithUrl(srcUrl) {
    hidePill();
    if (activeModal) {
      activeModal.destroy();
      activeModal = null;
    }

    const { bridge, ProportionEditorModal, cssText } = await loadModules();

    const modal = new ProportionEditorModal({
      cssText,
      onSubmit: async (payload) => {
        const res = await bridge.injectIntoGeminiComposer(payload);
        if (res.ok) {
          showPageToast('已填入 Gemini 输入框，检查后按回车发送');
        }
        return res;
      },
      onClose: () => {
        activeModal = null;
      },
    });

    activeModal = modal;
    modal.mount();

    try {
      const dataUrl = await resolveImageDataUrl(srcUrl);
      await modal.loadFromSrc(dataUrl);
    } catch (err) {
      modal.showLoadError(
        `抓取原图失败（${err?.message || '受限图片'}），可直接拖入本地图片继续编辑`
      );
    }
  }

  pillBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const src = hoveredImg?.currentSrc || hoveredImg?.src;
    if (src) {
      openEditorWithUrl(src);
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'NPT_OPEN_EDITOR_FOR_URL' && msg.srcUrl) {
      openEditorWithUrl(msg.srcUrl);
    }
  });
})();
