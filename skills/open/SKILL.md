---
name: open
description: Start a Scrubline editing session on a Hyperframes video project. Picks the GitHub repository and project, puts the work on its own branch, and gives the user a link to the live timeline studio (a private localhost link when Claude Code runs on their computer, or a hosted link backed by the branch on GitHub, which opens in any browser, in cloud sessions). Use when the user wants to open, edit, review or scrub a video project in Scrubline, or asks for the timeline editor or the studio link.
argument-hint: "[repo path or owner/name] [project folder]"
---

# Start a Scrubline session

Scrubline is a timeline studio for Hyperframes (HTML + GSAP) videos. A session ties three things together:
the user's **GitHub repository**, a **branch** for this session's changes, and a **studio link**. You edit files on
the branch; the studio follows the changes and shows the branch's commits.

There are two modes (`scrubline_open` picks one; pass `mode` only if the user asks for the other):

- **local** (default when Claude Code runs on the user's computer): a private studio on this computer. The link only
  opens here, it's the key, and the studio reloads on every file change, committed or not.
- **github** (default in cloud sessions): the branch is pushed and the link opens the **hosted studio**, which reads
  the branch from GitHub, in any browser, with no checkout. The user's comments and edits are commits on the branch;
  the Scrubline tools pull them in. The studio shows your work once it's **committed and pushed**
  (`scrubline_checkpoint` pushes in this mode), not before.

## Steps

1. **Pick the repository.** Use what the user named ($ARGUMENTS), otherwise the repository of the current project
   directory. A GitHub `owner/name` or URL also works: Scrubline clones it to `~/.scrubline/repos/<owner>/<name>`, and
   then you edit the files there by absolute path.
2. **Make sure there's a project.** If `scrubline_open` says there's no Hyperframes project in the repo, offer to
   create one rather than stopping there. For a new video, storyboard it first (`/scrubline:storyboard`): a minimal
   `index.html`, then `scrubline_storyboard`, so the user approves still frames in the Storyboard tab within minutes,
   before any scene is animated.
3. **Start the session** with `scrubline_open` (`mcp__plugin_scrubline_scrubline__scrubline_open`), passing `repo`
   and, only if needed, `project`, `branch` and `mode`. If the repo has several projects and the user hasn't named one,
   it returns `needs_choice: "project"` with the `projects` list (nothing is opened yet): ask the user which one, with
   `AskUserQuestion` (the projects as its options) where you have it, otherwise in your reply. Don't pick one yourself;
   call it again with `project` set to their choice.
   - The session branch is always Scrubline's own: `scrubline/<project>` (or a `branch` you pass, which must start with
     `scrubline/`). Scrubline refuses `main`, the default branch and any other branch, and only commits the project's
     folder, so the rest of the repository (which may hold sensitive code) is never written to. Opening again resumes.
   - A `scrubline/*` branch is a **review round**. Keep resuming `scrubline/<project>`: never start a new or numbered
     round on your own. If the result lists `other_review_rounds`, tell the user reviewers may be commenting there, and
     resume one (`branch`) only if they ask.
   - Only when the user asks for a new round, name it as the dashboard does: `scrubline/<project>-<short purpose>`
     (e.g. `scrubline/launch-film-client-cut`), or `scrubline/<project>-<YYYY-MM-DD>` without a purpose. Never `-2`,
     `-3` or `-v2`.
4. **Give the user the link** from `studio_link`, exactly as returned, in its own line, with `tell_the_user`:
   - local: it's private, it only opens on this computer and the link is the key, so they shouldn't share it.
   - github: it opens anywhere for people who can read the repo. To comment, get live updates (and for a private
     repo) they press Sign in → Sign in with GitHub; the first time, GitHub asks which repositories the Scrubline app
     may use, and they include this one. Not signed in, a public repo updates when they return to the tab or press Refresh.
5. Say which branch the session is on and what it branched from, then ask what they'd like to change, or suggest
   they leave comments on the frame (C, then click) and run `/scrubline:review`. Whatever you change, do it in units
   (below), so they see it land piece by piece.

## While the session is open

- Make every change in the project's files on the session branch. Don't switch branches in this working tree:
  the studio follows the working tree, so switching would show the user a different cut.
- **Work in small units, and commit each one the moment it's done.** The user watches the studio while you work, and
  each unit lands in the picture on its own:
  1. Plan first with `scrubline_plan`: one unit per review comment, or one per scene when you build or restyle a
     whole video. Each unit owns a small set of files (usually one scene file, plus `overrides.json`).
  2. Units that own different files may run in parallel, on subagents if you have them, at most 4 at once. Units that
     share a file run one after another (`after` in the plan).
  3. Each unit: `scrubline_unit_start`, edit its files only, run `npx hyperframes lint`, check with `scrubline_frame`,
     then `scrubline_unit_done` (with a `reply` when it fixes a comment). That commits only the unit's files, and in
     github mode pushes at once. A unit that can't be done: `scrubline_unit_failed`; the others carry on.
  4. Never hold finished work for a final checkpoint. `scrubline_checkpoint` is for leftovers only.
- **Building a new video:** first make a quick skeleton as its own unit (every scene mounted in `index.html`, with
  placeholder titles and timings) and finish it, so the timeline shows the whole structure at once. Then fill it scene
  by scene, one unit (and one commit) each, in parallel where the scenes are separate files.
- Unit commits show up in the studio's **Versions** tab and **Details** drawer as they land. In local mode nothing is
  pushed unless the user asks (`scrubline_checkpoint` with `push: true`, or when they want to review on GitHub or open
  a pull request); in github mode every unit is pushed, because that's how the user sees it.
- Keep element ids stable. Layers, overrides, comments and retiming are keyed by them.
- Keep the project deterministic: no `Math.random`, `Date.now` or network at render time. Run
  `npx hyperframes lint` in the project after each unit when it's available.
- three.js (or any WebGL) objects you animate on a scene's GSAP timeline: list them right after registering the
  timeline, with stable ids (like element ids), so the studio shows each as a layer whose position, rotation, scale and
  camera field of view can be keyframed and offset (overrides keyed `<scene>:@<id>`; rotations in radians):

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
- If the user loses the link, `scrubline_status` returns it, with the project's other open review rounds.
  `scrubline_close` stops the studio; the branch stays.
- Everything stays on the `scrubline/*` branch: Scrubline never merges a round into the main branch or opens a pull
  request for it. Don't merge, close or delete review rounds yourself.
- When a round is approved (or the user wants the video file), offer an export: `scrubline_export` in local mode (one
  committed version, one format or `format: "all"`, studio edits baked in, H.264 + AAC). In github mode it renders in
  this session too: then hand the person the MP4 in the chat (send the file if your client can). The studio's **Export
  MP4** panel gives people a prompt for exactly this. Its other route renders on the repository's GitHub Actions (a
  one-time **Set up exports** commits the workflow, which the person confirms; you never set it up or dispatch it yourself).
