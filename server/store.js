// Shared on-disk store used by the bridge (server.js) and the hooks (hooks/hook.js).
// Everything lives in one folder so every Claude session sees the same comments.
const fs = require('fs');
const path = require('path');
const os = require('os');

const DATA_DIR = process.env.UI_FEEDBACK_DIR || path.join(os.homedir(), '.claude-ui-feedback');
const DB = path.join(DATA_DIR, 'comments.json');
const PROJECTS = path.join(DATA_DIR, 'projects.json'); // page origin -> project folder
const SHOTS = path.join(DATA_DIR, 'shots');
const SESSIONS = path.join(DATA_DIR, 'sessions'); // one file per running Claude session's MCP process
const DELIVERED = path.join(DATA_DIR, 'delivered'); // delivered/<session>/<comment id> markers
const WATCHERS = path.join(DATA_DIR, 'watchers'); // watchers/<session>.pid for the auto-wake hook
const STATUSES = ['open', 'done', 'wontfix', 'needs-info'];

for (const d of [DATA_DIR, SHOTS, SESSIONS, DELIVERED, WATCHERS]) fs.mkdirSync(d, { recursive: true });

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

const load = () => readJson(DB, []);
const save = (list) => writeJson(DB, list);
const loadProjects = () => readJson(PROJECTS, {});
const saveProjects = (map) => writeJson(PROJECTS, map);

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

const sessionFile = (pid) => path.join(SESSIONS, `${pid}.json`);

function registerSession(info) {
  writeJson(sessionFile(info.pid), info);
}

function unregisterSession(pid) {
  fs.rmSync(sessionFile(pid), { force: true });
}

// Running sessions, one per folder (several sessions in the same folder count once).
function activeSessions() {
  const byCwd = new Map();
  for (const f of fs.readdirSync(SESSIONS)) {
    if (!f.endsWith('.json')) continue;
    const s = readJson(path.join(SESSIONS, f), null);
    if (!s || !isAlive(s.pid)) { fs.rmSync(path.join(SESSIONS, f), { force: true }); continue; }
    if (!byCwd.has(s.cwd)) byCwd.set(s.cwd, { cwd: s.cwd, name: path.basename(s.cwd) });
  }
  return [...byCwd.values()].sort((a, b) => a.cwd.localeCompare(b.cwd));
}

// A comment belongs to a session when the session runs in the comment's project folder,
// inside it, or in a parent of it (a session in ~/work/betzy sees betzy/frontend comments).
function belongsTo(project, cwd) {
  if (!project || !cwd) return false;
  const p = path.resolve(project);
  const c = path.resolve(cwd);
  return p === c || c.startsWith(p + path.sep) || p.startsWith(c + path.sep);
}

const safeId = (s) => String(s || 'unknown').replace(/[^A-Za-z0-9_-]/g, '_');

// Atomically claim a comment for delivery to a session. Returns false if it was delivered already.
function claimDelivery(sessionId, commentId) {
  const dir = path.join(DELIVERED, safeId(sessionId));
  fs.mkdirSync(dir, { recursive: true });
  try { fs.mkdirSync(path.join(dir, String(commentId))); return true; } catch { return false; }
}

const isDelivered = (sessionId, commentId) =>
  fs.existsSync(path.join(DELIVERED, safeId(sessionId), String(commentId)));

function forgetSession(sessionId) {
  fs.rmSync(path.join(DELIVERED, safeId(sessionId)), { recursive: true, force: true });
}

// One line per comment, for hook messages and list_feedback.
function summarize(c) {
  const where = [c.element?.react?.component, c.element?.react?.source && `(${c.element.react.source})`, c.element?.label]
    .filter(Boolean)
    .join(' ');
  return `#${c.id} on ${c.url}${where ? ` · ${where}` : ''}\n  "${c.comment}"`;
}

module.exports = {
  DATA_DIR, SHOTS, WATCHERS, STATUSES,
  load, save, loadProjects, saveProjects, readJson, isAlive,
  registerSession, unregisterSession, activeSessions, belongsTo,
  claimDelivery, isDelivered, forgetSession, safeId, summarize,
};
