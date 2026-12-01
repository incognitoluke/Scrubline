---
name: export
description: Export one version of a Scrubline video to an MP4 and hand the file over in the chat. Use when the user runs /scrubline:export (usually pasted from the hosted studio's Export panel, e.g. "/scrubline:export owner/repo@1a2b3c4 video landscape scrubline/launch-film") or asks for the MP4 of a Scrubline version.
argument-hint: <owner/repo>@<commit> <project> [format|all] [review round]
---

# Export a Scrubline version to an MP4

Arguments, in order (from the studio's Export panel): `<owner/repo>@<commit>`, the project folder (`.` for the repo
root), the format (`landscape`, `vertical`, … or `all`; default: the first), and optionally the review round
(`scrubline/…`) the version is on. Ask only if the repository or the commit is missing.

1. `scrubline_open` with `repo` (owner/repo), `project`, and `branch` = the review round when one is given (only a
   `scrubline/…` name). Don't pass `branch` otherwise. Don't give the user the studio link unless they ask.
2. `scrubline_export` with `sha` (the commit) and `format`. It fetches the commit if this checkout doesn't have it,
   lints, bakes the studio edits in and renders H.264 + AAC. If it fails, say why in a sentence (the lint errors, if
   that's it).
3. Hand over the MP4: send or attach the file in the chat if your client can; otherwise give its path, or the download
   link in local mode. Say its size, length and format.

Change nothing: no edits, commits, checkpoints or pushes.
