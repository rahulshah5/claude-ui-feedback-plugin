#!/usr/bin/env node
// Delivers UI feedback comments into the Claude session they belong to.
//   session-start  open comments for this project, as context when the session starts
//   prompt         new comments, as context with the user's next message
//   stop           waits in the background after Claude finishes a turn (asyncRewake); when new
//                  comments arrive it exits 2, which wakes the session with them
//   session-end    stops this session's waiting watcher
// A comment is delivered once per session (see store.claimDelivery).
const fs = require('fs');
const path = require('path');
const store = require('../server/store');

const mode = process.argv[2];
const DEBOUNCE_MS = Number(process.env.UI_FEEDBACK_DEBOUNCE_MS || 6000); // wait for a burst of comments to finish
const MAX_WAIT_MS = Number(process.env.UI_FEEDBACK_MAX_WAIT_MS || 55 * 60 * 1000); // below the hook timeout
const POLL_MS = 1500;

function readInput() {
  try { return JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { return {}; }
}

const input = readInput();
const sessionId = input.session_id || process.env.CLAUDE_CODE_SESSION_ID || 'unknown';
const cwd = input.cwd || process.cwd();
const watcherFile = path.join(store.WATCHERS, `${store.safeId(sessionId)}.pid`);

const openForProject = () => store.load().filter((c) => c.status === 'open' && store.belongsTo(c.project, cwd));
const undelivered = () => openForProject().filter((c) => !store.isDelivered(sessionId, c.id));
const claim = (list) => list.filter((c) => store.claimDelivery(sessionId, c.id));

function message(list, lead) {
  return [
    lead,
    '',
    ...list.map(store.summarize),
    '',
    'Each one is the user\'s instruction about that element. Use the ui-feedback tools: get_feedback for the ' +
      'element details and source file, edit the code, then resolve_feedback with a short reply (it shows on ' +
      'the pin in their browser). Ask with status "needs-info" if a comment is unclear.',
  ].join('\n');
}

function stopWatcher() {
  fs.rmSync(watcherFile, { force: true }); // the running watcher notices and exits
}

if (mode === 'session-start') {
  const list = openForProject();
  claim(list);
  if (list.length) {
    process.stdout.write(
      message(list, `There ${list.length === 1 ? 'is 1 open UI feedback comment' : `are ${list.length} open UI feedback comments`} ` +
        'the user left in the browser for this project. Mention them to the user; handle them when asked.'),
    );
  }
  process.exit(0);
}

if (mode === 'prompt') {
  stopWatcher(); // Claude is busy now; the next Stop starts a fresh watcher
  const list = claim(undelivered());
  if (list.length) {
    process.stdout.write(
      message(list, 'New UI feedback the user left in the browser since your last turn. If their message ' +
        'is about something else, do that first, then handle these.'),
    );
  }
  process.exit(0);
}

if (mode === 'session-end') {
  stopWatcher();
  process.exit(0);
}

if (mode === 'stop') {
  // Only interactive sessions: in `claude -p` an async hook runs in the foreground and would block.
  const entry = process.env.CLAUDE_CODE_ENTRYPOINT || '';
  if (process.env.UI_FEEDBACK_AUTOWAKE === '0' || /sdk|print|headless/i.test(entry)) process.exit(0);

  fs.writeFileSync(watcherFile, String(process.pid));
  const ours = () => {
    try { return fs.readFileSync(watcherFile, 'utf8') === String(process.pid); } catch { return false; }
  };
  const started = Date.now();
  let seen = 0;
  let lastChange = 0;

  const tick = () => {
    if (!ours()) process.exit(0); // replaced by a newer watcher, or the session moved on
    if (Date.now() - started > MAX_WAIT_MS) { stopWatcher(); process.exit(0); }
    const fresh = undelivered();
    if (fresh.length !== seen) { seen = fresh.length; lastChange = Date.now(); }
    if (fresh.length && Date.now() - lastChange >= DEBOUNCE_MS) {
      const list = claim(fresh);
      stopWatcher();
      if (!list.length) process.exit(0);
      // asyncRewake: exit code 2 wakes the session; stderr is what Claude reads.
      process.stderr.write(message(list, `New UI feedback from the browser (${list.length}):`));
      process.stdout.write(JSON.stringify({ rewakeSummary: `UI feedback: ${list.length} new comment(s)` }) + '\n');
      process.exit(2);
    }
    setTimeout(tick, POLL_MS);
  };
  tick();
} else if (!['session-start', 'prompt', 'session-end'].includes(mode)) {
  console.error(`usage: hook.js session-start|prompt|stop|session-end (got ${mode})`);
  process.exit(0);
}
