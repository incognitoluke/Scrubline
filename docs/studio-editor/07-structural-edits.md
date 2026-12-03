# 07 · Structural edits: insert, duplicate, replace, reorder, and requests to Claude

Status: proposed · Part of [Studio editor](README.md) · Phase 5 · Depends on [01](01-edit-model.md), [02](02-workspace-and-timeline.md)

> **Built (build order steps 1–2).** Requests: comments carry an optional `request` (`{ type, …fields }`, §7.2 types),
> checked by `cleanRequest` in `src/merge-core.js` (studio server `POST /api/comments`, broker `comment.add`); the composer
> has an *Ask Claude for* type select with per-type fields; *Ask Claude* sits in the layer inspector's header, in every
> "Can't edit this directly" place and on a scene (*Ask Claude for a scene after it*); pending requests draw as dashed
> ghosts (a *Requested* row under Scenes for `new-scene`, a dashed outline and status chip on the layer otherwise);
> `scrubline_comments` returns `request`, and the server instructions and `skills/review/SKILL.md` give a recipe per type.
> Inserts: `inserts` is a format bucket (`FORMAT_BUCKETS` in merge-core and `tools/overrides.py`), checked by
> `cleanInsert`/`cleanInserts` (studio server PUT also resolves `src` inside the project; broker `overrides.put`; bake
> `_safe_src`). Drag an image or video from Assets onto the picture or the timeline; the *Text* tool (button, `T`) types
> in place. `mountScene` adds inserts before the scene's scripts (`addInserts`), `tools/overrides.py` writes the same
> markup into the baked copy (`insert_html`, `_inserts`), and a change remounts the scene (`syncInserts` → `swapScenes`).
> Inspector *Remove* drops an insert with its edits. MCP: `scrubline_overrides` returns `inserts`,
> `scrubline_set_override` takes `kind: "insert"`. Not yet: duplicate, replace, reorder, uploads, shapes UI and text
> starters, the per-person id suffix (`ins-5-b`; two people picking the same id today is a merge conflict, never a loss),
> `scrubline_project` listing inserts as layers, and the stale-insert placeholder beyond a dashed box on a missing file.

## 1. Why

In CapCut you drag a photo onto the timeline, type a title, duplicate a sticker, swap a clip, reorder shots. In
Scrubline none of that is possible: the Assets panel is read-only, and every structural change is a free-text comment
that waits for a review round. Some of these can be studio edits within the rules (no rewriting the scene HTML in the
repository; everything as overrides that the bake applies); the rest should be **typed requests** that Claude can act
on precisely and that show up on the timeline as pending work.

| Edit | Where it's done | Section |
|---|---|---|
| Insert an image, video, sound or shape from the project's assets | Studio (`inserts` override) | §2 |
| Add text | Studio (`inserts`) | §2 |
| Duplicate a layer | Studio (`inserts` with `from`) | §3 |
| Replace an image or video's file | Studio (`media` override) | §4 |
| Reorder scenes | Studio (`scenes` order) | §5 |
| Split a video or sound clip | Studio ([05] for sound; video via duplicate + trim, §3) | §3 |
| Upload a new file | Studio, with a decision on the hosted broker | §6 |
| New scene, per-letter text, captions, voice-over, background removal, convert CSS-string or unregistered 3D animation, make edits permanent | Claude, as a typed request | §7 |

## 2. Inserts

### 2.1 Gestures

- Drag an asset (image, video, SVG) from Assets onto the picture → inserted where dropped, in the scene under the
  playhead, from the playhead for 3 s (or to the scene's end); onto the timeline → at that time, in the scene there.
- **Text**: the *T* button in the view bar (or `T` key) then click in the picture: a text layer with the project's body
  font and the first brand colour; type directly in the picture (contenteditable on the inserted element, studio only).
  The Presets tab's *Text* shelf offers styled starters (Title, Lower third, Caption, Label) built from the project's
  fonts and tokens.
- **Shape**: rectangle / ellipse / line from the same toolbar; fill and stroke from brand colours.
- Inserted layers are normal layers from then on: transform, keyframes, presets, trim, remove, duplicate.

### 2.2 Data (per format, like layout edits)

```json
"inserts": { "landscape": {
  "features:ins-3": { "kind": "image", "src": "assets/img/badge.png", "at": 1.2, "dur": 3,
                      "box": { "x": 1320, "y": 140, "w": 360, "h": 360 }, "z": "top" },
  "title:ins-4":    { "kind": "text", "text": "Out now", "style": { "fontFamily": "\"Inter\"", "fontSize": "64px", "color": "#F4EDE0" },
                      "at": 0.8, "dur": 1.6, "box": { "x": 760, "y": 820, "w": 400 } },
  "features:ins-5": { "kind": "clone", "from": "feat-card-board", "at": 2.0, "dur": 2.8, "box": { "dx": 24, "dy": 24 } } } }
```

- Ids `ins-<n>` are unique per project (never reused after removal) so overrides and comments keyed on them stay valid.
- `at`/`dur` are scene seconds (the element is a Hyperframes timed clip: `data-start` / `data-duration`).
- `z`: `top` (last child of the scene root), `bottom`, or `{ "above": "<id>" }`.
- `src` must be a file inside the project folder (checked by the studio server, the broker and the bake).

### 2.3 How they're built

Inserts are added to the scene's DOM **before its scripts run**, in the studio (`mountScene`) and in the bake (the bake
writes the element into the baked copy of the scene file, not into the repository). That way a scene script that
selects by class (`tl.to(".card", …)`) treats an insert or a clone exactly the same in the studio and in the render.
Consequence: adding or removing an insert remounts that scene (`reloadScenes`), keeping the playhead.

Markup is plain and fixed per kind (`<img>`, `<video muted playsinline>`, `<div>` with text, `<div>` shape), absolutely
positioned in format pixels, with `data-scrubline-insert`. Text inserts use `textContent` only (no HTML), so no markup
from the data ever reaches the page.

## 3. Duplicate

⌘D or the layer menu → *Duplicate*. Writes an insert with `kind: "clone"`:

- The clone is the source element's `outerHTML` with every `id` inside it suffixed (`feat-card-board` →
  `feat-card-board--d1`), placed right after the source (or by `z`), offset 24 px.
- The scene's own tweens target the original by id, so the clone gets the original's **derived keyframes** copied onto
  it (as keyframe overrides, shifted to the clone's `at`), so it moves the same way; Alt-drag on a bar duplicates and
  moves in one gesture.
- Selector-based tweens (by class) may also animate the clone (it exists when the script runs, §2.3): the duplicate
  then behaves like a sibling the code already handles. The studio shows *Also animated by the scene's own code* on its
  rows when it detects that.
- **Split a video clip** (⌘B on a video layer): duplicate + trim: the original's Out moves to the playhead, a clone
  starts there with `data-media-start` advanced by the same amount.

## 4. Replace

Right-click an image or video layer (or drag an asset onto it with Alt) → *Replace with…* → pick from Assets. Writes:

```json
"media": { "features:feat-card-img": { "src": "assets/img/board-v2.png", "fit": "cover" } }
```

Not per format (a replacement is usually the same file everywhere; *Only in this format* stores it per format instead
under `media.<format>`). The bake rewrites `src` (and `poster` for videos) in the baked copy; `fit` sets `object-fit`.

## 5. Reorder scenes

Drag a scene bar along the scene row (CapCut's drag to reorder): the others make room, ripple is shown live; drop to
commit. Writes `scenes.<format>.<cid>.order` (an index among the film's sequential scenes). `applyScenes` and `_scenes`
(`tools/overrides.py`) lay the sequence out by `order`, keeping gaps with the scene they followed. Overlay scenes
(those overlapping others, like captions over the whole film) are not reorderable; they keep their times.

## 6. Uploading new files

The studios can only use files already in the project. Uploading is a separate decision because it widens what the
studio writes:

- **Local studio**: `POST /api/assets` (behind the session token, like every route) writes into
  `<project>/assets/uploads/`, file types allowlisted (png, jpg, webp, svg sanitised to no scripts, mp4, webm, mp3, wav,
  m4a, woff2), 200 MB cap. Committed by the MCP server with the round, on the session's `scrubline/*` branch only.
- **Hosted studio**: the broker's write API is pinned to the two data files (CLAUDE.md, Rules). Uploads would add a
  third write path: `<project>/assets/uploads/<name>` on the pinned `scrubline/*` branch, after a click in the broker's
  own dialog, with the same allowlist and cap, as a blob commit. **This needs the owner's decision and a security review
  before it's built**; until then the hosted studio says *Upload in the local studio, or ask Claude to add the file*.

## 7. Requests to Claude

### 7.1 Where

- *Ask Claude* in the layer menu, the scene menu, the empty-timeline menu and the Presets text shelf, plus every "can't
  edit this" place in the studio (script-driven layers, CSS transform strings, unregistered 3D objects, CSS
  animations).
- It opens the comment composer with a **request type** chosen and its fields filled in; the person can add text.

### 7.2 Types

| Type | Fields | What Claude does |
|---|---|---|
| `new-scene` | after (scene id), length, purpose (text) | Writes a new scene file and mounts it (a skeleton first, as the method says) |
| `edit-scene` | scene, what (text) | Free-form change to one scene |
| `text-animation` | layer, preset ([06] §3.4), options | Splits the text into word/letter spans with stable ids and animates them |
| `make-editable` | layer or `scene:script`, reason (CSS string, unregistered 3D, CSS animation) | Converts to GSAP properties or registers the 3D objects ([04]) |
| `captions` | sound lane, style | Transcribes (Hyperframes media tools) and builds a captions overlay scene |
| `voice-over` | text, voice, at | Generates speech (Hyperframes media tools) and adds a sound lane |
| `remove-background` | image or video layer | Processes the asset and swaps it in |
| `make-permanent` | layers or *all edits* | Moves the overrides into the code and deletes them (the existing rule) |
| `variant` | format | Adapts the film to another format (a new format folder) |

### 7.3 Data and flow

Requests are comments with a `request` field (`.scrubline/comments.json`, merged by id as today):

```json
{ "id": "c-19", "n": 19, "t": 4.2, "format": "landscape", "text": "A short 'why' scene before the outro",
  "request": { "type": "new-scene", "after": "features", "length": 3 } }
```

- `scrubline_comments` returns `request`; the review skill and the server's `instructions` map each type to a recipe
  (plan unit, files it owns).
- On the timeline a pending request shows as a dashed ghost (a ghost scene bar for `new-scene`, a dashed outline on the
  layer for the others) with the Claude status from the comment (*Waiting for Claude* → *Claude is on it* → *Fixed ·
  check it*), so the person sees where the change will land.

## 8. Edge states

| State | Shows |
|---|---|
| Insert's `src` deleted from the project | Stale edit ([01] reset menu), placeholder box with the missing path |
| Clone's source removed by Claude | Clone keeps working (its markup is in the override's resolution at mount; store `html` snapshot on create) |
| Insert in a scene that's deleted | Removed with it; restored with it |
| Two people insert at once | Different ids (`ins-<n>` with a per-person suffix when the counter collides: `ins-5-b`); merged by key |
| Request on a view-only session | Composer works if the person can comment; no ghost edits |

## 9. Claude / MCP

`scrubline_overrides` returns `inserts` and `media`; `scrubline_set_override` gains kinds `insert` and `media`;
`scrubline_project` lists inserts as layers (marked `inserted: true`). *Make permanent* moves an insert into the scene
HTML with its id unchanged and deletes the override in the same commit.

## 10. Build order

1. Requests (typed composer, `request` field, ghosts, skill recipes): the cheapest, unblocks the rest.
2. Inserts from assets and text, mounted before scripts; bake; broker validation; MCP.
3. Duplicate (clones + copied keys); replace; reorder scenes.
4. Video split; shapes; text starters.
5. Uploads: local; hosted only after the decision in §6.

## 11. Tests

`test:canvas`: drop an image on the picture → `inserts` entry, element in the scene before its script ran (a class
selector tween in the fixture also moves it); duplicate a card → clone with suffixed ids and copied keys; reorder two
scenes → starts swapped, film length unchanged. `test:render`: an image insert, a text insert, a clone with keys, a
replaced image, reordered scenes. `test:github`: two people insert at once (ids don't collide). `smoke`: a
`new-scene` request reaches `scrubline_comments` with its fields.
