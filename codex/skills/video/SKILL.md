---
name: video
description: Create, edit, preview, render or review a Hyperframes video stored in a GitHub repository using the Scrubline studio and MCP tools.
---

# Create and edit video with Scrubline

Use this workflow in a Codex session that can run local commands and edit the target checkout. Use an absolute checkout path in MCP calls because the bundled server starts in the plugin directory. Follow the target repository's instructions.

## Create a video

1. Locate the target repository and its intended base. For a GitHub URL, clone it to a writable workspace using Git and the user's configured credentials. Inspect the working tree. If it has unrelated work, use a separate checkout or worktree.
2. Pick a dedicated project subfolder, such as `videos/launch`, and a fresh `scrubline/<project>` branch. Create the branch before adding source. Check existing local and remote branches before choosing a name. If the branch or project already exists, inspect it and resume the relevant work instead of overwriting it.
3. Storyboard it first, before any scene is animated: create the folder with a minimal root `index.html` (a `main` composition with dimensions and the planned duration, no scenes), call `scrubline_open`, then `scrubline_storyboard` with one still frame per beat (id, title, caption, duration, and a light `svg` sketch). Give the user the studio link and wait while they comment and approve in the Storyboard tab; revise with `scrubline_storyboard` (same frame ids, `replies`), and once it's approved call it with `approve: true`.
3b. Then scaffold the scenes (or `npx hyperframes init videos/launch --non-interactive --skip-skills` first, if you prefer its template), one scene per approved frame. Author the requested scenes and copy in approved assets. Scrubline needs a root `index.html` with a `main` composition, dimensions and duration, plus timed mounts for scene templates. Each scene registers a paused GSAP timeline at `window.__timelines[sceneId]`. Give editable elements stable IDs and keep dependencies deterministic.
4. Open the project with `scrubline_open`, passing the absolute checkout path, project subfolder, explicit branch, and `mode: "local"`. Provide the returned studio link when the user wants a preview.

## Edit or review a video

1. Call `scrubline_open` with the absolute checkout path and project folder when known. Use the returned project and branch for all edits. Keep the same branch while the session is open. Use local mode for uncommitted previews. Use `mode: "github"` when the user wants a hosted review and has authorized pushing the round.
2. Call `scrubline_project` for the source and scene map. Preserve existing IDs and overrides unless the requested edit requires changing them. Use `scrubline_set_override` for supported tweaks and edit the composition HTML or generator for structural changes.
3. For a review, read `scrubline_comments`. Check each note's time and format, use `scrubline_frame` if Playwright and Chromium are available, and reply with what changed after verifying the fix. Leave final resolution to the reviewer unless asked to resolve the note.

## Verify and hand off

- Run `npx hyperframes lint` from the project folder and inspect representative frames. Report any checks that could not run.
- Before calling `scrubline_checkpoint`, inspect staged and unstaged changes in the project's scope. Keep unrelated edits and generated exports out of the checkpoint. A root-level project scopes checkpoints to the whole checkout, so check the entire working tree in that case.
- For a hosted review of a new project, checkpoint the new source in local mode first, then open the same branch in GitHub mode so the hosted studio has a project to load. Use the existing hosted URL for a round that is already in GitHub mode. Push or open a pull request when requested.
- When the user wants an MP4, apply existing studio overrides with the Scrubline bake tool (or run the project's generator if it already applies them). Run `npx hyperframes render --output <absolute-output-path>` from the resulting project directory. Keep exports outside the Git working tree unless the user requests otherwise. Confirm the output exists before linking it.
