# ui-feedback plugin

Claude Code plugin: leave comments on elements of a running web app in the browser, and the Claude
session for that project picks them up and acts on them. User-facing docs: `README.md`.

## Layout

- `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`: this folder is both the plugin and a
  one-plugin local marketplace named `claude-extensions`. Installed at user scope as
  `ui-feedback@claude-extensions`, read directly from this folder.
- `.mcp.json`: starts `server/server.js` in every session.
- `server/server.js`: MCP over stdio (`list_feedback`, `get_feedback`, `resolve_feedback`) and the HTTP
  bridge on 127.0.0.1:7777 (`/overlay.js`, `/health`, `/comments`, `/projects`). Only one session holds the
  port; the others retry every 5 s and take over when it closes.
- `server/store.js`: shared on-disk store in `~/.claude-ui-feedback/` (comments.json, projects.json =
  origin → project folder, sessions/<pid>.json registry, delivered/<session>/<id> markers, watchers/).
- `hooks/hooks.json`, `hooks/hook.js`: SessionStart (open comments), UserPromptSubmit (new comments since
  last turn), Stop with `asyncRewake` (background watcher; exit 2 + stderr wakes an idle session, 6 s
  debounce), SessionEnd (stops the watcher).
- `extension/content.js`: the overlay. One file serves two modes: page script (served at `/overlay.js`,
  uses fetch, reads React fibers for component chain + source file) and Chrome extension content script
  (via `background.js`, adds screenshots, no React access). The `data-claude-ui-feedback` attribute on
  `<html>` makes the script copy win when both load.
- `commands/ui-feedback.md`: the `/ui-feedback` command.

## History

- v0.1 (before 2026-12-14): Chrome extension + bridge, registered by hand with `claude mcp add --scope user`
  and a copied command file. Lived at `~/Workspace/claude-extensions`.
- v0.2 (2026-12-14): turned into a plugin with session routing, push hooks, script-tag overlay and React
  source detection. Moved here the same day. The chat that built it was started in `~/Workspace/betzy` and
  a copy of its transcript is in this folder's Claude history (`claude --resume`).

## Verified vs. not yet

- Tested on a separate port with a temp `UI_FEEDBACK_DIR`: HTTP routes and origin/Host checks, MCP tools,
  project routing, all hook modes, port failover between two bridges, overlay in Chrome (select element,
  composer with Send-to picker, send, pin turns green when resolved).
- Seen live (2026-12-17, scratch page with React 19.3 from esm.sh): the `asyncRewake` wake-up (an idle
  session woke ~6 s after its turn ended with the comment in a system reminder) and React source detection
  from `_debugStack`. That test found that React's own bundle (`react.development.mjs`, when not under
  node_modules) wasn't skipped as an internal frame; fixed in `INTERNAL`.
- Not yet seen: React ≤18 `_debugSource` on a real app; a Vite/TanStack app's stack (frames under
  `/node_modules/.vite/deps/` should be skipped).
- Test on a throwaway page, never on the user's real apps (e.g. Betzy).

## Ideas not built yet

- Before/after screenshots on resolve; threaded replies on a pin instead of one reply.
- Drag-a-box and multi-element comments; attach console errors / failed requests for bug reports.
- Phone/LAN testing (bridge binds to 127.0.0.1 only).
- Possibly a side panel listing open comments (Claude Code "mods"; unverified).

## Testing tips

Run a throwaway bridge so the live one isn't touched:
`UI_FEEDBACK_PORT=7788 UI_FEEDBACK_DIR=/tmp/uif node server/server.js` (from a project folder), and
pipe JSON like `{"session_id":"A","cwd":"..."}` into `node hooks/hook.js <mode>` to exercise the hooks.
`claude plugin validate .` checks the manifests.
