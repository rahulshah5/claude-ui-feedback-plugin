// Relays content-script requests to the local bridge (pages can't reach localhost
// reliably because of CSP / private network rules) and takes element screenshots.
const SERVER = 'http://127.0.0.1:7777';
const ACCENT = '#D97757';

async function api(path, opts = {}) {
  const res = await fetch(SERVER + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', 'X-UI-Feedback': '1' },
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json();
}

// Screenshot the visible tab, crop around the element, and outline it.
async function captureElement(windowId, rect, vw) {
  const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const s = bmp.width / vw;
  const pad = 40;
  const x = Math.max(0, rect.left - pad);
  const y = Math.max(0, rect.top - pad);
  const w = Math.min(bmp.width / s, rect.right + pad) - x;
  const h = Math.min(bmp.height / s, rect.bottom + pad) - y;
  if (w <= 0 || h <= 0) return null;

  const canvas = new OffscreenCanvas(Math.round(w * s), Math.round(h * s));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bmp, x * s, y * s, w * s, h * s, 0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 2 * s;
  ctx.strokeRect((rect.left - x) * s, (rect.top - y) * s, (rect.right - rect.left) * s, (rect.bottom - rect.top) * s);

  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return 'data:image/png;base64,' + btoa(bin);
}

async function toggle(tab) {
  if (!tab?.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'toggle' });
  } catch {
    // Tab was open before the extension loaded: inject the content script, then toggle.
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }).catch(() => {});
    chrome.tabs.sendMessage(tab.id, { type: 'toggle' }).catch(() => {});
  }
}

chrome.action.onClicked.addListener(toggle);
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'toggle-annotate') toggle(tab);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case 'health': return api('/health');
      case 'list': return api('/comments?page=' + encodeURIComponent(msg.page));
      case 'create': return api('/comments', { method: 'POST', body: JSON.stringify(msg.comment) });
      case 'delete': return api('/comments/' + msg.id, { method: 'DELETE' });
      case 'projects': return api('/projects?origin=' + encodeURIComponent(msg.origin));
      case 'capture': return captureElement(sender.tab.windowId, msg.rect, msg.vw);
      default: throw new Error('unknown message ' + msg.type);
    }
  })().then(
    (data) => sendResponse({ ok: true, data }),
    (err) => sendResponse({ ok: false, error: String(err?.message || err) }),
  );
  return true; // async response
});
