# Scrubline: notes for Claude

Scrubline is a live timeline studio for Hyperframes video projects, packaged as a Claude Code plugin. Each editing session runs on the user's GitHub repo, on its own branch, and gets a studio link: a private localhost studio (local mode), or the hosted studio reading the branch from GitHub (github mode, the default in cloud sessions; spec in `docs/github-mode.md`).
Read `README.md` first.

## Layout
- `.claude-plugin/`, `skills/`: the plugin (marketplace and plugin manifests, with the MCP server declared in `plugin.json`, and the `/scrubline:open` and `/scrubline:review` skills). Validate with `claude plugin validate .`. Don't add a root `.mcp.json`: Claude Code would load it as project config, where `${CLAUDE_PLUGIN_ROOT}` is unset.
- `src/mcp.mjs`: MCP tools (`scrubline_open`, `scrubline_status`, `scrubline_checkpoint`, `scrubline_close`, `scrubline_project`, `scrubline_comments`, `scrubline_frame`, `scrubline_reply`, `scrubline_overrides`, `scrubline_set_override`). `scrubline_open` starts the studio in-process. Without a session, `SCRUBLINE_URL` and `SCRUBLINE_TOKEN` attach the tools to a studio started with `npm start`.
- `src/mcp-stdio.mjs`: a minimal MCP stdio server. The plugin runs from a checkout without `npm install`, so the runtime must stay dependency-free.
- `src/studio.mjs`: `createStudio()`. It serves the API (`/api/project`, `/api/session`, `/api/git`, `/api/assets`, `/api/overrides`, `/api/comments`, `/api/events` SSE), the project and the UI. It watches files, polls git, and enforces access (127.0.0.1, loopback `Host`, session token as a cookie, bearer header or `?k=`).
- `src/git.mjs`: repo, branch, state, checkpoint, push and clone helpers (they shell out to `git`), plus github mode's sync (fetch + `merge --autostash`), push-with-retry, commit-these-paths and merge-driver setup.
- `src/merge-json.mjs`: git merge driver for `overrides.json` and `.scrubline/comments.json` (comments by id, overrides by key). GitHub-mode sessions register it in `.git/config` and `.git/info/attributes`, never in committed files.
- `public/github.js`, `public/sw.js`: the hosted studio's GitHub adapter (stands in for the server's API; writes are commits through the contents API; polls the branch) and its service worker (serves project files from a commit). `tools/stage_hosted.mjs` builds `_site/`; `.github/workflows/pages.yml` deploys it.
- `src/server.mjs`: `npm start`, a standalone studio that prints its private link.
- `public/app.js`: the studio. It has one master clock, scenes mounted from `<template>`s, and layers from `timeline.getChildren()`. Overrides (text, styles, tokens, timing) are applied live, and the Branch tab follows `git` SSE events. `window.SCRUBLINE_STATIC` switches to the static demo mode (`tools/stage_demo.py`).
- `tools/overrides.py`: applies `overrides.json` to composition HTML. Both `tools/bake.py` and generators use it.
- `examples/northstar-launch/`: the sample project (a fictional company). Keep it small, original and render-clean.

## Working on a project's review comments (with the MCP server connected)
0. `scrubline_open` (once per session): give the user the `studio_link` exactly as returned.
1. `scrubline_comments`: read the open comments.
2. For each one, `scrubline_frame` at its time to see what it points at, and `scrubline_project` to find the scene file.
3. Fix the source: the generator if there is one, otherwise the scene HTML. Use `scrubline_set_override` only for small text, colour or timing tweaks.
4. Check again with `scrubline_frame`, then `scrubline_reply` saying what you changed.
5. `scrubline_checkpoint` to commit the round on the session branch. Push only when the user asks.

## Rules
- Keep element ids stable: layers, overrides, comments and retiming are keyed by them.
- Hyperframes projects must stay deterministic: no `Math.random`, `Date.now` or network at render time. Run `npx hyperframes lint` in the project after changes.
- The server and the MCP server have no runtime dependencies; keep it that way (the MCP SDK is a dev dependency, for the smoke test only). The UI is plain JS (no build step).
- The local studio must stay private: localhost only, with every route behind the session token. The hosted studio has no secret of its own: GitHub's permissions are the access control, and it only ever sends the user's token to the GitHub API (`api=` overrides are honoured on localhost only, for tests).
- Test changes with `npm run smoke` (local mode: a full session in a throwaway git repo, using the official MCP client) and `npm run test:github` (github mode end to end: MCP in "cloud" mode, the hosted studio in Chromium, and `test/fake-github.mjs` standing in for GitHub). Look at the studio in a browser too (Playwright is fine).
