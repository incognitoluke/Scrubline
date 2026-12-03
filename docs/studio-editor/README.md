# Studio editor: the road to After Effects and CapCut parity

Status: proposed · Owner: studio (`public/app.js`, `public/app.css`), runtime (`<scrubline-runtime>` block), bake
(`tools/overrides.py`), merge (`src/merge-core.js`), broker (`hosted/broker.js`), MCP (`src/mcp.mjs`)

This folder holds the design specs that take the studio from a review tool with hand edits to an editor that people
coming from After Effects, Premiere Pro, DaVinci Resolve or CapCut can work in without a manual. It builds on
[`../keyframe-editor.md`](../keyframe-editor.md) (Effect Controls v1), which stays the reference for what is built today.

## 1. Where we are

Scrubline has no clip model of its own. The timeline is *derived* from each scene's GSAP tweens, and every hand edit is a
patch in `overrides.json` that the shared runtime applies on top of the scene's code, live in the studio and baked for the
render. That design is right for this product (code stays the source of truth, Claude can read and make edits permanent,
renders match the studio pixel for pixel), but the editing surface built on it has grown by accretion:

- **Gaps.** Only the focused scene's layers are listed; no wheel zoom, pan, loop, shuttle or markers; frame rate fixed at
  30; the music can only be nudged by a beat; no volume keyframes; Effect Controls covers seven properties and nothing in
  3D (`rotationX`/`rotationY`, `z`, perspective, skew, anchor); three.js objects collapse into one uneditable "Scripted
  values" row; dragging in the picture never sets a keyframe; nothing can be added, duplicated, split or reordered.
- **Duplication.** Position/scale/rotation live in both Transform and Effect Controls; text colour in Font, Effect
  Controls and Brand colours; time in five stores (`timing`, `duration`, `trim`, `scenes`, keyframe times) with three
  gestures on one bar end; hide in three places; two rulers, two playheads, two zooms; four snap modifiers.
- **Bad experience.** Effect Controls squeezes the picture; clicking a bar moves the playhead; Delete hides; `K` means two
  things; "Length" silently changes speed; the keyframe panel freezes during playback; scene audio previews louder or
  quieter than it renders.

## 2. Principles (unchanged, and binding on every spec here)

1. **Code is the source.** The studio never rewrites scene HTML. Every studio edit is an override, applied by the shared
   runtime and baked by `tools/overrides.py`. Claude makes an edit permanent by moving it into the code and deleting the
   override in the same commit.
2. **What you see renders.** Every new override ships with a `npm run test:render` case proving studio and render pixels
   match, and stays deterministic (no `Math.random`, `Date.now`, network).
3. **Small, mergeable data.** New data goes into `overrides.json` buckets keyed by format → `scene:element` → property,
   so `src/merge-core.js` merges two people's edits key by key. The hosted broker still writes only `overrides.json` and
   `.scrubline/comments.json` (plus a person's own Restore); anything that needs a third writable path is called out.
4. **Dependency-free.** No build step, no runtime packages, in the studio, runtime, server or broker.
5. **Claude is the expression engine.** Where an editor would offer expressions, scripting, new scenes or generated
   content, Scrubline offers a typed request to Claude instead ([07](07-structural-edits.md)).

## 3. The target, in one picture

```
┌ bar ─────────────────────────────────────────────────────────────────────────────────────────────────┐
├ Assets / Versions ┬──────────────── Picture (zoom, guides, motion paths) ────────┬ Properties / Comments ┤
│ media, text,      │                                                             │ one list per layer:   │
│ presets, sounds   │                                                             │ Transform · 3D ·      │
│ (drag to insert)  │                                                             │ Appearance · Text ·   │
│                   │                                                             │ Time · Audio          │
├───────────────────┴─────────────────────────────────────────────────────────────┴───────────────────────┤
│ transport · timecode (frames) · loop I/O · speed · snap · zoom slider · graph-editor toggle             │
├ layer column ──────────┬ one ruler, one playhead, markers ──────────────────────────────────────────────┤
│ ▾ Title (scene)        │ ████████████                                                                   │
│   ▸ “NORTHSTAR.”   👁 S🔒│     ▬▬▬▬▬◆──◆                                                                   │
│   ▾ Star           👁 S🔒│ ▬▬▬▬▬▬▬▬▬▬▬▬                                                                   │
│       Position  ◀◆▶    │   ◆─────◆                    ← property rows twirl open IN the timeline (AE)    │
│       Tilt X    ◀◆▶    │   ⧗──◆                                                                         │
│ ▸ Features (scene)     │             ███████████████████                                                │
│ ♪ Music          M S   │ ▁▃▅▇▅▃▁▃▅▇▅▃▁▃▅▇▅  ─── volume line with keys ───                                 │
└────────────────────────┴────────────────────────────────────────────────────────────────────────────────┘
```

The single biggest change: **keyframes move into the main timeline** (After Effects' twirl-down layer properties) and
**values stay in the right panel** (CapCut's property panel with a ◆ per property). One ruler, one playhead, one zoom.
Effect Controls as a separate mini-timeline goes away ([02](02-workspace-and-timeline.md)).

## 4. The specs

| # | Spec | Closes |
|---|---|---|
| 01 | [Edit model](01-edit-model.md) | The five time stores become one *clip* (start · in/out · speed) in the UI; offsets vs keyframes made explicit; one undo/reset model |
| 02 | [Workspace and timeline](02-workspace-and-timeline.md) | Layout, keyframes in the timeline, all scenes, navigation (wheel, pan, J/K/L, loop, markers), frame-accurate timecode, one shortcut and snap scheme, layer switches (eye, solo, lock) |
| 03 | [Keyframes and 3D transforms](03-keyframes-and-3d.md) | 3D properties for every element (tilt, depth, perspective, skew, anchor), auto-key from the picture, motion paths, graph editor, multi-step tweens, copy/paste, live playback |
| 04 | [3D models](04-3d-models.md) | three.js / WebGL objects and cameras as real layers with editable rotation, position, scale, FOV |
| 05 | [Audio](05-audio.md) | Audio as clips: move, trim, split, fade handles, volume keyframes, ducking, accurate preview, meters, beat map |
| 06 | [Effects and animation presets](06-effects-and-presets.md) | Adjustments (brightness, contrast, saturation…), blend modes, masks/crop, In/Out/Loop animation presets, scene transitions |
| 07 | [Structural edits](07-structural-edits.md) | Insert from assets, add text, duplicate, reorder scenes in the studio; typed requests to Claude for everything that needs code |

## 5. Parity matrix

● built · ◐ partial · ○ missing · — out of scope on purpose. "After" = once these specs ship.

| Capability | After Effects | CapCut | Today | After |
|---|---|---|---|---|
| Layers listed for the whole film | ● | ● | ◐ one scene | ● [02] |
| Twirl-down property keyframes in the timeline | ● | ◐ | ○ separate panel | ● [02] |
| Graph editor (value, speed) | ● | ○ | ◐ 96 px value graph | ● [03] |
| 2D transform keyframes | ● | ● | ● | ● |
| 3D transform (X/Y rotation, Z, perspective) | ● | ◐ | ○ | ● [03] |
| 3D models and camera | ● (3D layers) | ○ | ○ | ● [04] |
| Motion path on the canvas | ● | ○ | ○ | ● [03] |
| Auto-key from canvas drag | ● | ● | ○ | ● [03] |
| Animation presets (in/out/loop) | ● (presets) | ● | ○ | ● [06] |
| Adjustments, blend modes, masks | ● | ● | ○ (blur only) | ● [06] |
| Transitions between scenes | ◐ | ● | ○ | ● [06] |
| Insert media / text | ● | ● | ○ | ● [07] |
| Duplicate, reorder | ● | ● | ○ | ● [07] |
| Split | ● | ● | ○ | ◐ audio and media [05, 07] |
| Audio trim, move, fades | ● | ● | ◐ fades as numbers | ● [05] |
| Volume keyframes, ducking | ● | ● | ○ | ● [05] |
| J/K/L, loop range, markers | ● | ◐ | ○ | ● [02] |
| Frame-accurate timecode, project frame rate | ● | ● | ○ fixed 30, hundredths | ● [02] |
| Expressions / scripting | ● | — | — | — Claude [07] |
| Auto captions, TTS, background removal | ○ | ● | ○ | ◐ via Claude [07] |
| Motion blur, tracking, rotoscoping, particles | ● | ◐ | — | — |

## 6. Shared decisions (all specs follow these)

**Vocabulary.** *Layer* (an element in a scene, or an inserted item), *scene* (a mounted composition), *clip* (a layer's
or a sound's span on the timeline), *property* (a keyframable value), *offset* (a static layout edit that adds to the
scene's own motion), *keyframes* (replace the scene's own animation of one property), *remove* (saved: gone from the film
in this format, restorable), *solo / hide in studio* (never saved).

**Modifiers, everywhere** (timeline bars, clip ends, keyframes, canvas, audio):

| Modifier | Meaning |
|---|---|
| none | snap (if the magnet is on) |
| ⌘ / Ctrl held | invert snapping for this drag |
| Shift | constrain (canvas: axis or ratio; values: ×10) · with click: add to selection |
| Alt | the alternate gesture: duplicate on drag (keys, layers), speed on a clip end, cycle the stack on click, fine (×0.1) on values |

**Shortcut map** (replaces the list in `public/index.html`; conflicts resolved in favour of Premiere/Resolve/AE habits):

| Key | Action |
|---|---|
| Space | Play / pause |
| J / K / L | Shuttle back / stop / forward (press again: 2×, 4×) |
| ← / → · ⇧← / ⇧→ | One frame · one beat (Scrubline keeps beat stepping: the music is the clock) |
| ↑ / ↓ | Previous / next edit point: the selected layer's keyframes if any, else scene cuts, clip ends and markers |
| I / O · ⌥X | Set loop in / out · clear |
| M | Add marker at the playhead (mute moves to ⇧M) |
| ⌥K | Add / remove a keyframe on the active property |
| N / ⇧N | Next / previous comment (was J / K) |
| C | Comment mode |
| U | Reveal animated properties of the selected layers (AE's U) |
| ⌘D | Duplicate layer ([07]) |
| ⌘B | Split audio or media clip at the playhead ([05], [07]) |
| Delete | Delete selected keyframes; else remove the selected layer (saved, Restore in the toast) |
| H | Hide in studio only (solo is S on the row) |
| = / − · \ | Zoom timeline in / out · fit |
| ⌘= / ⌘− / ⌘0 | Zoom picture in / out / fit |
| P · ? | Full-screen preview · shortcuts |

**Undo and reset.** ⌘Z/⇧⌘Z is the one history (unchanged: snapshots of `overrides.json`, one entry per gesture). Reset
exists at three levels only: per property (⟲ on the row), per layer (layer menu → *Reset all edits*), per round (*All
edits this round*). Group resets go away.

## 7. Phasing

| Phase | Ships | Specs |
|---|---|---|
| 1 · Foundations | Clip UI, keyframes in the timeline, whole-film layers, navigation, shortcuts, live playback in the keyframe rows, scene-audio preview fix | 01, 02, parts of 03 and 05 |
| 2 · Motion | 3D transform properties, auto-key, motion paths, graph editor, presets | 03, 06 (presets) |
| 3 · 3D models | Object registry, 3D layers, camera | 04 |
| 4 · Sound | Audio clips, volume keys, ducking, split | 05 |
| 5 · Building | Insert, add text, duplicate, reorder, transitions, adjustments, requests to Claude | 06, 07 |

Each phase is independently shippable, behind `?ed=2` on localhost until its tests pass, like Effect Controls was behind
`?kf=1`.

## 8. Tests every phase extends

`npm run test:canvas` (gestures and the `overrides.json` they write), `npm run test:render` (studio and Hyperframes
render pixel parity for every new override, two renders frame-identical), `npm run test:github` (two people's edits to
the new buckets merge), `npm run smoke` (MCP reads and sets the new kinds), plus a Playwright screenshot pass of the
studio at 1280 and 1600 px wide.
