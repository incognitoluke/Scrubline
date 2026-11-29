---
name: open
description: Start a Scrubline editing session on a Hyperframes video project. Picks the GitHub repository and project, puts the work on its own branch, and gives the user a private localhost link to the live timeline studio. Use when the user wants to open, edit, review or scrub a video project in Scrubline, or asks for the timeline editor or the studio link.
argument-hint: "[repo path or owner/name] [project folder]"
---

# Start a Scrubline session

Scrubline is a timeline studio for Hyperframes (HTML + GSAP) videos. A session ties three things together:
the user's **GitHub repository**, a **branch** for this session's changes, and a **private studio link** that only
opens on the user's own computer. You edit files on the branch; the studio reloads on every change and shows the
branch's commits and uncommitted files live.

## Steps

1. **Pick the repository.** Use what the user named ($ARGUMENTS), otherwise the repository of the current project
   directory. A GitHub `owner/name` or URL also works: Scrubline clones it to `~/.scrubline/repos/<owner>/<name>`, and
   then you edit the files there by absolute path.
2. **Start the session** with `scrubline_open` (`mcp__plugin_scrubline_scrubline__scrubline_open`), passing `repo`
   and, only if needed, `project` and `branch`. If it says the repo has several projects, ask the user which one
   (list the choices it gives you) and call it again.
   - The default branch is `scrubline/<project>`. Opening it again later resumes the same branch.
   - If the user wants a fresh branch for a new round of work, pass `branch` (e.g. `scrubline/<project>-v2`).
3. **Give the user the link** from `studio_link`, exactly as returned, in its own line. Say it's private: it only
   opens on this computer and the link is the key, so they shouldn't share it. It also opened in their browser if
   `opened_in_browser` is true.
4. Say which branch the session is on and what it branched from, then ask what they'd like to change, or suggest
   they leave comments on the frame (C, then click) and run `/scrubline:review`.

## While the session is open

- Make every change in the project's files on the session branch. Don't switch branches in this working tree:
  the studio follows the working tree, so switching would show the user a different cut.
- After each round of changes, commit with `scrubline_checkpoint` and a message that says what changed. The
  commit shows up in the studio's **Branch** tab. Push (`push: true`) only when the user asks, or when they want to
  review on GitHub or open a pull request.
- Keep element ids stable. Layers, overrides, comments and retiming are keyed by them.
- Keep the project deterministic: no `Math.random`, `Date.now` or network at render time. Run
  `npx hyperframes lint` in the project after edits when it's available.
- If the user loses the link, `scrubline_status` returns it. `scrubline_close` stops the studio; the branch stays.

The studio only runs on the machine where Claude Code runs. In a cloud session, tell the user the link won't
open on their computer, and suggest they run Claude Code locally for live editing.
