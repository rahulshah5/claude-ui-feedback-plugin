// UI Feedback overlay. Runs in two ways, from this one file:
// - Script tag: the bridge serves it at http://127.0.0.1:7777/overlay.js and a dev-only <script> loads it
//   into the page. It talks to the bridge with fetch and can read React internals (component + source file).
// - Chrome extension content script: talks to the bridge through background.js, adds screenshots, and
//   works on any site, but can't see React internals (content scripts run in an isolated world).
// If both are present, the script-tag copy wins and the extension only forwards its toggle shortcut.
(() => {
  const EXT = typeof chrome !== 'undefined' && !!chrome.runtime?.id;
  const MARK = 'data-claude-ui-feedback';
  const TOGGLE_EVENT = 'claude-ui-feedback:toggle';

  if (document.documentElement.hasAttribute(MARK)) {
    if (EXT && !window.__claudeUiFeedbackRelay) {
      window.__claudeUiFeedbackRelay = true;
      chrome.runtime.onMessage.addListener((msg) => {
        if (msg.type === 'toggle') document.dispatchEvent(new CustomEvent(TOGGLE_EVENT));
      });
    }
    return;
  }
  document.documentElement.setAttribute(MARK, EXT ? 'extension' : 'script');

  const BRIDGE = EXT ? null : new URL(document.currentScript?.src || 'http://127.0.0.1:7777/overlay.js').origin;

  const STYLES = `
    * { box-sizing: border-box; font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .hl { position: fixed; display: none; pointer-events: none; border: 2px solid #D97757;
      background: rgba(217,119,87,.12); border-radius: 3px; }
    .hl-label { position: absolute; left: -2px; background: #D97757; color: #fff; padding: 1px 6px;
      border-radius: 3px; font-size: 11px; white-space: nowrap; }
    .banner { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); display: none;
      background: #1f1e1d; color: #fff; padding: 6px 14px; border-radius: 999px; white-space: nowrap;
      box-shadow: 0 4px 16px rgba(0,0,0,.25); }
    .pin { position: fixed; width: 24px; height: 24px; border-radius: 50% 50% 50% 0; display: flex;
      align-items: center; justify-content: center; background: #D97757; color: #fff; font-size: 11px;
      font-weight: 700; border: 2px solid #fff; box-shadow: 0 2px 8px rgba(0,0,0,.3); cursor: pointer; }
    .pin.done { background: #2f9e44; }
    .pin.wontfix { background: #868e96; }
    .pin.needs-info { background: #1c7ed6; }
    .box { position: fixed; width: 340px; background: #fff; color: #1f1e1d; border-radius: 10px;
      padding: 12px; box-shadow: 0 10px 34px rgba(0,0,0,.28); display: flex; flex-direction: column; gap: 8px; }
    .meta { color: #6b6a68; font-size: 11px; font-family: ui-monospace, Menlo, monospace;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .comment { white-space: pre-wrap; }
    .reply { white-space: pre-wrap; background: #f5f2ee; border-radius: 6px; padding: 8px; }
    textarea { width: 100%; min-height: 84px; resize: vertical; padding: 8px; border: 1px solid #d6d3cf;
      border-radius: 6px; color: #1f1e1d; background: #fff; outline: none; }
    textarea:focus, select:focus { border-color: #D97757; }
    .project { display: flex; align-items: center; gap: 6px; color: #6b6a68; font-size: 12px; }
    select { flex: 1; min-width: 0; padding: 3px 6px; border: 1px solid #d6d3cf; border-radius: 6px;
      color: #1f1e1d; background: #fff; outline: none; font-size: 12px; }
    .row { display: flex; justify-content: flex-end; gap: 6px; }
    button { padding: 5px 12px; border-radius: 6px; border: 1px solid #d6d3cf; background: #fff;
      color: #1f1e1d; cursor: pointer; }
    button.primary { background: #D97757; border-color: #D97757; color: #fff; }
    .launcher { position: fixed; left: 16px; bottom: 16px; height: 32px; min-width: 32px; padding: 0 10px;
      border-radius: 999px; border: none; background: #1f1e1d; color: #fff; display: flex; align-items: center;
      gap: 6px; box-shadow: 0 4px 16px rgba(0,0,0,.25); opacity: .55; }
    .launcher:hover, .launcher.on { opacity: 1; }
    .launcher.on { background: #D97757; }
    .toast { position: fixed; bottom: 16px; right: 16px; max-width: 360px; display: none; background: #1f1e1d;
      color: #fff; padding: 8px 12px; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,.25); }
  `;
  const STYLE_PROPS = [
    'display', 'position', 'color', 'background-color', 'font-family', 'font-size', 'font-weight',
    'line-height', 'margin', 'padding', 'border', 'border-radius', 'width', 'height', 'gap',
  ];

  const pageKey = () => location.origin + location.pathname;

  // ---------- transport ----------

  async function api(pathname, opts = {}) {
    const res = await fetch(BRIDGE + pathname, {
      ...opts,
      headers: { 'Content-Type': 'application/json', 'X-UI-Feedback': '1' },
    });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    return res.json();
  }

  const send = (msg) => {
    if (EXT) {
      return new Promise((resolve, reject) =>
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
          res?.ok ? resolve(res.data) : reject(new Error(res?.error || 'no response'));
        }),
      );
    }
    switch (msg.type) {
      case 'health': return api('/health');
      case 'list': return api('/comments?page=' + encodeURIComponent(msg.page));
      case 'create': return api('/comments', { method: 'POST', body: JSON.stringify(msg.comment) });
      case 'delete': return api('/comments/' + msg.id, { method: 'DELETE' });
      case 'projects': return api('/projects?origin=' + encodeURIComponent(msg.origin));
      default: return Promise.reject(new Error('not available without the extension: ' + msg.type));
    }
  };

  const h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else el.setAttribute(k, v);
    }
    el.append(...kids.filter((k) => k != null));
    return el;
  };

  // All UI lives in a shadow root so page styles don't leak in (or out).
  const host = h('div');
  host.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;';
  const root = host.attachShadow({ mode: 'open' });
  const hl = h('div', { class: 'hl' }, h('span', { class: 'hl-label' }));
  const banner = h('div', { class: 'banner' }, 'Click an element to comment · Alt+↑ select parent · Esc to exit');
  const pinsLayer = h('div');
  const toastEl = h('div', { class: 'toast' });
  const launcher = EXT ? null : h('button', { class: 'launcher', title: 'UI feedback for Claude (Alt+Shift+C)' }, '✎');
  root.append(h('style', {}, STYLES), hl, pinsLayer, banner, toastEl);
  if (launcher) root.append(launcher);
  document.documentElement.append(host);

  const cursorStyle = h('style', {}, '* { cursor: crosshair !important; }');

  let annotating = false;
  let hovered = null;
  let popup = null;
  let comments = [];
  let lastJson = '';

  const ours = (e) => e.composedPath().includes(host);
  const label = (el) =>
    el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + [...el.classList].slice(0, 2).map((c) => '.' + c).join('');

  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.style.display = 'none'), 4000);
  }

  // ---------- element info ----------

  function selectorFor(el) {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && n !== document.documentElement; n = n.parentElement) {
      if (n.id && document.querySelectorAll('#' + CSS.escape(n.id)).length === 1) {
        parts.unshift('#' + CSS.escape(n.id));
        break;
      }
      const testId = n.getAttribute('data-testid');
      if (testId) {
        const s = `[data-testid="${CSS.escape(testId)}"]`;
        if (document.querySelectorAll(s).length === 1) { parts.unshift(s); break; }
      }
      let s = n.tagName.toLowerCase();
      const same = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName) : [];
      if (same.length > 1) s += `:nth-of-type(${same.indexOf(n) + 1})`;
      parts.unshift(s);
    }
    return parts.join(' > ');
  }

  // React dev builds keep the fiber on the DOM node. From it: the component chain, and the file that
  // created the element (React <=18: _debugSource; React 19: the JSX call site in _debugStack).
  // Only visible to the script-tag copy; returns null in the extension or for non-React pages.
  const INTERNAL = /node_modules|\/\.vite\/|\/@vite\/|\/@react-refresh|react-dom|react_jsx|jsx-dev-runtime|chunk-|react\.(development|production)(\.min)?\.m?js/;
  function sourceOf(fiber) {
    const ds = fiber?._debugSource;
    if (ds?.fileName) return `${ds.fileName}:${ds.lineNumber}`;
    const stack = fiber?._debugStack?.stack;
    if (typeof stack !== 'string') return null;
    for (const line of stack.split('\n').slice(1)) {
      const m = /((?:https?|file):\/\/[^\s()]+?):(\d+):\d+\)?\s*$/.exec(line);
      if (!m || INTERNAL.test(m[1])) continue;
      try { return `${decodeURIComponent(new URL(m[1]).pathname)}:~${m[2]}`; } catch {}
    }
    return null;
  }

  function reactInfo(el) {
    try {
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
      if (!key) return null;
      const fiber = el[key];
      const components = [];
      let source = sourceOf(fiber);
      for (let f = fiber.return; f && components.length < 6; f = f.return) {
        const t = f.type;
        if (!t || typeof t === 'string') continue;
        const name = t.displayName || t.name || t.render?.displayName || t.render?.name || t.type?.displayName || t.type?.name;
        if (!name || components[components.length - 1] === name) continue;
        components.push(name);
        if (!source) source = sourceOf(f);
      }
      if (!components.length && !source) return null;
      return { component: components[0] || null, components, source };
    } catch {
      return null;
    }
  }

  function describe(el, r) {
    const cs = getComputedStyle(el);
    const attributes = {};
    for (const a of el.attributes) {
      if (a.name !== 'class' && a.name !== 'style' && a.value.length < 200) attributes[a.name] = a.value;
    }
    const ancestors = [];
    for (let n = el.parentElement; n && n !== document.body && ancestors.length < 6; n = n.parentElement) {
      ancestors.unshift(label(n));
    }
    const html = el.outerHTML;
    return {
      tag: el.tagName.toLowerCase(),
      label: label(el),
      classes: [...el.classList],
      attributes,
      text: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 300),
      html: html.length > 4000 ? html.slice(0, 4000) + '…' : html,
      ancestors: ancestors.join(' > '),
      react: reactInfo(el),
      rect: {
        x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY),
        width: Math.round(r.width), height: Math.round(r.height),
      },
      styles: Object.fromEntries(STYLE_PROPS.map((p) => [p, cs.getPropertyValue(p)])),
    };
  }

  // ---------- annotate mode ----------

  function setAnnotating(on) {
    annotating = on;
    banner.style.display = on ? 'block' : 'none';
    launcher?.classList.toggle('on', on);
    if (on) {
      document.documentElement.append(cursorStyle);
      send({ type: 'health' }).catch(() =>
        toast('UI feedback bridge not reachable on 127.0.0.1:7777. Start a Claude Code session with the ui-feedback plugin.'),
      );
    } else {
      cursorStyle.remove();
      hovered = null;
      hl.style.display = 'none';
      closePopup();
    }
  }

  function showHighlight(el) {
    const r = el.getBoundingClientRect();
    Object.assign(hl.style, {
      display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px',
    });
    const info = EXT ? null : reactInfo(el);
    hl.firstChild.textContent = info?.component ? `${info.component} · ${label(el)}` : label(el);
    hl.firstChild.style.top = r.top < 24 ? '2px' : '-22px';
  }

  window.addEventListener('mousemove', (e) => {
    if (!annotating || popup || ours(e) || !(e.target instanceof Element) || e.target === hovered) return;
    hovered = e.target;
    showHighlight(hovered);
  }, true);

  // Swallow page interactions while annotating so clicking a button doesn't trigger it.
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick']) {
    window.addEventListener(type, (e) => {
      if (ours(e)) return;
      if (!annotating) {
        if (type === 'click' && popup) closePopup();
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (type !== 'click') return;
      if (popup) closePopup();
      else if (hovered) openComposer(hovered);
    }, true);
  }

  window.addEventListener('keydown', (e) => {
    // In extension mode Chrome handles Alt+Shift+C itself and sends a toggle message.
    if (!EXT && e.altKey && e.shiftKey && e.code === 'KeyC') {
      e.preventDefault();
      setAnnotating(!annotating);
    } else if (e.key === 'Escape') {
      if (popup) closePopup();
      else if (annotating) setAnnotating(false);
    } else if (annotating && !popup && hovered && e.altKey && e.key === 'ArrowUp' && hovered.parentElement) {
      e.preventDefault();
      if (hovered.parentElement !== document.documentElement) hovered = hovered.parentElement;
      showHighlight(hovered);
    }
  }, true);

  launcher?.addEventListener('click', () => setAnnotating(!annotating));
  document.addEventListener(TOGGLE_EVENT, () => setAnnotating(!annotating));
  if (EXT) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.type === 'toggle') setAnnotating(!annotating);
    });
  }

  // ---------- popups ----------

  const stopKeys = (n) => ['keydown', 'keyup', 'keypress'].forEach((t) => n.addEventListener(t, (e) => e.stopPropagation()));

  function place(box, r) {
    root.append(box);
    const w = box.offsetWidth;
    const bh = box.offsetHeight;
    let top = r.bottom + 8;
    if (top + bh > innerHeight - 8) top = Math.max(8, r.top - bh - 8);
    box.style.left = Math.min(Math.max(8, r.left), innerWidth - w - 8) + 'px';
    box.style.top = top + 'px';
  }

  function closePopup() {
    popup?.remove();
    popup = null;
  }

  const shortPath = (p) => p.split('/').slice(-2).join('/');

  // "Send to" picker: which Claude session's project gets this comment. Remembered per origin by the bridge.
  function projectPicker() {
    const select = h('select');
    const row = h('label', { class: 'project' }, 'Send to', select);
    row.style.display = 'none';
    send({ type: 'projects', origin: location.origin })
      .then(({ project, sessions }) => {
        const dirs = sessions.map((s) => s.cwd);
        if (project && !dirs.includes(project)) dirs.unshift(project);
        for (const d of dirs) {
          const live = sessions.some((s) => s.cwd === d);
          select.append(h('option', { value: d, title: d }, shortPath(d) + (live ? '' : ' (no session open)')));
        }
        select.append(h('option', { value: '' }, 'No project (any session can pick it up)'));
        select.value = project || (sessions.length === 1 ? sessions[0].cwd : dirs[0] || '');
        row.style.display = 'flex';
      })
      .catch(() => {});
    return { row, value: () => (row.style.display === 'none' ? undefined : select.value) };
  }

  function openComposer(el) {
    closePopup();
    const input = h('textarea', { placeholder: 'Comment or instruction for Claude, e.g. "make this the primary button"' });
    const picker = projectPicker();
    const submit = () => {
      const text = input.value.trim();
      if (text) createComment(el, text, picker.value());
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit();
    });
    const info = EXT ? null : reactInfo(el);
    const meta = [info?.component, info?.source?.split('/').pop(), label(el)].filter(Boolean).join(' · ');
    popup = h('div', { class: 'box' },
      h('div', { class: 'meta', title: info?.source || selectorFor(el) }, meta),
      input,
      picker.row,
      h('div', { class: 'row' },
        h('button', { onclick: closePopup }, 'Cancel'),
        h('button', { class: 'primary', onclick: submit }, 'Send to Claude ⌘↵')));
    stopKeys(popup);
    place(popup, el.getBoundingClientRect());
    input.focus();
  }

  function openCard(c, pin) {
    closePopup();
    popup = h('div', { class: 'box' },
      h('div', { class: 'meta' }, `#${c.id} · ${c.status} · ${c.element?.react?.component || c.element?.label || ''}`),
      h('div', { class: 'comment' }, c.comment),
      c.reply ? h('div', { class: 'reply' }, h('b', {}, 'Claude: '), c.reply) : null,
      h('div', { class: 'row' },
        h('button', {
          onclick: async () => {
            await send({ type: 'delete', id: c.id }).catch((err) => toast(err.message));
            closePopup();
            refresh();
          },
        }, 'Delete'),
        h('button', { class: 'primary', onclick: closePopup }, 'Close')));
    stopKeys(popup);
    place(popup, pin.getBoundingClientRect());
  }

  async function createComment(el, text, project) {
    const r = el.getBoundingClientRect();
    const payload = {
      url: location.href,
      page: pageKey(),
      origin: location.origin,
      title: document.title,
      selector: selectorFor(el),
      element: describe(el, r),
      comment: text,
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    };
    if (project !== undefined) payload.project = project || null;
    closePopup();
    if (EXT) {
      // Hide our overlay for a couple of frames so it isn't in the screenshot.
      host.style.visibility = 'hidden';
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      try {
        payload.screenshot = await send({
          type: 'capture',
          rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
          vw: innerWidth,
        });
      } catch {}
      host.style.visibility = '';
    }
    try {
      const c = await send({ type: 'create', comment: payload });
      toast(`Comment #${c.id} sent to Claude${c.project ? ` (${shortPath(c.project)})` : ''}`);
      refresh();
    } catch (err) {
      toast('Could not reach the bridge: ' + err.message);
    }
  }

  // ---------- pins ----------

  function render() {
    pinsLayer.replaceChildren(
      ...comments.map((c) => {
        const pin = h('div', { class: 'pin ' + c.status, title: c.comment }, String(c.id));
        pin.addEventListener('click', (e) => {
          e.stopPropagation();
          openCard(c, pin);
        });
        pin._comment = c;
        return pin;
      }),
    );
    if (launcher) {
      const open = comments.filter((c) => c.status === 'open').length;
      launcher.textContent = open ? `✎ ${open}` : '✎';
    }
    layout();
  }

  function layout() {
    const perElement = new Map();
    for (const pin of pinsLayer.children) {
      if (!pin._el?.isConnected) {
        try { pin._el = document.querySelector(pin._comment.selector); } catch { pin._el = null; }
      }
      const r = pin._el?.getBoundingClientRect();
      const visible = r && (r.width || r.height);
      pin.style.display = visible ? 'flex' : 'none';
      if (!visible) continue;
      const n = perElement.get(pin._el) || 0;
      perElement.set(pin._el, n + 1);
      pin.style.left = r.right - 12 - n * 26 + 'px';
      pin.style.top = Math.max(0, r.top - 12) + 'px';
    }
    if (annotating && hovered && !popup) showHighlight(hovered);
  }

  let layoutQueued = false;
  const queueLayout = () => {
    if (layoutQueued) return;
    layoutQueued = true;
    requestAnimationFrame(() => {
      layoutQueued = false;
      layout();
    });
  };
  window.addEventListener('scroll', queueLayout, { capture: true, passive: true });
  window.addEventListener('resize', queueLayout);

  async function refresh() {
    try {
      const list = await send({ type: 'list', page: pageKey() });
      const json = JSON.stringify(list);
      if (json === lastJson) return layout();
      const before = new Map(comments.map((c) => [c.id, c.status]));
      for (const c of list) {
        if (before.get(c.id) === 'open' && c.status !== 'open') toast(`Claude marked #${c.id} ${c.status}`);
      }
      lastJson = json;
      comments = list;
      render();
    } catch {
      // Bridge offline; keep showing what we have.
    }
  }

  refresh();
  setInterval(() => {
    if (!document.hidden) refresh();
  }, 3000);
})();
