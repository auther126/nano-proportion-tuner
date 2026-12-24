const MENU_ID = 'npt-edit-image';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: '用 AI 自由变换编辑',
      contexts: ['image'],
      documentUrlPatterns: [
        'https://gemini.google.com/*',
        'https://chatgpt.com/*',
        'https://chat.openai.com/*',
      ],
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab?.id || !info.srcUrl) return;
  chrome.tabs.sendMessage(tab.id, {
    type: 'NPT_OPEN_EDITOR_FOR_URL',
    srcUrl: info.srcUrl,
  });
});

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, sub);
  }
  return btoa(binary);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'NPT_FETCH_IMAGE' || !message.url) {
    return false;
  }

  (async () => {
    try {
      let resp = await fetch(message.url, { credentials: 'include' });
      if (!resp.ok) {
        resp = await fetch(message.url, { credentials: 'omit' });
      }
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const contentType = resp.headers.get('content-type') || 'image/png';
      const buffer = await resp.arrayBuffer();
      const base64 = arrayBufferToBase64(buffer);
      sendResponse({
        ok: true,
        dataUrl: `data:${contentType};base64,${base64}`,
      });
    } catch (err) {
      sendResponse({
        ok: false,
        error: err?.message || '后台拉取图片失败',
      });
    }
  })();

  return true;
});
