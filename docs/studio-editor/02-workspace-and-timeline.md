# 02 · Workspace and timeline

Status: proposed · Part of [Studio editor](README.md) · Phase 1 · Depends on [01](01-edit-model.md)

## 1. Why

- Effect Controls is a second timeline inside the right panel: its own ruler, playhead and zoom, and it widens the panel
  to 640 px, shrinking the picture (`ecWide`).
- The main timeline lists only the focused scene's layers (`renderTimeline` filters `S.layers` by `S.focus`), and the
  rows swap as the playhead crosses a cut.
- Navigation is buttons only: no wheel or pinch zoom, no pan, no loop, no shuttle, no markers. Timecode shows hundredths
  and the studio assumes 30 fps (`const FPS = 30`) whatever the project's frame rate (the export uses the format's).
- Layer rows have a studio-only eye that looks like AE's (saved) eye; no solo, no lock.
- Four snap modifiers, two meanings of `K`, mute on `M`.

## 2. Decisions

1. **Keyframes live in the main timeline.** A layer row twirls open (▸) to show its property rows, each with its keys on
   the same ruler as everything else. The separate Effect Controls track is removed; the inspector keeps the value
   controls. This is After Effects' model, and it gives keyframes the full width of the screen.
2. **The right panel stays 360 px** (resizable 300–520 px, as today). It never widens on its own.
3. **The whole film is listed**: one collapsible group per scene, in film order; the scene under the playhead is expanded
   by default, others collapsed to a single summary row (their layers' union as a thin bar). *Expand all* / *Collapse
   all* in the column header menu.
4. **Frame-accurate.** The studio reads each format's frame rate (as `tools/export.mjs` does) and drops `FPS = 30`.
   Timecode shows `MM:SS:FF` by default (`HH:MM:SS:FF` past an hour); a click on it cycles *frames · seconds · beats*.
5. **Layer switches match editors.** Eye = *Remove from the film* (saved, the `hidden` bucket, restorable). Solo (S) and
   Hide-in-studio (H key, a dimmed eye-with-slash) are studio-only and say so. Lock (🔒) prevents selection and drags in
   the picture and timeline (studio-only, `sessionStorage`).

## 3. Layout

| Region | Contents | Size |
|---|---|---|
| Left | Assets · Versions (+ Presets, Text in [06], [07]) | 260 px, 200–480, collapsible `[` |
| Centre | Picture, view bar (format, comment, compare, preview, picture zoom, guides toggle) | the rest |
| Right | **Properties** (was Edit) · Comments | 360 px, 300–520, collapsible `]` |
| Bottom | Transport bar + timeline | 300 px default, 160–70 % of the window, collapsible `\` |

Under 1280 px wide, the right panel opens over the picture as a drawer instead of squeezing it.

## 4. Transport bar

```
⏮ ◀| ▶ |▶ ⏭  00:05:12 / 00:11:09  · Beat 8 · Features   [⟲ loop 00:02:00–00:04:15 ×]  [1×▾]  🧲  ⊖ ━━━●━━ ⊕  ⤢   📈   🔈━━●  ⌨
```

- Loop range: set with I / O or by dragging on the ruler's top strip; shown as a tinted band on the ruler; ⟲ toggles
  looping; × clears (⌥X).
- Playback speed menu: 0.25×, 0.5×, 1×, 2× (studio only; audio pitch-preserved via `preservesPitch`).
- Zoom slider (log scale) replaces −/Fit/+; ⤢ fits (also `\`).
- 📈 toggles the graph editor ([03] §6).

## 5. Timeline

### 5.1 Ruler

- Ticks adapt to zoom down to single frames; labels in the timecode mode chosen (§2.4).
- **Markers**: M adds one at the playhead; double-click to name and colour it; drag to move; they snap like edges.
  Stored as comments with `kind: "marker"` in `.scrubline/comments.json` (no new writable file for the broker; merged by
  id like comments). Markers are not shown in the Comments list and never reach Claude as review comments unless they
  carry text and the person ticks *Ask Claude*.
- Comment pins stay on the ruler (numbered), as today.
- Beat grid: faint lines at every beat when the music has a beat map, stronger every bar (4 beats).

### 5.2 Rows

```
┌──────────────────────────────────────────┬──────────────────────────────
│ ▾ ▣ Features              3 edits  ⋯    │ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓ (scene bar)
│   ▸ 👁 S 🔒 T  “PLAN.”      ●           │      ▬▬▬▬▬▬▬▬▬▬
│   ▾ 👁 S 🔒 T  “SHIP.”      ●  ⏱80%     │        ▬▬▬▬▬◆▬▬◆▬▬
│        ⏱ Position     ◀◆▶   960, 540   │        ◆────────◆
│        ⏱ Tilt X       ◀◆▶   −90°       │        ⧗──◆
│        ○ Opacity                       │
│   ▸ 👁 S 🔒 ▢  Card · Boards            │          ▬▬▬▬▬▬▬▬▬▬
│ ▸ ▣ Outro                               │                       ▓▓▓▓▓▓▓▓▓▓▓
│ ♪ Music        M S       −3.0 dB        │ ▁▃▅▇▅▃▁▃▅▇▅▃▁▃▅▇▅▃   (see 05)
└──────────────────────────────────────────┴──────────────────────────────
```

- Layer row: twirl, eye, solo, lock, kind icon, name, edit dot, badges (speed, trim), ⋯ menu. The id is shown on hover
  and in the inspector, not in the row (today's `<code>` id crowds the name).
- Property rows (twirled open): stopwatch, name, ◀◆▶ navigator, current value (scrubbable), and their keys on the right.
  By default only **animated** properties are shown (AE's `U`); *Show all properties* in the row menu.
- Audio lanes move to the bottom of the timeline (CapCut's order: picture above, sound below), with a draggable divider.
- Row height 28 px; property rows 24 px; the column is resizable (today's labels splitter) and remembers its width.
- Virtualised rendering: only rows in view are built (today `renderTimeline` rebuilds all HTML on every change; with
  all scenes listed this must become incremental: keyed row nodes, update attributes, not `innerHTML`).

### 5.3 Keyframes on the main timeline

Everything Effect Controls does today moves here, with the same code paths (`kfTracks`, `kfWrite`, `ecMoveKeys`,
`ecMenu`): click, Shift/⌘-click, **marquee** drag on empty track, drag with snapping, Alt-drag to duplicate, ←/→ nudge,
Delete, right-click interpolation menu, double-click to go to. The layer bar's own diamonds (today display-only
`.scrubline-kfm`) become a summary row: dragging one moves every key at that time.

### 5.4 Navigation

| Input | Action |
|---|---|
| Wheel | Scroll rows vertically |
| Shift+wheel, trackpad horizontal | Pan in time |
| ⌘/Ctrl+wheel, pinch | Zoom about the pointer |
| Drag on the ruler | Scrub (as today); top 6 px strip: set the loop range |
| Middle-drag / Space+drag | Pan |
| `=` / `−` / `\` | Zoom in / out about the playhead / fit |
| Double-click a scene bar | Zoom to it (as today) |

The view follows the playhead during playback (page-flip when it leaves the view; *Follow playhead* toggle in ⋯).

## 6. Properties panel (right)

Replaces the Edit tab. One list for the selected layer, in this order, each section collapsible and remembered:

1. **Header**: name, kind chip, id, scene, ⋯ layer menu ([01] §6).
2. **Time** ([01] §5).
3. **Transform**: Position, Scale (uniform toggle → W/H), Rotation, Anchor point, Opacity. Each row: stopwatch, value,
   ◆ (add/remove key at playhead, CapCut's diamond), ⟲. Caption per [01] decision 3.
4. **3D** ([03]): Tilt X, Tilt Y, Depth, Perspective, Skew; shown when the element or its scene uses 3D, or via *Add 3D*.
5. **Appearance**: Fill / Text colour (with brand swatches), Blur, adjustments and blend mode ([06]).
6. **Text** (text layers): content, font, size, tracking, leading, alignment, case; text box width.
7. **Audio** (sound lanes, [05]).

*Brand colours · whole film* moves out of the per-layer panel into the bar's ⋯ menu → *Brand colours* dialog (it isn't
a property of the selected layer). Text colour then has one home (Appearance), with the brand swatches inline.

## 7. Picture

- Zoom: Fit, 50 %, 100 %, 200 % and ⌘= / ⌘− / ⌘0; pan with Space+drag when zoomed.
- Guides: title-safe and action-safe overlays, centre lines, rule-of-thirds (toggle menu in the view bar).
- Preview resolution: Full / Half / Quarter for heavy scenes (scales the stage render, not the export).
- Motion paths for the selected layer ([03] §5).

## 8. Bad-experience fixes folded in

| Today | Change |
|---|---|
| Clicking a bar seeks into it | Selects only ([01] §4) |
| Effect Controls freezes while playing (`ecTick` debounces with `clearTimeout` on every seek, so it only fires on pause) | Property rows update in place every animation frame: move the playhead node and patch value text; no re-render during playback |
| `K` is next comment and next keyframe | N/⇧N for comments, ↑/↓ for edit points, J/K/L shuttle (README §6) |
| `M` mutes | ⇧M; `M` adds a marker |
| Four snap modifiers | ⌘/Ctrl inverts snapping in every drag (README §6) |
| Timeline opens at an unexpected zoom (111 % seen on the sample) | Open fitted, or at the view saved for this project (`localStorage`) |
| Layer-name column clipped after selecting the music lane with the old wide panel | Goes away with decision 2; regression screenshot in tests |

## 9. Accessibility

Rows are a `treegrid` (layers → properties); keys are buttons with labels as in the keyframe spec §4; all gestures have
keyboard equivalents (↑/↓ rows, →/← twirl, Enter select, ⌥K key, arrows nudge). Colour is never the only signal.

## 10. Build order

1. Incremental, keyed rendering of timeline rows (prerequisite for listing every scene).
2. Whole-film scene groups; audio lanes at the bottom.
3. Property rows in the timeline; move EC interactions; remove EC panel and `ecWide`.
4. Properties panel restructure; Brand colours dialog.
5. Navigation (wheel/pinch/pan, zoom slider), loop, speed, J/K/L, markers, frame-rate timecode.
6. Layer switches (eye saved, solo, lock); shortcut map; picture zoom and guides.

## 11. Tests

`test:canvas`: twirl a layer, drag a key on the main timeline, marquee-select, Alt-drag duplicate; wheel zoom keeps the
time under the pointer fixed; loop playback wraps; markers write `kind: "marker"` comments; eye writes `hidden`, solo
writes nothing. A 25 fps fixture: timecode frames and ←/→ steps are 1/25 s. Screenshots at 1280 and 1600 px.
Performance budget: 40 layers × 6 animated properties, playback at ≥ 50 fps in Chromium on the test machine.

## Built (pass 1: navigation, transport, shortcuts, markers, switches)

- **Frame rate.** `FPS` is read at boot from the format's `data-fps` on its main composition (as `tools/export.mjs`
  `formatsIn` does; 30 when absent) and drives ←/→ (`stepFrame`, on the frame grid), free snapping and the keyframe
  nudges. Timecode is `MM:SS:FF` (`HH:` past an hour); a click cycles frames · seconds · beats (beats only with a beat
  map), remembered in `localStorage` (`scrubline.tc`). The ruler's ticks go down to single frames and label in that mode
  (beats: on the beat map's beats and bars).
- **Navigation.** Wheel scrolls rows (native); Shift+wheel and sideways swipes pan; ⌘/Ctrl+wheel and pinch zoom about
  the pointer (`zoomAt`); middle-drag and Space+drag pan (`panTo`). `=` / `−` zoom about the playhead. The transport's
  − / slider (log scale) / + / ⤢ replace − / Fit / +. The view opens fitted, or at the view saved per project and
  format (`scrubline.view.<project>.<format>`), and follows the playhead a page at a time while playing.
- **`\` resolved:** `\` fits the film (the shortcut map, Premiere's habit); hiding the timeline moved to **⇧\\** (the
  collapse button says so). `F` still fits, as an alias.
- **Space** now toggles play on release, so Space+drag can pan without starting playback.
- **Loop** (studio only, never saved): I / O at the playhead, drag on the ruler's top 6 px strip, ⟲ toggles (with no
  range it loops the current scene), × or ⌥X clears; playback wraps in both directions.
- **Speed and shuttle:** a 0.25× · 0.5× · 1× · 2× menu (`audio.preservesPitch`); J / K / L play backwards / stop /
  forwards, pressed again 2× then 4× (backwards, the picture plays and the sound waits).
- **Markers:** M adds one at the playhead; drag to move (snaps to the playhead, cuts, other markers and the beat grid;
  ⌘/Ctrl inverts); double-click to name, colour or remove. Stored in `.scrubline/comments.json` as
  `{ id, kind: "marker", t, format, label, color, author, created }`: no `n` (`numbered`/`nextN` in
  `src/merge-core.js` skip markers), no status; merged by id like comments. Written by the local studio
  (`POST /api/comments`, `PATCH`/`DELETE /api/comments/<id>`, markers only), the broker (`comment.add` with
  `kind: "marker"`, `comment.update` with `marker` or `remove`, markers only: still only the two data files) and the
  static demo. Left out of the Comments list (`S.comments` excludes them; `S.markers` holds them), of the dashboard's
  counts, and of `scrubline_comments` / `scrubline_plan`. Bar edges snap to markers too.
- **Shortcuts:** N / ⇧N comments (was J / K), ⇧M mute (M = marker), ↑ / ↓ previous / next edit point (the selected
  layer's keyframes, else scene cuts, the focused scene's clip ends, markers and the loop), H hide in studio, S solo the
  selection; the shortcuts dialog follows the map.
- **Layer switches:** eye = in / out of the film (the saved `hidden` bucket, as Delete); S = solo (hides the rest of the
  soloed layer's scene, studio only); lock (studio only) blocks selection and drags in the picture and the timeline (the
  click goes to what's under it); H keeps today's hide-in-studio, shown as a dimmed eye-with-slash on the row (click to
  show). Solo and lock live in `sessionStorage` per format. The layer id moved from the row to its tooltip.

**Next pass** (not built here; they touch the other specs' areas): property rows and keyframes in the main timeline and
removing the Effect Controls panel and `ecWide` (§5.3, with 03); the Properties panel restructure and Brand colours
dialog (§6); whole-film scene groups, audio lanes at the bottom and incremental keyed row rendering (§5.2, build order
1–2); picture zoom, guides and preview resolution (§7); a *Follow playhead* toggle; markers' *Ask Claude*; the treegrid
keyboard model (§9); the 40 × 6 performance budget.
