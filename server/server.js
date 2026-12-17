#!/usr/bin/env node
// UI Feedback bridge. One copy runs in every Claude Code session (started by the plugin's .mcp.json).
// - MCP over stdio: this session reads comments and resolves them.
// - HTTP on 127.0.0.1:7777: the browser overlay (script tag or Chrome extension) posts comments here.
//   Only one session can hold the port; the others retry, so the bridge survives any session closing.
//   They all share the store on disk, so it doesn't matter which one is serving.
const http = require('http');
const fs = require('fs');
const path = require('path');
const store = require('./store');

const VERSION = '0.2.0';
const PORT = Number(process.env.UI_FEEDBACK_PORT || 7777);
const OVERLAY = path.join(__dirname, '..', 'extension', 'content.js');
const CWD = process.cwd();
const log = (...a) => console.error('[ui-feedback]', ...a);

// ---------- session registry ----------

store.registerSession({ pid: process.pid, cwd: CWD, startedAt: new Date().toISOString() });
process.on('exit', () => store.unregisterSession(process.pid));
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));

// ---------- comments ----------

function publicView({ screenshot, ...rest }) {
  return { ...rest, hasScreenshot: Boolean(screenshot) };
}

function create(body) {
  if (!body || typeof body.comment !== 'string' || !body.comment.trim()) throw new Error('comment is required');
  const origin = String(body.origin || '');
  let project = typeof body.project === 'string' && path.isAbsolute(body.project) ? body.project : null;
  if (origin) {
    // Remember the project chosen for this origin, so the next comment is routed the same way.
    const map = store.loadProjects();
    if (project && map[origin] !== project) store.saveProjects({ ...map, [origin]: project });
    if (!project && body.project === undefined) project = map[origin] || null;
  }

  const list = store.load();
  const id = list.reduce((max, c) => Math.max(max, c.id), 0) + 1;
  let screenshot = null;
  const m = /^data:image\/png;base64,(.+)$/.exec(body.screenshot || '');
  if (m) {
    screenshot = `${id}.png`;
    fs.writeFileSync(path.join(store.SHOTS, screenshot), Buffer.from(m[1], 'base64'));
  }
  const c = {
    id,
    status: 'open',
    comment: body.comment.trim(),
    project,
    origin,
    url: String(body.url || ''),
    page: String(body.page || ''),
    title: String(body.title || ''),
    selector: String(body.selector || ''),
    element: body.element || {},
    viewport: body.viewport || {},
    screenshot,
    reply: null,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
  };
  list.push(c);
  store.save(list);
  log(`new comment #${id} on ${c.url} for ${project || '(no project)'}`);
  return c;
}

function remove(id) {
  const list = store.load();
  const c = list.find((x) => x.id === id);
  if (!c) return false;
  if (c.screenshot) fs.rmSync(path.join(store.SHOTS, c.screenshot), { force: true });
  store.save(list.filter((x) => x.id !== id));
  return true;
}

// ---------- HTTP (browser side) ----------

// Pages that may call the bridge directly (script-tag mode): local dev servers, plus any listed in
// UI_FEEDBACK_ORIGINS. The Chrome extension calls from its own origin, so it works on any site.
const EXTRA_ORIGINS = (process.env.UI_FEEDBACK_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
function originAllowed(origin) {
  if (!origin) return true; // not a cross-origin browser request (curl, extension service worker)
  if (origin.startsWith('chrome-extension://')) return true;
  if (EXTRA_ORIGINS.includes(origin)) return true;
  try {
    const { hostname } = new URL(origin);
    return ['localhost', '127.0.0.1', '[::1]'].includes(hostname) || hostname.endsWith('.localhost');
  } catch {
    return false;
  }
}

function readBody(req, limit = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); }
      else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleHttp(req, res) {
  const origin = req.headers.origin;
  const allowed = originAllowed(origin);
  const headers = { 'Content-Type': 'application/json', Vary: 'Origin' };
  if (origin && allowed && !origin.startsWith('chrome-extension://')) headers['Access-Control-Allow-Origin'] = origin;
  const reply = (code, body, extra = {}) => {
    res.writeHead(code, { ...headers, ...extra });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };

  // The Host check blocks DNS rebinding.
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) return reply(403, { error: 'forbidden' });
  const url = new URL(req.url, 'http://localhost');

  // The overlay script itself is public: a <script> tag can't send custom headers.
  if (req.method === 'GET' && url.pathname === '/overlay.js') {
    return reply(200, fs.readFileSync(OVERLAY, 'utf8'), {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache',
    });
  }

  if (!allowed) return reply(403, { error: `origin ${origin} not allowed (add it to UI_FEEDBACK_ORIGINS)` });
  if (req.method === 'OPTIONS') {
    const extra = {
      'Access-Control-Allow-Methods': 'GET, POST, DELETE',
      'Access-Control-Allow-Headers': 'Content-Type, X-UI-Feedback',
      'Access-Control-Max-Age': '600',
    };
    if (req.headers['access-control-request-private-network']) extra['Access-Control-Allow-Private-Network'] = 'true';
    res.writeHead(204, { ...headers, ...extra });
    return res.end();
  }
  // Every API call must carry this header. Other websites can't send it cross-origin without a
  // preflight, and preflights are only approved for allowed origins.
  if (req.headers['x-ui-feedback'] !== '1') return reply(403, { error: 'forbidden' });

  try {
    if (req.method === 'GET' && url.pathname === '/health') return reply(200, { ok: true, version: VERSION });
    if (req.method === 'GET' && url.pathname === '/comments') {
      const page = url.searchParams.get('page');
      return reply(200, store.load().filter((c) => !page || c.page === page).map(publicView));
    }
    if (req.method === 'POST' && url.pathname === '/comments') {
      return reply(201, publicView(create(JSON.parse(await readBody(req)))));
    }
    if (req.method === 'GET' && url.pathname === '/projects') {
      const o = url.searchParams.get('origin') || '';
      return reply(200, { origin: o, project: store.loadProjects()[o] || null, sessions: store.activeSessions() });
    }
    const m = /^\/comments\/(\d+)$/.exec(url.pathname);
    if (m && req.method === 'DELETE') {
      return remove(Number(m[1])) ? reply(200, { ok: true }) : reply(404, { error: 'not found' });
    }
    reply(404, { error: 'not found' });
  } catch (err) {
    reply(400, { error: err.message });
  }
}

let waitingLogged = false;
function listen() {
  const server = http.createServer((req, res) => handleHttp(req, res).catch(() => res.destroy()));
  server.on('error', (err) => {
    if (err.code !== 'EADDRINUSE') return log('http error:', err.message);
    if (!waitingLogged) log(`port ${PORT} is served by another session; will take over if it closes`);
    waitingLogged = true;
    setTimeout(listen, 5000).unref();
  });
  server.listen(PORT, '127.0.0.1', () => log(`bridge on http://127.0.0.1:${PORT} (data in ${store.DATA_DIR})`));
}
listen();

// ---------- MCP (Claude side) ----------

const TOOLS = [
  {
    name: 'list_feedback',
    description:
      'List comments the user left on web page elements in the browser (UI Feedback overlay). Each comment is ' +
      'an instruction or piece of feedback about a specific element. Lists this project\'s comments by default.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: [...store.STATUSES, 'all'], description: 'Filter by status (default: open)' },
        url_contains: { type: 'string', description: 'Only comments whose page URL contains this text' },
        scope: {
          type: 'string',
          enum: ['project', 'all'],
          description: 'project (default): comments routed to this folder, plus unassigned ones. all: every project.',
        },
      },
    },
  },
  {
    name: 'get_feedback',
    description:
      'Get full details of one comment: the React component and source file that rendered the element (when ' +
      'known), its selector, HTML, text, computed styles, ancestors, and a screenshot (Chrome extension only).',
    inputSchema: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
  },
  {
    name: 'resolve_feedback',
    description:
      'Mark a comment as handled and leave a short reply. The reply is shown on the comment pin in the browser.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'number' },
        status: { type: 'string', enum: store.STATUSES },
        reply: { type: 'string', description: 'What you changed, or the question you need answered' },
      },
      required: ['id', 'status', 'reply'],
    },
  },
];

const text = (t) => ({ content: [{ type: 'text', text: t }] });
const toolError = (t) => ({ ...text(t), isError: true });

function describeForList(c, scope) {
  const r = c.element?.react;
  return [
    `#${c.id} [${c.status}] ${c.url}`,
    c.project && scope === 'all' ? `  project: ${c.project}` : null,
    r?.component ? `  component: ${(r.components || [r.component]).join(' < ')}${r.source ? `  (${r.source})` : ''}` : null,
    `  element: ${c.element?.label || c.element?.tag || '?'}  (${c.selector})`,
    c.element?.text ? `  text: "${c.element.text.slice(0, 120)}"` : null,
    `  comment: ${c.comment}`,
    c.reply ? `  reply: ${c.reply}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

function callTool(name, args) {
  const list = store.load();
  if (name === 'list_feedback') {
    const status = args.status || 'open';
    const scope = args.scope || 'project';
    const items = list.filter(
      (c) =>
        (status === 'all' || c.status === status) &&
        (!args.url_contains || c.url.includes(args.url_contains)) &&
        (scope === 'all' || !c.project || store.belongsTo(c.project, CWD)),
    );
    if (items.length) return text(items.map((c) => describeForList(c, scope)).join('\n\n'));
    const elsewhere =
      scope === 'project' ? list.filter((c) => c.status === 'open' && c.project && !store.belongsTo(c.project, CWD)) : [];
    return text(
      `No ${status === 'all' ? '' : status + ' '}feedback for ${scope === 'all' ? 'any project' : CWD}.` +
        (elsewhere.length ? ` ${elsewhere.length} open comment(s) belong to other projects (scope "all" shows them).` : ''),
    );
  }

  const c = list.find((x) => x.id === Number(args.id));
  if (!c) return toolError(`No feedback with id ${args.id}`);

  if (name === 'get_feedback') {
    const content = [{ type: 'text', text: JSON.stringify(publicView(c), null, 2) }];
    if (c.screenshot) {
      try {
        const data = fs.readFileSync(path.join(store.SHOTS, c.screenshot)).toString('base64');
        content.push({ type: 'image', data, mimeType: 'image/png' });
      } catch {}
    }
    return { content };
  }

  if (name === 'resolve_feedback') {
    if (!store.STATUSES.includes(args.status)) return toolError(`status must be one of ${store.STATUSES.join(', ')}`);
    c.status = args.status;
    c.reply = String(args.reply || '');
    c.resolvedAt = args.status === 'open' ? null : new Date().toISOString();
    store.save(list);
    return text(`#${c.id} marked ${c.status}.`);
  }

  return toolError(`Unknown tool ${name}`);
}

function dispatch(method, params) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: params.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'ui-feedback', version: VERSION },
        instructions:
          'The user leaves comments on elements of web pages in the browser. Treat each open comment as an ' +
          'instruction about that element: open the source file it names (element.react.source) or find the code ' +
          'that renders it, make the change, then call resolve_feedback with a short reply. The plugin\'s hooks ' +
          'deliver new comments for this project into the session automatically.',
      };
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: TOOLS };
    case 'tools/call':
      return callTool(params.name, params.arguments || {});
    default:
      throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
  }
}

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');

function handle(line) {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.id === undefined || msg.id === null) return; // notification
  try {
    send({ jsonrpc: '2.0', id: msg.id, result: dispatch(msg.method, msg.params || {}) });
  } catch (err) {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: err.code || -32603, message: err.message } });
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (line) handle(line);
  }
});
process.stdin.on('end', () => process.exit(0));
