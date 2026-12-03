# 04 · 3D models and cameras

Status: steps 1–2 built · Part of [Studio editor](README.md) · Phase 3 · Depends on [03](03-keyframes-and-3d.md)

## 1. Why

When Claude builds a scene with three.js (a phone model turning, a camera dolly), the GSAP tweens target JavaScript
objects (`mesh.rotation`, `camera.position`), not page elements. The studio handles them like this today
(`buildLayers` in `public/app.js`):

- every such tween goes into one row, *Scripted values (3D, counters)*, keyed `scene:script`;
- the row has no element, so Effect Controls never opens (`ecLy` requires one) and the bar can't be moved (*Driven by
  script: ask Claude to change it*);
- the canvas is a single "3D view" layer; clicking it pins comments to `3D device`.

The studio cannot know which object is the phone and which is the camera, how to redraw the scene after changing a
value, or what units are used. So the scene has to say.

## 2. Decision: a declarative registry, written by Claude

Scenes declare what is editable in a plain object next to the timeline they already register, so nothing breaks when
the studio isn't there (a raw Hyperframes render, a preview):

```js
// in the scene's script, after building the three.js scene and the GSAP timeline
window.__timelines["hero"] = tl;
(window.__scrublineObjects ||= {})["hero"] = {
  render: () => renderer.render(scene, camera),         // how to redraw after values change (required)
  objects: {
    phone:  { target: phone,  label: "Phone",  kind: "mesh" },     // Object3D: position, rotation, scale
    light:  { target: key,    label: "Key light", kind: "light" },  // + intensity, color
    camera: { target: camera, label: "Camera", kind: "camera" },    // + fov; optional lookAt target
  },
};
```

- `kind` decides the properties (§3). Keys are stable ids, like element ids (`phone`, not `obj1`).
- The registry holds references, never copies; it's read after the timeline is registered.
- No Scrubline code runs in the scene. Without the studio or a bake, the object is ignored.

Claude is told to write this whenever it animates a three.js (or any WebGL/canvas) object: one line in the MCP server's
`instructions`, and a section in `skills/open` and `skills/review` with the snippet above.

## 3. Layers and properties

Each registered object becomes a timeline layer keyed `scene:@id` (the `@` keeps it apart from element ids), with the
cube icon and `--sl-layer-3d` colour, under its scene, above the canvas element's own layer.

| Kind | Group | Property (id) | Reads / writes | Display |
|---|---|---|---|---|
| all | Transform | Position (`pos3`) | `target.position.{x,y,z}` | three numbers, scene units |
| all | Transform | Rotation (`rot3`) | `target.rotation.{x,y,z}` | three numbers, **degrees** (stored in radians, as three.js) |
| all | Transform | Scale (`scale3`) | `target.scale.{x,y,z}` | % uniform, 🔗 unlinks |
| camera | Lens | Field of view (`fov`) | `target.fov`, then `updateProjectionMatrix()` | ° |
| camera | Lens | Look at (`look`) | a point; each draw calls `target.lookAt(x, y, z)` | X Y Z; optional |
| light | Light | Intensity (`intensity`), Colour (`lcolor`) | `target.intensity`, `target.color` | number, swatch |
| mesh | Material | Opacity (`mopacity`) | `target.material.opacity` (sets `transparent`) | % |

Keys are derived like element keys ([03] §7): tweens whose targets are `target`, `target.position`, `target.rotation`,
`target.scale` or `target.material` map to these properties; values are sampled by seeking the scene timeline and
reading the object.

Tweens on unregistered objects stay in the *Scripted values* row, now with a clearer label (*Scripted: 4 values not
registered*) and *Ask Claude to make them editable* ([07]).

## 4. Runtime

The runtime's keyframe drivers ([`../keyframe-editor.md`](../keyframe-editor.md) §7) already render after the scene's
own tweens, first and last among the timeline's children. They gain an object path:

- `keyframes(tl, map, gs)` accepts object keys (`@phone`) resolved through `window.__scrublineObjects[cid]`.
- `draw(t)` sets the keyed object properties directly (no `gsap.set`, they aren't CSS), then calls the registry's
  `render()` **once per draw**, after all objects are set. If the scene renders in its own `onUpdate`, the extra render
  is the one that counts; if it renders on a ticker, the next tick shows the same values.
- `kfSnap`/`kfRestore` save and put back the object's values when keys are removed.
- Static offsets for objects (stopwatch off) are added after the scene's tweens each draw, in object space:
  `position += offset`, `rotation += offset`, `scale *= offset`, and stored in the `transform` bucket under `scene:@id`
  with `x/y/z`, `rx/ry/rz`, `sx/sy/sz`.
- `install()` (baked scenes) resolves `@` keys the same way, after the scene's script has registered the objects.

Determinism: the drivers only use the timeline's time, as today. `render()` is the scene's own.

## 5. Picture

- Clicking the canvas selects the object under the pointer: the studio asks the scene's registry for a raycast when one
  is offered (`pick: (x, y) => "phone"`, optional in the registry); otherwise the canvas layer is selected and the
  objects are picked from the timeline.
- Selected object: a 3D gizmo drawn by the studio in an overlay (projected with the registry's camera:
  `objects.camera.target`), with move arrows, rotation rings and scale cubes per axis. Pure DOM/SVG over the canvas, no
  three.js dependency in the studio (projection is 4×4 matrix math with the camera's `projectionMatrix` and
  `matrixWorldInverse`, read from the object).
- Gizmo drags auto-key like 2D handles ([03] §4): stopwatch on → key; off → object offset.
- Camera layer selected: *Camera view* shows the frame as rendered; orbit/dolly in the picture with the gizmo off
  writes camera keys (AE's camera tools: orbit = Alt+drag, pan = middle-drag, dolly = wheel).

## 6. Data

```json
"keyframes": { "landscape": { "hero:@phone":  { "rot3": [{ "t": 0, "v": [0, -0.6, 0], "ease": "power2.out" }, { "t": 1.2, "v": [0, 0.4, 0] }] },
                              "hero:@camera": { "fov":  [{ "t": 0, "v": 40 }, { "t": 3, "v": 28 }] } } },
"transform": { "landscape": { "hero:@phone":  { "ry": 0.2 } } }
```

Rotation values are radians in storage (what three.js uses; the UI converts). Broker validation: `@` keys accepted in
`keyframes` and `transform`, value shapes checked per property.

## 7. Claude / MCP

- `scrubline_project` lists each scene's registered objects (`objects: [{ id: "phone", kind: "mesh", animates:
  ["rot3"] }]`) and the unregistered scripted tweens it found.
- `scrubline_set_override` accepts `@` keys for `keyframes` and `transform`.
- *Make permanent*: Claude writes the keys as tweens on the object (`tl.to(phone.rotation, { y: 0.4, … })`).
- `scrubline_frame` is unchanged (it captures what the scene renders).

## 8. Edge states

| State | Shows |
|---|---|
| Canvas with no registry | The canvas layer and the *Scripted* row; banner in the inspector: *This 3D scene doesn't list its objects. Ask Claude to make them editable* |
| Registry but no `render` | Objects listed read-only: *Needs a render function to edit* |
| Object removed from the scene later | Stale edit, as for elements (`staleOverrides`), named `@phone` |
| Non-three.js canvas (Lottie, 2D canvas) | Same registry with `kind: "values"` and a `props` map `{ progress: { get, set, unit } }`: each becomes a number row |
| GLTF animation clips (AnimationMixer) | Shown as a clip with in/out and speed only (mixer time), not per-bone keys; v2 |

## 9. Build order

1. Registry read; object layers with derived keys, read-only; *Scripted* row relabelled.
2. Runtime object drivers + `render()`; editable rows; offsets; bake; broker; MCP.
3. Gizmo overlay (projection), auto-key; `pick` support.
4. Camera tools; light and material rows; `kind: "values"`.

## 10. Tests

New fixture `test/fixtures/three-scene` (three.js vendored in the fixture's `assets/vendor`, like the sample's GSAP):
a mesh rotating and a camera FOV change. `test:canvas`: object layers listed with Rotation keys; edit one; expect the
override. `test:render`: keyed rotation, an offset and a camera FOV match the render, frame-identical twice. `smoke`:
`scrubline_project` lists objects.

## Built (steps 1–2)

Build order steps 1 and 2 are in; 3 (gizmo, `pick`) and 4 (camera tools, lights, materials, `kind: "values"`) are not.

- **Fixture** `test/fixtures/three-scene/`: three.js r149 `three.min.js` vendored with its MIT header (`assets/vendor/README.md`); a phone group rotating and rising, a camera FOV move, and a light tweened without being listed.
- **Studio** (`public/app.js`): listed objects are layers `scene:@id` (kind `3d`, the tween's bar, or the whole scene when nothing tweens it); Effect Controls has a Transform group (Position, Rotation in degrees, Scale in %, three numbers per row and one graph line per axis) and Lens (camera FOV). Script tweens on unlisted objects stay in the scripted row, now *Scripted: N value(s) not registered*. A registry without `render` lists its objects read-only. The static offset is an **Offset** group in the inspector (Move / Turn / Scale), saved in `transform` as `x y z rx ry rz sx sy sz`, added to the scene's motion axis by axis (scale multiplies) without piling up on repeated draws.
- **Runtime**: `kfSet` / `kfSnap` / `kfRestore` hand object handles (`objRef`, resolved through `window.__scrublineObjects[cid]` each time) to `objSet` / `objRestore`; one `render()` per registry per draw. Two fixes the objects needed and elements get too: the drivers are relinked after `totalDuration()` (a dirty timeline re-sorts its children by start time, which moved the tail driver back among the scene's tweens), and `heal()` puts them back if a later render finds them moved. In a bake, an `hf-seek` listener draws the keys again after Hyperframes' seek, which renders the scene's tweens one by one after the timeline (so the tail driver isn't last there).
- **Bake / broker / MCP**: `tools/overrides.py` passes `@` keys through unchanged; the broker accepts `@` keys (`pos3/rot3/scale3` as three numbers, `fov` 1–179, offsets in range); `scrubline_project` lists each scene's `objects` (id, kind, label, the properties its tweens animate) and `scripted_not_registered`, read statically from the scene source; `scrubline_set_override` takes `@` keyframes and offsets and refuses other shapes. One line in the MCP instructions and in `skills/open` and `skills/review` tells Claude to register objects.
- **Tests**: `npm run test:three` (studio, bake, a real Hyperframes render of the edits compared to the studio at three times, frame-identical twice, MCP). It replaces the `test:canvas` / `test:render` / `smoke` additions listed above, so those suites are unchanged. `THREE_RENDER=0` skips the renders.
