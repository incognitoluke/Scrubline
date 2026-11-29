# Scrubline

**A live, layered timeline for code-built video, with Claude in the loop.**

Video made as code (HTML, CSS and GSAP timelines, rendered with [Hyperframes](https://hyperframes.heygen.com)) is easy for an AI agent to write and hard for a person to review. Scrubline gives you a Premiere-style studio over the real project, and gives Claude the same view through MCP:

- **The real film, live.** Scrubline runs the project's actual scenes (fonts, video, 3D, everything), so every frame matches the render. Play, scrub, step by frame or by beat.
- **Layers.** One track per scene, and under it every animated element, built from that scene's own GSAP timeline.
- **Retime by dragging.** Drag a layer's bars to move all of its animations; moves snap to quarter-beats.
- **Small edits in place.** Change a layer's text or colour, or the brand colours for the whole film.
- **Comments pinned to a time and a place.** Click the frame, type what should change. Claude reads them, looks at the exact frame, fixes the source and replies.
- **Live reload.** When Claude (or you) changes project files, the studio follows, keeping the playhead.
- **On your GitHub repo, on its own branch.** Each editing session works on a branch (`scrubline/<project>`). The studio shows the branch's commits and uncommitted files as they happen, with links to GitHub.
- **Private.** The studio runs on your computer, listens on localhost only, and opens only with the session's secret link.
- **Assets panel.** Every file the current scene uses.

![Scrubline studio](docs/scrubline-studio.png)

## Quick start: the Claude Code plugin

```
/plugin marketplace add incognitoluke/Scrubline
/plugin install scrubline@scrubline
```

Then, in Claude Code, inside your video project's repository:

```
/scrubline:open
```

Or just ask: *"Open this project in Scrubline."* Claude then does the following:

1. Finds the Hyperframes project in the repository. You can name another repo instead: a local path, `owner/name` or a GitHub URL (it's cloned to `~/.scrubline/repos/`).
2. Switches the working tree to the session branch `scrubline/<project>`, creating it from your current branch. Reopening later resumes the same branch.
3. Starts the studio and gives you its link, for example `http://localhost:4317/studio/?k=…`. The link also opens in your browser.

From there, ask for changes, or leave comments on the frame (press C, then click) and run `/scrubline:review`. Claude fixes each comment in the source, checks the frame, replies on the comment, and commits the round to the branch (`scrubline_checkpoint`). The studio follows all of it live: edits reload the picture, and commits show up in the **Branch** tab. When you're happy, ask Claude to push the branch and open a pull request.

The plugin has no npm dependencies. Node 20+ and `git` are all it needs. To grab frames (`scrubline_frame`), Claude also needs Playwright with Chromium: run `npm i playwright && npx playwright install chromium` in this folder or in your project.

### Privacy

- The studio listens on `127.0.0.1` only, so nothing else on your network can reach it.
- Every request needs the session's secret. The `?k=` in the link becomes an HttpOnly, SameSite=Strict cookie on your first visit, then is dropped from the address bar.
- Requests whose `Host` isn't localhost are refused, which blocks DNS-rebinding pages.
- The link dies when the session ends (`scrubline_close`, or when Claude Code exits). Each session gets a new secret.
- The studio needs Claude Code running on your own computer. In a cloud session the link points at the cloud machine, so it won't open for you.

### Without Claude

```bash
npm start                         # the sample project; prints its private link
npm start -- /path/to/project     # or SCRUBLINE_PROJECT=/path/to/project
```

**Windows:** the helper tools are Python scripts. Where the docs say `python3`, use `python` (or `py`). This includes the sample's `npm run bake` / `npm run render` scripts and `npm run demo`.

To connect Claude to a studio you started yourself, without the plugin, use the line `npm start` prints:

```bash
claude mcp add scrubline -e SCRUBLINE_URL=http://localhost:4317 -e SCRUBLINE_TOKEN=<token> -- node /absolute/path/to/scrubline/src/mcp.mjs
```

Or register it without the env vars and let Claude start sessions with `scrubline_open`, the same as the plugin.

## Studio controls

| | |
|---|---|
| Space | play / pause (the music is the clock) |
| ← / → | one frame (1/30 s) |
| Shift + ← / → | one beat (from the project's beat map) |
| Drag a layer's bars | retime the layer (snaps to ¼ beat; hold Alt for free timing) |
| Click the frame | select the layer under the cursor |
| C, or **+ Comment** | comment mode: click where something should change |
| Double-click a scene | zoom the timeline to it; **Fit** shows the whole film |

## How it works

```
 Claude Code ── MCP (stdio) ──► src/mcp.mjs ──┬── git (your credentials) ──► the session branch
                                               └── starts ──► src/studio.mjs ◄── HTTP / SSE (localhost + secret) ── studio (browser)
                                                                   │
                                                your repo's working tree, on the session branch:
                                                index.html, compositions/*.html, assets/,
                                                overrides.json, .scrubline/comments.json
```

- **`src/mcp.mjs`**. These are Claude's tools (below), served by a small dependency-free MCP implementation (`src/mcp-stdio.mjs`). `scrubline_open` starts one studio per Claude session, inside the MCP server's own process, so the studio lives exactly as long as the session.
- **`src/studio.mjs`** (no dependencies). It serves the project (with byte ranges, so video seeks) and the studio UI. It stores overrides and comments as JSON files in the project, and streams a live-reload event whenever a project file changes. It also polls the branch every 2 s, so commits, pushes and branch switches show up even when no project file changed.
- **`src/git.mjs`**. It resolves and clones repos, creates or resumes the session branch, reads branch state (commits since the base branch, uncommitted files, ahead and behind the remote), and makes checkpoint commits and pushes.
- **`public/app.js`**. It loads the project's own head scripts and styles, mounts each scene's `<template>`, and runs one master clock. It seeks each scene's timeline (`window.__timelines[id]`) and keeps `<video>` and `<audio>` in sync. Layers come from `timeline.getChildren()`: tweens are grouped by their target's id.
- **`overrides.json`** connects your hand edits to the code. The studio applies it live. For rendering, `tools/bake.py` writes a copy of a hand-written project with the edits applied. A generated project instead calls `tools/overrides.py` from its generator, so edits survive regeneration.
- Comments, replies and overrides are files in the project, so a checkpoint commits them with the work and they travel with the branch.

### Overrides

```json
{
  "text":   { "title-w1": "NORTHSTAR." },
  "styles": { "title-w1": { "color": "#FFB547" } },
  "tokens": { "--brand-accent": "#FFB547" },
  "timing": { "features:feat-card-board": -0.15 }
}
```

`timing` keys are `scene:elementId`; values are seconds. Each one shifts every tween whose target is that element or sits inside it. For renders, the bake step adds a small script that applies the shift when the scene registers its timeline. The studio sets `window.__scrublineLive` so that script stands aside, and nothing moves twice.

### MCP tools

| Tool | Purpose |
|---|---|
| `scrubline_open` | start or resume a session: repo (path, `owner/name` or URL), project, branch; returns the private studio link |
| `scrubline_status` | the link again, the branch, its commits and uncommitted files |
| `scrubline_checkpoint` | commit everything on the session branch, and optionally push it |
| `scrubline_close` | stop the studio (the branch stays) |
| `scrubline_project` | formats, sizes, scenes with start, end and source file |
| `scrubline_comments` | open (or all) comments: timecode, scene, element, point, text, replies |
| `scrubline_frame` | one frame as a PNG, exactly as the studio shows it |
| `scrubline_reply` | reply on a comment and (by default) resolve it |
| `scrubline_overrides` / `scrubline_set_override` | read or set text, colour, token and timing edits |

### REST API

All endpoints need the session secret (cookie, `Authorization: Bearer`, or `X-Scrubline-Token`).

`GET /api/project` · `GET /api/session` · `GET /api/git` · `GET /api/assets` · `GET|PUT /api/overrides` · `GET|POST /api/comments` · `PATCH /api/comments/:id` · `GET /api/events` (SSE: `change` and `git` events)

## What a project needs

1. A root `index.html` with `data-composition-id="main"`, `data-width`, `data-height` and `data-duration`, plus one mount per scene with `data-composition-src`, `data-start` and `data-duration` (standard Hyperframes).
2. Each scene file is a `<template>` whose script registers a paused GSAP timeline on `window.__timelines[<scene id>]`. Registering after an async load, such as a 3D model, is fine.
3. **Stable ids** on everything you want as a layer. Layers, edits, comments and retiming are all keyed by id.
4. Optional: a beat map at `beats/<audio file name>.json` (`{ "beatTimes": [...] }`) for beat stepping and snapping.
5. Optional: brand colours as hex custom properties on `:root`. The inspector lists them automatically.

More formats: any first-level folder with its own root `index.html` (for example `vertical/` for a 9:16 cut) shows up in the format switch.

`examples/northstar-launch/` is a small, complete example (three scenes, original icons, a synthesised beat track).

## Rendering with edits

```bash
python3 tools/bake.py examples/northstar-launch        # → examples/northstar-launch/dist/
cd examples/northstar-launch/dist && npx hyperframes render
```

## Hosted demo (no server)

```bash
npm run demo        # → demo-build/scrubline.html + files; host it on any static host
```

The demo runs the whole studio with your edits and comments saved in the viewer's browser. Live reload and MCP need the real server.

## Repository layout

```
.claude-plugin/       plugin + marketplace manifests
.mcp.json             the plugin's MCP server
skills/open/          /scrubline:open, which starts a session
skills/review/        /scrubline:review, which works through the comments
src/mcp.mjs           MCP server for Claude (sessions, branch, comments, frames)
src/mcp-stdio.mjs     minimal MCP-over-stdio implementation (no dependencies)
src/studio.mjs        studio server (overrides, comments, assets, live reload, branch state, access control)
src/git.mjs           git helpers (branch, state, checkpoint, push, clone)
src/server.mjs        `npm start`: a standalone studio
public/               the studio UI (index.html, app.js, app.css)
tools/overrides.py    apply overrides.json to composition HTML (for generators)
tools/bake.py         bake overrides into a render-ready copy of a project
tools/stage_demo.py   package a static, hostable demo
test/mcp-smoke.mjs    end-to-end session test, using the official MCP client
examples/northstar-launch/   sample project
```

## Limits (v0.1)

- Text edits replace the first text run of an element. Elements with mixed markup need an id on the inner node.
- Colour edits set `color` only.
- A tween that animates several layers at once moves with whichever one you drag.
- Scripted values (3D cameras, counters) show as one layer and can't be dragged yet.
- One person at a time; the last write wins. Comments are a JSON file in the project, so they're versioned with it.
- The studio follows the working tree, so it shows whatever branch is checked out. Don't switch branches in that checkout during a session; use a separate clone or worktree for other work.
- The studio runs where Claude Code runs. Cloud sessions can't hand you a link that opens on your computer.
- `scrubline_frame` needs Playwright, and Chromium with WebGL for 3D scenes.
- Some static hosts refuse `.glb` 3D models or block `data:` URLs. Serve models in a format your host allows.

## Roadmap

1. Pull requests: open one from the Branch tab, and map comments to pull-request review threads.
2. Trim and stretch layers, and retime individual tweens.
3. More property edits (position, scale, size), and swapping assets from the assets panel.
4. A render queue with progress, and side-by-side comparison of two renders.
5. Several people at once, with presence and threaded comments.

## License

MIT (see `LICENSE`; put your company name in it). The sample project's icons and audio are original and free to reuse.
