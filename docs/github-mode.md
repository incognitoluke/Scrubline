# Spec: GitHub mode (a studio that opens without a local checkout)

Status: implemented in 0.3.0.

## Problem

Until 0.2, a Scrubline session only worked when Claude Code ran on the user's own computer:

- `scrubline_open` started the studio inside the MCP server's process and returned a `http://localhost:…/?k=…` link.
- In a cloud session (Claude Code on the web, a remote container, CI), that link points at the cloud machine, so it
  never opens for the user. The plugin's only advice was "run Claude Code locally", which means cloning the repo
  and running commands, the exact thing a reviewer shouldn't need to do.
- The session branch defaulted to `scrubline/<project>` and the working tree was switched to it. Cloud sessions are
  often pinned to one branch they may push to, so that default fought the environment.

## Goal

A person reviews and comments on a video project from any browser, given only a link, with no clone, no `npm` and
no terminal. Claude keeps working wherever it runs (cloud or local) and sees the person's comments and edits.

Non-goals for this version: live preview of *uncommitted* edits, several reviewers editing the same override at the
same moment, and GitHub OAuth sign-in (it needs a server-side token exchange; see "Later").

## Design: GitHub is the shared state

The session branch on GitHub is the only thing both sides need to reach. Everything Scrubline stores already lives in
the project as files (`overrides.json`, `.scrubline/comments.json`), so it travels with the branch.

```
 Claude (cloud or local) ── MCP ──► src/mcp.mjs ── git fetch / merge / commit / push ──┐
                                        │                                               ▼
                                        └─ internal studio (frames only)        GitHub: the session branch
                                                                                        ▲
 Reviewer's browser ── hosted studio (static: GitHub Pages) ── GitHub REST API ─────────┘
                        └─ service worker serves the project's files from the branch
```

### The hosted studio

A static build of the studio (`tools/stage_hosted.mjs` → `_site/`), deployed to GitHub Pages by
`.github/workflows/pages.yml`. It's the same `public/app.js` with a GitHub adapter (`public/github.js`) and a service
worker (`public/sw.js`):

- **Link:** `https://<pages host>/Scrubline/?repo=<owner>/<name>&branch=<branch>&project=<folder>`. The link holds no
  secret; access is GitHub's (a public repo opens for anyone, a private one needs a token with access).
- **Files:** the adapter resolves the branch to a commit, and points the page's `<base>` at
  `gh/<owner>/<name>/<sha>/<project>/`. The service worker answers those requests from the GitHub contents API
  (`Accept: application/vnd.github.raw`) with the right `Content-Type`, so the project's own `<script src>`,
  stylesheets, fonts, images, audio and video load as they do locally (raw.githubusercontent.com can't be used:
  it serves scripts as `text/plain` with `nosniff`). Byte ranges are served from the fetched file, so video seeks.
  Files are cached by commit, which makes them immutable.
- **Project data:** `project`, `assets`, `overrides`, `comments` and `git` are computed in the browser from the
  commit's tree (`git/trees/<sha>?recursive=1`) and the files, with the same rules as `src/studio.mjs`.
- **Writes:** a comment, a reply or a studio edit is a commit on the session branch through the contents API (`PUT`
  with the file's blob sha). On a `409`/`422` (the branch moved), it re-reads, re-applies the change and retries.
- **Live:** the adapter polls the branch head (conditional requests with `ETag`, which don't count against the
  rate limit when a token is set: every 5 s with a token, every 60 s without). When it moves, it compares the two
  commits: if only `overrides.json` or `.scrubline/comments.json` changed, the panels refresh in place; otherwise
  the page reloads on the new commit, keeping the playhead.
- **Token:** reading a public repo needs nothing. Commenting, and any private repo, needs a fine-grained personal
  access token with *Contents: read and write* on that repository, pasted once into the studio's **Sign in** box.
  It's kept in this browser only (`localStorage` on the studio's origin) and sent only to `api.github.com`.
- **Branch tab:** commits on the branch since the default branch, with links. Uncommitted files can't be seen from
  GitHub; the tab says so.

### Claude's side (`src/mcp.mjs`)

`scrubline_open` takes `mode: "local" | "github"`. The default is `github` when Claude Code runs in a cloud session
(`CLAUDE_CODE_REMOTE=true`) or `SCRUBLINE_MODE=github` is set, and `local` otherwise. In GitHub mode:

| Step | Behaviour |
|---|---|
| Repo | Must have a GitHub `origin`. A `owner/name` is cloned as before. |
| Branch | Default: the branch the working tree is on, unless that's the default branch (then `scrubline/<project>`). Passing `branch` still wins. |
| Studio | The local studio still starts, on loopback, for `scrubline_frame` and the API; its link is not given out and no browser opens. |
| Merge driver | Registers `src/merge-json.mjs` in `.git/config` and `.git/info/attributes` (never committed) for the project's `overrides.json` and `.scrubline/comments.json`, so concurrent comments from the studio and replies from Claude merge by id instead of conflicting. |
| Push | Pushes the branch so the hosted studio can read it. If the push fails, the error says why and nothing else changes. |
| Result | `studio_link` is the hosted URL; `mode: "github"`; `tell_the_user` explains the token. |

Every tool then keeps the clone in step with the branch:

- **Sync** = `git fetch origin <branch>` and, if the remote has commits the clone lacks, `git merge --autostash`
  (Claude's uncommitted edits are kept). Reads (`scrubline_comments`, `scrubline_overrides`, `scrubline_status`,
  `scrubline_project`, `scrubline_frame`) sync first, at most every 3 s.
- `scrubline_reply` and `scrubline_set_override` sync, write the file, commit only that file and push (re-syncing
  and retrying if the branch moved), so the reviewer sees the reply within one poll.
- `scrubline_checkpoint` syncs, commits everything and pushes by default (`push: false` keeps it local; the hosted
  studio won't show it until it's pushed).

`mode: "local"` is unchanged from 0.2.

### Configuration

| Variable | Default | Meaning |
|---|---|---|
| `SCRUBLINE_MODE` | `github` in cloud sessions, else `local` | Default for `scrubline_open`'s `mode` |
| `SCRUBLINE_STUDIO_URL` | `https://incognitoluke.github.io/Scrubline/` | Where the hosted studio is deployed |

The hosted studio accepts `api=` (a GitHub API base URL) only when it's served from `localhost`, for tests; on any
other host it always talks to `api.github.com`, so a crafted link can't send the token elsewhere.

## Security notes

- The token never leaves the browser except to the GitHub API; the service worker reads it from the studio's own
  Cache Storage. Anything on the same origin can read it, so deploy the studio on an origin with no other pages that
  run untrusted code (a user's `<name>.github.io` origin is shared by all of that user's Pages sites).
- The project's scripts run on the studio's origin. Only open repos you trust in it, as you would when running the
  project locally.
- No secret link: whoever can read the repo can view the film; whoever can push can comment.

## Testing

- `npm run smoke`: local mode, unchanged.
- `npm run test:github`: GitHub mode end to end against a local stand-in for GitHub (`test/fake-github.mjs`: a git
  repository behind the subset of the REST API the studio uses). Claude opens a session in "cloud" mode, the studio
  (in Chromium, with its service worker) loads the film from the fake API, a reviewer comment is committed from the
  page, Claude reads it while holding an uncommitted edit, replies, and the reply shows up in the studio.

## Later

1. GitHub OAuth (a GitHub App with a tiny token-exchange function) instead of a pasted token.
2. Draft preview: Claude uploads uncommitted files to a `refs/scrubline/wip/<branch>` ref, so the studio shows work
   before a checkpoint.
3. Map comments to pull-request review threads.
4. Notify the session when a comment arrives (a webhook into the cloud session) instead of waiting for Claude to ask.
