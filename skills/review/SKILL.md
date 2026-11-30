---
name: review
description: Work through the open review comments in a Scrubline session. Each comment is pinned to a timecode and a point in the frame; fix each one in the source on the session branch, check the frame, reply, and commit. Use when the user says they left comments or notes in Scrubline, or asks Claude to address the feedback.
---

# Work the Scrubline review comments

Needs a session: if `scrubline_status` says there isn't one, run the `open` skill first. Work on the session's own
review round. If `scrubline_status` lists other open rounds (`review_rounds.other_open`), mention them: the user's
comments may be on one of those; switch (`scrubline_open` with that `branch`) only if the user says so. Don't start a
new round unless asked (then name it `scrubline/<project>-<short purpose>`, as the `open` skill says).

1. `scrubline_comments`: read the open comments (timecode, scene, element under the cursor, the point, the text).
   Reading them marks them "Claude is on it" in the studio, so the reviewer sees you started.
2. For each comment:
   1. `scrubline_frame` at its time (and format) to see what it points at.
   2. `scrubline_project` maps the scene to its source file. Fix the source: the generator if the project has one,
      otherwise the scene HTML. Use `scrubline_set_override` only for small text, colour or timing tweaks.
   3. `scrubline_frame` again to check the fix (look before and after, don't assume).
   4. `scrubline_reply` saying what you changed, briefly, with `changes` (one short line per change, e.g.
      `"Timing feat-card-board −0.15 s"`, `"compositions/02-features.html"`). The comment becomes **Fixed · check it**:
      the reviewer checks it (before / after) and resolves it. When you need the user to decide something instead,
      ask in the reply and pass `status: "open"` (it shows as "Claude asked"). Only pass `resolve: true` when the user
      asked you to close a comment yourself.
3. Commit the round with `scrubline_checkpoint`, with a message listing the fixes. Comments and replies live in
   `.scrubline/comments.json`, so they're committed with the work.
4. Tell the user what you changed, that the studio has already reloaded, and which comments still need them.

In github mode (cloud sessions; `scrubline_status` says `mode`), the comments come from GitHub: each tool pulls the
branch first, `scrubline_reply` commits and pushes the reply on its own, and `scrubline_checkpoint` pushes, so the
hosted studio shows your fixes. Nothing you haven't checkpointed is visible to the user.

Studio edits the user made by hand (text, colours, retiming) are in `scrubline_overrides`. Leave them alone unless a
comment asks you to fold them into the source.
