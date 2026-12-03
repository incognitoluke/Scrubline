---
name: review
description: Work through the open review comments in a Scrubline session, one small unit per comment, in parallel where the units don't share files, committing each fix the moment it's done so the reviewer watches the video change one fix at a time. Use when the user says they left comments or notes in Scrubline, or asks Claude to address the feedback.
---

# Work the Scrubline review comments, one unit at a time

Needs a session: if `scrubline_status` says there isn't one, run the `open` skill first. Work on the session's own
review round. If `scrubline_status` lists other open rounds (`review_rounds.other_open`), mention them: the user's
comments may be on one of those; switch (`scrubline_open` with that `branch`) only if the user says so. Don't start a
new round unless asked (then name it `scrubline/<project>-<short purpose>`, as the `open` skill says).

The person is watching the studio while you work. Each fix should land in the picture on its own, as soon as it's
done, not all at once at the end.

## 1. Plan

1. `scrubline_comments`: read the open comments (timecode, scene, element under the cursor, the point, the text).
2. `scrubline_project`: map each comment's scene to its source file.
3. `scrubline_plan` with **one unit per comment**. Each unit owns the few files it will change: usually one scene
   file (`compositions/…`), plus `overrides.json` if it needs a studio edit. If two comments need the same file, either
   make them one unit, or give the later one `after: ["<earlier id>"]` (the plan is refused otherwise). A comment
   that needs no change (a question) is a unit too: reply and finish it.
4. A comment with a `request` (`{ type, …fields }`) is a typed request from the studio's **Ask Claude**. Its unit, by type:
   - `new-scene` (`after`, `length`, `purpose`): a skeleton unit owning `index.html` and the new
     `compositions/<id>.html`, mounted right after the `after` scene for `length` seconds (later scenes shift); fill it
     in the same or a following unit.
   - `edit-scene` (`scene`): that scene's file, the comment's text says what to change.
   - `text-animation` (`layer`, `preset`): the layer's scene file; split its text into word or letter spans with stable
     ids (`<id>-w0`, …) and animate them in the scene's timeline.
   - `make-editable` (`layer`, `reason`): the scene file; turn a CSS transform string, a CSS animation or a scripted
     value into GSAP properties on the element (or register the 3D objects), so the studio can edit it.
   - `captions` (`lane`, `style`) and `voice-over` (`text`, `voice`, `at`): the Hyperframes media tools (transcribe,
     speech), then a captions overlay scene or a sound in the scene or root; the new files belong to the unit.
   - `remove-background` (`layer`): process the asset into a new file next to it and point the element at it.
   - `make-permanent` (`layers`, none = all edits): move those overrides (inserts too, ids unchanged) into the scene
     HTML and delete them (`scrubline_set_override` with no value) in the same unit.
   - `variant` (`format`): a new format folder (README, "More formats").
   Reply on the comment as usual; the studio's dashed ghost for it turns into the real thing when the unit lands.

## 2. Work the units

- **Units that own different files can run at the same time.** If you have subagents, give each one a unit, at most
  4 at once. Each subagent gets: the unit id, its comment, the files it may touch (and only those), and the steps
  below. Without subagents, do them one by one.
- **Units that share a file run one after another**: start the next only when the previous is done.

For each unit:

1. `scrubline_unit_start` (`owner`: the subagent's name). The comment shows "Claude is on it" in the studio.
2. `scrubline_frame` at the comment's time (and format) to see what it points at.
3. Fix the source in the unit's files only: the generator if the project has one, otherwise the scene HTML. Use
   `scrubline_set_override` only for small text, colour or timing tweaks.
4. Run `npx hyperframes lint` in the project, and `scrubline_frame` again to check the fix (look, don't assume).
5. `scrubline_unit_done` **right away**, with `message` (what changed, a few words), `reply` (to the reviewer) and
   `changes` (one short line each, e.g. `"Timing feat-card-board −0.15 s"`). It commits only this unit's files (plus
   the plan and the comments), pushes in github mode, and marks the comment **Fixed · check it**. The studio swaps in
   the changed scene where the reviewer is.
6. If it can't be done (or needs a decision from the user), `scrubline_unit_failed` with a reason the reviewer can
   read. The comment stays open with your note, and the other units carry on.

**Never hold finished work for a final checkpoint.** `scrubline_checkpoint` is only for leftovers (it says which
units are still open).

## 3. Tell the user

What changed, unit by unit (the studio already shows it), and which comments still need them: the failed ones, and
the fixed ones waiting for them to check and resolve. Only pass `resolve: true` in a reply when the user asked you to
close a comment yourself.

When every comment is resolved, or the user says the round is approved, offer the final file: in local mode
`scrubline_export` renders the latest commit to an MP4 with the studio edits baked in (it lints first and returns the
file, its checks and a download link; uncommitted work isn't in it, so checkpoint leftovers first). In github mode it
renders in this session as well: give the person the MP4 in the chat (send the file if your client can). They can also
export from the studio (**Export MP4**), which
renders on the repository's own GitHub Actions.

In github mode (cloud sessions; `scrubline_status` says `mode`), the comments come from GitHub: each tool pulls the
branch first, and each unit is pushed when it's done, so the hosted studio shows it within seconds.

Studio edits the user made by hand are in `scrubline_overrides`: text, colours and fonts, retiming, sound, and per
format (the format id first) the layout and the timeline: items moved, resized or rotated on the frame (`transform`),
text boxes (`box`), hidden items (`hidden`), how long items stay on screen (`trim`), scene lengths or deleted scenes
(`scenes`), and layers they added from the project's files or typed in (`inserts`: `<scene>:ins-<n>`, put into the scene
before its scripts run; keep their ids). Read them before you change an element, and never undo a reviewer's hand edit unless a comment asks. To make
one permanent, move it into the scene HTML and delete the override (`scrubline_set_override` with no value) in the same
commit, so nothing applies twice. If you rename or remove an element an override points at, the studio lists that edit
as "No longer applies"; say so in your reply. Edits the reviewer hasn't saved yet stay in their browser and are merged
with your commits when they save.

A three.js object a scene lists in `window.__scrublineObjects` (see `/scrubline:open`) has its edits keyed
`<scene>:@<id>`: keyframes `pos3`, `rot3` (radians), `scale3` and a camera's `fov`, and an offset in `transform`
(`x/y/z`, `rx/ry/rz` added, `sx/sy/sz` multiplied). To make one permanent, write it as tweens on the object
(`tl.to(phone.rotation, { y: 0.4, … })`) and delete the override. If a comment is about a 3D value the studio can't edit
(the *Scripted* row), list that object in the scene's registry with the snippet:

```js
window.__timelines["hero"] = tl;
(window.__scrublineObjects ||= {})["hero"] = {
  render: () => renderer.render(scene, camera),        // how to redraw after values change
  objects: {
    phone:  { target: phone,  label: "Phone",  kind: "mesh" },     // position, rotation, scale
    camera: { target: camera, label: "Camera", kind: "camera" },   // + field of view
  },
};
```
