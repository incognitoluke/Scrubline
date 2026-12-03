# 06 · Effects, animation presets and transitions

Status: proposed · Part of [Studio editor](README.md) · Phase 2 (presets) and 5 · Depends on [03](03-keyframes-and-3d.md)

## 1. Why

CapCut's speed comes from presets: pick *Fade in*, *Pop*, *Slide up* and the clip animates; drop a transition between
two clips; slide *Brightness*. After Effects has the same as effect presets and adjustment effects. Scrubline's Effects
group has Blur only, and every new motion is a comment to Claude or keyframes by hand.

All of this fits the existing model: **a preset is a recipe that writes keyframes**, an adjustment is a keyframable CSS
filter, a transition is a scene-level override the runtime plays. No new rendering machinery.

## 2. Adjustments (Appearance section)

| Property (id) | CSS | Range | Default |
|---|---|---|---|
| Blur (`blur`) | `blur()` | 0–1000 px | 0 (exists) |
| Brightness (`bright`) | `brightness()` | 0–300 % | 100 |
| Contrast (`contrast`) | `contrast()` | 0–300 % | 100 |
| Saturation (`sat`) | `saturate()` | 0–300 % | 100 |
| Hue (`hue`) | `hue-rotate()` | ±180° | 0 |
| Greyscale (`grey`) | `grayscale()` | 0–100 % | 0 |
| Drop shadow (`shadow`) | `drop-shadow()` | x, y, blur, colour | none; v2 |

All keyframable. **Runtime change**: today `kfSet` writes `filter: blur(…)` and overwrites the whole `filter`, so
filters must be composed: the runtime keeps each element's keyed filter parts and the element's own (computed at
`kfSnap`) and writes one `filter` string per draw, in a fixed order (blur, brightness, contrast, saturate, hue-rotate,
grayscale). Static (un-keyed) adjustments are styles (`styles[id].filter` parts), merged property by property like other
styles.

**Blend mode** (`mixBlendMode`): Normal, Multiply, Screen, Overlay, Darken, Lighten, Colour dodge, Soft light,
Difference. A static style (`styles` bucket gains `mixBlendMode`; `STYLE_CSS` in `tools/overrides.py` too). Not
keyframable.

**Mask / Crop** (`crop`): `clip-path: inset(t r b l round radius)`, keyframable as four percentages + radius; crop
handles on the selection box in the picture while Alt is held (CapCut's crop mode: a *Crop* button in the selection
toolbar). Shape masks (ellipse, polygon, `clip-path: ellipse()/polygon()`), feather (a `mask-image` gradient) are v2.

## 3. Animation presets

### 3.1 Where

- Left panel gets a **Presets** tab (next to Assets): three shelves, *In*, *Out*, *Loop*, plus *Text* (per-word and
  per-letter, §3.4). Each preset is a card with a looping thumbnail animation (a CSS demo on a grey square, no video).
- The Properties panel header gets an **Animate** button: a popover with the same shelves for the selected layer.
- Drag a preset onto a layer bar or onto the element in the picture, or click it with a layer selected.

### 3.2 What a preset does

A preset is a function `(layer, span, options) → keyframes per property`, written in the studio:

| Shelf | Presets | Properties written |
|---|---|---|
| In | Fade, Slide up/down/left/right, Pop, Zoom in, Tilt in (3D flip), Blur in, Wipe (crop), Drop, Rise and fade | opacity, position, scale, tiltX, blur, crop |
| Out | Mirrors of In | same |
| Loop | Pulse, Float, Sway, Spin, Shimmer (brightness), Wiggle (seeded, deterministic) | scale, position, rotation, bright |

- **In** writes keys from the clip's In point over the preset's duration (default 0.4 s, or one beat when a beat map
  exists: *Match the beat* is on by default); **Out** ends at the clip's Out point; **Loop** fills the span between.
- Values are relative to the element's resting value (read by sampling at the end of the In / start of the Out), so a
  *Slide up* ends where the element was designed to sit.
- Options in the popover: Duration (or beats), Distance/amount, Ease (with the curve preview), Direction.
- Presets **replace** the scene's own animation of the properties they write ([01] decision 3). When the scene already
  animates one of them in that window, the popover says *Replaces the scene's own fade-in* before applying.
- After applying, the keys are ordinary keys: the person can edit them. The layer bar gets a small chip (*In · Pop*)
  until the keys are edited; clicking the chip reopens the preset's options.
- *Wiggle* uses a seeded noise (seed from the layer key) so it is deterministic.

Data: just `keyframes`, plus a hint so the chip and re-editing work:

```json
"keyframes": { "landscape": { "title:title-w1": {
  "opacity": [{ "t": 0.6, "v": 0, "ease": "power2.out" }, { "t": 1.0, "v": 1 }],
  "scale":   [{ "t": 0.6, "v": 0.6, "ease": "back.out(1.7)" }, { "t": 1.0, "v": 1 }],
  "_preset": { "in": { "id": "pop", "dur": 0.4 } } } } }
```

(`_preset` is ignored by the runtime and the bake; the broker accepts it with a fixed shape.)

### 3.3 Saving your own

*Save as preset* in the keyframe context menu: the selected keys (relative times and values) become a named preset,
stored in the browser (`localStorage`), with *Export preset* / *Import preset* (a small JSON file). Not committed to the
repository: they're the person's tools, not the project's.

### 3.4 Text presets (per word, per letter)

Per-letter and per-word animation needs the text split into spans, which the studio can't do without changing the
scene's HTML. So text presets (*Typewriter*, *Word pop*, *Letters rise*, *Kinetic*) are offered with an honest label:
*Claude builds this one* → a typed request ([07]) with the preset's parameters. Once Claude has split the text (stable
ids per word), the per-word presets become studio-applicable on each word layer.

## 4. Transitions between scenes

### 4.1 Where

- Presets tab → *Transitions* shelf; drag one onto a cut between two scene bars, or select a cut (click the seam on the
  scene row) and pick one in the Properties panel.
- A transition draws on the scene row as a bow-tie over the cut, with its length; drag its edges to lengthen.

### 4.2 Kinds

Cross dissolve, Dip to black / white, Push (4 directions), Slide over, Zoom through, Blur through, Wipe (4 directions,
soft edge), Iris. All are combinations of opacity, transform, filter and clip-path on the two scenes' mount elements.

### 4.3 Model

A transition at the cut between A and B with length *d* **overlaps** the scenes by *d* (B starts *d* earlier; the film
gets *d* shorter, rippled like a scene-length change), centred on the cut by default (*Centre*, *Start at cut*, *End at
cut*). During the overlap the runtime animates A's mount out and B's mount in.

```json
"scenes": { "landscape": { "features": { "in": { "type": "push", "dir": "left", "dur": 0.5, "align": "centre", "ease": "power2.inOut" } } } }
```

- Studio: `applyScenes` computes the overlap; `seek` already shows every scene on screen at *t* (overlays), so both
  mounts are visible; a runtime function `transition(mountA, mountB, p, spec)` sets their styles from the progress
  `p`.
- Bake: `_scenes` in `tools/overrides.py` shifts B's `data-start` and the film's `data-duration`, and inlines a small
  root-level script (the same runtime function) that drives the two mounts from the main timeline. Needs one check
  before building: that Hyperframes renders two overlapping sub-compositions with independently styled mounts (`test:reel`
  already covers overlapping sub-compositions; extend it with styles on the mounts).
- Audio: the music is unaffected; a scene's own sounds follow its new start.

## 5. Claude / MCP

- Presets and adjustments are `keyframes` and `styles`; transitions are `scenes`; MCP accepts the new properties and the
  `in` field.
- *Make permanent*: Claude converts preset keys to GSAP tweens and transitions to the root page's mounts and a small
  timeline, then deletes the overrides.
- The review skill learns the preset names, so a comment like "make the title pop in" can be answered with the same
  preset (`scrubline_set_override` with the preset's keys), and the reviewer sees the chip.

## 6. Build order

1. Filter composition in the runtime; Brightness/Contrast/Saturation/Hue/Greyscale rows; blend mode style.
2. Presets engine (In/Out/Loop), Presets tab and Animate popover, `_preset` chip.
3. Crop property and crop mode.
4. Transitions (studio, then bake; verify Hyperframes mount styling first).
5. Custom presets; text-preset requests.

## 7. Tests

`test:render`: brightness + blur keyed together (composition), blend mode, crop with radius, a Pop preset, a Push
transition across a cut, frame-identical twice. `test:canvas`: applying *Slide up* writes position + opacity keys
ending at the element's resting place; a transition shortens the film by its length and shifts later scenes; `seek`
inside the overlap shows both scenes.
