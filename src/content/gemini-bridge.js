export function isEditableProductImage(img) {
  if (!(img instanceof HTMLImageElement)) return false;
  if (!img.src) return false;
  if (img.closest('[data-npt-root], [data-npt-hover-host]')) return false;
  if (img.closest('header, nav, [role="navigation"]')) return false;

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

export function findGeminiComposer(root = document) {
  const selectors = [
    'rich-textarea .ql-editor[contenteditable="true"]',
    '.ql-editor[contenteditable="true"]',
    'rich-textarea [contenteditable="true"]',
    '[role="textbox"][contenteditable="true"]',
    '[contenteditable="true"][aria-label*="Gemini"]',
    '[contenteditable="true"][data-placeholder]',
    'textarea[data-npt-mock-composer]',
  ];

  for (const sel of selectors) {
    const candidates = Array.from(root.querySelectorAll(sel));
    const visible = candidates.find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 40 && r.height > 16;
    });
    if (visible) return visible;
  }
  return null;
}

function getComposerContainer(composer) {
  if (!composer) return document.body;
  return (
    composer.closest(
      'input-area-v2, .input-area-container, .input-area, form, [data-npt-composer-box]'
    ) ||
    composer.parentElement?.parentElement?.parentElement ||
    document.body
  );
}

export function countComposerAttachments(composer) {
  const container = getComposerContainer(composer);
  const selectors = [
    'uploader-file-preview',
    'file-preview',
    '[data-test-id*="file"]',
    '[data-npt-attachment]',
    '.file-preview-card',
    '.image-preview',
    'img',
  ];
  const matched = new Set();
  for (const sel of selectors) {
    for (const el of container.querySelectorAll(sel)) {
      if (el.closest('[data-npt-root], [data-npt-hover-host]')) continue;
      // Ignore tiny icons inside buttons
      const r = el.getBoundingClientRect();
      if (el.tagName === 'IMG' && r.width < 28 && r.height < 28) continue;
      matched.add(el);
    }
  }
  return matched.size;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function tryFileInput(container, files) {
  try {
    const input =
      container.querySelector('input[type="file"]') ||
      document.querySelector('input[type="file"]');
    if (!input) return false;
    const dt = buildDataTransfer(files);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  } catch {
    return false;
  }
}

export function writePromptToComposer(composer, prompt) {
  if (!composer || !prompt) return false;
  try {
    composer.focus();

    if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
      const existing = composer.value.trim();
      composer.value = existing ? `${existing}\n${prompt}` : prompt;
      composer.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }

    // Move caret to end of contenteditable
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
      composer.textContent = existingText ? `${existingText}\n${prompt}` : prompt;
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

export async function injectIntoGeminiComposer({
  originalBlob,
  guideBlob,
  prompt,
  includeOriginal = true,
}) {
  const composer = findGeminiComposer(document);
  if (!composer) {
    return {
      ok: false,
      imagesInjected: false,
      textInjected: false,
      reason: '未在当前页面找到 Gemini 输入框，请使用下方一键兜底操作：',
    };
  }

  const files = includeOriginal
    ? [
        new File([originalBlob], '01-original.png', { type: 'image/png' }),
        new File([guideBlob], '02-proportion-guide.png', { type: 'image/png' }),
      ]
    : [new File([guideBlob], '01-proportion-guide.png', { type: 'image/png' })];

  const container = getComposerContainer(composer);
  const beforeCount = countComposerAttachments(composer);
  let imagesInjected = false;

  // Level 1: Paste event (native Gemini multi-image upload path)
  tryPasteFiles(composer, files);
  await sleep(420);
  if (countComposerAttachments(composer) > beforeCount) {
    imagesInjected = true;
  }

  // Level 2: Drag & drop fallback
  if (!imagesInjected) {
    tryDropFiles(container, composer, files);
    await sleep(420);
    if (countComposerAttachments(composer) > beforeCount) {
      imagesInjected = true;
    }
  }

  // Level 3: Hidden file input fallback
  if (!imagesInjected) {
    tryFileInput(container, files);
    await sleep(420);
    if (countComposerAttachments(composer) > beforeCount) {
      imagesInjected = true;
    }
  }

  const textInjected = writePromptToComposer(composer, prompt);

  if (imagesInjected && textInjected) {
    return { ok: true, imagesInjected: true, textInjected: true };
  }

  if (!imagesInjected && textInjected) {
    return {
      ok: false,
      imagesInjected: false,
      textInjected: true,
      reason: '提示词已填入输入框，但未能确认图片自动挂载，请点右侧“复制引导图”后 Ctrl+V 粘贴：',
    };
  }

  return {
    ok: false,
    imagesInjected,
    textInjected,
    reason: '未能自动写入 Gemini 输入框，请使用右侧一键复制或下载兜底：',
  };
}
