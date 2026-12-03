# 03 · Keyframes and 3D transforms

Status: steps 1–4 built (see §13) · Part of [Studio editor](README.md) · Phase 1 (fixes) and 2 · Extends [`../keyframe-editor.md`](../keyframe-editor.md)

## 1. Why

Claude animates tilts, flips and depth all the time (the sample project's title words flip in with
`rotationX: -90 → 0`, `compositions/01-title.html`), and none of it can be seen or edited:

- Effect Controls only maps `x`, `y`, `xPercent`, `yPercent`, `scale*`, `rotation`/`rotate`/`rotationZ`, `opacity`,
  `autoAlpha`, `color`, `backgroundColor` and a blur `filter` to rows (`KF_VAR` in `public/app.js`). Every other tweened
  property is silently dropped.
- The runtime only plays and bakes those seven properties (`KF_PROPS` in the runtime block; `PROPS` in the broker's
  validation; the docstring in `tools/overrides.py`), so a hand-written override for a tilt is discarded too.
- Dragging in the picture writes a static offset even when the property is keyed; there is no motion path.
- Only a tween's start and end become keys, so a GSAP `keyframes: [...]` tween shows two keys and loses its middle steps
  once edited (the v1 spec §6.5 promised every step).
- The panel freezes during playback ([02] §8); keys can't be copied, pasted, marquee-selected or Alt-duplicated.
- The merge driver merges `keyframes` per element, not per property as the v1 spec §5 says (`mergeOverrides` only
  merges `styles` property by property), so two people keying different properties of one element conflict.

## 2. New properties

Added to the property table of the keyframe spec §3.2. Group **3D** sits under Transform.

| Group | Property (id) | Reads (GSAP vars mapped to it) | Writes | Unit · step · range | Value control |
|---|---|---|---|---|---|
| Transform | Anchor point (`anchor`) | `transformOrigin` | `transformOrigin` | % of the box · 1 · −500–600 | X Y; a crosshair drag in the picture |
| Transform | Scale (`scale`) | `scale`, `scaleX`, `scaleY` | as today; **non-uniform** when unlinked: `[sx, sy]` | % | one number, 🔗 unlinks to W H |
| 3D | Tilt X (`tiltX`) | `rotationX`, `rotateX` | `rotationX` | ° · 1 · ±3600 | number |
| 3D | Tilt Y (`tiltY`) | `rotationY`, `rotateY` | `rotationY` | ° · 1 · ±3600 | number |
| 3D | Depth (`depth`) | `z` | `z` | px · 1 · ±20000 | number |
| 3D | Perspective (`persp`) | `transformPerspective`; else shows the parent's CSS `perspective` read-only (*from parent: 900 px*) | `transformPerspective` | px · 10 · 50–100000 | number; *None* |
| 3D | Skew (`skew`) | `skewX`, `skewY` | `skewX`, `skewY` | ° · 1 · ±89 | X Y |

Rotation keeps its name for the flat (Z) turn; its row reads *Rotation (Z)* when the 3D group is shown, so the three axes
read together.

The 3D group appears when the element (or an ancestor up to the scene root) has a 3D tween, a non-`none` `perspective`
or `transform-style: preserve-3d`; otherwise it's behind *Add 3D* in the Transform section's ⋯ (CapCut shows 3D as an
opt-in too).

## 3. Runtime and bake

In the `<scrubline-runtime>` block (`public/app.js`), shared by the studio and `tools/overrides.py`:

- `KF_PROPS` gains `anchor, tiltX, tiltY, depth, persp, skew`; `scale` accepts a number or `[sx, sy]`.
- `GSP` (what `kfSnap`/`kfRestore` save and put back) gains `transformOrigin`, `rotationX`, `rotationY`, `z`,
  `transformPerspective`, `skewX`, `skewY`.
- `kfSet` writes them through one `gs.set` per element per draw (collect all GSAP-handled properties of the element, then
  one call), so GSAP composes the transform matrix once and keeps the parts that aren't keyed.
- Wrappers: a static offset on a 3D element must not flatten it. `wrap()` already copies `transform-style: preserve-3d`
  when the parent has perspective; it must also copy `perspective` and `perspective-origin` onto the wrapper and set
  `transform-style: preserve-3d` on it whenever the element has any 3D property keyed or tweened.
- `mix()` interpolates `[x, y]` arrays as today; anchor and skew reuse it.

Also update: the broker's `PROPS` list and value checks (`hosted/broker.js`), the format docstring in
`tools/overrides.py`, the `keyframes` description in `src/mcp.mjs`, README "Overrides".

**Merge per property.** `mergeOverrides` applies `mergeProps` to `keyframes` entries (format → `scene:id` → property),
so two people keying Tilt X and Opacity on one element both win. `test:github` gets that case.

## 4. Auto-key from the picture

| Picture gesture | Stopwatch off (today) | Stopwatch on (new) |
|---|---|---|
| Drag to move | offset (`transform.x/y`) | key on Position at the playhead |
| Corner drag | offset scale | key on Scale |
| Rotate handle | offset rotate | key on Rotation |
| **Tilt handles** (new, 3D group shown) | offset `rotateX/rotateY` on the wrapper | key on Tilt X / Tilt Y |
| Anchor crosshair (new, hold `Y` like AE's Pan Behind) | `anchor` single key | key on Anchor |

- The handle overlay (`drawSel`) gets two tilt arcs (a horizontal and a vertical ellipse through the box centre) when the
  3D group is shown; dragging along one turns about that axis; Shift snaps to 15°.
- The transform `offset` bucket gains `rotateX`/`rotateY` so un-keyed tilts are offsets like the 2D ones (wrapper
  transform; baked by the same `transform()` runtime function).
- A short toast the first time an auto-key happens: *Keyframe added at 02:12 on Position (the stopwatch is on)*.

## 5. Motion path

With the layer selected and Position keyed, the picture shows its path (AE's motion path):

- The sampled curve (from `kfAt`, 1 point per frame) as a 1 px line; dots on frames (spacing shows speed); keys as
  squares.
- Drag a key square to change its value; the playhead doesn't move.
- **Spatial bezier** handles per key (optional): stored as `"in": [dx, dy], "out": [dx, dy]` on a position key; the
  runtime interpolates position along the cubic between keys (temporal ease still from `ease`). Keys without handles
  are straight lines, as today. Right-click a key square: *Auto bezier*, *Linear*, *Reset handles*.
- Shown for Depth too when the 3D group is open: the path is drawn with the element's projection (sample
  `getBoundingClientRect` centre per frame), read-only.

## 6. Graph editor

The 📈 toggle in the transport bar turns the timeline's track area into a graph for the selected property rows (several
at once, each in its property colour), replacing the 96 px per-property graph:

- *Value* and *Speed* modes (AE's value graph / speed graph). Speed is the derivative, sampled.
- Keys draggable in both axes (time and value), with the same snapping as the track.
- Bezier handles on every segment whose ease is a cubic-bezier; GSAP named eases are drawn from the real function and
  can be converted with *Convert to bezier* (fits the curve; the v1 caption about custom eases stays).
- *Fit* (F with the pointer over the graph), auto-fit on selection change, Y zoom with Alt+wheel.
- Easy-ease shortcuts on selected keys: F9 Easy ease, ⇧F9 ease in, ⌘⇧F9 ease out (AE's keys).

## 7. Reading the scene's own keys, completed

`kfDerive` changes:

1. GSAP `keyframes` arrays (array form, object-of-arrays form, and percentage form) contribute one key per step at its
   own time, with its own ease.
2. Nested timelines contribute their children's keys (today `getChildren(true, true, false)` lists their tweens, but
   `absSpan` is all that's used: keep, and add step 1 inside them).
3. `repeat` / `yoyo` tweens: keys for the first cycle, and the lane shows a dashed *repeats ×3* extension; editing a
   repeating property asks *Replace the repeating animation with these keys?*.
4. `stagger` on a group: each target gets its own keys (today the host element gets the union).
5. Values are still **sampled** (seek and read), so `from`, relative values and function-based values are handled.

## 8. Editing, completed

| Feature | Behaviour |
|---|---|
| Copy / paste keys | ⌘C copies selected keys (property, relative times, values, eases); ⌘V pastes at the playhead onto the same property of the selected layer, or onto the active property if it's the same kind |
| Marquee | Drag on empty track area (property rows) |
| Alt-drag | Duplicates the selected keys |
| Snap keys | Playhead, other keys, clip in/out, markers, beats, frames (one list, one modifier: ⌘ inverts) |
| Key at playhead from any row | ◆ in the inspector row and on the timeline property row; ⌥K |
| Hold keys | Unchanged; drawn as ■ |
| Live during playback | Values and the playhead update per frame in place ([02] §8) |

## 9. Claude / MCP

- `scrubline_set_override kind: "keyframes"` accepts the new properties.
- `scrubline_project` reports, per element, which properties its scene animates (`animates: ["opacity", "tiltX",
  "position"]`), so Claude knows what the studio can show.
- The server's `instructions` gain: *Animate 3D with GSAP's rotationX, rotationY, z and transformPerspective (not raw CSS
  transform strings), so reviewers can edit them in the studio.* Same line in `skills/review` and `skills/open`.
- *Make permanent*: Claude writes the keys as a GSAP tween or `keyframes` array, as today.

## 10. Edge states

| State | Shows |
|---|---|
| Tween animates a raw `transform` string (`transform: "rotateX(30deg)"`) | Row *Driven by a CSS transform string: ask Claude to convert it* with the *Ask Claude* button ([07]); the tween's span still shows on the bar |
| CSS `@keyframes` animation / `transition` | Not readable (not on the GSAP timeline); the layer gets a *CSS animation* chip and the same Ask Claude |
| Perspective on the parent only | Perspective row read-only with the parent's value; *Set on this element* writes `persp` |
| Backface visible mid-flip | Nothing to do; render parity covers it |

## 11. Build order

1. Live playback updates; merge per property (fixes, phase 1).
2. Derive and show the 3D, anchor and skew rows read-only (proves the mapping on the sample's flips).
3. Runtime `KF_PROPS` + `kfSet` batching + wrapper 3D; broker, bake doc, MCP; editable rows.
4. Auto-key from the picture; tilt handles; `rotateX`/`rotateY` offsets.
5. Complete derivation (keyframes arrays, repeat, stagger).
6. Copy/paste, marquee, Alt-duplicate.
7. Graph editor; motion path with spatial handles.

## 12. Tests

- `test:canvas`: the sample's `title-w0` shows a Tilt X row with keys −90 → 0 at its entrance; drag the key; expect
  `keyframes.landscape["title:title-w0"].tiltX`; drag the picture with Position keyed → a key, not an offset.
- `test:render`: keyed Tilt X with a `back.out` ease, Depth with a Perspective, Skew, Anchor; an offset tilt on a
  wrapper inside a `perspective` parent; frame-identical twice.
- `test:github`: two people key Tilt X and Opacity on one element → both kept.
- `smoke`: `scrubline_set_override` with `tiltX`; `scrubline_project` lists `animates`.

## 13. Built (build order steps 1–4)

Screenshot: `../screens/effect-controls-3d.png` (the sample's "MEET" selected mid-flip: Tilt X keyed −90 → 0, the 3D
group, *Rotation (Z)*, Perspective *↑ 900* (from the parent), the tilt arcs on the picture).

- **Live during playback**: `ecTick` updates the panel in place every frame while playing (`ecLive`: playhead, values,
  the key-at-playhead diamond, the time); a full render on pause or seek, and while zoomed in (the window follows the
  playhead).
- **Merge per property**: `mergeOverrides` merges `keyframes` entries property by property (`mergeProps`, as `styles`);
  `test:github` has the Tilt X + Opacity case.
- **Properties**: Anchor (`anchor`, `[x, y]` % of the box), non-uniform Scale (`[sx, sy]`: the link button next to the
  value; a key that's already non-uniform shows W H), and the **3D** group (Tilt X, Tilt Y, Depth, Perspective, Skew) under
  Motion. Derived from the scene's tweens (`KF_VAR`); a `transformOrigin` or `transformPerspective` that's only set once
  (a `from`'s origin) is shown as a value, not as keys. The 3D group shows when the element has a 3D tween or key, or it or
  an ancestor up to the scene root has a `perspective` or `preserve-3d`; else *Add 3D* on the Motion header. Perspective,
  unset, shows the parent's (*↑ 900*, titled *From the parent: 900 px*); typing a value sets one on the element.
- **Runtime**: `KF_PROPS` and `GSP` gain the six properties (one per line); `kfSet(el, prop, v, gs, acc)` collects the GSAP
  ones and the driver makes one `gs.set` per element per draw; `mix` interpolates a number against `[sx, sy]`. The
  `transform` offset takes `rotateX` / `rotateY` (on the wrapper, seen through the parent's perspective, or
  `perspective(1000px)` when it has none). Broker validation, `scrubline_set_override` (and the server's instructions:
  *animate 3D with rotationX, rotationY, z and transformPerspective*), the `tools/overrides.py` docstring and README
  "Overrides" follow.
- **Auto-key from the picture**: with the stopwatch on (the property has keys, its own or the scene's), a move writes a
  Position key at the playhead, a corner (or edge) a Scale key, the rotate handle a Rotation key; snapping is off for
  keyed moves. A toast the first time. With the 3D group shown, two tilt arcs (dashed ellipses through the centre) with
  grips outside the box: the right grip turns about Y, the bottom one about X (½° a pixel, Shift 15°), as a key when that
  tilt is keyed, else as a `rotateX` / `rotateY` offset.

Differs from the spec:
- Wrappers: copying `perspective` onto the wrapper as well as `preserve-3d` would apply the parent's perspective twice
  (the wrapper's own transform is already seen through the parent's), so `wrap()` keeps what it did: `preserve-3d` on the
  wrapper when the parent has a perspective or is `preserve-3d`. An element whose 3D comes from its own
  `transformPerspective` needs nothing from the wrapper. `test:render` covers an offset tilt on a wrapper in the sample's
  `.head` (perspective 900 px).
- The tilt arcs are grabbed by two grips outside the box rather than along the arcs (on a line of text the arcs pass
  through the middle of the box, where a drag must still move it). The anchor crosshair (hold `Y`) isn't built.
- Found and fixed on the way: GSAP re-sorts a dirty timeline's children by start time at the top of its next render
  (initialising any `fromTo` marks it dirty), which put tweens that start after 0 behind the tail driver, so a keyed
  property whose scene tween starts later (the flip at 0.6 s) lost to the scene after the first seek. The runtime now puts
  the drivers back at the ends right after GSAP measures the timeline (`totalDuration`, before the render walks the
  children). Also: the echo of an earlier save could reload `overrides.json` in the middle of a picture drag and undo
  it; the studio now ignores that reload while a gesture is in progress.

Left (steps 5–7 and the rest): GSAP `keyframes` arrays, repeat/yoyo, stagger per target; copy/paste, marquee,
Alt-duplicate; graph editor and motion paths; `scrubline_project` reporting `animates`; the CSS-transform-string and
CSS-animation edge rows.
