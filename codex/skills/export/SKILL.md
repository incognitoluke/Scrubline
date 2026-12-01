---
name: export
description: Export one version of a Scrubline video to an MP4. Use when the user pastes "/scrubline:export owner/repo@<commit> <project> <format> [round]" from the Scrubline studio's Export panel, or asks for the MP4 of a Scrubline version.
---

# Export a Scrubline version to an MP4

Arguments, in order: `<owner/repo>@<commit>`, the project folder (`.` for the repo root), the format (`landscape`,
`vertical`, … or `all`; default: the first), and optionally the review round (`scrubline/…`) the version is on.

1. Use a checkout of the repository (clone it with the user's Git credentials if needed). Call `scrubline_open` with
   the checkout's absolute path, `project`, `mode: "local"`, and `branch` = the review round when one is given.
2. Call `scrubline_export` with `sha` (the commit) and `format`. It fetches the commit if needed, lints, bakes the
   studio edits in and renders H.264 + AAC.
3. Tell the user where the MP4 is (it's kept outside the repository) and its size, length and format.

Change nothing in the repository: no edits, commits or pushes.
