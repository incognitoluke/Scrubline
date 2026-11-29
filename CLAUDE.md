# Cue: notes for Claude

Cue is a live timeline studio for Hyperframes video projects, plus an MCP server so you can work on its review loop.
Read `README.md` first.

## Layout
- `src/server.mjs`: dependency-free Node server. It handles the API (`/api/project`, `/api/assets`, `/api/overrides`, `/api/comments`, `/api/events` SSE), serves the project and the UI, and watches files.
- `src/mcp.mjs`: MCP tools (`cue_project`, `cue_comments`, `cue_frame`, `cue_reply`, `cue_overrides`, `cue_set_override`). They talk to the server over HTTP (`CUE_URL`, default `http://localhost:4317`).
- `public/app.js`: the studio. It has one master clock, scenes mounted from `<template>`s, and layers from `timeline.getChildren()`. Overrides (text, styles, tokens, timing) are applied live. `window.CUE_STATIC` switches to the static demo mode (`tools/stage_demo.py`).
- `tools/overrides.py`: applies `overrides.json` to composition HTML. Both `tools/bake.py` and generators use it.
- `examples/northstar-launch/`: the sample project (a fictional company). Keep it small, original and render-clean.

## Working on a project's review comments (with the MCP server connected)
1. `cue_comments`: read the open comments.
2. For each one, `cue_frame` at its time to see what it points at, and `cue_project` to find the scene file.
3. Fix the source: the generator if there is one, otherwise the scene HTML. Use `cue_set_override` only for small text, colour or timing tweaks.
4. Check again with `cue_frame`, then `cue_reply` saying what you changed.

## Rules
- Keep element ids stable: layers, overrides, comments and retiming are keyed by them.
- Hyperframes projects must stay deterministic: no `Math.random`, `Date.now` or network at render time. Run `npx hyperframes lint` in the project after changes.
- The server has no dependencies; keep it that way. The UI is plain JS (no build step).
- Test changes with `npm start` plus `npm run smoke` (MCP), and look at the studio in a browser (Playwright is fine).
