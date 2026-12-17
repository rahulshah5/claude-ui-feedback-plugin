# Claude UI Feedback

Leave comments or instructions on elements of your running web app, and have the Claude Code session
for that project act on them. This repo is a Claude Code plugin (and a one-plugin marketplace).

```
 page (dev overlay script        ──HTTP──▶  bridge (server/server.js)  ◀──MCP──  every Claude session
  or Chrome extension)                       127.0.0.1:7777                       list/get/resolve_feedback
  click element, comment, pins               store in ~/.claude-ui-feedback
                                                       ▲
                                  hooks/hook.js ───────┘  delivers new comments into the right session
```

## What the plugin does

- **MCP server, in every session.** Each session runs a copy of the bridge. One holds port 7777; the others
  wait and take over if it closes. They share the store on disk, so it doesn't matter which one serves.
- **Routing.** Each comment goes to a project folder. The first time you comment on an origin
  (`http://localhost:5173`), the composer's **Send to** list shows the folders of running Claude sessions;
  your choice is remembered for that origin. A session sees comments for its folder, a subfolder, or a
  parent folder (a session in `~/code/shop` sees comments routed to `~/code/shop/frontend`).
- **Hooks push comments into the session.**
  - SessionStart: tells Claude about open comments for the project.
  - UserPromptSubmit: adds comments left since the last turn to your next message.
  - Stop (`asyncRewake`): after Claude finishes a turn it waits in the background; when you leave new
    comments it waits for a 6 s pause, then wakes the session with them. No `/loop` needed.
- **`/ui-feedback`** command to process comments on demand (`/ui-feedback 3`, `/ui-feedback checkout`, `/ui-feedback all`).
- **Source locations.** With the script-tag overlay on a React dev build, each comment carries the component
  chain and the file that rendered the element (`ComboCard < ComboList (/src/components/ComboCard.tsx:~42)`).

## Install

Needs Node 18+ on your PATH. In a terminal:

```sh
claude plugin marketplace add rahulshah5/claude-ui-feedback-plugin
claude plugin install ui-feedback@rahulshah5-plugins
```

Then restart any running Claude Code sessions, and put the overlay on your app (below).

To get updates: `claude plugin marketplace update rahulshah5-plugins`, then
`claude plugin update ui-feedback@rahulshah5-plugins`, and restart the sessions.

Working on the plugin itself? Add your clone as the marketplace instead
(`claude plugin marketplace add /path/to/clone`) so edits are picked up after an update and restart.

## Put the overlay on a page

**Option A: dev-only script (recommended).** Works in any browser and reads React component/source info.
For a Vite app, add this to `vite.config.ts`'s `plugins` (it is only applied by `vite dev`):

```ts
{
  name: 'claude-ui-feedback',
  apply: 'serve',
  transformIndexHtml: () => [
    { tag: 'script', attrs: { src: 'http://127.0.0.1:7777/overlay.js', defer: true }, injectTo: 'body' },
  ],
},
```

For anything else, load `http://127.0.0.1:7777/overlay.js` with a `<script>` tag in development only.
Press **Alt+Shift+C** or click the ✎ button at the bottom left to annotate.

Pages on `localhost`, `127.0.0.1` and `*.localhost` may talk to the bridge. To allow another origin, set
`UI_FEEDBACK_ORIGINS=https://myapp.test` in the environment Claude Code runs in.

**Option B: Chrome extension.** Works on any site (staging too) and attaches an element screenshot, but
can't see React internals. Open `chrome://extensions`, turn on Developer mode, **Load unpacked**, pick
`extension/`. Press **Alt+Shift+C** or click the extension icon. If a page also loads the script, the script
copy is used and the extension only forwards its shortcut.

## Use

1. Run `claude` in the project folder, and open the app in the browser.
2. Annotate: hover to highlight (**Alt+↑** selects the parent), click, type, **⌘↵**.
3. Claude picks the comments up (see hooks above), edits the code, and replies. Pins turn green (done),
   blue (needs info) or gray (won't fix); click a pin to read the reply.

## Settings (environment variables)

| Variable | Default | |
|---|---|---|
| `UI_FEEDBACK_PORT` | `7777` | Bridge port. Also change `SERVER` in `extension/background.js` and the script URL. |
| `UI_FEEDBACK_DIR` | `~/.claude-ui-feedback` | Store folder. |
| `UI_FEEDBACK_ORIGINS` | | Extra page origins allowed to call the bridge, comma separated. |
| `UI_FEEDBACK_AUTOWAKE` | `1` | `0` turns off waking the session on new comments. |
| `UI_FEEDBACK_DEBOUNCE_MS` | `6000` | Quiet period before waking, so a burst of comments arrives together. |

## Security notes

- The bridge binds to localhost and checks the Host header (DNS rebinding).
- API calls need an `X-UI-Feedback` header; browsers only send it cross-origin after a preflight, which the
  bridge approves only for allowed origins. Comment text reaches Claude as instructions, so keep the allowed
  origins to pages you control.
- No dependencies, Node 18+.

## License

MIT, see `LICENSE`.
