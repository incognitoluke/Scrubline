# Keyframe editor ("Effect Controls"): design spec

> Next: [`studio-editor/`](studio-editor/README.md) moves these keyframes into the main timeline, adds 3D properties,
> 3D models, presets and audio keys. This file stays the reference for what is built today.

Status: built (v1; see §12 for what differs from this spec and what's left; screenshot: `screens/effect-controls.png`) · Owner: studio (`public/app.js`, `public/app.css`) · Mockup: [`keyframe-editor-mockup.html`](keyframe-editor-mockup.html) (open it in a browser; screenshot in `screens/keyframe-editor.png`)

## 1. Why

Today the inspector's **Timing** group shows a layer as four numbers: Start, Length, and On screen In / Out, with a caption like
"Entrance 0.00–0.26 s · no exit: hidden from Out". It says *when* something moves but not *what* moves, and there's no way
to change how it moves. Editors coming from Premiere Pro expect to select a clip, open **Effect Controls**, and see every
animated property on its own row, with keyframes as diamonds on a small timeline beside it. This spec replaces the On
screen block with that panel, keeps Start and Length, and adds clip keyframes on the main timeline's bars.

Goals
- Show each keyframe and the **property it animates**: Position, Scale, Rotation, Opacity, Colour (plus Blur, Crop and
  Anchor where the scene uses them).
- Edit keyframes like Premiere: stopwatch, add/remove and previous/next keyframe buttons, drag diamonds, scrub values,
  right-click for interpolation (Linear, Bezier, Ease In, Ease Out, Hold), a value graph with bezier handles.
- Stay a hand edit: everything saves to `overrides.json`, never into scene HTML, and bakes into the render.

Non-goals (v1): spatial motion paths drawn in the picture, effects that aren't in the scene (no effect browser), keyframes
on audio (volume keyframes stay in the sound's own panel), expressions.

## 2. Where it lives

| Surface | What it shows |
|---|---|
| **Inspector → Effect Controls group** (replaces "On screen") | Property rows (left) + keyframe track (right) for the selected layer. The inspector column widens from 360 px to **640 px** while the group is expanded (splitter drag: 520–960 px; remembered in `localStorage` as `scrubline.ecWidth`). Collapsing the group returns it to 360 px. |
| **Main timeline bar** | Keyframe diamonds on the selected layer's bar for the active property, and a thin "rubber band" line (Premiere's clip keyframes). Toggle in the timeline's ⋯ menu: *Show clip keyframes* (default on). |
| **Picture** | The playhead frame updates live while scrubbing values or dragging keys (it already does for overrides). |

The Timing group keeps **Start** and **Length** (they move and stretch the whole layer, including its keyframes). The
On screen In/Out fields go away: the first and last keyframes *are* the in and out, and dragging them does what trim did.

## 3. Anatomy

```
┌ Effect Controls ───────────────────────────────── title-star · Text ┐
│ ▾ Motion                         ⟲ │ 18.0    18.25    18.50   18.75 │  ← ruler (scene or film time)
│   ⏱ Position     960   540   ◀◆▶ ⟲ │  ◆─────────◆                   │
│   ⏱ Scale        100 %       ◀◆▶ ⟲ │  ⧗─────────⧗                   │
│   ○ Rotation     0 °             ⟲ │                                 │  ← not animated: no track
│ ▾ Opacity                        ⟲ │                                 │
│   ⏱ Opacity      100 %       ◀◆▶ ⟲ │  ◆────◆            ◆────◆      │
│ ▾ Colour                         ⟲ │                                 │
│   ⏱ Fill         #F4EDE0     ◀◆▶ ⟲ │       ■──────■                 │
│                                     │        ▲ playhead (red line)   │
│   ▸ value graph (twirl Opacity)    │  ╭──╮ curve + bezier handles    │
└─────────────────────────────────────┴─────────────────────────────────┘
  18.30 s · 4 keyframes · edited ●                    [Reset all] [Zoom ⊖ ⊕]
```

### 3.1 Header
- Left: `Effect Controls` (t-title-s). Right: layer name · kind chip (`TEXT`, `IMAGE`, `SHAPE`…), same chip as the inspector header.
- Under it, a mono caption: `scene:element · 18.30–18.56 s · format landscape`.

### 3.2 Property column (left, 280 px at 640 px wide; min 240 px)
Grouped like Premiere's fixed effects, in this order; a group appears only if at least one of its properties can be read
for this element:

| Group | Property | Reads / writes (GSAP) | Unit, step, range | Value control |
|---|---|---|---|---|
| Motion | Position | `x`, `y` (also reads `xPercent`/`yPercent`, `left`/`top` and shows them converted to px) | px · 1 · ±20000 | two scrubby numbers X Y |
| Motion | Scale | `scale` (or `scaleX`+`scaleY`) | % · 1 · 0–10000 | number; *Uniform* checkbox reveals Width/Height when off |
| Motion | Rotation | `rotation` / `rotate` | ° · 1 · ±3600 (shows `1x + 90°` past 360 like Premiere) | number |
| Motion | Anchor point | `transformOrigin` | px | X Y (read-only in v1 unless keyed) |
| Opacity | Opacity | `opacity`, `autoAlpha` | % · 1 · 0–100 | number |
| Colour | Fill / Text colour | `color`, `backgroundColor`, `fill` | hex | swatch + hex, opens the colour picker with brand swatches |
| Colour | Stroke | `borderColor`, `stroke` | hex | swatch + hex |
| Effects | Blur | `filter: blur()` | px · 0.5 · 0–200 | number |
| Effects | Crop | `clipPath: inset()` | % per side | four numbers T R B L |

Each property row, 28 px tall (`--sl-size-track`), left to right:
1. **Stopwatch** (16 px, `i-stopwatch`). Filled burgundy (`--sl-select`) when the property is animated. Clicking it:
   - off → on: adds a keyframe at the playhead with the current value.
   - on → off: confirm dialog "Remove all 4 Opacity keyframes? The value at the playhead (62 %) is kept for the whole
     layer." (Premiere's behaviour, in our words.) Buttons: *Remove keyframes* (primary) / *Cancel*.
2. **Name** (t-body-s, `--sl-text-secondary`; primary when the row is selected).
3. **Value** — scrubby number (drag horizontally on it, the existing `data-scrub` behaviour; Shift ×10, Alt ×0.1). Blue
   underline in Premiere becomes a dotted `--sl-text-primary` underline here. If animated and the playhead isn't on a
   key, editing the value **adds a key at the playhead** (Premiere's auto-key).
4. **Keyframe navigator** `◀ ◆ ▶` (only when animated): previous key, add/remove key at playhead (diamond is filled when
   the playhead sits on a key), next key. Disabled arrows when there's no key that way.
5. **Reset** `⟲` (`i-reset`, only when the property has an override): back to the scene's own animation.

Group header rows (`▾ Motion`) have a twirl, an *fx* badge when anything inside is edited, and a group reset.

### 3.3 Keyframe track (right)
- **Ruler** (24 px): ticks in the layer's scene time by default; ⋯ menu toggles *Film time*. Labels every 0.25 s at 1×,
  auto-thinned when zoomed out. The layer's span (Start → Start+Length) is the light area; outside it is shaded
  `--sl-surface-1` at 60 % (Premiere shows the clip's in/out the same way).
- **Playhead**: 1 px `--sl-playhead` line with the same cap as the main timeline; dragging it here scrubs the film.
- **Keyframe glyph** per key, centred on its time, 11 px. The **glyph's shape says the interpolation** going *out* of
  that key, and its **colour says the property type**:

| Interpolation (out) | Glyph | GSAP ease written |
|---|---|---|
| Linear | ◆ diamond | `"none"` |
| Bezier (default for new keys) | ⧗ hourglass | cubic-bezier from handles (see §5) |
| Ease In | ◆ with left half rounded | `power2.in` (editable to power1–4) |
| Ease Out | ◆ with right half rounded | `power2.out` |
| Ease In/Out (Premiere's "Auto Bezier") | ● circle | `power2.inOut` |
| Hold | ■ half-square (flat right edge) | step: value holds until the next key |

| Property type | Key colour (dark / light theme) | Why |
|---|---|---|
| Position, Anchor | `--sl-layer-3d` (slate) | spatial |
| Scale | `--sl-layer-fx` (pine) | size |
| Rotation | `--sl-p-ochre-300` / `--sl-p-ochre-700` | turn |
| Opacity | `--sl-layer-text` (sage) | visibility |
| Colour | the colour itself, with a 1 px `--sl-line-strong` ring | you see the colour change |
| Blur, Crop | `--sl-layer-media` (clay) | effects |

  Selected keys: filled `--sl-select` with a 2 px `--sl-focus-ring` halo. Keys from the scene's own code that haven't
  been edited are drawn hollow-ish (70 % fill); edited keys are solid with the usual sage "edited" dot on the row.
- **Segment line** between two keys of the same property: 1 px in the property colour (Premiere draws none; we draw it
  because it makes "this property changes here" readable at a glance). Hold segments are dashed.
- **Group summary row**: on a collapsed group's header, the union of its keys in `--sl-text-tertiary` (like Premiere's
  summary keyframes); dragging one moves all keys at that time.

### 3.4 Value graph (twirl a property open)
Twirling ▸ on a property row opens a 96 px graph under it (Premiere's Value graph). Velocity graph is a toggle in the
graph's corner (`Value | Speed`).
- Y axis auto-fits the keyed values with 10 % padding; labels at min and max in mono 11 px.
- The curve is sampled from the same ease functions the runtime uses (so what you see is what renders).
- Bezier keys show handles (6 px squares on a 1 px line). Dragging a handle changes the ease of that segment; dragging
  the key vertically changes its value, horizontally its time. Ctrl/⌘-drag a handle breaks the tangent ("Continuous" → split).
- Colour has no graph; its twirl shows a gradient strip of the interpolated colour across the segment instead.

### 3.5 Footer
`18.30 s` (playhead, mono) · `4 keyframes · 2 edited` · **Reset all keyframes** (secondary button) · zoom `⊖ ⊕`
(also Alt+scroll on the track, `\` fits the layer).

## 4. Interaction (the Premiere feel)

| Action | Result |
|---|---|
| Click a key | Select it (selection only; the playhead stays put, as in Premiere). |
| Shift/⌘-click, marquee drag on empty track | Multi-select. |
| Drag key(s) | Move in time; snaps to playhead, other keys, layer start/end and 1/30 s frames (hold Shift to toggle snap, as the main timeline does). Tooltip shows `18.42 s (+0.12)`. Can't pass a neighbouring key of the same property. |
| Alt-drag | Duplicate the selected keys. |
| Double-click a key | Jump the playhead to it. |
| ⌫ / Delete | Remove selected keys (a property with 0 keys turns its stopwatch off; with 1 key it holds that value). |
| ⌘C / ⌘V | Copy keys; paste at the playhead onto the same property (or the selected property of another layer). |
| Right-click a key | Menu: **Temporal interpolation ›** Linear · Bezier · Ease In · Ease Out · Ease In/Out · Hold; **Ease strength ›** Light (power1) · Medium (power2) · Strong (power3) · Extreme (power4); Copy; Delete; *Go to keyframe*. |
| `K` / `Shift+K` (focus in panel) | Next / previous keyframe on the selected property (all properties if none selected). |
| `⌥K` | Add/remove a key on the selected property at the playhead. |
| Scrub a value with stopwatch on | Adds or updates a key at the playhead; the picture updates live. |
| Drag a layer's Start / Length (main timeline) | Keys move / stretch with it. |
| Esc | Deselect keys. |

All gestures are undoable with the studio's existing ⌘Z (one entry per gesture, not per mouse-move). Read-only sessions
(`!S.canEdit`) show everything, with controls disabled and the caption "View only".

Accessibility: each key is a `button` with `aria-label="Opacity keyframe at 18.30 seconds, 100 percent, linear"`; arrow
keys move a focused key by one frame (Shift: 10 frames), Up/Down nudge its value. The track is a `role="group"` per
property. Glyph shape + colour + label, never colour alone (design system rule).

## 5. Data model (`overrides.json`)

A new per-format key, alongside `transform`, `box`, `hidden`, `trim`, `scenes`:

```json
{
  "keyframes": {
    "landscape": {
      "title:title-star": {
        "opacity": [
          { "t": 0.00, "v": 0,   "ease": "linear" },
          { "t": 0.26, "v": 1,   "ease": "hold" },
          { "t": 2.40, "v": 1,   "ease": [0.33, 0, 0.67, 1] },
          { "t": 2.80, "v": 0 }
        ],
        "scale":   [ { "t": 0, "v": 0.85, "ease": "power2.out" }, { "t": 0.26, "v": 1 } ],
        "color":   [ { "t": 1.0, "v": "#F4EDE0", "ease": "linear" }, { "t": 1.5, "v": "#E09378" } ],
        "position":[ { "t": 0, "v": [0, 48], "ease": "power3.out" }, { "t": 0.26, "v": [0, 0] } ]
      }
    }
  }
}
```

- `t` is seconds in **scene time** (from the scene's start), like `trim`. When the layer is moved or stretched in the
  studio (Start, Length, dragging its bar), its keys are rewritten to follow it (`kfFollow`); so is a `timing` or `duration`
  set by Claude through MCP (`scrubline_set_override`, [studio-editor/01](studio-editor/01-edit-model.md)).
- `v` is the value in the property's display unit's base form: opacity 0–1, scale as a factor, rotation degrees,
  position `[x, y]` px offsets (the same space GSAP's `x`/`y` use), colours `#RRGGBB`/`#RRGGBBAA`.
- `ease` describes the segment from this key to the next: a name (`linear`, `hold`, or any GSAP core ease such as
  `power2.inOut`) or a cubic-bezier array `[x1, y1, x2, y2]`. The last key has none.
- Per property, keys **replace** the element's own animation of that property; other properties keep playing. Deleting
  the property's array restores the original. Merge driver (`src/merge-core.js`) merges by format → element → property.
- Per format because position values differ by frame size; the "Apply to all formats" item in the header ⋯ menu copies
  opacity/scale/rotation/colour keys (unitless) to the other formats.

## 6. Reading the scene's own keyframes

Hyperframes animations are GSAP tweens, so keys are derived, not stored, until someone edits them:

1. For the element, take `tweensOf(tl, el)` and each tween's `absSpan` (both already exist in the runtime block).
2. For each tween, map its animated vars to properties with the table in §3.2. A tween animating `opacity` and `y`
   produces keys on both Opacity and Position.
3. A tween contributes two keys: at its start and its end. Values are **sampled**, not parsed: seek the scene timeline
   to the time, read `gsap.getProperty(el, prop)` (this handles `from`, `fromTo`, relative `+=` values and stagger).
   Seek back to the playhead afterwards (inside one `requestAnimationFrame`, as `scrubline_frame` sampling does).
4. Its ease becomes the start key's interpolation: `none` → Linear; `powerN.in/out/inOut` → Ease In / Ease Out / Ease
   In/Out with strength N; `back`, `elastic`, `bounce`, `expo`, `sine`, `circ` → shown as *Bezier* with the curve drawn
   from the real ease function and a caption "Custom ease (elastic.out): edit it to replace it with a bezier".
5. Coinciding keys (end of one tween = start of the next, within 1 ms) merge. Keyframed tweens (`keyframes: [...]` in
   GSAP vars) and timelines nested inside the scene contribute every step.
6. Tweens owned by Scrubline (`data === "scrubline"`) are skipped, so keys never show the runtime's own helpers.
7. Elements with no readable tween (script-driven, canvas, Lottie) show the property rows with stopwatches off and the
   existing caption "Driven by script: ask Claude to change it" instead of the track.

## 7. Applying edits (shared runtime)

In the `<scrubline-runtime>` block at the top of `public/app.js` (`keyframes(tl, map, gsap)`; `tools/overrides.py` inlines it
into baked scenes and passes `keyframes` to `ScrublineRuntime.install`):

1. Nothing of the scene's is killed or rewritten (GSAP can't reliably drop one property of a tween that hasn't rendered
   yet). Instead two **driver tweens** (`data: "scrubline"`, on a proxy object whose `t` is a getter/setter) span the scene
   timeline: one is linked first and one last among its children. GSAP renders children first → last going forward and
   last → first going back, so either way a driver renders after the scene's own tweens, and the values it draws are the
   ones on screen. Drivers render as part of the timeline, so they work however the timeline is seeked (Hyperframes seeks
   with events suppressed, so an `onUpdate` would not).
2. A driver draws each keyed property at the timeline's time: position, scale, rotation and opacity through `gsap.set` (so
   the element's other transform parts, which GSAP keeps in its cache, stay its own), colours and blur as inline styles.
   Opacity sets `visibility` like GSAP's `autoAlpha`. Before the first key the first value holds; after the last, the last.
3. Eases: `linear`, `hold`, any GSAP core ease name (`gsap.parseEase`), or a cubic-bezier array, solved by a small
   bisection in the runtime (no CustomEase plugin, deterministic).
4. The keyed elements' own tweens get `lazy: false`: GSAP otherwise defers a tween's first render to the end of the tick,
   after the drivers, depending on timing (renders weren't frame-identical until this).
5. Re-installing (every `applyTiming`, which re-sorts the scene's tweens) kills the old drivers; a property no longer keyed
   gets the value it had before keyframes drew it back, and the scene timeline is re-rendered so its own animation draws it.
6. The reviewer's static `transform` override stays on the `data-scrubline-wrap` wrapper, so a moved element's keyed
   position composes with the move, as the scene's own animation does.

`npm run test:render` checks studio and render pixels match with keyed opacity, position (a bezier ease and a Hold) and
colour, and that two renders are frame-identical.

## 8. Claude / MCP

- `scrubline_overrides` returns `keyframes` with the rest; `scrubline_set_override` takes `kind: "keyframes"`, `key:
  "title:title-star"`, `format` and `value` as JSON of properties, e.g. `{"opacity":[{"t":0,"v":0},{"t":0.4,"v":1}]}`
  (a property set to `null` is cleared; no value clears them all).
- Making it permanent (the existing rule): Claude moves the keys into the scene's GSAP code (as tweens or a `keyframes`
  array) and deletes the override in the same commit.
- Comments pinned while a key is selected record `{ property, t }`, so a note like "fade this out slower" points at a
  keyframe.

## 9. Empty and edge states

| State | Shows |
|---|---|
| No layer selected | Inspector's current empty state. |
| Layer has no animation | All rows, stopwatches off, track empty with "Click ⏱ to start animating a property." |
| Playhead outside the layer | Track still shows keys; value fields show the value at the nearest end, in `--sl-text-tertiary`. |
| Two keys of one property at the same time | Not allowed: dropping onto a key replaces it (with ⌘Z). |
| Element hidden (`hidden` override) | Panel disabled, "Hidden for the whole scene, in this format" row with Restore (as today). |
| Narrow window (< 1280 px) | Inspector can't widen: the panel opens as a docked tab in the bottom timeline area instead ("Effect Controls" next to "Timeline"), same anatomy. |

## 10. Visual tokens

| Element | Token |
|---|---|
| Panel background | `--sl-surface-1`; property column `--sl-surface-2`; rows separated by `--sl-line-hair` |
| Row height | `--sl-size-track` (28 px); group header 28 px, t-eyebrow |
| Track background in-span / out-of-span | `--sl-bg-canvas` / `--sl-surface-1` at 60 % |
| Playhead | `--sl-playhead`, 1 px; cap 9 px wide |
| Stopwatch on | `--sl-select` |
| Selected key | `--sl-select` fill + `--sl-focus-ring` 2 px halo |
| Edited dot | `--sl-status-unsaved` (existing `.sl-dot--hollow`) |
| Value graph curve | property colour, 1.5 px; handles `--sl-text-primary` |
| Motion | key drag has no easing; panel open/close `--sl-motion-base` with `--sl-motion-ease` |
| Type | names t-body-s (13 px Plex Sans); values and ruler mono 12 / 11 px |

## 11. Build order

1. **Read-only track**: derive keys (§6), draw rows, glyphs, ruler, playhead; replace On screen. Ship behind
   `?kf=1` on localhost.
2. **Move and retime keys** (drag, delete, nudge) + `keyframes` override + runtime apply (§7) + merge driver.
3. **Values**: stopwatch, auto-key, navigator, reset, copy/paste.
4. **Interpolation**: context menu, glyph shapes, value graph with bezier handles.
5. **Clip keyframes on the main timeline** and the narrow-window dock.
6. MCP (`scrubline_set_override` for keyframes) and docs (README "Overrides").

Tests: extend `npm run test:canvas` (derive keys from the sample project's title: expect an Opacity key pair at the
entrance; drag one; expect `overrides.json`), `npm run test:render` (pixels match with keys), `npm run test:github`
(merge of two people's key edits on different properties).

## 12. What was built, and what differs

Built: the Effect Controls group (property rows with stopwatch, scrubbable values, keyframe navigator, reset; group
twirls, *fx* badges and summary keys; ruler, playhead, scene/film time, zoom and Alt+scroll), keys read from the scene's
own tweens, glyphs by interpolation and colour by property, drag with snapping (playhead, other keys, the layer's ends,
whole frames; Shift toggles), Shift/⌘-click selection, Delete, ←/→ nudge, ↑/↓ value, K / Shift+K / Alt+K, double-click to
go to, the right-click menu (interpolation, ease strength, go to, delete), the value graph (drag a key up or down; bezier
handles on bezier segments), clip keyframes on the main timeline's selected bar, the `keyframes` override (studio,
bake, broker validation, merge driver, MCP), undo, Apply to all formats (all but position), stale-edit cleanup.

Differs from the spec above:
- (Superseded by [studio-editor/01](studio-editor/01-edit-model.md): the inspector's **Time** section, above Effect
  Controls, holds Start, In / Out, Speed and Fade out at Out.) **The Timing group is gone** (as §2 asks): its Start and Length are one row, **Time (s)** (start, length), at the top
  of Effect Controls, as a clip's span heads Premiere's panel. The On screen In/Out fields are gone: the ends of the
  layer's bar set `trim`, and keyframes do the rest. A `trim` already saved still plays, is shaded on the bar and is
  named under Time with its own Reset (and the 0.2 s fade-out option when the layer has no exit). An item that has no
  Effect Controls (not in a mounted scene) keeps a one-row Timing group.
- The group is **closed by default**. Opening it widens the right panel to 640 px (the panel's own splitter resizes it,
  480–1000 px, remembered). The width follows the group being open on the Edit tab, not the selection, so the picture
  doesn't resize as you click between elements.
- Keys are in **scene time** (§5), and follow their layer when it's moved in the studio.
- New keys take the interpolation of the key before them (Linear when there's none), as Premiere's do.
- Colour rows show for text (and Fill for elements with a background) or when already animated.

Not built yet (Anchor point, non-uniform scale and 3D came with [`studio-editor/03`](studio-editor/03-keyframes-and-3d.md)): Crop rows, the Speed graph, Alt-drag to duplicate, copy/paste of keys,
marquee selection, the narrow-window dock in the timeline area, and comments pinned to a keyframe.
