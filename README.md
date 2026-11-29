# Scrubline

**A live, layered timeline for code-built video, with Claude in the loop.**

Video made as code (HTML, CSS and GSAP timelines, rendered with [Hyperframes](https://hyperframes.heygen.com)) is easy for an AI agent to write and hard for a person to review. Scrubline gives you a Premiere-style studio over the real project, and gives Claude the same view through MCP:

- **The real film, live.** Scrubline runs the project's actual scenes (fonts, video, 3D, everything), so every frame matches the render. Play, scrub, step by frame or by beat.
- **Layers.** One track per scene, and under it every animated element, built from that scene's own GSAP timeline.
- **Retime by dragging.** Drag a layer's bars to move all of its animations; moves snap to quarter-beats.
- **Small edits in place.** Change a layer's text or colour, or the brand colours for the whole film.
- **Comments pinned to a time and a place.** Click the frame, type what should change. Claude reads them, looks at the exact frame, fixes the source and replies.
- **Live reload.** When Claude (or you) changes project files, the studio follows, keeping the playhead.
- **Assets panel.** Every file the current scene uses.

![Scrubline studio](docs/scrubline-studio.png)

## Quick start

```bash
npm install          # MCP SDK + zod. Playwright is optional (needed for the scrubline_frame tool)
npm start            # opens the sample project → http://localhost:4317/studio/
```

Then open http://localhost:4317 in your browser (it redirects to the studio).

**Windows:** the helper tools are Python scripts. Where the docs say `python3`, use `python` (or `py`). This includes the sample's `npm run bake` / `npm run render` scripts and `npm run demo`.

Open your own project: `SCRUBLINE_PROJECT=/path/to/your/project npm start`.

### Connect Claude Code

With the studio running:

```bash
claude mcp add scrubline -- node /absolute/path/to/scrubline/src/mcp.mjs
```

Then, for example: *"Go through the open Scrubline comments, fix each one in the source, and reply on it."*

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
 Claude Code ── MCP (stdio) ──► src/mcp.mjs ── HTTP ──► src/server.mjs ◄── HTTP / SSE ── studio (browser)
                                                            │
                                         your project on disk (a git repo):
                                         index.html, compositions/*.html, assets/,
                                         overrides.json, .scrubline/comments.json
```

- **`src/server.mjs`** (no dependencies). It serves the project (with byte ranges, so video seeks) and the studio UI. It stores overrides and comments as JSON files in the project, and streams a live-reload event whenever a project file changes.
- **`public/app.js`**. It loads the project's own head scripts and styles, mounts each scene's `<template>`, and runs one master clock. It seeks each scene's timeline (`window.__timelines[id]`) and keeps `<video>` and `<audio>` in sync. Layers come from `timeline.getChildren()`: tweens are grouped by their target's id.
- **`src/mcp.mjs`**. These are Claude's tools (below). `scrubline_frame` opens the studio's frame mode in headless Chromium and returns a PNG.
- **`overrides.json`** connects your hand edits to the code. The studio applies it live. For rendering, `tools/bake.py` writes a copy of a hand-written project with the edits applied. A generated project instead calls `tools/overrides.py` from its generator, so edits survive regeneration.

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
| `scrubline_project` | formats, sizes, scenes with start, end and source file |
| `scrubline_comments` | open (or all) comments: timecode, scene, element, point, text, replies |
| `scrubline_frame` | one frame as a PNG, exactly as the studio shows it |
| `scrubline_reply` | reply on a comment and (by default) resolve it |
| `scrubline_overrides` / `scrubline_set_override` | read or set text, colour, token and timing edits |

### REST API

`GET /api/project` · `GET /api/assets` · `GET|PUT /api/overrides` · `GET|POST /api/comments` · `PATCH /api/comments/:id` · `GET /api/events` (SSE)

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
src/server.mjs        studio server (overrides, comments, assets, live reload)
src/mcp.mjs           MCP server for Claude
public/               the studio UI (index.html, app.js, app.css)
tools/overrides.py    apply overrides.json to composition HTML (for generators)
tools/bake.py         bake overrides into a render-ready copy of a project
tools/stage_demo.py   package a static, hostable demo
test/mcp-smoke.mjs    drives the MCP server the way Claude does
examples/northstar-launch/   sample project
```

## Limits (v0.1)

- Text edits replace the first text run of an element. Elements with mixed markup need an id on the inner node.
- Colour edits set `color` only.
- A tween that animates several layers at once moves with whichever one you drag.
- Scripted values (3D cameras, counters) show as one layer and can't be dragged yet.
- One person at a time; the last write wins. Comments are a JSON file in the project, so they're versioned with it.
- `scrubline_frame` needs Playwright, and Chromium with WebGL for 3D scenes.
- Some static hosts refuse `.glb` 3D models or block `data:` URLs. Serve models in a format your host allows.

## Roadmap

1. GitHub mode: open a repo and branch, follow Claude's pushes, and map comments to pull-request review threads.
2. Trim and stretch layers, and retime individual tweens.
3. More property edits (position, scale, size), and swapping assets from the assets panel.
4. A render queue with progress, and side-by-side comparison of two renders.
5. Several people at once, with presence and threaded comments.

## License

MIT (see `LICENSE`; put your company name in it). The sample project's icons and audio are original and free to reuse.
