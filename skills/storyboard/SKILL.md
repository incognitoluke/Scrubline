---
name: storyboard
description: Storyboard a new Hyperframes video in Scrubline before building it. Claude writes a fast, still, thumbnail-by-thumbnail storyboard (one frame per beat, each with a still image and a short caption) that the user sees in the studio's Storyboard tab within a couple of minutes, comments on, and approves; only then is the animated video built in the Studio. Use when the user asks for a new video from scratch, a video from a brief or prompt, or a storyboard.
argument-hint: "[what the video is about]"
---

# Storyboard a new video

A storyboard is the fast first pass of a new video: still frames, no animation, no rendering. The user should see it
within a couple of minutes of asking, so nobody spends time animating a plan they'd change. It lives in the studio's
**Storyboard** tab (a toggle next to **Studio**); once it's approved, the video is built in the Studio as usual.

## Steps

1. **A project to open.** If there's no Hyperframes project yet, make its folder with a minimal `index.html` and no
   scenes (fill in the size and the storyboard's total length):

   ```html
   <!doctype html>
   <html><head><meta charset="utf-8"><title>Working title</title></head>
   <body><div id="main" data-composition-id="main" data-width="1920" data-height="1080" data-duration="30"></div></body></html>
   ```

   Then `scrubline_open` and give the user the `studio_link`, exactly, on its own line.
2. **Write the storyboard in one call**: `scrubline_storyboard` with `title` and `frames`, one per beat or scene, in
   order. Each frame has a stable `id` (it becomes the scene id later), a `title` of a few words, a `caption` of one or
   two sentences (what we see, and the line we hear or read), a `duration` in seconds, and a still image:
   - `svg`: a light sketch you write directly, in the project's size (1920×1080 unless it's vertical): flat shapes,
     the real headline copy, the palette. No scripts, no network, no animation. Don't render anything, don't run
     Playwright, don't polish: speed is the point.
   - or `image`: a picture already in the project (e.g. `assets/hero.jpg`).
   Then tell the user it's in the Storyboard tab, and **stop**: don't build anything until it's approved.
3. **Revise.** When the user says they've commented, `scrubline_storyboard` (no `frames`) returns their `feedback`
   (per frame, or on the whole board). Send the whole updated `frames` list again (keep the ids of frames that stay)
   with `replies`, one per comment, saying what changed. Each call is a new version the studio shows at once.
4. **Approved.** The user presses **Approve storyboard** in the studio (then `scrubline_storyboard` says
   `approved: true`), or says so in the chat. Call `scrubline_storyboard` with `approve: true`, tell them to switch to
   the **Studio** tab, and build the video the Scrubline way (`scrubline_plan`): a skeleton unit first (`index.html`
   with one scene mounted per approved frame, using its id, length and title), then one unit per scene, in parallel
   where they own different files, each committed the moment it's done.

Storyboard comments never appear in `scrubline_comments`; they're read with `scrubline_storyboard`.
