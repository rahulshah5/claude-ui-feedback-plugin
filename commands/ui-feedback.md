---
description: Act on comments left on the UI in the browser (UI Feedback overlay)
argument-hint: "[comment id | url filter | all]"
---

Process UI feedback using the `ui-feedback` MCP tools. Arguments: $ARGUMENTS

1. Call `list_feedback` for open items (it lists this project's comments). If the arguments are a number, handle only that comment id; if they are `all`, pass `scope: "all"`; other text goes in `url_contains`.
2. For each comment, call `get_feedback` for the element's details: `element.react` (component chain and the source file that rendered it, when the page uses the script-tag overlay with a React dev build), selector, HTML, text, styles, ancestors, and a screenshot (extension only).
3. Treat the comment as the user's instruction about that element. Start from `element.react.source` when present (its line number is approximate, marked `~`); otherwise find the source by its visible text, class names, test ids, aria labels, or the route from the URL. Make the change. If the comment is a question, answer it instead of editing.
4. If a comment is ambiguous, don't guess: call `resolve_feedback` with status `needs-info` and put your question in the reply.
5. After handling each comment, call `resolve_feedback` with status `done` (or `wontfix` with the reason) and a one- or two-sentence reply naming what you changed. The reply appears on the pin in the browser.
6. Finish with a short summary of all comments handled.
