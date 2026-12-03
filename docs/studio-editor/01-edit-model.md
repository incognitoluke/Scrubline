# 01 · Edit model: one clip, offsets vs keyframes, one reset

Status: proposed · Part of [Studio editor](README.md) · Phase 1

## 1. Why

A layer's time is spread over five stores that interact in ways nobody can predict from the UI:

| Store (`overrides.json`) | Set by | Means |
|---|---|---|
| `timing["scene:id"]` | dragging a bar's middle, *Start* field | shift every tween of the layer by N s |
| `duration["scene:id"]` | Alt-dragging a bar end, *Length* field | new length; the tweens **scale** to fit (speed change) |
| `trim[fmt]["scene:id"]` | dragging a bar end | on-screen in/out: entrance starts at `in`, exit ends at `out` |
| `scenes[fmt][scene]` | scene edge, Scene panel | scene length, delete, hold exit |
| `keyframes[fmt]["scene:id"]` | Effect Controls | key times, in scene seconds, following the layer when it's moved in the studio (`kfFollow`) |

And a layer's layout has two stores that look the same in the UI and behave differently:

| Store | UI today | Means |
|---|---|---|
| `transform[fmt]["scene:id"]` | Transform group, canvas drag | static **offset** on a wrapper; the scene's own animation still plays inside it |
| `keyframes[fmt]["scene:id"].position/scale/rotation` | Effect Controls → Motion | **replaces** the scene's animation of that property |

The previous review proposed replacing these with one stored clip record. Having read the bake (`tools/overrides.py`),
merge driver (`src/merge-core.js`), broker validation (`hosted/broker.js`) and MCP kinds (`src/mcp.mjs`), this spec
recommends **keeping the stores on disk and unifying them in the studio and in the words people see**. A storage
migration touches five components and every existing branch's `overrides.json` for little user-visible gain; the
confusion is in the UI.

## 2. Decisions

1. **A clip has four handles, each with one meaning.** Start (move), In and Out (what's on screen), Speed (how fast its
   animation plays). Each maps to exactly one store. No gesture writes two.
2. **Speed is shown as speed.** `duration` is presented as *Speed %* = original length ÷ new length (stored unchanged).
   Alt-drag on a clip end becomes an explicit *rate stretch* gesture with its own cursor (⟷ with a clock) and tooltip
   `Speed 80 % · 0.40 s → 0.50 s`.
3. **One row per property.** A property has one row everywhere (inspector and timeline). Its stopwatch decides what an
   edit writes:
   - stopwatch **off** → an *offset* (stored in `transform`, `box`, `styles`), shown as `+20, −31 px offset` under the
     value. The scene's own motion keeps playing, shifted.
   - stopwatch **on** → a *keyframe* at the playhead (stored in `keyframes`). The scene's own animation of that property
     is replaced.
   The row's caption always says which: *Scene animation + offset* · *Your keyframes* · *Static*.
4. **Keyframes follow their clip.** Moving the clip moves its keys; changing speed stretches them; trimming does not move
   them (as in AE: trimming a layer doesn't retime its keys). This is `kfFollow` today, extended to MCP-made `timing` and
   `duration` changes (today those don't move keys: §12 of the keyframe spec).
5. **Scene time everywhere in storage, film time on the ruler.** Unchanged in storage. The UI never shows scene time
   unless asked (the *Scene time* toggle stays, off by default).

## 3. The clip, in the studio

A single studio-side accessor replaces the scattered reads of `S.overrides.timing/duration`, `fov("trim")` and
`origSpan`:

```js
clipOf(key) → {
  key, scene, kind,                 // "scene:id", owning scene, layer kind
  a0, b0,                           // original span, film seconds (from the scene's tweens)
  start,                            // film seconds, after timing
  speed,                            // 1 = original; from duration
  in, out,                          // film seconds on screen (trim), clamped to the scene
  offsets: { x, y, scale…, box… },  // transform + box
  keyed: Set<property>,             // properties with keyframes
  edited: { time, speed, trim, layout, keys, style, text }   // which stores hold an edit, for the dot and the reset menu
}
setClip(key, patch, { save, group })   // { start } | { speed } | { in } | { out } — writes exactly one store per field
```

`setTiming`, `setTrim` and the bar gestures go through `setClip`. `renderTimeline`, `renderInspector`, `editsList` and
`staleOverrides` read `clipOf`.

## 4. Anatomy on the timeline

```
 original span (ghost, only while dragging or when moved)
 ┊┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┊
 ┃▒▒▒░░░░░░░░░░░░▒▒▒┃━━━━━━ hold ━━━━━━┃
 ↑ in   entrance     exit ↑         out ↑         ▒ = entrance/exit shading (today's .scrubline-ph)
 ┗ trim handle (│), Alt: speed handle (⟷)          ━ = on screen with no animation (today's .scrubline-hold)
 badge on the bar when edited:  ⏱ 80 %   ✂   ↔ +0.30 s
```

- Middle drag: move (start). Ends: trim in/out. Alt on an end: speed. Exactly today's gestures, but each labelled by its
  cursor and tooltip, and the badges say what's been changed.
- Clicking a bar **selects** it and does not move the playhead (today `selectLayer` seeks into the layer when the
  playhead is outside it). Double-click seeks to the clip's in point.

## 5. The Time section (inspector)

Replaces *Time (s)* in Effect Controls and the *Timing* group:

| Row | Control | Store |
|---|---|---|
| Start | timecode field (frames), scrubbable | `timing` |
| In / Out | two timecode fields; *Reset* | `trim` |
| Speed | % field with presets 50 / 75 / 100 / 150 / 200; shows the resulting length | `duration` |
| Fade out at Out | checkbox + seconds (only when the layer has no exit animation) | `trim.fade` |

A caption explains in one line what is edited: *Moved +0.30 s · plays at 80 % · on screen 2.40–5.10 s*.

## 6. Reset and the edit dot

- The sage dot on a layer row means "this layer has studio edits". Hovering it lists them (`clipOf(key).edited`).
- Layer menu (right-click a layer row or bar, or ⋯ in the inspector header): *Reset time*, *Reset layout*, *Reset
  keyframes*, *Reset style and text*, *Reset all edits*. Each is one undo step.
- Per-property ⟲ on rows stays. Group-level resets (Transform, Text box, Font, Effect Controls, Motion…) are removed.
- *All edits this round* stays as the round-wide list.

## 7. Claude / MCP

- `scrubline_overrides` additionally returns a `clips` summary per edited layer, in the words above (`start`, `in`,
  `out`, `speed`, `offsets`, `keyed`), so Claude reads a layer's edits in one place.
- `scrubline_set_override` with `kind: "timing"` / `"length"` also moves that layer's keyframes, as a studio drag does
  (decision 4).
- The server's `instructions` gain one sentence: "An offset adds to the scene's own motion; keyframes replace it."

## 8. Edge states

| State | Behaviour |
|---|---|
| Layer driven by script (no tweens to retime) | Bar not draggable, as today; tooltip *Driven by script* → menu *Ask Claude* ([07]) |
| Moved past its scene's end | Clamp (today's `setTiming` clamps) and show the existing *Starts after the scene ends* chip only for MCP-made values |
| Speed with keyframes | Keys stretch with it; the badge says ⏱ 80 % |
| Trim with keyframes | Keys stay put; the shaded parts of the bar outside in/out still show their diamonds, dimmed |
| Old `overrides.json` | Nothing to migrate: same stores |

## 9. Build order

1. `clipOf` / `setClip`, routed through by the existing gestures (no visible change). Unit-check in `test:canvas`.
2. Bar badges, cursors and tooltips; click selects without seeking.
3. Time section in the inspector; remove the Timing group and *Time (s)* row.
4. Layer menu resets; remove group resets.
5. MCP `clips` summary; `timing`/`length` move keys.

## 10. Tests

`test:canvas`: each gesture writes exactly one store (assert the diff of `overrides.json`); speed field ↔ `duration`;
keys follow move and speed, not trim. `smoke`: `scrubline_set_override kind=timing` moves keys. `test:render`: a layer
with offset + keyframes on different properties matches.

## 11. Built

Steps 1–5 of §9, in `public/app.js`, `public/app.css` and `src/mcp.mjs`; tests in `test/canvas.mjs` (section "the clip") and
`test/mcp-smoke.mjs`.

- **`clipOf(key)` / `setClip(key, patch, { save, group })`.** `clipOf` returns the shape in §3 (plus `retimable`, `m0`,
  `shift`, `len`, `len0`, `fade`, `trim`, and `edited.hidden`); `in` / `out` are film seconds and default to the
  entrance start and the on-screen end when there's no trim. `setClip` takes `{ start }`, `{ speed }` or `{ len }`,
  `{ in }`, `{ out }`, `{ fade }` (null resets a field). `setTiming` is gone; the bar drag (move, trim, speed), the
  focused bar's ←/→ and ⇧←/→, multi-select moves, the *Starts after the scene ends* Reset and the inspector all go
  through `setClip`. `test:canvas` asserts the `overrides.json` diff of each gesture.
- **Bars.** Badges after the bar (`⏱ 80 %`, `✂`, `↔ +0.30 s`); titles on the bar and on each end; with Alt held the
  right end shows a speed cursor; the speed drag's tooltip reads `Speed 80 % · 0.60 s → 0.75 s`. A click selects
  without seeking (also for script-driven bars and in view-only mode); a double-click seeks to the clip's in point
  (detected on pointerup, since the bar holds the pointer). The edit dot's tooltip lists the edits.
- **Time section** (inspector group "Time", above Effect Controls): Start, In / Out, Speed % (+ presets 50–200 % and
  the resulting length), Fade out at Out (checkbox + seconds, only for a layer with no exit; enabled once Out is set),
  and the one-line caption. The *Time (s)* row in Effect Controls and the Timing group are gone.
- **Layer menu** (right-click a layer row or bar, ⋯ in the inspector header): Reset time / layout / keyframes / style
  and text / all edits (all includes un-hiding), each one undo step, plus *Go to its in point*. *Reset time* takes the
  keys back with the clip. Group resets on Font, Text box, Transform and Effect Controls are removed; the Scene
  panel's own reset stays (a scene isn't a layer).
- **MCP.** `scrubline_overrides` adds `clips` (per edited layer: `start`, `speed`, and per format `in`, `out`, `fade`,
  `offsets`, `keyed`, `removed`). `kind: "timing"` / `"length"` move that layer's keys in every format (`keysFollow`).
  The instructions and the tool description carry "An offset adds to the scene's own motion; keyframes replace it."

Differs from the spec:
- **Speed is on the right end only.** Alt on the left end would have to move Start too (two stores), so the left end
  always trims. The README's modifier table says "speed on a clip end"; it's the out end.
- **Fields are seconds, not frame timecode** (the frame-accurate timecode field is [02](02-workspace-and-timeline.md)'s).
- **MCP `clips` speaks in lengths, not Speed %**: the original span lives in the studio's GSAP timeline, which the MCP
  server doesn't run. For the same reason a `length` change reads the layer's own span in a headless studio page
  (Playwright, as `scrubline_frame`); without a browser the keys stay and the reply carries a warning. A `timing`
  change needs no span.
- The keyframe spec's *Reset all keyframes* button in the Effect Controls footer is left to [03](03-keyframes-and-3d.md)
  (its rows and track are being rebuilt there); the layer menu's *Reset keyframes* does the same.
- Not built: dimmed diamonds outside In / Out on a trimmed bar (§8), and the *Driven by script → Ask Claude* menu item
  ([07]).
