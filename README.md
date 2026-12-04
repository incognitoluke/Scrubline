# Scrubline

**A live, layered timeline for code-built video, with Claude in the loop.**

Video made as code (HTML, CSS and GSAP timelines, rendered with [Hyperframes](https://hyperframes.heygen.com)) is easy for an AI agent to write and hard for a person to review. Scrubline gives you a Premiere-style studio over the real project, and gives Claude the same view through MCP:

- **The real film, live.** Scrubline runs the project's actual scenes (fonts, video, 3D, everything), so every frame matches the render. Play, scrub, step by frame or by beat.
- **Layers.** One track per scene, and under it every animated element, built from that scene's own GSAP timeline.
- **Retime by dragging.** Drag a layer's bars to move all of its animations; moves snap to quarter-beats.
- **Edit on the frame.** Move, resize and rotate images, video, SVG, text and whole cards on the picture, with handles, snapping and live readouts; rewrap text boxes and change their type size; hide what shouldn't be there.
- **Edit the timeline.** Delete, lengthen and shorten scenes: later scenes ripple, a longer scene holds its last frame or its exit waits for the new end, and the music is cut at the film's new end. Change how long each item is on screen from the ends of its bar; select several with Shift. **Apply to all formats** copies the timeline edits (scene lengths, on-screen times, hidden items) to the other formats; moves and sizes stay per format. Layout edits are per format, so 16:9 and 9:16 stay independent, and the element's own animation still plays from its new place.
- **An editor's inspector.** Select a layer and edit it in collapsible groups, like effect controls: multi-line text; font (the project's own fonts first), weight, italic, caps, size, tracking, leading, alignment and fill; position X/Y, scale and rotation on top of its animation (or drag it in the picture); its **Time**: Start, In / Out, Speed % (presets 50–200 %) and Fade out at Out. Drag a property's label to scrub its number. Brand colours for the whole film. Comments stay in their own tab.
- **Comments pinned to a time and a place.** Click the frame, type what should change. Claude reads them, looks at the exact frame, fixes the source and replies.
- **Live reload.** When Claude (or you) changes project files, the studio follows, keeping the playhead.
- **On your GitHub repo, on its own branch.** Each editing session works on a branch (`scrubline/<project>`). The studio shows the branch's commits and uncommitted files as they happen, with links to GitHub.
- **Private.** The studio runs on your computer, listens on localhost only, and opens only with the session's secret link.
- **Or hosted, from GitHub.** When Claude works in the cloud, the link opens a hosted studio that reads the branch straight from GitHub: any browser, no clone, no terminal. Comments become commits that Claude pulls in ([GitHub mode](#github-mode-cloud-sessions)).
- **Assets panel.** Every file the current scene uses.

![Scrubline studio](docs/scrubline-studio.png)

## Quick start for Codex

Add this repository as a marketplace:

```bash
codex plugin marketplace add incognitoluke/Scrubline
```

Restart the ChatGPT desktop app and install **Scrubline** from its local marketplace in the Plugins Directory. Open a Codex session in a writable checkout of the target video repository. For example, ask “Use Scrubline to create a 15-second product video in `videos/launch`” or “Open `videos/launch` in Scrubline and review the timeline comments.”

The plugin uses the existing Scrubline MCP server over stdio. Its video skill guides Codex through scaffolding, source edits, preview, review branches and optional MP4 export. The server needs Node 20+ and Git. Scaffolding and rendering with the Hyperframes CLI require Node 22+. Frame capture needs Playwright and Chromium, and MP4 export requires the Hyperframes rendering prerequisites. GitHub mode uses your Git credentials and publishes the review branch for the hosted studio.

For direct MCP registration from a checkout, run `codex mcp add scrubline -- node /absolute/path/to/Scrubline/src/mcp.mjs` and restart the session. Pass the target repository's absolute path explicitly when you open a video.

## Quick start: the Claude Code plugin

```
/plugin marketplace add incognitoluke/Scrubline
/plugin install scrubline@scrubline
```

Then, in Claude Code, inside your video project's repository:

```
/scrubline:open
```

Or just ask: *"Open this project in Scrubline."* Claude then does the following:

1. Finds the Hyperframes project in the repository. You can name another repo instead: a local path, `owner/name` or a GitHub URL (it's cloned to `~/.scrubline/repos/` with only the project's folder checked out).
2. Switches the working tree to the session branch `scrubline/<project>`, creating it from your current branch. Reopening later resumes the same branch. Scrubline only ever writes to its own `scrubline/*` branch, never to `main` or any other branch, and only commits the project's folder (see [What Scrubline touches](#what-scrubline-touches)).
3. Starts the studio and gives you its link, for example `http://localhost:4317/studio/?k=…`. The link also opens in your browser.

In a cloud session (Claude Code on the web, or any remote machine), step 2 also pushes the `scrubline/<project>` branch, and step 3 gives you the hosted studio's link instead: see [GitHub mode](#github-mode-cloud-sessions).

From there, ask for changes, or leave comments on the frame (press C, then click) and run `/scrubline:review`. Claude plans the work as small units, one per comment (or one per scene for a new video), works on units that touch different files in parallel, and commits each one the moment it's done, with a reply on its comment. So you watch the video change one fix at a time: a **Claude is working** strip over the picture shows each unit queued, working, done or failed ("3 of 7 fixed"), each comment says "Claude is on it" while its unit runs, and the changed scene is swapped in where you are, without reloading the page. Any MCP client gets the same method from the server's instructions, skills or not ([Work in units](docs/github-mode.md#work-in-units)). The studio follows all of it live: edits reload the picture, and commits show up in **Versions** (review rounds) and the **Details** drawer. All of it stays on the round's `scrubline/*` branch; to go back to an earlier version, open it in **Versions** and press **Restore this version** (see [Review rounds](#review-rounds)).

**A new video starts as a storyboard.** Ask for a video from scratch (*"Make a 30-second launch video for Orbit"*, or `/scrubline:storyboard`) and Claude first writes a storyboard, not animation: one still frame per beat, each with a picture (a quick SVG sketch with the real copy and colours), a title, a one or two sentence caption and a length. It's up in the studio's **Storyboard** tab within a couple of minutes, with nothing rendered. Comment on any frame (or on the whole board), tell Claude, and it sends a new version with a reply on each comment; resolve what's right, then press **Approve storyboard**. Click a frame to open it large: comment on it and draw on the picture (pen, highlighter or a box, in four colours) to point at exactly what you mean; Claude gets the marks with your comment. Claude then builds the video in the **Studio** tab, one scene per approved frame, and you watch it come together. The **Storyboard | Studio** toggle in the middle of the top bar switches between the two at any time ([Storyboard](#storyboard)).

The plugin has no npm dependencies. Node 20+ and `git` are all it needs. To grab frames (`scrubline_frame`), Claude also needs Playwright: if it isn't next to Scrubline or in your project, the first `scrubline_frame` installs it once into `~/.scrubline/runtime` and uses the Chrome or Edge you already have (it downloads Chromium only when there's neither). Set `SCRUBLINE_NO_INSTALL=1` to turn that off and install it yourself (`npm i playwright && npx playwright install chromium` in this folder or in your project).

**A project with no version history** (a folder that isn't in a git repository, or one where `git init` ran but nothing is committed yet): the studio, comments, studio edits, replies and work units all work, but there's nothing to list under **Versions**, compare or export from the studio. `scrubline_open` says which case it is and Claude asks whether to turn versions on; if you agree, `scrubline_open` with `init_git: true` runs `git init` in the project folder when needed and commits the project as its first version on `scrubline/<project>` (it never makes a `main` of its own, and the studio link stays the same). Until then the **Versions** tab explains why it's empty, with that request ready to copy, and **Export MP4** gives you the prompt to paste into Claude instead (Claude's `scrubline_export` renders the project as it is). `scrubline_open` also says up front whether the checks Claude runs after each fix are ready here (`checks`: the frame preview, and `npx hyperframes lint`), and starts the one-time Playwright install in the background when it's missing.

Each project opened in a Claude session gets its own studio and keeps its link for the whole session: opening a second project leaves the first studio running, and opening a project again gives the same link back. Only a project in the same repository on another branch is closed (the branch switch changed its files); an open tab says when its studio was closed.

### What Scrubline touches

Your repository may hold code that has nothing to do with the video. Scrubline keeps to the video:

- **One branch.** It only writes to its own `scrubline/*` branch (`scrubline/<project>` unless you name another `scrubline/…` branch). It refuses `main`, the default branch and any other branch, and it never pushes anything else. The default branch is only read, as the base to compare with.
- **One folder.** `scrubline_checkpoint` commits only the project's folder. Changes anywhere else in the repo are left uncommitted and listed back to Claude as `outside_project`. The studio's Details drawer only lists the project's uncommitted files.
- **Clones it makes itself** (`repo: "owner/name"`) are partial (`--filter=blob:none`) and sparse: Scrubline finds the project from git's trees and checks out only its folder, so the rest of the repo never lands on disk, and keeps no local copy of the default branch.
- If you open a checkout you already have, the files are yours: Scrubline doesn't hide them, it just doesn't commit or push them.

### Privacy

- The studio listens on `127.0.0.1` only, so nothing else on your network can reach it.
- Every request needs the session's secret. The `?k=` in the link becomes an HttpOnly, SameSite=Strict cookie on your first visit, then is dropped from the address bar.
- Requests whose `Host` isn't localhost are refused, which blocks DNS-rebinding pages.
- The link dies when the session ends (`scrubline_close`, or when Claude Code exits). Each session gets a new secret.
- That's local mode. In a cloud session, use GitHub mode (the default there): the hosted studio has no secret link of its own; GitHub's permissions decide who can view (read access) and comment (write access).

## GitHub mode (cloud sessions)

When Claude Code isn't on your computer, a localhost studio can't reach you. In GitHub mode the branch on GitHub is the meeting point instead (full spec: [`docs/github-mode.md`](docs/github-mode.md)):

- `scrubline_open` (GitHub mode is its default when `CLAUDE_CODE_REMOTE=true`; or pass `mode: "github"`) works on the `scrubline/<project>` branch, pushes it, and returns a link to the **hosted studio**: `https://scrubline.video/?repo=owner/name&branch=…&project=…`.
- Or just open **https://scrubline.video** and sign in: the dashboard lists the repositories you can open, finds each one's Hyperframes projects (on the default branch, or on the `claude/*` and `scrubline/*` branches where Claude builds them), and picks where your notes go: the video's open review round by default, so everyone's notes stay together (a new round is under **More options**, named for its purpose), then opens the studio. Your last five sessions are one tap away, and the studio's **← Projects** goes back. It works on a phone.
- The hosted studio is static pages on Vercel. It reads the project from that branch on GitHub, and a service worker serves the project's files, so the film plays exactly as it does locally. It follows the branch: when Claude pushes, it reloads on the new commit, downloading only the files that changed.
- **Your GitHub sign-in never meets the project's code.** The page you open (`scrubline.video`) holds the token and runs nothing from the repo; the studio and the project's scenes run in a sandboxed frame on a second origin (`scenes.scrubline.video`) that asks the page for files and can only write comments and studio edits on this branch.
- Viewing a public repo needs nothing (it updates when you come back to the tab or press **Refresh**, since GitHub allows 60 requests an hour without signing in). To comment, edit, get live updates or open a private repo, press **Sign in** → **Sign in with GitHub** (the first time, GitHub asks which repositories the Scrubline app may use). A pasted [fine-grained token](https://github.com/settings/personal-access-tokens/new) (*Contents: Read and write*) works too. Each comment and reply is a commit on the branch.
- **Unsaved edits.** Text, colour, token and timing edits show in the studio at once but are held, then committed together as one commit: after 3 minutes without an edit, at most 10 minutes after the first, when you press **Save now**, and before you post a comment, sign out or go back to your projects. Until then the bar says how many are unsaved; Claude only reads the branch, so it can't see them yet. They're kept in your browser, so closing the tab loses nothing. If someone else changed the same edit meanwhile, the studio asks which to keep instead of overwriting it.
- Claude's tools pull those commits in before reading (keeping Claude's uncommitted work), push replies right away, and `scrubline_checkpoint` pushes by default. Concurrent comments merge by id (a small git merge driver), not as conflicts.
- The studio shows committed, pushed work only. Uncommitted edits stay in the cloud session until a checkpoint.

### Review rounds

A `scrubline/*` branch is a **review round**: one copy of the video for one set of notes. Scrubline keeps them from piling up:

- **Continue by default.** When a video has an open round (a `scrubline/*` branch for it that isn't merged yet), the dashboard preselects the most recently changed one, with its last change, open notes and who wrote them, so several reviewers land on the same branch. Claude's `scrubline_open` resumes `scrubline/<project>` and never starts a numbered round; `scrubline_status` lists the project's other open rounds.
- **A new round on purpose.** "Start a new review round" sits under **More options** while a round is open, asks what the round is for, and is named after it (`scrubline/launch-film-client-cut`), or after the date without one (`scrubline/launch-film-2026-11-30`); never `-2`, `-3`. If another round is open it says so first, in one line.
- **Restore an earlier version.** In the Versions tab, open an older round and press **Restore this version**. The video goes back to how it was then, saved as a new version on top of the round's branch: nothing is rewritten or deleted, so every version in between stays in the list and can be restored too. Comments stay as they are now. In the hosted studio the broker asks you first in its own dialog; locally, uncommitted studio edits are saved as a version of their own first.
- **Rounds stay on their branch.** Scrubline never merges a round, opens a pull request for it or pushes to the main branch: all the work stays on the `scrubline/*` branch. If you want a round in the main version, merge it yourself on GitHub. A round with commits that aren't merged is never deleted.
- **Old rounds.** Finished rounds (fully merged) and rounds untouched for 30 days are tucked behind "N older rounds". Writers get **Clean up merged rounds**, which lists exactly which `scrubline/*` branches it will delete (all fully merged) and asks first. It never touches `claude/*` or the default branch. Existing `-2`/`-3` branches show up as rounds like any other, and are offered for clean-up once they're merged; nothing is migrated automatically.

**Hosting.** `vercel.json` builds `_site/` with `node tools/stage_hosted.mjs` and serves it, with the sign-in function in `api/github/token.js`. Each broker/scenes pair in `hosted/origins.json` is two domains on the one Vercel project (`scrubline.video` + `scenes.scrubline.video`, and `scrubline-ten.vercel.app` + `scrubline-scenes.vercel.app` until the custom domain is live). Sign-in needs a GitHub App and three Vercel environment variables: see [`docs/github-mode.md`](docs/github-mode.md#sign-in-a-github-app) and the setup list below. To self-host elsewhere, change `hosted/origins.json` and `vercel.json` to your two hosts, deploy, and point Claude at the broker with `SCRUBLINE_STUDIO_URL`; without a GitHub App, the studio offers the pasted-token sign-in only.

**One-time setup (Vercel + GitHub):**

1. Vercel → the project → *Settings → Domains*: add `scrubline.video` and `scenes.scrubline.video` (and, for before DNS is live, `scrubline-scenes.vercel.app`).
2. GitHub → *Settings → Developer settings → GitHub Apps → New GitHub App*: callback URLs `https://scrubline.video/auth/callback.html` and `https://scrubline-ten.vercel.app/auth/callback.html`; *Expire user authorization tokens* on; webhook off; repository permissions *Contents: Read and write*, *Metadata: Read-only*, *Pull requests: Read and write* (only when the default branch is protected: **Set up exports** then adds its workflow file in a pull request), *Actions: Read and write* and *Workflows: Read and write* (both for Export); any account may install it. Then generate a client secret.
   - *Changing the permissions later:* new installs get the new set at once, but every existing installation keeps its old set until its owner (the user, or an owner of the organisation) approves the update on GitHub. Until then the new features don't work there, and the dashboard's **Permissions** panel (account menu) shows what's waiting and links each owner to the page where GitHub asks them. Add permissions in batches: each change asks every installation to approve again. Details: [docs/github-mode.md](docs/github-mode.md#permissions-hostedpermissionsjs).
   - *After an install:* leave *Request user authorization (OAuth) during installation* **off** and set the *Setup URL* to `https://scrubline.video/auth/callback.html`, with *Redirect on update* on. GitHub then sends people back there after they install the App or change its repositories, and Scrubline returns them to the studio page they came from, with an "installed" note. (If you leave the OAuth option on instead, GitHub ignores the Setup URL and uses the callback URL; that works the same way, because Scrubline never uses the code GitHub adds to an install return; see [docs/github-mode.md](docs/github-mode.md#sign-in-a-github-app).) People sign in with **Sign in with GitHub** either way.
3. Vercel → *Settings → Environment Variables* (Production): `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_SLUG` (the App's URL name). Redeploy.

| Variable | Default | |
|---|---|---|
| `SCRUBLINE_MODE` | `github` in cloud sessions, else `local` | default `mode` for `scrubline_open` |
| `SCRUBLINE_STUDIO_URL` | `https://scrubline.video/` | where the hosted studio (its broker page) lives |

### Without Claude

```bash
npm start                         # the sample project; prints its private link
npm start -- /path/to/project     # or SCRUBLINE_PROJECT=/path/to/project
```

**Windows:** the helper tools are Python scripts. Where the docs say `python3`, use `python` (or `py`). This includes the sample's `npm run bake` / `npm run render` scripts and `npm run demo`.

To connect Claude to a studio you started yourself, without the plugin, use the line `npm start` prints:

```bash
claude mcp add scrubline -e SCRUBLINE_URL=http://localhost:4317 -e SCRUBLINE_TOKEN=<token> -- node /absolute/path/to/scrubline/src/mcp.mjs
```

Or register it without the env vars and let Claude start sessions with `scrubline_open`, the same as the plugin.

## Studio controls

| | |
|---|---|
| Space | play / pause (the music is the clock) |
| ← / → | one frame (1/30 s) |
| Shift + ← / → | one beat (from the project's beat map) |
| Drag a layer's bar | move it in time (snaps to ¼ beat, the playhead, its scene's edges and other items; Alt: free). Drag an end to change how long it's on screen (its entrance and exit, shaded on the bar, move with the ends); Alt-drag its right end to change its speed (cursor and tooltip say which). A click selects it without moving the playhead; a double-click goes to its in point; badges on the bar say what's changed (⏱ speed, ✂ trimmed, ↔ moved) |
| Right-click a layer (row or bar), or ⋯ in the inspector | the layer menu: Reset time, layout, keyframes, style and text, or all its edits (one undo step each) |
| The eye on a layer | hide it in the studio only, to see what's behind it (like M and S on a sound: kept for this tab, never saved, never in frames or exports) |
| Shift-click bars or items | select several: Delete hides them all, a drag moves them all, Esc clears |
| Two fingers on the frame | pinch to scale the selection (text: its type size), twist to rotate it; edge handles hide below 600 px wide |
| J / K | previous / next comment |
| F | fit the whole film in the timeline |
| M | mute the studio's sound (not the film) |
| P | full-screen preview, with a mini timeline and notes |
| [ / ] | hide or show the assets / comments panel (it leaves a slim rail) |
| \ | hide or show the timeline (the transport stays) |
| Drag a panel's edge | resize it (double-click the edge to reset; drag past its minimum to hide it). Focus an edge to step it with the arrow keys. Sizes are remembered in this browser |
| ? | the list of shortcuts |
| Click the frame | select what's under the cursor (Alt-click: the next thing stacked under it); Esc deselects |
| Drag on the frame | move the selection; its handles resize it (corners keep the ratio, Shift frees it, Alt resizes from the centre) and rotate it (Shift: 15° steps, double-click resets). It snaps to the frame's edges and centre, the safe margins and other elements; Cmd/Ctrl turns snapping off |
| ← → ↑ ↓ on the frame | nudge the selection 1 px (Shift: 10 px) |
| Delete | hide the selection for the whole scene (Undo in the toast; Restore on its bar) |
| R | reset the selection's move, size and rotation |
| Text: side and corner handles | sides set the text box's width (the text rewraps), corners its type size |
| Drag a scene's right edge | lengthen or shorten it (snaps to ¼ beat; Alt: free); later scenes ripple. Its × deletes it (a chip with Restore stays where it was). Click a scene for its panel: length, Hold before the exit, Delete |
| Cmd/Ctrl + Z, Shift + Cmd/Ctrl + Z | undo and redo your studio edits |
| C, or **+ Comment** | comment mode: click where something should change |
| Double-click a scene | zoom the timeline to it; **Fit** shows the whole film |

## How it works

```
 Claude Code ── MCP (stdio) ──► src/mcp.mjs ──┬── git (your credentials) ──► the session branch
                                               └── starts ──► src/studio.mjs ◄── HTTP / SSE (localhost + secret) ── studio (browser)
                                                                   │
                                                your repo's working tree, on the session branch:
                                                index.html, compositions/*.html, assets/,
                                                overrides.json, .scrubline/comments.json
```

- **`src/mcp.mjs`**. These are Claude's tools (below), served by a small dependency-free MCP implementation (`src/mcp-stdio.mjs`). `scrubline_open` starts one studio per Claude session, inside the MCP server's own process, so the studio lives exactly as long as the session.
- **`src/studio.mjs`** (no dependencies). It serves the project (with byte ranges, so video seeks) and the studio UI. It stores overrides and comments as JSON files in the project, and streams a live-reload event whenever a project file changes. It also polls the branch every 2 s, so commits, pushes and branch switches show up even when no project file changed.
- **`src/git.mjs`**. It resolves and clones repos, creates or resumes the session branch, reads branch state (commits since the base branch, uncommitted files, ahead and behind the remote), and makes checkpoint commits and pushes.
- **`public/app.js`**. It loads the project's own head scripts and styles, mounts each scene's `<template>`, and runs one master clock. It seeks each scene's timeline (`window.__timelines[id]`) and keeps `<video>` and `<audio>` in sync. Layers come from `timeline.getChildren()`: tweens are grouped by their target's id.
- **`overrides.json`** connects your hand edits to the code. The studio applies it live. For rendering, `tools/bake.py` writes a copy of a hand-written project with the edits applied. A generated project instead calls `tools/overrides.py` from its generator, so edits survive regeneration.
- Comments, replies and overrides are files in the project, so a checkpoint commits them with the work and they travel with the branch.

### Overrides

```json
{
  "text":   { "title-w1": "NORTHSTAR." },
  "styles": { "title-w1": { "color": "#FFB547" } },
  "tokens": { "--brand-accent": "#FFB547" },
  "timing": { "features:feat-card-board": -0.15 },
  "duration": { "features:feat-card-bolt": 0.55 },
  "audio":  { "assets/audio/northstar-beat.mp3": { "gainDb": -3, "fadeOut": 0.6 } }
}
```

`timing` keys are `scene:elementId`; values are seconds. Each one shifts every tween whose target is that element or sits inside it. For renders, the bake step adds a small script that applies the shift when the scene registers its timeline. The studio sets `window.__scrublineLive` so that script stands aside, and nothing moves twice.

Layout edits are kept **per format** (the format id first, as `scrubline_project` lists it), so a move in 16:9 never moves anything in 9:16. Keys are `scene:elementId`:

```json
{
  "transform": { "landscape": { "title:title-star": { "x": 0, "y": -48, "scale": 0.85, "rotate": 0 } } },
  "hidden":    { "landscape": ["features:feat-card-bolt"] }
}
```

Text boxes and scenes are per format too:

```json
{
  "box":    { "landscape": { "title:title-w1": { "width": 1180, "fontScale": 1.15 } } },
  "scenes": { "landscape": { "features": { "duration": 5.6 }, "outro": { "removed": true } } }
}
```

`box` gives a text element a `width` in video pixels (the text rewraps; `max-width` too) and a `fontScale` (times the font size it has without this edit). If the scene animates the element's width or font size, the studio greys these out and offers scale instead. `scenes` lengthens, shortens (`duration`, seconds) or deletes (`removed: true`) a scene. Scenes sit back to back, so a change ripples: later scenes move and the film's length follows. A longer scene holds its last frame; if it ends with an exit (its last cluster of tweens takes things away), `holdExit: true` keeps that exit at the new end, which the studio turns on by default ("Hold before the exit"), and for a shorter scene that cuts into its exit, offers as "Keep the exit". The music keeps its own timing: it's cut, with its fade-out, at a shorter film's new end, and the studio warns when the film runs longer than the music. The bake rewrites the root page's mounts (`data-start`, `data-duration`), the film's `data-duration` and the music's.

How long an item stays on screen is `trim` (per format; `in` and `out` in seconds from the scene's start):

```json
{ "trim": { "landscape": { "outro:outro-cta": { "in": 0.4, "out": 2.6 } } } }
```

An item's tweens fall into clusters wherever there's a gap of at least 50 ms (`GAP` in the runtime). Its **entrance** is the first cluster and its **exit** the last, when that takes the item away (opacity or autoAlpha toward 0, scale to 0, or off-frame). `in` moves the entrance so it starts there; `out` moves the exit so it ends there, and an item with no exit is hidden from `out` on (`fade: 0.2` fades it). Both are shaded on the item's bar. A tween that animates several items moves for all of them, and the inspector names the others ("Also moves: …"). Retiming (`timing`) and speed (`duration`) still work as before; a trim applies on top.

**Keyframes** (the inspector's **Effect Controls**, like Premiere's) are `keyframes`, per format: for an element, per property, a list of keys in scene seconds. Properties are `position` (`[x, y]` px), `scale` (or `[sx, sy]` for width and height apart), `rotation` (degrees), `opacity` (0–1), `color` and `backgroundColor` (`#hex`), `blur` (px), the adjustments `bright`, `contrast`, `sat` (factors: 1 is 100 %), `hue` (degrees) and `grey` (0–1), which compose into one CSS `filter` with the element's own, `anchor` (`[x, y]`, % of the element's box: its `transformOrigin`), and the 3D group: `tiltX` and `tiltY` (GSAP's `rotationX` and `rotationY`, degrees), `depth` (`z`, px), `persp` (`transformPerspective`, px; 0 is none, and the element is then seen through its parent's CSS `perspective`, which Effect Controls shows) and `skew` (`[x, y]` degrees); a key's `ease` shapes the way to the next key (`linear`, `hold`, a GSAP ease name such as `power2.out`, or a cubic-bezier `[x1, y1, x2, y2]`):

```json
{ "keyframes": { "landscape": { "title:title-star": { "opacity": [{ "t": 0, "v": 0, "ease": "power2.out" }, { "t": 0.9, "v": 1 }] } } } }
```

**Animation presets** (the left panel's **Presets** tab, and **Animate** in the inspector: In, Out and Loop) write ordinary keys, relative to where the element rests, plus a `"_preset"` hint (`{ "in": { "id": "pop", "dur": 0.4 } }`) that shows a chip on the layer's bar until the keys are edited; renders ignore the hint. A blend mode is a style (`styles[id].mixBlendMode`). See docs/studio-editor/06-effects-and-presets.md.

Until someone edits a property, Effect Controls shows the scene's own keys (two per tween, read from the animation as it plays); an edited property's keys replace the scene's animation of that property only, and its other properties keep playing. The runtime plays them with two tweens of its own at the start and the end of the scene's timeline, so they win however the film is seeked, in the studio and in renders alike (docs/keyframe-editor.md). With a property's stopwatch on (it has keys), dragging the element in the picture (move, a corner, the rotate handle, or the tilt arcs shown with the 3D group) sets a key on it at the playhead instead of a fixed offset (docs/studio-editor/03-keyframes-and-3d.md).

`transform` moves (`x`, `y`, video pixels), scales (`scale`, or `scaleX` and `scaleY`), rotates (`rotate`, degrees) and tilts (`rotateX`, `rotateY`, degrees, seen through the parent's perspective, or 1000 px when it has none) an element about its centre, as a fixed offset for its whole life in the scene. It's applied on a `<div data-scrubline-wrap>` around the element, not on the element: GSAP writes the CSS `translate`, `rotate` and `scale` properties of the elements it animates, so they can't carry an edit, while the wrapper is never animated, so the element's own animation still plays, from its new place. `hidden` hides items for the whole scene (`visibility: hidden`, so neighbours don't move; their sound is muted). The studio and the bake step run the same code for both: a small runtime at the top of `public/app.js`, which `tools/overrides.py` inlines into the baked scene files.

`duration` (same keys as `timing`) is a layer's new length in seconds, from dragging the ends of its bar: its tweens keep their order and play faster or slower to fit. `audio` holds the film's sound edits, keyed by the music's path (the root `<audio>`) or `scene:audioId`: `gainDb` (−24…+6), `fadeIn` and `fadeOut` (seconds), `muted` (in the film) and `offset` (seconds; the beat grid moves with the music). The bake step writes them to the `<audio>` element's `data-volume`, `data-fade-in`, `data-fade-out` and `data-start`. The lane's M and S buttons and the studio volume are listening aids only and are never saved. Both buckets are only written when used.

### Comments

`.scrubline/comments.json` holds the review: each comment has an `id`, a display number `n` (pin 5, marker 5 and thread 5 agree for everyone), a time `t`, a `format`, a point `x`, `y` in video pixels (null for a comment on the sound, whose `target` is `audio:…`), the element under the cursor (`target`), the `text`, replies, and a status:

| Status | Shown as | Set by |
|---|---|---|
| `open` | Open (or **Claude is on it** while `claim` is set, **Claude asked** when Claude's reply is a question) | a person posting or reopening it; `scrubline_comments` sets `claim` when Claude starts a review |
| `fixed` | **Fixed · check it** | `scrubline_reply` (the default), with what changed |
| `resolved` | Resolved | the reviewer, usually after Before / after |

A reviewer's reply on a **Fixed** comment ("it's still there") reopens it, so Claude sees the follow-up with the open comments (`scrubline_comments` also returns a fixed comment whose last reply is a person's, as `follow_up`). A comment also records the other elements stacked under its point (`under`), and the hit test looks through see-through overlays (a decorative border, an empty box) to what's painted there.

**Undo a fix.** On a **Fixed** comment, Claude's (or Codex's) newest reply has **Undo this change**, and the one before it **Undo last 2 changes**. It takes back exactly what those work units changed and reopens the comment, with a note saying which change was undone. With git, each unit is its own commit, so the undo reverts those commits' project files (three-way: later changes elsewhere in the file stay; `overrides.json` key by key, so your later studio edits stay) and commits the result on the session branch (`Scrubline: undo … (reverts <sha>)`); without git, it restores the snapshot `scrubline_unit_start` kept in `.scrubline/undo/` (images and audio too). If a file changed again since in the same place, it says so and changes nothing (`src/undo.mjs`).

Concurrent edits merge by id; when both sides changed a status, resolved beats fixed beats open, and a newer reopen wins (`src/merge-core.js`).

### Storyboard

`.scrubline/storyboard.json` holds Claude's storyboard of a new video: a `version` (each revision is a new one), a `title`, a `status` (`draft`, or `approved` once Claude has acknowledged the approval and started building), the project's `format`, and the `frames` in order, each with an `id` (kept across versions, and the scene id once the video is built), `title`, `caption`, `duration` in seconds, optional `notes`, and an `image`: a still SVG Claude wrote (`.scrubline/storyboard/<id>.svg`, checked: no scripts, event handlers, embeds or network) or a picture in the project. `scrubline_storyboard` writes it and commits it alone (`Scrubline: storyboard v2 (6 frames)`), pushed at once in github mode.

Comments on the storyboard live in `.scrubline/comments.json` like any other, with `target` `storyboard:<frame id>` (or `storyboard:*` for the whole board), no point, and `request` `{ type: "storyboard", frame, version }`; **Approve storyboard** is a comment with `request` `{ type: "storyboard-approve", version }`. What the person draws on a frame is the comment's `marks`: up to 30 pen, highlight or box strokes, each `{ kind, color, pts }` with points as fractions of the frame (`cleanMarks` in `src/merge-core.js`; the local server and the hosted broker both check them); `scrubline_storyboard` hands them to Claude in the frame's pixels (`drawn_on_the_frame`). So the hosted studio writes nothing new, and they merge like comments. They never show in the Studio's comments, pins or timeline, and `scrubline_comments` leaves them out (it says how many are open); `scrubline_storyboard` reads them as `feedback`. The studio opens on the **Storyboard** tab while the latest version isn't approved, and on the **Studio** once it is.

### MCP tools

| Tool | Purpose |
|---|---|
| `scrubline_open` | start or resume a session: repo (path, `owner/name` or URL), project, branch, mode (`local` or `github`); returns the studio link, whether versions are on (`versions`; `init_git: true` turns them on when the user agrees) and which checks are ready (`checks`) |
| `scrubline_status` | the link again, the branch, its commits and uncommitted files, the project's other open review rounds |
| `scrubline_plan` | record the work as small units (one per comment, or per scene), each owning a few files, in `.scrubline/work.json`; units that share a file must be ordered (`after`) |
| `scrubline_unit_start` | mark a unit working (its comment shows "Claude is on it"); refused while a unit it waits for isn't done, or another working unit owns one of its files |
| `scrubline_unit_done` | commit only that unit's files (plus the plan and the comments), push in github mode, reply and mark its comment **Fixed · check it** |
| `scrubline_unit_failed` | give up on a unit with a reason: a note on its comment, the others carry on |
| `scrubline_checkpoint` | for leftovers: commit the project's folder on the session branch, and push it (optional in local mode, default in github mode); says which units are still open; changes elsewhere are left alone and listed |
| `scrubline_export` | render one committed version (default: the latest commit, the first format) to a final MP4 with the studio edits baked in; returns the file, its checks (size, fps, codecs, faststart) and a download link. Local mode; in github mode it explains the studio's Export, which renders on the repository's GitHub Actions |
| `scrubline_storyboard` | a new video's storyboard: with `frames` (id, title, caption, duration, and an `svg` or `image` each) it writes and commits a new version, replying to storyboard comments (`replies`); without, it reads the storyboard, the person's `feedback` and whether it's `approved`; `approve: true` records the approval before Claude builds the video |
| `scrubline_close` | stop the studio (the branch stays) |
| `scrubline_project` | formats, sizes, scenes with start, end and source file |
| `scrubline_comments` | open (or all) comments, follow-ups on fixed ones included: timecode, scene, element (and what else is under the point), point, text, replies (`claim: true` marks them all "Claude is on it" at once; with units, each is claimed when its unit starts) |
| `scrubline_frame` | one frame as a PNG, exactly as the studio shows it |
| `scrubline_reply` | reply on a comment, saying what changed; it becomes **Fixed · check it** for the reviewer to resolve (`status: "open"` to ask a question instead, `resolve: true` to close it) |
| `scrubline_overrides` / `scrubline_set_override` | read or set the studio's hand edits: text, colour and style, token, timing, length and audio, and per format (`format`) layout (`transform`), hidden items (`hidden`), text boxes (`box`), scenes (`scene`), on-screen time (`trim`) and keyframes (`keyframes`) |

### REST API

All endpoints need the session secret (cookie, `Authorization: Bearer`, or `X-Scrubline-Token`).

`GET /api/project` · `GET /api/session` · `GET /api/git` · `GET /api/assets` · `GET|PUT /api/overrides` · `GET /api/storyboard` · `GET|POST /api/comments` · `PATCH /api/comments/:id` · `GET|POST /api/exports` · `GET|DELETE /api/exports/:id` · `GET /api/exports/:id.mp4` (the file, as an attachment) · `GET /api/events` (SSE: `change`, `git` and `export` events)

## What a project needs

1. A root `index.html` with `data-composition-id="main"`, `data-width`, `data-height` and `data-duration`, plus one mount per scene with `data-composition-src` (standard Hyperframes). Attributes can come in any order, one per line or not. A mount without `data-composition-id` takes its scene file's; without `data-start` it starts at 0; without `data-duration` it lasts as long as its file says, else to the end of the film.
   Scenes may overlap: captions over the whole film, a title or a CTA card over a shot. They play together. Editing the length of an overlay, or deleting it, changes only that scene. A scene that overlaps no other is part of the sequence, so changing it moves everything after it.
   Shots, stills and titles can also sit straight in `index.html` with `data-start` / `data-duration`. The studio shows them as a **Whole film** scene, each timed element as a layer, on screen only in its window (as the Hyperframes runtime does). For a timeline you can review scene by scene, and work Claude can do in parallel, give each scene or overlay its own file in `compositions/`.
2. Each scene file is a `<template>` whose script registers a paused GSAP timeline on `window.__timelines[<scene id>]`. Registering after an async load, such as a 3D model, is fine.
3. **Stable ids** on everything you want as a layer. Layers, edits, comments and retiming are all keyed by id.
4. Optional: a beat map at `beats/<audio file name>.json` (`{ "beatTimes": [...] }`) for beat stepping and snapping.
5. Optional: brand colours as hex custom properties on `:root`. The inspector lists them automatically.

More formats: any first-level folder with its own root `index.html` (for example `vertical/` for a 9:16 cut) shows up in the format switch.

`examples/northstar-launch/` is a small, complete example (three scenes, original icons, a synthesised beat track).

## Export

**Export MP4** (in the studio bar, and on each version in the Versions tab) renders exactly one committed version: one commit, one format (or **All formats**), with the studio's edits baked in by `tools/bake.py`. Unsaved studio edits are saved first in the hosted studio; in local mode, uncommitted changes aren't in the file and the panel says so (ask Claude to checkpoint first).

- **Quality:** the project's own size and frame rate; H.264 High, yuv420p, CRF 17 with the `slow` preset, `+faststart`, AAC 320 kbit/s. Hyperframes renders a near-lossless master (`--quality delivery --crf 10`) and ffmpeg encodes the final file, because the CLI has no profile, preset, AAC bitrate or faststart switches.
- **Checked first:** `npx hyperframes lint` runs before anything renders; its errors are shown in plain words, with **Show details** for the log.
- **File name:** `<project>-<format>-<round or version>-<short sha>.mp4`, for example `northstar-launch-landscape-client-cut-e104870.mp4`.
- **Linked footage** (a `media.json` listing originals that aren't in the repo) uses the preview copies, and the export is labelled **Draft quality: linked footage used preview copies**. Missing footage fails with a message; it never fails silently.
- **Who:** anyone who can read the repository can download what's been exported; starting an export needs write access.
- **Needs:** Node 22+ (the Hyperframes CLI), ffmpeg and ffprobe, Python 3 (for the bake), and Chrome (`npx hyperframes browser ensure`). The GitHub Actions workflow installs all of them. A local export checks first and names what's missing, with the install command for your system (on Windows, `winget install Gyan.FFmpeg` and `winget install Python.Python.3.12`). Copies that aren't on `PATH` can be named with `SCRUBLINE_FFMPEG`, `SCRUBLINE_FFPROBE` and `SCRUBLINE_PYTHON`.

Where it renders:

- **Local mode, on this computer.** `POST /api/exports` checks out the commit with `git archive` into a temp folder outside the repo, then runs `tools/export.mjs` (lint, bake, render, encode) in a child process; progress comes over the studio's SSE stream (`export` events), with a stage, frames rendered and time left. Files are kept in `~/.scrubline/exports/<repo>/` (or `SCRUBLINE_EXPORTS`), cached by commit + format + settings (exporting the same thing again is instant), and cleaned up (the newest 20, none older than 14 days). Claude can do the same with `scrubline_export`. The sample's 10.2 s film takes about 28–30 s here (2 render workers, software GL).
- **The hosted studio, without touching your repository.** The Export panel gives one line to paste into **Claude Code** or **Codex** (with the Scrubline plugin), e.g. `/scrubline:export you/repo@1a2b3c4 video landscape`: the agent renders that version and format with the same pipeline (`scrubline_export`) and hands you the MP4 in the chat. Or **Record a quick draft in this browser** (Chrome and Edge): it records the studio playing once, cropped to the picture; it's lower quality than an export (your screen's size, real time, frames can drop), for a quick look only.
- **The hosted studio, on your own GitHub Actions.** There's no Scrubline server to render on, so a one-time **Set up exports** shows, then commits, `.github/workflows/scrubline-render.yml` to the default branch (a pull request instead when that branch is protected). Each export dispatches it (`workflow_dispatch` with the commit, project, format and round); the run checks out that commit, installs ffmpeg and Chrome, runs the same `tools/export.mjs`, and attaches the MP4 to a pre-release on the tag `scrubline-export/<project>/<short sha>`. A run of the 10.2 s sample takes about 1 min 10 s on `ubuntu-latest` (27 s of set-up, 31 s to export; a 10 s WebGL scene exports in 47 s). The studio follows the run (Starting → Preparing the runner → Rendering → Uploading → Ready) and lists past exports from those releases, so the same commit and format is downloaded again rather than rendered again. Details, permissions and the download path: [docs/github-mode.md](docs/github-mode.md#export).

By hand:

```bash
node tools/export.mjs --project examples/northstar-launch --out film.mp4      # lint, bake, render, encode
python3 tools/bake.py examples/northstar-launch                               # or just the baked copy → dist/
```

The bake applies every edit, each format's layout edits to that format's files. `npm run test:render` checks it: it renders the sample with Hyperframes, with and without a set of edits, and compares each frame with the studio's. `npm run test:canvas` checks the studio's canvas and timeline editing (no render). The render test also renders the same version twice and checks that the bakes are byte-identical and every frame matches.

## Hosted demo (no server)

```bash
npm run demo        # → demo-build/scrubline.html + files; host it on any static host
```

The demo runs the whole studio with your edits and comments saved in the viewer's browser. Live reload and MCP need the real server.

## Repository layout

```
.claude-plugin/       plugin + marketplace manifests (plugin.json also declares the MCP server)
skills/open/          /scrubline:open, which starts a session
skills/review/        /scrubline:review, which works through the comments
skills/export/        /scrubline:export, which renders one version to an MP4 (the command the hosted Export panel gives)
src/mcp.mjs           MCP server for Claude (sessions, branch, comments, frames)
src/mcp-stdio.mjs     minimal MCP-over-stdio implementation (no dependencies)
src/studio.mjs        studio server (overrides, comments, assets, live reload, branch state, access control)
src/git.mjs           git helpers (branch, state, checkpoint, push, clone, github-mode sync)
src/merge-json.mjs    merge driver for comments.json / overrides.json (github mode)
src/merge-core.js     the three-way merges, shared by the merge driver and the hosted studio
src/exports.mjs       local exports: the queue, the cache and the clean-up (README "Export")
src/undo.mjs          undo Claude's last changes on a comment (unit commits, or snapshots without git)
src/server.mjs        `npm start`: a standalone studio
public/               the studio UI (index.html, app.js, app.css; export-panel.js/.css, shared with the hosted broker)
hosted/               the hosted studio: broker (broker.*, callback.*, exports.js), scenes side (scenes.js, sw.js), origins.json,
                      scrubline-render.yml (the export workflow "Set up exports" commits)
api/github/token.js   the hosted studio's sign-in function (GitHub App code exchange; Vercel)
vercel.json           Vercel build, host rules and security headers
tools/overrides.py    apply overrides.json to composition HTML (for generators)
tools/bake.py         bake overrides into a render-ready copy of a project
tools/export.mjs      export one version: lint, bake, render, encode (local studio and the Actions workflow)
tools/stage_demo.py   package a static, hostable demo
tools/stage_hosted.mjs build the hosted studio (GitHub mode) into _site/
test/mcp-smoke.mjs    end-to-end session test, local mode, using the official MCP client
test/local-history.mjs  a project with no commits: versions off and init_git, replies, follow-ups, Undo (snapshots and git), Restore this version, pins, hint, hit test
test/github-mode.mjs  end-to-end github mode: MCP + hosted studio in Chromium + test/fake-github.mjs + test/hosted-server.mjs
examples/northstar-launch/   sample project
```

## Limits (v0.1)

- Text edits replace the first text run of an element. Elements with mixed markup need an id on the inner node.
- Scenes can be deleted, lengthened and shortened from their right edge; trimming a scene's start and reordering scenes aren't supported yet.
- Undo of Claude's fixes (on a Fixed comment) is in the local studio only, and goes back at most 2 changes per comment.
- Undo and redo cover this browser's studio edits; in the hosted studio, once edits are committed to the branch they're changed like any other edit.
- Layout edits are fixed offsets for an element's whole life in a scene, not keyframes. The rotation pivot is the centre of the element's resting box, without its animation.
- Elements without an id, SVG shapes inside an `<svg>`, and scripted values (3D cameras, counters) can't be edited on the frame.
- A layout edit wraps the element in a `<div>`. A scene whose own CSS or script depends on the element being a direct child of its parent (`.row > .card`, `:first-child`) may need an id on a wrapper of its own.
- A tween that animates several items at once moves with whichever one you drag or trim (the inspector names the others).
- Scripted values (3D cameras, counters) show as one layer and can't be dragged yet.
- One person at a time; the last write wins. Comments are a JSON file in the project, so they're versioned with it.
- The studio follows the working tree, so it shows whatever branch is checked out. Don't switch branches in that checkout during a session; use a separate clone or worktree for other work.
- Local mode's studio runs where Claude Code runs. Cloud sessions use GitHub mode instead, which only shows pushed commits and needs a GitHub sign-in to comment.
- `scrubline_frame` needs Playwright (installed on first use unless `SCRUBLINE_NO_INSTALL=1`), and a Chromium-based browser with WebGL for 3D scenes.
- Some static hosts refuse `.glb` 3D models or block `data:` URLs. Serve models in a format your host allows.

## Roadmap

1. Retime individual tweens, and keyframed layout edits (today a move is one offset for a whole scene).
2. Swapping assets from the assets panel.
3. Side-by-side comparison of two exports.
4. Several people at once, with presence and threaded comments.

## License

MIT (see `LICENSE`; put your company name in it). The sample project's icons and audio are original and free to reuse.
