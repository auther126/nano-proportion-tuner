export const SITE_PROFILES = {
  gemini: {
    id: 'gemini',
    displayName: 'Gemini',
    composerSelectors: [
      'rich-textarea .ql-editor[contenteditable="true"]',
      '.ql-editor[contenteditable="true"]',
      'rich-textarea [contenteditable="true"]',
      '[role="textbox"][contenteditable="true"]',
      '[contenteditable="true"][aria-label*="Gemini"]',
      '[contenteditable="true"][data-placeholder]',
      'textarea[data-npt-mock-composer]',
    ],
    containerSelectors: [
      'input-area-v2',
      '.input-area-container',
      '.input-area',
      'form',
      '[data-npt-composer-box]',
    ],
    attachmentSelectors: [
      'uploader-file-preview',
      'file-preview',
      '[data-test-id*="file"]',
      '[data-npt-attachment]',
      '.file-preview-card',
      '.image-preview',
      'img',
    ],
    injectionOrder: ['paste', 'drop', 'fileInput'],
  },
  chatgpt: {
    id: 'chatgpt',
    displayName: 'ChatGPT',
    composerSelectors: [
      '#prompt-textarea[contenteditable="true"]',
      'div.ProseMirror[contenteditable="true"]',
      'textarea#prompt-textarea',
      '[data-testid="composer-text-input"]',
      'form [contenteditable="true"]',
      '[role="textbox"][contenteditable="true"]',
    ],
    containerSelectors: [
      'form[data-type="unified-composer"]',
      '[data-testid="composer-background"]',
      '[data-npt-composer-box]',
      'form',
    ],
    attachmentSelectors: [
      '[data-npt-attachment]',
      '[data-testid*="attachment"]',
      '[data-testid*="file-thumbnail"]',
      '[data-testid*="remove"]',
      'button[aria-label*="Remove"]',
      'button[aria-label*="移除"]',
      'button[aria-label*="删除"]',
      '[style*="background-image"][style*="blob:"]',
      '[style*="background-image"][style*="data:"]',
      'img[alt*="Uploaded"]',
      'img[alt*="已上传"]',
      'img[src^="blob:"]',
      'img[src^="data:"]',
      'img',
    ],
    injectionOrder: ['paste', 'fileInput', 'drop'],
  },
};

export function detectSiteProfile(hostname = '', preferredId = '') {
  if (preferredId && SITE_PROFILES[preferredId]) {
    return SITE_PROFILES[preferredId];
  }
  const host = String(hostname || '').toLowerCase();
  if (host.includes('chatgpt.com') || host.includes('chat.openai.com')) {
    return SITE_PROFILES.chatgpt;
  }
  return SITE_PROFILES.gemini;
}

export function getActiveSiteProfile(root = typeof document !== 'undefined' ? document : null) {
  const override = root?.documentElement?.dataset?.nptSite || '';
  const host = typeof location !== 'undefined' ? location.hostname : '';
  return detectSiteProfile(host, override);
}

export function isEditableProductImage(img) {
  if (!(img instanceof HTMLImageElement)) return false;
  if (!img.src) return false;
  if (img.closest('[data-npt-root], [data-npt-hover-host]')) return false;
  if (img.closest('header, nav, aside, [role="navigation"]')) return false;

  const rect = img.getBoundingClientRect();
  if (rect.width < 160 || rect.height < 160) return false;

  if (img.complete && (img.naturalWidth < 120 || img.naturalHeight < 120)) {
    return false;
  }

  // Exclude small circular user avatars
  const style = window.getComputedStyle(img);
  if (style.borderRadius === '50%' && rect.width < 200) return false;

  return true;
}

export function findSiteComposer(root = document, profile = getActiveSiteProfile(root)) {
  const orderedSelectors = [
    ...profile.composerSelectors,
    // Fallback cross-site selectors in case a sandbox or DOM variant uses another pattern
    ...(profile.id === 'chatgpt'
      ? SITE_PROFILES.gemini.composerSelectors
      : SITE_PROFILES.chatgpt.composerSelectors),
  ];

  for (const sel of orderedSelectors) {
    const candidates = Array.from(root.querySelectorAll(sel));
    const visible = candidates.find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 40 && r.height > 16;
    });
    if (visible) return visible;
  }
  return null;
}

export function findGeminiComposer(root = document) {
  return findSiteComposer(root, getActiveSiteProfile(root));
}

function getComposerContainer(composer, profile) {
  if (!composer) return document.body;
  const joined = profile.containerSelectors.join(', ');
  return (
    composer.closest(joined) ||
    composer.parentElement?.parentElement?.parentElement ||
    document.body
  );
}

export function countComposerAttachments(composer, profile = getActiveSiteProfile(document)) {
  const container = getComposerContainer(composer, profile);
  const matched = new Set();
  for (const sel of profile.attachmentSelectors) {
    let nodes = [];
    try {
      nodes = container.querySelectorAll(sel);
    } catch {
      continue;
    }
    for (const el of nodes) {
      if (el.closest('[data-npt-root], [data-npt-hover-host]')) continue;
      if (el.tagName === 'IMG') {
        const r = el.getBoundingClientRect();
        if (r.width < 28 && r.height < 28) continue;
      }
      matched.add(el);
    }
  }
  return matched.size;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForAttachmentIncrease(composer, profile, beforeCount, timeoutMs = 900) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (countComposerAttachments(composer, profile) > beforeCount) {
      return true;
    }
    await sleep(80);
  }
  return countComposerAttachments(composer, profile) > beforeCount;
}

function buildDataTransfer(files) {
  const dt = new DataTransfer();
  for (const f of files) {
    dt.items.add(f);
  }
  return dt;
}

function tryPasteFiles(composer, files) {
  try {
    composer.focus();
    const dt = buildDataTransfer(files);
    const event = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    composer.dispatchEvent(event);
    return true;
  } catch {
    return false;
  }
}

function tryDropFiles(container, composer, files) {
  try {
    const dt = buildDataTransfer(files);
    const target = composer || container;
    for (const type of ['dragenter', 'dragover', 'drop']) {
      const ev = new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      });
      target.dispatchEvent(ev);
    }
    return true;
  } catch {
    return false;
  }
}

function pickBestFileInput(container) {
  const localInputs = Array.from(container.querySelectorAll('input[type="file"]'));
  const allInputs = localInputs.length
    ? localInputs
    : Array.from(document.querySelectorAll('input[type="file"]'));
  if (!allInputs.length) return null;

  const score = (input) => {
    const accept = (input.getAttribute('accept') || '').toLowerCase();
    if (accept && accept.includes('audio') && !accept.includes('image')) return -10;
    let s = 0;
    if (input.multiple) s += 3;
    if (!accept || accept.includes('image') || accept.includes('*/*')) s += 4;
    return s;
  };

  return allInputs.slice().sort((a, b) => score(b) - score(a))[0];
}

function tryFileInput(container, files) {
  try {
    const input = pickBestFileInput(container);
    if (!input) return false;
    const dt = buildDataTransfer(files);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  } catch {
    return false;
  }
}

function setNativeTextareaValue(el, value) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
}

export function writePromptToComposer(composer, prompt) {
  if (!composer || !prompt) return false;
  try {
    composer.focus();

    if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
      const existing = composer.value.trim();
      const nextValue = existing ? `${existing}\n${prompt}` : prompt;
      setNativeTextareaValue(composer, nextValue);
      composer.dispatchEvent(new Event('input', { bubbles: true }));
      composer.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    // Move caret to end of contenteditable (Quill on Gemini / ProseMirror on ChatGPT)
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(composer);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);

    const existingText = (composer.textContent || '').trim();
    const textToInsert = existingText ? `\n${prompt}` : prompt;

    const inserted =
      typeof document.execCommand === 'function' &&
      document.execCommand('insertText', false, textToInsert);

    if (!inserted || !(composer.textContent || '').includes(prompt.slice(0, 12))) {
      // ProseMirror prefers <p> paragraphs inside #prompt-textarea
      if (composer.classList.contains('ProseMirror') || composer.id === 'prompt-textarea') {
        const lines = (existingText ? `${existingText}\n${prompt}` : prompt).split('\n');
        composer.innerHTML = '';
        for (const line of lines) {
          const p = document.createElement('p');
          p.textContent = line;
          composer.appendChild(p);
        }
      } else {
        composer.textContent = existingText ? `${existingText}\n${prompt}` : prompt;
      }
      composer.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          inputType: 'insertText',
          data: textToInsert,
        })
      );
    }

    return true;
  } catch {
    return false;
  }
}

export async function injectIntoSiteComposer({
  originalBlob,
  guideBlob,
  prompt,
  includeOriginal = true,
  profile = getActiveSiteProfile(document),
}) {
  const siteName = profile.displayName;
  const composer = findSiteComposer(document, profile);
  if (!composer) {
    return {
      ok: false,
      imagesInjected: false,
      textInjected: false,
      siteName,
      reason: `未在当前页面找到 ${siteName} 输入框，请使用下方一键兜底操作：`,
    };
  }

  const files = includeOriginal
    ? [
        new File([originalBlob], '01-original.png', { type: 'image/png' }),
        new File([guideBlob], '02-proportion-guide.png', { type: 'image/png' }),
      ]
    : [new File([guideBlob], '01-proportion-guide.png', { type: 'image/png' })];

  const container = getComposerContainer(composer, profile);
  const beforeCount = countComposerAttachments(composer, profile);
  let imagesInjected = false;

  for (const method of profile.injectionOrder) {
    if (method === 'paste') {
      tryPasteFiles(composer, files);
    } else if (method === 'fileInput') {
      tryFileInput(container, files);
    } else if (method === 'drop') {
      tryDropFiles(container, composer, files);
    }
    if (await waitForAttachmentIncrease(composer, profile, beforeCount)) {
      imagesInjected = true;
      break;
    }
  }

  const textInjected = writePromptToComposer(composer, prompt);

  if (imagesInjected && textInjected) {
    return { ok: true, imagesInjected: true, textInjected: true, siteName };
  }

  if (!imagesInjected && textInjected) {
    return {
      ok: false,
      imagesInjected: false,
      textInjected: true,
      siteName,
      reason: `提示词已填入 ${siteName} 输入框，但未能确认图片自动挂载，请点右侧“复制引导图”后 Ctrl+V 粘贴：`,
    };
  }

  return {
    ok: false,
    imagesInjected,
    textInjected,
    siteName,
    reason: `未能自动写入 ${siteName} 输入框，请使用右侧一键复制或下载兜底：`,
  };
}

// Backwards-compatible export alias
export async function injectIntoGeminiComposer(options) {
  return injectIntoSiteComposer(options);
}
