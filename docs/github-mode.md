# Spec: GitHub mode (a studio that opens without a local checkout)

Status: implemented in 0.3.0; hosted on Vercel with a two-origin split, GitHub App sign-in, rate-limit handling,
per-blob caching and media Range in 0.4.0; the dashboard (no session link needed) in 0.5.0.

## Problem

Until 0.2, a Scrubline session only worked when Claude Code ran on the user's own computer: `scrubline_open` started
the studio inside the MCP server's process and returned a `http://localhost:…/?k=…` link. In a cloud session that link
points at the cloud machine, so it never opens for the user.

## Goal

A person reviews and comments on a video project from any browser, given only a link, with no clone, no `npm` and
no terminal. Claude keeps working wherever it runs (cloud or local) and sees the person's comments and edits.

Non-goals for this version: live preview of *uncommitted* edits, several reviewers editing the same override at the
same moment, and big media stored outside git (see "Later": nothing here blocks a media manifest).

## Design: GitHub is the shared state

The session branch on GitHub is the only thing both sides need to reach. Everything Scrubline stores already lives in
the project as files (`overrides.json`, `.scrubline/comments.json`), so it travels with the branch.

```
 Claude (cloud or local) ── MCP ──► src/mcp.mjs ── git fetch / merge / commit / push ──┐
                                        └─ internal studio (frames only)               ▼
                                                                                GitHub: the session branch
 Reviewer's browser                                                                    ▲   ▲
 ┌─ broker  https://scrubline.video ─────────────────────────────────────┐            │   │
 │  holds the token · runs no project code · GitHub REST ────────────────┼────────────┘   │
 │  ┌─ sandboxed iframe: scenes  https://scenes.scrubline.video ──────┐  │                │
 │  │  studio (app.js) + the project's own code · never sees a token  │  │                │
 │  │  service worker: files by blob sha ── public repo: raw ─────────┼──┼────────────────┘
 │  └── postMessage: a narrow API, checked by origin and source ──────┘  │
 └───────────────────────────────────────────────────────────────────────┘
```

### Two origins (the token never meets project code)

A project's scenes are arbitrary HTML and JavaScript from the repo. If they ran on the same origin as the user's
GitHub token, a malicious repo could read the token from storage. So the hosted studio is split:

| | Broker (`scrubline.video`) | Scenes (`scenes.scrubline.video`) |
|---|---|---|
| What runs there | `hosted/broker.js`: the studio's one bar (Home / project / review round; live state, save state, theme, Details, Share, account), the session's banners and the conflict dialog, and the iframe. Nothing from the repo. | The studio (`public/app.js`), `hosted/scenes.js`, `hosted/sw.js`, and the project's scenes |
| Holds | the GitHub token (`localStorage`), the OAuth state | file bytes (Cache Storage, by blob sha); no token |
| Talks to | `api.github.com`, `raw.githubusercontent.com`, `/api/github/token` | the broker (postMessage); `raw.githubusercontent.com` for public repos |
| CSP | `default-src 'none'; script-src 'self'; … connect-src 'self' https://api.github.com https://raw.githubusercontent.com https://release-assets.githubusercontent.com; frame-src <scenes>; frame-ancestors 'none'` | lets project code run (`'unsafe-inline' 'unsafe-eval' https:`), `frame-ancestors <broker>`, `frame-src 'self'` (the before / after frame), `base-uri 'self'`, `object-src 'none'` |

The scenes page runs in `<iframe sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox">`:
a separate origin (so `allow-same-origin` gives it its *own* storage and service worker, not the broker's), and no
`allow-top-navigation`, so it can't navigate the studio away.

`vercel.json` keeps each host to its own pages with host-matched redirects (which Vercel evaluates before static
files): a scenes host sends everything but `/scenes/…` to its broker, and a broker host sends `/scenes/…` to its scenes
host. The pages check too: the broker only starts on a broker origin from `hosted/origins.json`, and the scenes page
only inside a frame, talking to its paired broker.

**Why not one origin with an opaque sandbox?** An iframe without `allow-same-origin` (or a `srcdoc` frame) needs no
second domain, but can't register a service worker, so the project's relative `<script src>`, CSS `url()` fonts and
media wouldn't load. Rewriting every URL to `blob:` instead would be large and fragile. Two origins is the simplest
split that keeps project code and token apart.

**Same site.** The pair should be two hosts of one registrable domain (`scrubline.video` and `scenes.scrubline.video`).
`*.vercel.app` is on the Public Suffix List, so two `vercel.app` hosts are different *sites*: the scenes frame is then
a third-party iframe, where browsers partition storage and some restrict service workers. The `vercel.app` pair in
`hosted/origins.json` is for the time before the custom domain's DNS is live.

### The broker's API

The scenes frame sends `{ id, op, args }`; the broker answers `{ id, ok, result | error }`. The broker accepts a message
only if `event.origin` is its paired scenes origin **and** `event.source` is its own iframe. The repo, branch and project
come from the broker's own link, never from a message. Anything not in this table is refused (`Not allowed: …`).

| op | Does |
|---|---|
| `hello` | repo, branch, project, default branch, head commit, public/private, raw base (public only), login, the theme, and what this sign-in may do (`access`) |
| `tree { commit }` | the commit's files: path, blob sha, size (`commit` must be 40 hex) |
| `blob { sha }` | a blob's bytes (transferred), from the blob API with the token |
| `compare { base, head }` | the files changed between two commits, and the relation |
| `commits` | the branch's commits since the default branch (the Details drawer and Versions; the broker's review-round picker reuses this same read) |
| `read { kind }` | `comments` or `overrides` at the branch tip |
| `comment.add { t, format, scene, x, y, target, text }` | append a comment (id, display number `n` and author set by the broker; `x`, `y` may be null when `target` is `audio:…`, a comment on the sound) |
| `comment.update { id, status?, reply? }` | resolve / reopen / reply; `status` is `open`, `fixed` or `resolved`, and a status change clears Claude's `claim` |
| `overrides.put { value }` | the studio's whole `overrides.json` (shape and sizes validated, including `duration`, `audio` and the per-format `transform`, `box`, `hidden`, `trim` and `scenes`): **held** as a draft, not committed; see "Studio edits" |
| `share` | no arguments: the broker copies its own studio link (the studio's "Copy link") |
| `version.restore { sha, label }` | opens the broker's own **Restore this version** dialog for that commit (40 hex) with a label to show (signed in, with write access, on a `scrubline/*` branch). The commit only happens after a click in that dialog, on the broker origin; see "Restore a version" |
| `export.open { sha?, label? }` | opens the broker's own **Export MP4** panel for that commit (40 hex; default: the head) with a label to show. Setting exports up, starting, cancelling and downloading only happen from clicks in that panel, on the broker origin; see "Export" |

Writes go only to `<project>/.scrubline/comments.json` and `<project>/overrides.json` on the pinned branch (the one
exception is a person's own **Restore this version**, below), through the
contents API (`PUT` with the blob sha; on `409`/`422` it re-reads, re-applies and retries). Comments commit at once (at
most 20 a minute); studio edits are batched (below). The broker pushes events into the frame: `{ event: "head", sha }`
when the branch moves, `{ event: "live", on }`, and the bar's: `theme` (`light` / `dark`), `details` and
`versions { round }` (open the drawer or the Versions tab), and `access { comment, edit, restore, why, login }` (what this sign-in
may do: signed out or when the App can't write, the studio's Comment is locked with the reason and there's no Edit tab).
`hosted/scenes.js` passes only those names and primitive fields on to the studio.

**Before / after.** The studio shows an older commit beside the current one by loading itself in frame mode in a
nested frame on the scenes origin (`/scenes/?frame&at=<commit>`). That frame asks the broker through its parent page
(only `hello`, `tree` and `blob`), and the service worker serves the commit's files like any other.

### Studio edits: held, then committed in batches

A text, colour, token or timing tweak used to be a commit of its own, so a review session left dozens of tiny commits
(a scripted 12-edit session: 12 commits before, 1 after). Now the broker holds them:

- **Pending.** `overrides.put` updates a draft and returns at once; the studio shows the edit live as before. The draft
  is `{ base, baseSha, mine, firstAt, lastAt, conflicts, resolve }`: `base` is `overrides.json` as the studio last saw
  it on GitHub (not a fresh read at the first edit, so a change Claude made since the page loaded isn't mistaken for the
  user reverting it), `mine` the studio's whole object. It's saved on every change in the broker origin's
  `localStorage`, keyed by repo, branch and project, and never on the scenes origin. Reopening the same session restores
  it and shows it as unsaved.
- **When it commits** (one commit per batch): after **3 minutes** with no edits; at most **10 minutes** after the first
  pending edit, even while the user keeps editing; on **Save now**; before a **comment** or a reply is posted (so Claude
  sees the comment and the edits together); before **sign-out**; and before **Home** in the bar (switching project or branch).
  Hiding the tab tries a normal save; closing it sends one `keepalive` PUT against the last known tip (if that fails,
  for example because the branch moved, the draft is still there next time). The two durations are `SAVE` in
  `hosted/broker.js`; on localhost, `idle=` and `maxwait=` (seconds) override them for tests.
- **Status** in the bar: "All changes saved", "3 unsaved changes · saving in 2:41" with **Save now**, "Saving…",
  "Couldn't save 3 changes" with **Retry** (and a banner: offline, or what GitHub said), "3 unsaved · 2 to decide" for a
  conflict; signed out, "Sign in to comment and edit"; when the App can't write, "Watching only". Claude reads the
  branch, so it can't see anything unsaved (the status's tooltip says so).
- **Commit message**: a summary and the full list, e.g. `Scrubline studio: 4 edits (text title-w1; color title-w1;
  token --brand-accent; timing features:feat-card-board)`, then one line per edit with its old and new value.

**Conflicts.** The longer edits wait, the likelier Claude or another reviewer changes `overrides.json` meanwhile.

- Before committing, the broker re-reads the file at the branch tip and merges three ways, key by key: `base`, the tip,
  and `mine`. A key only the user changed takes the user's value; a key only the other side changed is kept; a key both
  changed to different values is a conflict. The layout and timeline buckets (`transform`, `box`, `hidden`, `trim`,
  `scenes`) are kept per format, so they merge per format and then per key (`hidden` item by item), and a conflict names
  its format. The merge is `mergeOverrides` in `src/merge-core.js`, the same function the
  git merge driver (`src/merge-json.mjs`) uses for Claude's clone; the browser loads it as `/merge-core.js`.
- A conflict is never settled silently: a dialog ("Someone else changed the same things") lists each one (for example
  "Text of `title-sub`") with **Keep mine** (the default) and **Keep theirs**, colours shown as swatches, and **Save with
  these choices** commits. **Decide later** closes it (the bar's **Decide** opens it again). Until then the timers wait.
- While edits are pending, a new `overrides.json` on GitHub (seen by the poller) is merged into the live view at once,
  with the user's pending values on top, so the studio never shows a stale state; clashes found then are kept for the
  panel.
- The final `PUT` keeps the `409`/`422` retry: it re-reads, merges again and retries.
- Edits whose element is gone from the project (Claude renamed or removed it) are listed in the Edit tab ("N of your edits no longer apply") as **No longer
  applies**, each with **remove**, instead of failing silently.

The scenes origin can still do what any repo code could do with the repo itself: read the repo's files (it's the
repo's code) and, if the viewer is signed in, add comments and overrides on this branch through the API above. It
can't read the token, act on another repo or branch, or write any other file.

### Work in units (Claude's work lands one fix at a time)

A review used to be one big pass: Claude edited many files and the studio (the hosted one shows only pushed commits)
jumped from before to after at one checkpoint. Now the work is split into small units, each committed (and pushed)
the moment it's done.

- **The method reaches every MCP client.** It's the server's `instructions` (in the initialize result), and the key
  rule ("commit each unit the moment it's done; never hold finished work for a final checkpoint") is repeated in
  `scrubline_open`, `scrubline_comments` and `scrubline_checkpoint`. The skills say the same for Claude Code.
  1. Plan first: one unit per comment, or per scene when building or restyling a whole video.
  2. Each unit owns a small set of files (usually one scene file, plus `overrides.json`).
  3. Units that own different files may run in parallel (subagents where the client has them, at most 4).
  4. Units that share a file run one after another.
  5. Each unit: edit, `npx hyperframes lint`, check the frame, commit the unit, reply on its comment.
  6. Never hold finished work for a final checkpoint.
  A new video starts with a skeleton unit (every scene mounted, placeholder titles and timings), so the timeline shows
  the whole structure at once; then one unit per scene.
- **The plan** is `<project>/.scrubline/work.json`: `{ version, branch, created, updated, units: [{ id, title,
  comment_ids, scenes, files, after, state, owner, started, finished, reason? }] }`, with `state` queued, working,
  done or failed. `scrubline_plan` writes it (and commits it), and refuses two units that own the same file unless one
  is `after` the other. `scrubline_unit_start` refuses a unit whose `after` isn't done, or whose files a working unit
  owns, and claims its comments ("Claude is on it"). `scrubline_unit_done` commits only the unit's files plus
  `work.json` and `comments.json`, as `Scrubline: <what changed> (fixes comment <id>)`, replies and marks the comment
  fixed. `scrubline_unit_failed` leaves a note on the comment (it stays open) and commits the plan; the unit's edits
  stay uncommitted and are listed. `scrubline_checkpoint` stays, for leftovers, and names the units still open.
- **One working tree, many agents.** Every git write in the MCP server (sync, commit, push) goes through one queue,
  so parallel units never race on `index.lock` or commit each other's files (`G.commitPaths` with exactly the unit's
  paths). Syncing before a write merges the reviewer's commits with a plain merge (they touch only the data files);
  `--autostash`, which stashes and restores the working tree, is only the fallback. Pushes are coalesced: requests
  within 0.4 s (`SCRUBLINE_PUSH_GATHER_MS`) and any that arrive while a push is running share the next push, so a
  burst of units is one push, and no push waits more than about 2 s.
- **The studio follows unit by unit**, local and hosted:
  - a **Claude is working** strip over the picture reads `work.json` live: one chip per unit with its state,
    "3 of 7 fixed", and failures; done, it says "Claude finished 7 of 7" for 10 minutes (or until dismissed);
  - a comment shows "Claude is on it" while its unit is working, then "Fixed · check it";
  - the changed scene is swapped in place (`reloadScenes` in `public/app.js`: the new file's template and scripts
    replace that scene's mount, its timeline is rebuilt, overrides and retiming are reapplied); the playhead, zoom,
    selection and the reviewer's held edits stay. The page reloads only when the root page, scripts or assets
    change. Hosted, `scenes.js` takes a commit that only touches scene files and data files in place: it hands the
    service worker the new commit's tree and reads the scene at that commit (`window.scrublineHosted.url`), while the
    page's `<base>` stays on the commit it loaded (nothing else changed);
  - the Versions tab and Details drawer add each unit's commit as it lands ("Subtitle copy · fixes #6").
- **The reviewer's held edits** (above) aren't touched: unit commits don't change `overrides.json` unless a unit owns
  it, and when the reviewer saves, the broker merges with the tip as always.
- **How fast.** In the test (`npm run test:github`, section 17, the broker polling every second), each unit showed in
  the hosted studio about 1 s after `scrubline_unit_done` returned (which is after the push). Signed in, the broker
  polls every 5 s, so expect 1–6 s; the local studio follows the file on disk at once (its watcher), before the commit.

### Files, caching and media (`hosted/sw.js`)

- The page's `<base>` is `scenes/p/<commit>/<project>/`; the service worker answers those paths, so compositions load
  their own scripts, styles, fonts and media by relative path, as they do from disk.
- The page gives the worker the commit's tree (path → blob sha, size). **Files are cached by blob sha**, so a new
  commit only downloads files that changed, and on each load the worker deletes cached blobs that aren't in the current
  tree. (0.3 cached by commit, so every commit downloaded every file again, and nothing was ever removed.)
- Bytes come from `raw.githubusercontent.com/<owner>/<name>/<commit>/<path>` for a **public** repo (no token, and not
  counted against the API rate limit), and from the broker's `blob` op for a **private** one.
- **Media seeks.** For a public repo, a `Range` request for media is passed to raw with `Range: bytes=a-b`; raw answers
  `206` with just those bytes, so seeking a long video doesn't download it. raw doesn't expose `Content-Range` to
  scripts, so the worker writes it from the size in the tree. If that request fails (see below), it falls back to the
  whole blob, cached, and slices it. A private repo's media always comes whole through the broker (once, then cached).
- The page's `<base>` points at the project, so anything meant for the studio page itself (the format links, its own
  scripts and stylesheet) uses an absolute URL built from the page's address; only project files resolve against
  `<base>`. A navigation that lands on a project path anyway (a folder, or a missing file) gets a short page saying so,
  with **Back to the studio**, instead of a bare error; a folder requested as a subresource serves its `index.html`.
- The broker passes `format` and `t` from its own link (validated) to the studio frame, so
  `?repo=…&branch=…&project=…&format=vertical` opens the 9:16 cut.
- `sourceFor()` in `sw.js` is the one place that decides where a file's bytes come from. A media manifest (big media
  stored outside git, or low-res proxies) can add its own source there without touching anything else.

Measured (curl and Chromium 158, page and service worker, 2026-11-29):

| | Range, public file | With `Authorization` |
|---|---|---|
| `raw.githubusercontent.com` | `206` with `Access-Control-Allow-Origin: *`; Chromium sends no preflight for a single byte range, so it works from the worker | any preflight is answered `403`, so the browser blocks it: no authorized raw from a browser |
| `api.github.com` contents and blobs | Range ignored: `200`, whole file | same |
| `media.githubusercontent.com` (LFS) | preflight allows `Authorization`; a Range GET on an LFS object wasn't measured (no LFS repo at hand) | — |

Only Chromium was available; Firefox and Safari may preflight a Range request, which raw refuses, and the worker then
falls back to the whole file.

### Rate limits

Without a token GitHub allows 60 API requests an hour, and a conditional request (`If-None-Match` → `304`) only
escapes the count when it's authorized. So:

- **A load costs 4 API calls** when not signed in: the repo, the branch head, the tree, and the commits (Details, Versions and the round picker).
  Files and the two data files come from raw at the commit. (0.3 used about 22.)
- **Not signed in, nothing polls.** The broker checks the branch when the tab regains focus (at most every 2 minutes)
  and when the viewer presses **Refresh**, and the bar says "Not signed in: updates when you return to this tab or press
  Refresh. Sign in for live updates."
- **Signed in**, it polls every 5 s with `If-None-Match` (a `304` is free).
- The broker reads `X-RateLimit-Remaining`/`Reset` on every response. When few are left (5 without a token, 50 with
  one) it stops polling until the reset and says so in the bar; it refuses to send requests once the budget is gone.

### Sign-in (a GitHub App)

- **Sign in with GitHub** uses a GitHub App's user-to-server tokens. The App is installed on the repositories the user
  picks, and a token can only reach what both the user and the installation can. The broker sends the user to
  `github.com/login/oauth/authorize` with a `state` and a PKCE challenge; GitHub returns to
  `<broker>/auth/callback.html`, which checks the state and posts the code (and the PKCE verifier) to
  `/api/github/token`. While it works it shows the steps ("Back from GitHub · Getting things ready…"): GitHub confirmed
  it's you (`/user`), which repositories Scrubline can open (`/user/installations` and one
  `…/repositories?per_page=1` per installation, for the count), then back to where sign-in started. Those calls go
  from the broker origin, with the new token, to `api.github.com` only (a test's `api=` is honoured on localhost only).
- **`api/github/token.js`** is the only server-side code: a dependency-free Vercel function that adds the App's client
  secret to the exchange with GitHub and passes the answer back. It accepts only `POST`s whose `Origin` is a broker and
  whose `redirect_uri` is that broker's own; it stores nothing and logs nothing. It also refreshes tokens
  (`grant_type=refresh_token`): App tokens expire after 8 hours, and the broker refreshes them a minute early.
- The token lives in the broker origin's `localStorage` only.
- **Pasted token** (fallback, and for self-hosting without an App): a fine-grained personal access token with
  *Contents: Read and write* on the repo (and *Actions* and *Workflows: Read and write* for Export).
- If the App isn't installed on the repo, the broker links to the App's installation page, and saves the page you're
  on (`scrubline.installReturn` in the broker origin's `localStorage`) so you can come back to it.
- **After installing the App**, GitHub sends you to `<broker>/auth/callback.html?installation_id=…&setup_action=install`
  (or `update`). With *Request user authorization (OAuth) during installation* turned on it adds a `code`, but never a
  `state`, so that code can't be told apart from a forged link (CSRF) and is **not exchanged**. `callback.js`
  recognises the install return before the state check and goes back to the saved page if it's on the broker's own
  origin (otherwise to the site root), adding `?installed=1&installation=<id>`: the broker drops them from the address,
  shows "Scrubline app installed" and checks access again, which clears the install banner; on Home, a banner says how
  many repositories Scrubline can now see in that account. If nobody is signed in, it also adds `&signin=1`, and the
  broker starts a normal sign-in (with `state` and PKCE), keeping `installed` for the page it comes back to.
- Every other callback still needs the `state` saved in this tab when sign-in started. A stale tab or a link from
  elsewhere (a `code` with no `state` and no install parameters) is refused: "That sign-in link has expired", with
  **Sign in again** and **Go to Home**.

### The dashboard (`hosted/dashboard.js`)

`https://scrubline.video/` with no session link is a dashboard, so nobody has to build a `?repo=&branch=&project=` link
by hand. It runs on the broker origin only, through the broker's own GitHub helpers (no project code runs there, and
the scenes origin and the postMessage API are unchanged).

| View | Shows | GitHub API calls (measured against the fake, see Testing) |
|---|---|---|
| signed out, no route | the landing (`hosted/landing.js`) when it's there, otherwise `#signin` | 0 |
| `#signin` (`#signin-token`) | sign in: **Continue with GitHub**; "Other ways to sign in" (a pasted token) tucked away (open) | 0 |
| `#install` | add repositories, in plain words (what GitHub will ask, what Scrubline can and can't do), then **Continue on GitHub** (`github.com/apps/<slug>/installations/new`, same tab; Home is saved as the way back) | 0 |
| `#` (signed in) | a greeting, search, "Continue where you left off" (recent sessions), and **Your videos**: the 4 most recently pushed repositories are looked inside and their videos listed (title from `meta.json` or the folder, length, formats, the main version, open notes on it); the others are listed to open. Loading, error (Try again, and again automatically after 2 minutes), nothing-to-review and no-results states | 3 for the list: `/user`, `/user/installations`, one `/user/installations/{id}/repositories` page per installation per 100 repos (a pasted token: `/user/repos`, up to 3 pages), then 3 per repository looked inside (the repo, its head, the tree; cached, so going back costs nothing) |
| `#permissions[&account=a]` | what the Scrubline app can do on each account (see "Permissions") | 0 more on Home's session (installations shared with the list, `/apps/<slug>` read once), + 1 per installation with selected repositories for the count |
| `#repo=o/n[&branch=b]` | that repo's videos (with `b`, only those on `b`), grouped by folder, with length, formats, scenes and files, and the places (branches) each is in, in plain words (see "Projects on other branches") | 3 for the main version: the repo, its head, the tree. Each candidate's `index.html` (and `meta.json`, format folders' `index.html`, `.scrubline/comments.json`) comes from raw (public) or the contents API (private, 1 each). Other branches: below |
| `#repo=o/n&project=p[&branch=b]` | "Where should your notes go?" (see "Review rounds"): with an open round for the video, **Continue review round** (the most recently changed, preselected and recommended, with its last change, open notes and who wrote them), then the other open rounds; **More options** holds **Start a new review round** (with "What's this round for?"), Claude's working copies, `b` itself and the **Main version** (only if the video is on it). With no open round, **Start a new review round** is first and preselected. Finished and old rounds are behind "N older rounds", with **Clean up merged rounds** for writers. Writing straight to the main version (or to `b`, unless it's a review round) asks first, in a dialog. A link to a branch or project that isn't there says so ("We can't find this video"), with details for builders | the branch list and the activity feed (shared with the repo view, cached), + 1 for `b`'s head, + 1 for its tree if it wasn't read already, + 1 compare per `scrubline/*` branch (the newest 20; cached per pair of heads), + the open round's comments file (raw for a public repo, 1 call for a private one) |
| Open | a new round is created from the head of the branch the project was found on, `b` (or the default branch) (`POST /repos/{o}/{r}/git/refs`; `422` "already exists" means reuse it), after the one-line "There's already an open round…" question when one is open; then `?repo=&branch=&project=`, the studio as before | 0–1 |

Words: a `scrubline/*` branch is a *review round*, `claude/*` is *Claude's working copy*, the default branch is the
*main version*; the branch name stays beside them as mono text for builders. Thumbnails are neutral art: the broker
runs no project code, and its CSP shows no images from the repository.

**Projects on other branches.** A Claude Code session usually builds a video on its own `claude/*` or `scrubline/*`
branch before anything is merged, so the default branch often has no project yet.

- **Viewing from**: the repo page and the video page each have a branch picker listing every branch (up to 300),
  grouped as Main version, Review rounds, Claude's working copies and Other branches, so a branch with any name (say
  one made by hand for a new video) can be picked. On the repo page it defaults to **All branches** (the scan below);
  picking one goes to `#repo=o/n&branch=b`, which reads that branch only (its head and tree) and shows its videos, or
  "No video on this branch" with **Look in every branch**. On the video page it shows the branch `b` the video is
  read from and switches `b` (`#repo=o/n&project=p&branch=b`).

- **When**: automatically when the default branch has none; otherwise a **Look in other places** button, so the
  common case stays at 3 calls.
- **Order**: session branches (`scrubline/*`, `claude/*`) first, then the rest, each newest first. GitHub's branch list
  carries no dates, so one call to the repository activity feed (`/repos/{o}/{r}/activity`, recent pushes per branch)
  orders them; without it, GitHub's order is kept.
- **Cost**: one call per branch scanned, the tree at its head (`git/trees/<commit>?recursive=1`, the same detection as
  the default branch, cached per commit). A branch at a commit already scanned costs nothing, and a commit whose tree was
  already read doesn't read its `index.html` again. **Budget**: 10 scans per pass signed in, 3 signed out (60 requests
  an hour), then **Look in N more places**. Scanning stops early, with a note, when `X-RateLimit-Remaining` is low.
- **Progress** ("Looking in 4 of 10 places…", with **Stop**) shows while the page stays usable; results appear as
  they're found; the scan stops when the user navigates away (`seq`) or presses Stop, and picks up where it left off.
- **Results** are grouped by folder: a project on several branches is listed once ("Only in the main version", "Only in
  Claude's working copy", "In 3 places. The latest is …"), with its places as chips (main version first, then newest,
  each with the branch name and when it last changed). Each chip opens the project view with that branch as the source
  (`&branch=` in the hash).
- **For builders: look in a specific branch** takes any branch name (checked like the broker checks one), for branches
  beyond the budget.
- With nothing found, "No video here yet" says how many places were checked and offers **Look in N more places**.
- Signed out, a public repo's view (`#repo=o/n`) works too, with the smaller budget; starting a review branch needs a
  sign-in.

Measured against the fake GitHub (public repo; signed in adds 1 for `/user`):

| Branches | Project | First load, signed out / in | Each "Look in N more places" (or "Look in other places") |
|---|---|---|---|
| 1 | on main | 3 / 4 | +1 (the branch list; no activity call for a single branch) |
| 5 | only on a `claude/*` branch | 8 (3 scans) / 10 (all 4 scanned) | +1 |
| 5 | on main too | 3 / 4 | +6 (branch list, activity, 4 trees) |
| 30 | only on a `claude/*` branch | 8 / 16 (10 scans) | +10 (the last pass: what's left) |
| 30 | on main too | 3 / 4 | +12 |

- Projects are found as the broker finds them: a folder with an `index.html` whose root has
  `data-composition-id="main"` and a `compositions/` folder, skipping anything inside a project (its format folders),
  `node_modules`, `dist` and dot-folders. A repo with none says so and links to the README's
  [What a project needs](../README.md#what-a-project-needs); `#d-template-hook` marks where a future "Start a new
  project from a template" button goes.
- Lists (installations, repos, a repo's info, projects and branches) are cached in `sessionStorage` for 5 minutes,
  per signed-in login; **Refresh** in the bar drops the cache. Rate-limit headers are read as in the studio, and the bar
  warns when few requests are left.
- **Continue where you left off**: the last 5 sessions opened in this browser (`localStorage` on the broker origin,
  read in a `try`), first on Home. The studio records a session when it opens.
- The studio's bar has **Home** (and the project's name) back to the dashboard. The bar shows the avatar and @login when signed in (on
  Home, the avatar and a chevron, with the name in its label), and the account menu says who you're signed in as, with
  Sign out.
- Sign-in from the dashboard comes back to the dashboard (the OAuth callback returns to where sign-in started).
- Everything from GitHub (logins, repo and branch names, times) is escaped, and links are built with
  `encodeURIComponent`; avatars are only shown from `avatars.githubusercontent.com` (already in the CSP's `img-src`).
  The CSP is unchanged: styles are classes in `hosted/dashboard.css`, icons are inline SVG, and the sign-in art is
  `hosted/art/` on the broker origin.
- Phones: one column, 44 px tap targets, no hover-only controls.

### Review rounds

A `scrubline/*` branch is a review round. The picker used to recommend a new round every time and named it
`scrubline/<project>-2`, `-3`…, so several reviewers ended up on separate branches and nothing ever closed them
(incognitoluke/Scrubline has `scrubline/northstar-launch`, `-2` and `-3` for one project).

- **Which rounds are a video's.** `scrubline/<project-slug>` and `scrubline/<project-slug>-…`, plus any `scrubline/*`
  branch whose changes touch the video's folder. Each is compared with the default branch (`compare/<default>...<round>`):
  **finished** when nothing is ahead and the default branch has moved past it (fully merged), **old** when its last change
  is more than 30 days ago, otherwise **open**. A round nobody has written to yet (nothing ahead, nothing behind) is open.
- **Continue by default.** With an open round, the picker preselects the most recently changed one (**Continue review
  round**, Recommended), with its last change, how many notes are open and who wrote them (from its
  `.scrubline/comments.json`). Two reviewers opening the same video land on the same branch.
- **A new round is deliberate.** While a round is open, **Start a new review round** is under **More options**, with
  "What's this round for?" (optional). The name is `scrubline/<project-slug>-<slug of the purpose>`
  (`scrubline/launch-film-client-cut`); without one, `scrubline/<project-slug>` while that's free, else
  `scrubline/<project-slug>-<YYYY-MM-DD>`; a name already taken gets the date added. Never `-2`, `-3`. Before creating
  it, one line says what's open: "There's already an open round from 2 hours ago with 3 open notes. Continue that one
  instead?" With no open round, **Start a new review round** is the default, as before.
- **Rounds never go into the default branch from Scrubline.** Nothing in the studio, the broker or on Claude's side
  merges a round, opens a pull request for it or pushes to the default branch: everything stays on the `scrubline/*`
  branch. Whoever owns the repository merges a round on GitHub if they want to; once it's fully merged it counts as
  finished below.
- **Restore a version** (Versions tab, on any round but the current one): **Restore this version** makes that round the
  latest version again without losing anything. It's one new commit on top of the round's branch whose project files
  (`overrides.json` included; `<project>/.scrubline/` never, so comments and Claude's plan stay as they are now) are as
  they were in that round's commit, `Scrubline: restore Round 2 (<short sha>)`. No history is rewritten and nothing is
  force-pushed, so every version in between stays in Versions and can be restored in turn. Hosted: the studio only asks
  for the broker's dialog (`version.restore`); after a click there, the broker saves any held studio edits first, checks
  the commit is in the branch's history (`compare`), builds the tree with the Git Data API (`GET /git/trees/<sha>
  ?recursive=1` for both commits, `POST /git/trees` on the tip's tree with the changed and removed paths under the
  project only, `POST /git/commits` with the tip as parent) and moves only the pinned branch, fast-forward only
  (`PATCH /git/refs/heads/<round>` with `force: false`; if the branch moved meanwhile it starts again on the new tip).
  Local: `POST /api/restore { sha, label }` (`restore` in `src/undo.mjs`, through the MCP server's `gitLock`): it commits
  uncommitted studio edits (`overrides.json`) first, as a version of their own, and refuses while other project files
  have uncommitted changes (Claude at work). Contents: Read and write covers it.
- **Old rounds.** In the picker and on a repository's page, finished and old rounds are behind "N older rounds". For
  writers, **Clean up merged rounds** lists exactly which `scrubline/*` branches it will delete (all finished), asks, and
  checks each one again just before its `DELETE` (a round that got a commit meanwhile is kept and says why). It never
  touches `claude/*` or the default branch.
- **Existing repos.** `-2`/`-3` branches are rounds like any other: listed, and offered for clean-up once merged. Nothing
  is migrated or deleted automatically.
- **Claude's side.** `scrubline_open` resumes `scrubline/<project>` and never invents a numbered or new round; when the
  user asks for one, the skills use the same naming. `scrubline_open` (when there are any) and `scrubline_status` report
  the project's other open rounds (`G.reviewRounds` in `src/git.mjs`, from the clone's refs: local mode reads its own
  branches, github mode fetches `refs/heads/scrubline/*` first), and the count of finished or old ones.

**GitHub App permissions** (the full set is under "Permissions" below): *Contents: Read and write*, *Metadata:
Read-only*. Listing installations and their repositories with a user token needs no extra permission (and
Metadata covers the repositories); creating and deleting a branch are Contents writes.

### Export (`hosted/exports.js`: the user's own GitHub Actions)

The Export panel offers three ways, in this order when Export can't start here (set-up needed, not allowed, signed out),
and with GitHub Actions first when it can:

- **Render it in a chat** (nothing added to the repository, no Actions): one line to paste into **Claude Code** or
  **Codex** with the Scrubline plugin, `/scrubline:export <owner/repo>@<short sha> <project> <format> [review round]`,
  with **Copy** and how to add the plugin. The `export` skill (`skills/export`, `codex/skills/export`) opens the repo
  (on that round, so no new branch is made), runs `scrubline_export` for that commit and format, and hands over the MP4
  (Claude Code: in the chat; Codex: its path). `scrubline_export` renders with the same `tools/export.mjs`; when the
  checkout doesn't have the commit, it fetches it (a full sha by itself, a short one by fetching the branches), and in a
  cloud session its answer tells the agent to send the file in the chat.
- **Record a quick draft in this browser** (`broker.js`, Chrome and Edge): lower quality than an export, and the panel
  says so. The broker asks for this tab (`getDisplayMedia`, *This tab*, with tab audio if the person ticks it), the
  studio switches to Preview with every tool, pin and handle hidden and hands the broker a `CropTarget` for its picture
  (`draft.ready`), the broker crops to it and records (`MediaRecorder`: MP4 where the browser can, else WebM) while the
  studio plays once from 0, and stops when the studio says the film ended (`draft.done`), with **Stop** in the bar. The
  file is made and saved on the broker origin (`<project>-<format>-<round>-<short sha>-draft.mp4`); the frame can only
  answer the recording the broker started (a nonce), never start one or hand over a file. It records what the studio
  shows: the latest version, the format on screen, unsaved edits included, at the picture's size on screen, in real time
  (frames can drop). Only for the latest version.
- **GitHub Actions** (below): the real render on the repository's own Actions, after a one-time **Set up exports**.

There's no Scrubline server to render on, and none that stores files, so the hosted studio renders on the repository's
own GitHub Actions and keeps the result on GitHub. The panel is the same one the local studio uses
(`public/export-panel.js`); `hosted/exports.js` is its engine on the broker origin.

- **Set up exports** (once per repository, writers only): the panel shows the workflow file, then a click on **Add it to
  `<default branch>`** commits `.github/workflows/scrubline-render.yml` there (contents `PUT`, message
  `Scrubline: set up exports …`). This is the one person-confirmed exception to "only the `scrubline/*` branch and
  the project folder" (the only one): `workflow_dispatch` only runs workflows on the default branch.
  If that branch is protected (`409`/`422`), the file goes on `scrubline/setup-exports` instead with a pull request, and
  exports start once someone merges it. The file is `hosted/scrubline-render.yml`, served by the broker with the
  Scrubline commit the site was built from (`VERCEL_GIT_COMMIT_SHA`, or `SCRUBLINE_REF`) pinned in it, so the runner
  uses the same `tools/export.mjs` as the deployed studio.
- **The workflow** takes `sha` (40 hex), `project`, `format`, `round` and `export_id`, checks them, checks out that
  commit (LFS included, no credentials kept), checks out Scrubline's tools at the pinned ref, installs ffmpeg and Chrome
  (`hyperframes browser ensure`), runs `tools/export.mjs`, then `gh release create … --prerelease --target <sha>` and
  `gh release upload --clobber` on the tag `scrubline-export/<project>/<short sha>`; the asset's label says who started
  it. Its `run-name` is `Scrubline export <export_id>`, which is how the broker finds the run it dispatched. Its only
  write permission is `contents: write`, for the release.
- **Export:** unsaved studio edits are saved first (one commit, as Save now), then
  `POST /actions/workflows/scrubline-render.yml/dispatches` with `ref: <default branch>`. The broker finds the run, then
  polls it and its job's steps (`/actions/runs/{id}`, `…/jobs`, every 4 s): queued → **Starting on GitHub Actions**,
  set-up steps → **Preparing the runner**, `Render` → **Rendering**, `Upload` → **Uploading**, then **Ready**. The
  frame count isn't visible from the API mid-run, so progress and time left within a step come from the estimate.
  **Cancel** is `POST /actions/runs/{id}/cancel`. A failed run says which step stopped, in plain words, with **Show the
  log on GitHub**. Runs in progress are remembered in this browser (`scrubline.exports.<repo>`), so a reload keeps
  following them.
- **Past exports and reuse:** the panel lists the assets on this project's `scrubline-export/<project>/…` pre-releases
  (commit, format, size, date, who). Exporting a commit and format that's already there downloads it; nothing runs.
- **Download.** First through the API into a Blob (`GET /releases/assets/{id}`, `Accept: application/octet-stream`),
  which keeps private repos private without a github.com session. Measured on 2026-11-30: that answer is a `302` to
  `release-assets.githubusercontent.com`, which sends `Content-Disposition: attachment` and **no**
  `Access-Control-Allow-Origin`, and answers a preflight with `405`. So browsers can't read it today, and the broker
  falls back (and remembers that for the page) to the asset's `browser_download_url` in a new tab: anyone can download
  from a public repo; for a private repo it's GitHub's own page, which needs the person to be signed in to github.com
  with read access. The broker's CSP allows `release-assets.githubusercontent.com` so the Blob path works as soon as
  GitHub sends CORS there. (Private repos could only be measured as far as the redirect from this environment.)
- **Who may:** anyone who can read the repository sees past exports and downloads them; setting up, starting and
  cancelling need write access (signed out: "Sign in to export").
- **Permissions.** The GitHub App (or a fine-grained token) needs, on top of *Contents: Read and write*:
  *Actions: Read and write* (dispatch, runs, cancel) and *Workflows: Read and write* (committing the workflow file;
  only for Set up exports). *Pull requests: Read and write* is needed only for the protected-branch fallback. Signed in with the App, the studio knows before anyone presses Export (see
  "Permissions" below): **Export** in the bar is off, with **Needs approval** beside it linking to the Permissions panel
  filtered to the repository's account, and the panel shows the reason instead of an Export button, so an export never
  fails after it started. If GitHub refuses anyway, the message links to the same panel; for a token, it says to edit the
  token. GitHub's answers it detects: `403` on `/actions/…` (Actions), `403 refusing to allow a GitHub App to create or
  update workflow …` (Workflows), a workflow `disabled_manually` or Actions turned off for the repository.
- **Cost and time:** it uses the repository's Actions minutes (free for public repositories). Measured on
  `ubuntu-latest` (2026-11-30, the same `tools/export.mjs`): installing ffmpeg and Chrome 27 s; the 10.2 s sample
  exported in 31 s (3.0× its length; 1920×1080, 30 fps, H.264 High, AAC, faststart, 1.6 MB); a 10 s WebGL scene
  (400 lit cubes) in 47 s (4.7×, 7.3 MB). A whole run of the sample is about 1 min 10 s of Actions time, plus the wait
  for a runner. The panel estimates `formats × length × 3.2 + 45 s` and says it's an estimate; 3D-heavy films take
  longer. For comparison, the local studio here (2 workers, software GL) took 28–30 s for the sample.

### Permissions (`hosted/permissions.js`)

A GitHub App's permissions are set on the App, not per repository. A new install gets the App's current set. When the
App asks for more, **every existing installation keeps its old set** until its owner approves the update on GitHub: the
account's owner for a personal account, an owner of the organisation for an organisation. Until then, the new
permissions just aren't there (GitHub answers `403 Resource not accessible by integration`). Scrubline can't approve an
update through the API; it can see the gap and link to the page where GitHub shows the request.

**The full set the App should request:**

| Permission | Level | For |
|---|---|---|
| Contents | Read and write | comments and studio edits (commits to the two data files), starting and deleting review rounds, Set up exports |
| Metadata | Read-only | every App has it: the repository, its branches, who can write |
| Pull requests | Read and write | the protected-branch fallback of Set up exports (the workflow file in a pull request) |
| Actions | Read and write | Export: dispatch the workflow, follow the run and its steps, cancel it |
| Workflows | Read and write | Set up exports: commit `.github/workflows/scrubline-render.yml` (GitHub refuses that file from an App without it) |

`hosted/permissions.js` holds that list once, as features (what the person can do) and the permissions each needs:
*Comments and studio edits* (Contents write, Metadata read),
*Export MP4 on GitHub* (Actions write, Workflows write), and *Create a repo for me*, a hook for later (not shown, not
counted; GitHub's docs file repository creation with an App user token under Administration: write, to be confirmed
when it's built). Each permission has one line saying why, shown when it's missing.

**Add permissions in batches.** Every change to the App's permissions asks every installation's owner to approve again,
and until each does, the new features don't work there. Collect what the next features need and change the App once.

**What Scrubline reads** (App sign-ins only, from the broker origin, cached in `sessionStorage` for the tab's session
under `scrubline.dash.perms.v1.<login>.`, so Home's **Refresh** and an install return drop it):

- `GET /user/installations`: each installation's `permissions` (what its owner has approved), `repository_selection`,
  `html_url` and `account`. Home's repository list uses the same read, so Home costs one call more than before
  (`/apps/<slug>`). A pasted token gets `403` here (only an App user token can list installations).
- `GET /apps/<GITHUB_APP_SLUG>`: the App's current requested `permissions`. A permission the App requests that an
  installation doesn't have means an update is waiting for that installation's owner. If this read fails, a gap is still
  shown as "Needs approval" (the likely reason), with a note that the App's own set couldn't be read.
- A feature is **Works**, **Needs approval** (the App asks for what's missing: approve the update), **Not available
  yet** (Scrubline's App doesn't ask for it, so there's nothing to approve) or **Suspended**.

*Verifying with a real token:* both calls are GitHub's documented REST endpoints (`/user/installations` needs a user
access token of the App, and its items carry `permissions`; `/apps/{slug}` answers anyone for a public App and carries
`permissions`). They couldn't be called from the environment this was built in (its GitHub proxy only allows
repository-scoped paths), so they're tested against `test/fake-github.mjs` only. To check on the deployed studio, signed
in with the App, run in the console on `scrubline.video`:
`const t = JSON.parse(localStorage["scrubline.auth"]).access, h = { Authorization: "Bearer " + t };
for (const p of ["/user/installations", "/apps/" + SCRUBLINE_HOSTED.appSlug]) console.log(p, await (await fetch("https://api.github.com" + p, { headers: h })).json());`

**The panel** (`#permissions`, from the account menu's **Permissions**; `#permissions&account=<login>` filters it to one
account): one row per installation (your account and each organisation) with its avatar and name, *All repositories*
or *N selected repositories* (the count of those this person can open: `…/repositories?per_page=1`, once per session),
the features with whether each works and, if not, which permission it needs and why in one line. **Approve new
permissions** (when something's waiting) and **Choose repositories** open the installation's `html_url`
(`github.com/settings/installations/<id>`, or `github.com/organizations/<org>/settings/installations/<id>`), where
GitHub shows the pending request; **Add another account** opens `github.com/apps/<slug>/installations/new`. When the
signed-in person may not be the one who approves (an organisation, or someone else's personal account), the row says
"Only an owner of <org> can approve this." with the exact link and **Copy link**. Whether someone owns an organisation
isn't checked: that needs the Members permission, which Scrubline doesn't ask for. Coming back to the tab checks again
(fresh, at most every 3 s) and says "Permissions updated." for each feature that now works; **Refresh** does the same.
A pasted token gets a page saying what the token needs (its permissions aren't visible to Scrubline); an App sign-in on
no account yet gets **Add another account**.

**Checked before acting:**

- Home shows a card ("Scrubline needs your OK on GitHub") when any installation has an update waiting or a feature that
  needs approval, with **Review permissions**.
- In the studio (signed in with the App) the broker reads the repository owner's installation once (an App is
  installed at most once per account) and, when Export isn't allowed, turns **Export** off with **Needs approval**
  beside it (to the panel, filtered, in a new tab); the Export panel shows the reason and **Review permissions** instead
  of an Export button, and past exports can still be downloaded. Missing only *Workflows* blocks Export only while the
  workflow file isn't on the default branch yet (it's needed to add that file, not to run it). Without Contents write the studio is
  watch-only, with the reason. Coming back to the tab re-checks (at most every 5 s) and says "Permissions updated".
- The repo and project pages say what doesn't work in that account, with **Review permissions**; without Contents write,
  **Start a new review round** and **Clean up merged rounds** are off.
- The first sign-in's welcome step (`#install`) lists what GitHub will ask to allow, including "Actions is only used when
  you export a video."

### Claude's side (`src/mcp.mjs`)

`scrubline_open` takes `mode: "local" | "github"`; the default is `github` in cloud sessions (`CLAUDE_CODE_REMOTE=true`)
or with `SCRUBLINE_MODE=github`. In either mode the session branch is Scrubline's own `scrubline/<project>` (any `branch`
passed must start with `scrubline/`; the default branch and every other branch are refused), checkpoints commit only the
project's folder, and a clone Scrubline makes itself checks out only that folder (README, "What Scrubline touches"). It
registers the JSON merge driver (`src/merge-json.mjs`, in `.git/config` and `.git/info/attributes` only), pushes, and
returns the broker link. Reads sync the branch first (`git fetch` + `merge --autostash`, keeping uncommitted work);
replies and overrides are committed and pushed on their own; `scrubline_checkpoint` pushes by default. It resumes the
project's review round and reports its other open rounds (see "Review rounds").

### Configuration

| Where | Name | Meaning |
|---|---|---|
| Claude | `SCRUBLINE_MODE` | default `mode` for `scrubline_open` (`github` in cloud sessions, else `local`) |
| Claude | `SCRUBLINE_STUDIO_URL` | the broker (default `https://scrubline.video/`) |
| Vercel (build) | `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_SLUG` | public; turn on "Sign in with GitHub" (without them: pasted token only) |
| Vercel (function) | `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` | the token exchange |
| Vercel (function) | `SCRUBLINE_BROKER_ORIGINS` | optional; comma-separated brokers allowed to call it (default: those in `hosted/origins.json`) |
| repo | `hosted/origins.json` | the broker/scenes pairs; `vercel.json`'s host rules and the function's defaults must match (the test checks) |

On `localhost` only, the broker accepts `scenes=`, `api=`, `raw=`, `oauth=`, `poll=` and `anon=` in the link, and the
scenes page `broker=`, so tests can run both origins and a fake GitHub on local ports. On any other host they're
ignored, so a crafted link can't point the token at another server.

## Security notes

- The token never reaches the scenes origin: it isn't in the scenes origin's storage, caches or the messages it gets.
  The test checks these, that the frame can't read the broker's storage or navigate the page, and that the broker
  ignores messages that don't come from its frame and refuses ops outside its API.
- Both pages send `Referrer-Policy: no-referrer`; the broker also sends `X-Frame-Options: DENY` and
  `Cross-Origin-Opener-Policy: same-origin`.
- The broker's only writes outside the two data files are a person's own **Restore this version** (project files, on
  the pinned `scrubline/*` branch, fast-forward only, after a click in the broker's dialog) and **Set up exports**.
- No secret link: whoever can read the repo can view the film; whoever can push (and has signed in) can comment.
- Preview deployments (`*-git-*.vercel.app`) aren't broker origins, so the studio refuses to start there; add a pair
  to `hosted/origins.json` (and the hosts to `vercel.json`) to test on a fixed preview domain.

## Testing

- `npm run smoke`: local mode.
- `npm run test:github`: GitHub mode end to end. `test/fake-github.mjs` stands in for GitHub (REST API with rate-limit
  headers, a raw host that honours Range and refuses preflights, OAuth with PKCE, private repos);
  `test/hosted-server.mjs` serves the built `_site` on two localhost origins and applies `vercel.json` through Vercel's
  own route compiler (`@vercel/routing-utils`), including the CSP; Chromium runs the studio. It covers the config
  checks, an anonymous load (API call count, no polling, Refresh, a media seek through raw), GitHub App sign-in with a
  refresh, token isolation and the broker's refusals, the comment/reply/checkpoint loop with Claude, refetching only
  changed files, cache pruning, a private repo through the broker, the rate-limit pause, and the pasted token; and the
  dashboard (mostly at phone size): the sign-in page (no API calls), sign-in back to Home through the callback steps,
  Home (the list, the newest repositories looked inside, search, no results, GitHub unreachable, nothing to review),
  caching and Refresh, a repo with no video, a video with its length and formats, review rounds in plain words (escaped),
  the main version asking first, a new round created and opened, ← Projects, continue, a link that doesn't open, and a
  pasted token (`/user/repos`, owner/name, continuing the review round); and
  batched studio edits: four edits giving one commit after the idle timer (with the summary message), Save now, a
  comment committing pending edits first, the save on leaving (keepalive), a draft surviving a reload when that save
  fails (and never on the scenes origin), a remote change merged live with no conflict, a two-key conflict settled
  per key and committed, edits on removed elements flagged and removed, and the 10-minute cap committing mid-edit.
  And review rounds (section 16): the open round preselected with its notes and who wrote them (with none, a new round
  is the default: section 12), a new round named for its purpose after the one-line warning, two reviewers landing on
  the same round, **Clean up merged rounds** deleting only fully merged `scrubline/*` branches (one that gets a commit
  meanwhile is kept), and older rounds tucked away on the repository page. `npm run smoke` checks
  that `scrubline_open` resumes `scrubline/<project>` among existing `-2`/purpose/old rounds and creates nothing else,
  and what `scrubline_status` reports. And work units (section 17): four units (two in parallel on different scenes, two
  in order on one), four commits each with only its unit's files, the studio swapping each scene in place (no page
  reload), the strip from "0 of 4" to "4 of 4", a comment from "Claude is on it" to fixed, and a held studio edit
  surviving and saving after; `npm run smoke` covers the same locally, plus a plan refused for two units on one
  file, a unit that fails while the others commit, and the method in the server's instructions. `SCRUBLINE_SHOTS=<dir>`
  saves the dashboard's views (and section 17's sequence) as screenshots.
  And permissions (section 19), with the fake's installations (`permissions`, `repository_selection`, `html_url`,
  `account`) and `/apps/<slug>`: every permission approved shows every feature working; an organisation without
  *Actions* shows Export as needing approval with its installation link, Home's card, the studio's Export off before
  acting with a link to the panel filtered to that account (and no call to `/actions/` at all); "Only an owner of example
  can approve this" with the link copied; after the fake approves the update, a focus re-check clears the warning in the
  panel and in the studio; a pasted token explained
  instead of an empty panel; no installation; and the welcome step naming Actions.
  And Export (section 18), against the fake's Actions and releases: the `/scrubline:export` command (Claude Code and Codex, copied,
  following the format, first when exports aren't set up), a real draft recorded in a headed Chromium under Xvfb
  (`--auto-accept-this-tab-capture`; cropped to the picture, with sound, about the film's length; skipped without a
  display), `scrubline_export` in the cloud session rendering a commit from a branch its clone never fetched, by its short sha; missing *Actions* and *Workflows* permissions named
  in the panel, a protected default branch getting a pull request, Set up exports committing the workflow to `main`,
  a dispatch with the right inputs, progress through the stages, the download into a Blob when the asset host sends
  CORS and through GitHub's link when it doesn't (as today), reuse of an existing export, cancel, a failed render with
  its log link, and a signed-out reader who can download but not start. `npm run smoke` exports the sample locally to a real MP4 and checks it with ffprobe (size,
  fps, duration, H.264 High + AAC, faststart), compares a frame with `scrubline_frame`, and checks that a studio edit
  is in the file.

## Later

1. A media manifest: big media stored outside git (or low-res proxies), plugged into `sourceFor()` in `sw.js`.
2. Draft preview: uncommitted files on a `refs/scrubline/wip/<branch>` ref, so the studio shows work before a checkpoint.
3. Map comments to pull-request review threads.
4. Notify the session when a comment arrives (a webhook into the cloud session) instead of waiting for Claude to ask.
