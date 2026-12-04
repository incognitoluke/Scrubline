# Writes the storyboard for "Private by design": one still frame per scene, each with a review caption.
import os, sys, json
P = sys.argv[1]
SCENES = [  # id, file, start, duration, title, on-screen line, motion note
    ("opener", "01-opener.html", 0, 3, "Opener", "Your film stays yours.",
     "Type slams in word by word on the beat; a gold playhead wipes across the ruler and leaves the title behind."),
    ("copies", "02-no-copies.html", 3, 4, "No copies", "No copies. The film never leaves GitHub.",
     "The studio reads the film from the repo (top arc). A pinned comment is fixed, then travels back as a new commit (bottom arc) and lands at the top of the history."),
    ("signin", "03-sign-in.html", 7, 4, "Your sign-in stays put", "Your sign-in goes only to GitHub.",
     "The key chip glows and sends one beam, only to GitHub. The film's own code tries to reach it and stops at the dashed wall."),
    ("repos", "04-repos.html", 11, 3.5, "You pick the repositories", "You pick the repositories. Change it any time.",
     "The cursor ticks two repositories; the others stay unticked. The selection count updates."),
    ("browser", "05-any-browser.html", 14.5, 3.5, "Any browser", "Any browser. Nothing to install.",
     "Laptop slides in from the left with the studio; the phone rises on the right, plays the film and a note pops up."),
    ("outro", "06-outro.html", 18, 3, "Outro", "Scrubline — review video where it lives.",
     "Logo builds; wordmark and the scrubline.video pill settle in. Hold to the end."),
]
TOTAL = 21

CSS = """/* Storyboard look: the landing page's paper, ink, ochre and burgundy. */
@font-face { font-family: 'IBM Plex Sans'; src: url('../fonts/ibm-plex-sans-latin-400-normal.woff2') format('woff2'); font-weight: 400; font-display: block; }
@font-face { font-family: 'IBM Plex Sans'; src: url('../fonts/ibm-plex-sans-latin-500-normal.woff2') format('woff2'); font-weight: 500; font-display: block; }
@font-face { font-family: 'IBM Plex Sans'; src: url('../fonts/ibm-plex-sans-latin-600-normal.woff2') format('woff2'); font-weight: 600; font-display: block; }
@font-face { font-family: 'IBM Plex Sans'; src: url('../fonts/ibm-plex-sans-latin-700-normal.woff2') format('woff2'); font-weight: 700; font-display: block; }
@font-face { font-family: 'IBM Plex Mono'; src: url('../fonts/ibm-plex-mono-latin-400-normal.woff2') format('woff2'); font-weight: 400; font-display: block; }
@font-face { font-family: 'IBM Plex Mono'; src: url('../fonts/ibm-plex-mono-latin-500-normal.woff2') format('woff2'); font-weight: 500; font-display: block; }
@font-face { font-family: 'Instrument Serif'; src: url('../fonts/instrument-serif-latin-400-normal.woff2') format('woff2'); font-weight: 400; font-display: block; }
@font-face { font-family: 'Instrument Serif'; src: url('../fonts/instrument-serif-latin-400-italic.woff2') format('woff2'); font-weight: 400; font-style: italic; font-display: block; }
:root {
  --paper: #F4EDE0; --paper-2: #EBE1D0; --ink: #141110; --ink-2: #3A332E; --muted: #7A6F64;
  --gold: #B08A12; --ochre: #D8AE2C; --burgundy: #7A2232; --rose: #E49AA4; --pine: #3F7F52;
  --night: #0E1312; --panel: #141A19; --line: #26302E;
  --font-display: "Instrument Serif", Georgia, serif;
  --font-ui: "IBM Plex Sans", system-ui, sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, monospace;
}
.scene { position: absolute; inset: 0; overflow: hidden; background: var(--paper); color: var(--ink); font-family: var(--font-ui); }
.kick { position: absolute; left: 120px; top: 96px; font: 500 22px/1 var(--font-mono); letter-spacing: .2em; text-transform: uppercase; color: var(--burgundy); }
.head { position: absolute; left: 120px; top: 136px; font: 700 76px/1 var(--font-ui); letter-spacing: -.01em; text-transform: uppercase; }
.head em { font-style: normal; color: var(--burgundy); }
.lbl { font: 500 18px/1.2 var(--font-mono); letter-spacing: .12em; text-transform: uppercase; color: var(--muted); }
/* the review caption: not part of the film */
.board { position: absolute; left: 0; right: 0; bottom: 0; height: 150px; background: var(--ink); color: var(--paper); display: grid;
         grid-template-columns: 300px 1fr; align-items: center; padding: 0 120px; gap: 40px; }
.board .no { font: 500 18px/1.5 var(--font-mono); letter-spacing: .14em; text-transform: uppercase; color: var(--ochre); }
.board .no b { display: block; font: 700 30px/1.1 var(--font-ui); letter-spacing: 0; text-transform: none; color: var(--paper); }
.board .on { font: 600 26px/1.3 var(--font-ui); }
.board .on i { font: 500 16px var(--font-mono); letter-spacing: .14em; text-transform: uppercase; color: var(--ochre); font-style: normal; margin-right: 14px; }
.board .mo { margin-top: 8px; font: 400 20px/1.4 var(--font-ui); color: #C9C0B4; }
.board .mo i { font: 500 16px var(--font-mono); letter-spacing: .14em; text-transform: uppercase; color: var(--ochre); font-style: normal; margin-right: 14px; }
.tag { position: absolute; right: 120px; top: 96px; font: 500 16px/1 var(--font-mono); letter-spacing: .2em; color: var(--muted); }
/* a small dark studio window */
.studio { position: absolute; background: var(--night); border-radius: 14px; overflow: hidden; box-shadow: 0 30px 70px rgba(20,17,16,.28); }
.studio .bar { height: 34px; background: #161C1B; display: flex; align-items: center; gap: 8px; padding: 0 14px; }
.studio .bar i { width: 11px; height: 11px; border-radius: 50%; background: #3A4442; }
.studio .bar span { margin-left: 12px; font: 400 14px var(--font-mono); color: #8A9694; }
.studio .left { position: absolute; left: 0; top: 34px; bottom: 0; width: 17%; border-right: 1px solid var(--line); background: var(--panel); }
.studio .right { position: absolute; right: 0; top: 34px; bottom: 0; width: 22%; border-left: 1px solid var(--line); background: var(--panel); }
.studio .tl { position: absolute; left: 0; right: 22%; bottom: 0; height: 28%; border-top: 1px solid var(--line); background: var(--panel);
              background-image: repeating-linear-gradient(transparent 0 16px, rgba(255,255,255,.05) 16px 18px); }
.studio .film { position: absolute; left: 21%; right: 26%; top: 15%; bottom: 33%; border-radius: 4px; overflow: hidden;
                background: radial-gradient(circle at 50% 45%, #4C2C8C, #1A0F33 70%); }
.film-word { position: absolute; left: 0; right: 0; top: 50%; translate: 0 -50%; text-align: center; font: 700 48px/1 var(--font-ui); letter-spacing: .04em;
             background: linear-gradient(90deg, #5CE1E6, #8B5CF6, #FF4D9D); -webkit-background-clip: text; background-clip: text; color: transparent; }
.pin { position: absolute; width: 34px; height: 34px; border-radius: 50%; background: var(--ochre); color: var(--ink); display: grid; place-items: center;
       font: 600 16px var(--font-mono); box-shadow: 0 0 0 3px var(--night); }
.cursor { position: absolute; width: 34px; height: 34px; }
"""

def board(i, sid, start, dur, title, on, mo):
    return (f'<div class="board" id="{sid}-board"><div class="no">Scene {i:02d} · {start:g}–{start + dur:g} s<b>{title}</b></div>'
            f'<div><div class="on"><i>On screen</i>{on}</div><div class="mo"><i>Motion</i>{mo}</div></div></div>')

CURSOR = '<svg class="cursor" viewBox="0 0 40 40"><path d="M6 4 L6 32 L14 25 L19 36 L24 34 L19 23 L30 23 Z" fill="#141110" stroke="#F4EDE0" stroke-width="2"/></svg>'

def studio(sid, x, y, w, h, extra="", url="scrubline.video"):
    return (f'<div class="studio" id="{sid}" style="left:{x}px;top:{y}px;width:{w}px;height:{h}px"><div class="bar"><i></i><i></i><i></i><span>{url}</span></div>'
            f'<div class="left"></div><div class="right"></div><div class="tl"></div><div class="film"><div class="film-word">LUMEN</div></div>{extra}</div>')

BODY = {
"opener": """
    <div class="tag">PRIVATE BY DESIGN</div>
    <div id="op-ruler" style="position:absolute;left:120px;right:120px;top:250px;height:40px;border-bottom:2px solid var(--ink);
         background:repeating-linear-gradient(90deg,var(--ink) 0 2px,transparent 2px 84px) bottom/100% 16px no-repeat;"></div>
    <div id="op-head" style="position:absolute;left:120px;top:330px;font:700 200px/.9 var(--font-ui);letter-spacing:-.02em;text-transform:uppercase">Your film<br/>stays <span style="color:var(--burgundy)">yours.</span></div>
    <div id="op-ph" style="position:absolute;left:1500px;top:226px;width:4px;height:560px;background:var(--gold)">
      <div style="position:absolute;left:-20px;top:-6px;width:44px;height:30px;background:var(--gold);border-radius:0 0 6px 6px"></div></div>
""",
"copies": """
    <div class="kick">No copies</div>
    <div class="head">The film never <em>leaves GitHub.</em></div>
    <div id="cp-repo" style="position:absolute;left:120px;top:330px;width:640px;height:480px;background:#FFFDF8;border:2px solid var(--ink);border-radius:14px;padding:30px 34px">
      <div class="lbl">GitHub · you/lumen</div>
      <div style="margin-top:14px;display:inline-block;padding:6px 14px;border:1.5px solid var(--ink);border-radius:999px;font:500 18px var(--font-mono)">⎇ scrubline/lumen-launch</div>
      <div style="margin-top:26px;font:500 18px/1.2 var(--font-mono);color:var(--muted);letter-spacing:.1em">HISTORY</div>
      <div id="cp-new" style="margin-top:12px;padding:14px 16px;border-radius:10px;background:#F7E7DA;border:2px solid var(--burgundy);font:500 21px/1.35 var(--font-ui)">
        <span style="color:var(--burgundy)">● new</span> Orbit headline — fixes comment #1</div>
      <div style="padding:14px 16px;font:400 21px/1.35 var(--font-ui);border-bottom:1px solid var(--paper-2)">Comment on Orbit · 0:04.70</div>
      <div style="padding:14px 16px;font:400 21px/1.35 var(--font-ui);border-bottom:1px solid var(--paper-2)">First cut: four scenes</div>
      <div style="padding:14px 16px;font:400 21px/1.35 var(--font-ui);color:var(--muted)">Lumen: brand, fonts and music</div>
    </div>
    STUDIO
    <svg style="position:absolute;left:760px;top:300px;width:340px;height:560px" viewBox="0 0 340 560">
      <defs><marker id="cp-ah" markerWidth="12" markerHeight="12" refX="6" refY="6" orient="auto"><path d="M0 0 L12 6 L0 12 Z" fill="#141110"/></marker>
            <marker id="cp-ah2" markerWidth="12" markerHeight="12" refX="6" refY="6" orient="auto"><path d="M0 0 L12 6 L0 12 Z" fill="#7A2232"/></marker></defs>
      <path d="M20 120 C 120 30, 220 30, 320 120" fill="none" stroke="#141110" stroke-width="4" marker-end="url(#cp-ah)"/>
      <path d="M320 420 C 220 520, 120 520, 30 430" fill="none" stroke="#7A2232" stroke-width="4" stroke-dasharray="14 10" marker-end="url(#cp-ah2)"/>
    </svg>
    <div class="lbl" style="position:absolute;left:820px;top:280px;width:240px;text-align:center;color:var(--ink)">reads the film</div>
    <div class="lbl" style="position:absolute;left:790px;top:850px;width:300px;text-align:center;color:var(--burgundy)">writes back a new version</div>
""",
"signin": """
    <div class="kick">Your sign-in stays put</div>
    <div class="head">It goes <em>only to GitHub.</em></div>
    <div id="si-browser" style="position:absolute;left:120px;top:330px;width:760px;height:300px;background:#FFFDF8;border:2px solid var(--ink);border-radius:14px;padding:28px 34px">
      <div class="lbl">Your browser · scrubline.video</div>
      <div id="si-key" style="position:absolute;left:34px;top:110px;display:flex;align-items:center;gap:18px;padding:22px 30px;border-radius:14px;background:var(--ink);color:var(--paper);
           box-shadow:0 0 0 6px rgba(216,174,44,.35)">
        <svg width="46" height="46" viewBox="0 0 46 46"><circle cx="15" cy="23" r="10" fill="none" stroke="#D8AE2C" stroke-width="5"/><path d="M25 23 H42 M35 23 V31 M41 23 V29" stroke="#D8AE2C" stroke-width="5"/></svg>
        <span style="font:600 30px var(--font-ui)">GitHub sign-in</span></div>
    </div>
    <div id="si-gh" style="position:absolute;left:1260px;top:390px;width:540px;height:180px;background:var(--ink);color:var(--paper);border-radius:14px;display:grid;place-items:center">
      <div style="font:500 30px var(--font-mono)">api.github.com</div></div>
    <svg style="position:absolute;left:880px;top:420px;width:380px;height:120px" viewBox="0 0 380 120">
      <defs><marker id="si-ah" markerWidth="12" markerHeight="12" refX="6" refY="6" orient="auto"><path d="M0 0 L12 6 L0 12 Z" fill="#B08A12"/></marker></defs>
      <path d="M10 60 H360" stroke="#B08A12" stroke-width="6" marker-end="url(#si-ah)"/></svg>
    <div style="position:absolute;left:120px;top:668px;width:1680px;border-top:4px dashed var(--burgundy)"></div>
    <div class="lbl" style="position:absolute;left:1380px;top:640px;background:var(--paper);padding:0 14px;color:var(--burgundy)">separate origin</div>
    <div id="si-film" style="position:absolute;left:120px;top:710px;width:760px;height:180px;border:2px dashed var(--muted);border-radius:14px;padding:26px 34px;background:var(--paper-2)">
      <div class="lbl">The film's own code · sandboxed</div>
      <div style="margin-top:18px;font:500 26px/1.3 var(--font-mono);color:var(--ink-2)">&lt;script&gt; gsap.timeline() … &lt;/script&gt;</div></div>
    <svg style="position:absolute;left:880px;top:640px;width:260px;height:180px" viewBox="0 0 260 180">
      <path d="M20 150 C 120 150, 170 100, 200 40" fill="none" stroke="#7A6F64" stroke-width="4" stroke-dasharray="10 9"/>
      <path d="M180 10 L230 60 M230 10 L180 60" stroke="#7A2232" stroke-width="8" stroke-linecap="round"/></svg>
""",
"repos": """
    <div class="kick">You pick the repositories</div>
    <div class="head">Change it <em>any time.</em></div>
    <div id="rp-dialog" style="position:absolute;left:460px;top:300px;width:1000px;height:600px;background:#FFFDF8;border:2px solid var(--ink);border-radius:16px;padding:40px 50px;box-shadow:0 30px 80px rgba(20,17,16,.18)">
      <div class="lbl">GitHub · Install Scrubline</div>
      <div style="margin-top:16px;font:600 36px var(--font-ui)">Repository access</div>
      <div style="margin-top:24px;display:flex;gap:18px;align-items:center;font:400 26px var(--font-ui);color:var(--muted)"><span style="width:26px;height:26px;border-radius:50%;border:2px solid var(--muted)"></span>All repositories</div>
      <div style="margin-top:16px;display:flex;gap:18px;align-items:center;font:600 26px var(--font-ui)"><span style="width:26px;height:26px;border-radius:50%;border:8px solid var(--burgundy)"></span>Only select repositories</div>
      <div style="margin:22px 0 0 44px;border:1.5px solid var(--paper-2);border-radius:12px">
        ROWS
      </div>
      <div style="position:absolute;right:50px;bottom:34px;font:500 20px var(--font-mono);color:var(--burgundy)">2 selected</div>
    </div>
    <div style="position:absolute;left:640px;top:600px">CURSOR</div>
""",
"browser": """
    <div class="kick">Any browser</div>
    <div class="head">Nothing <em>to install.</em></div>
    <div id="br-laptop" style="position:absolute;left:160px;top:250px;width:980px">
      STUDIO
      <div style="position:absolute;left:-60px;top:560px;width:1100px;height:34px;background:#2A2522;border-radius:0 0 26px 26px"></div>
    </div>
    <div id="br-phone" style="position:absolute;left:1380px;top:225px;width:340px;height:670px;border-radius:52px;background:var(--ink);padding:18px">
      <div style="position:absolute;inset:18px;border-radius:38px;overflow:hidden;background:var(--night)">
        <div style="position:absolute;left:0;right:0;top:120px;height:190px;background:radial-gradient(circle at 50% 45%, #4C2C8C, #1A0F33 70%)">
          <div class="film-word" style="font-size:44px">LUMEN</div></div>
        <div class="pin" style="left:220px;top:150px">1</div>
        <div id="br-note" style="position:absolute;left:22px;right:22px;top:360px;padding:20px;border-radius:18px;background:#1B2321;color:#ECEFEE;font:400 22px/1.35 var(--font-ui)">
          <div style="font:500 15px var(--font-mono);color:#D8AE2C;margin-bottom:8px">0:04.70 · ORBIT</div>Make this pop. Shape the light!</div>
        <div style="position:absolute;left:22px;right:22px;bottom:30px;height:58px;border-radius:16px;background:#9E3343;color:#fff;display:grid;place-items:center;font:600 20px var(--font-ui)">Post note</div>
      </div></div>
""",
"outro": """
    <img id="ou-logo" src="assets/brand/logo.svg" alt="" style="position:absolute;left:880px;top:190px;width:160px;height:160px" />
    <div id="ou-word" style="position:absolute;left:0;right:0;top:380px;text-align:center;font:400 190px/1 var(--font-display)">Scrubline</div>
    <div id="ou-line" style="position:absolute;left:0;right:0;top:600px;text-align:center;font:400 52px var(--font-display)">Review video <em style="color:var(--burgundy)">where it lives.</em></div>
    <div id="ou-pill" style="position:absolute;left:50%;translate:-50% 0;top:720px;padding:16px 34px;border-radius:999px;background:var(--burgundy);color:#fff;font:500 28px var(--font-mono)">scrubline.video</div>
""",
}
rows = [("you/lumen", True), ("you/launch-film", True), ("you/payments-api", False), ("you/website", False)]
BODY["repos"] = BODY["repos"].replace("ROWS", "".join(
    f'<div style="display:flex;gap:18px;align-items:center;padding:14px 20px;font:500 24px var(--font-mono);border-bottom:1px solid var(--paper-2);color:{"var(--ink)" if on else "var(--muted)"}">'
    f'<span style="width:28px;height:28px;border-radius:6px;display:grid;place-items:center;{"background:var(--burgundy);color:#fff" if on else "border:2px solid var(--muted)"};font:700 20px var(--font-ui)">{"✓" if on else ""}</span>{name}</div>'
    for name, on in rows)).replace("CURSOR", CURSOR)
BODY["copies"] = BODY["copies"].replace("STUDIO", studio("cp-studio", 1100, 330, 700, 480, '<div class="pin" style="left:420px;top:120px">1</div>'))
BODY["browser"] = BODY["browser"].replace("STUDIO", studio("br-studio", 0, 0, 980, 560))

def scene_html(i, sid, start, dur, title, on, mo):
    return f'''<template>
  <style>#root {{ position: absolute; inset: 0; }}</style>
  <div id="root" data-composition-id="{sid}" data-width="1920" data-height="1080" class="scene">
{BODY[sid].rstrip()}
    {board(i, sid, start, dur, title, on, mo)}
  </div>
  <script>
    (() => {{
      // Storyboard still: no motion yet. The motion note in the caption is what this scene will do once it's built.
      const tl = gsap.timeline({{ paused: true }});
      tl.set({{}}, {{}}, {dur});
      window.__timelines = window.__timelines || {{}};
      window.__timelines["{sid}"] = tl;
    }})();
  </script>
</template>
'''

os.makedirs(f"{P}/compositions", exist_ok=True)
open(f"{P}/assets/brand/board.css", "w").write(CSS)
mounts = "\n".join(f'      <div id="m-{sid}" data-composition-id="{sid}" data-composition-src="compositions/{fn}" data-start="{st:g}" data-duration="{d:g}" data-track-index="1" data-width="1920" data-height="1080"></div>'
                   for sid, fn, st, d, *_ in SCENES)
open(f"{P}/index.html", "w").write(f'''<!doctype html>
<!-- "Private by design": a 21-second film on how Scrubline keeps your work private, from the landing page's four promises.
     STORYBOARD: one still frame per scene, each with a review caption at the bottom. No motion or music yet. -->
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <script src="assets/vendor/gsap.min.js"></script>
    <link rel="stylesheet" href="assets/brand/board.css" />
    <style>
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{ width: 1920px; height: 1080px; overflow: hidden; background: #F4EDE0; }}
      #root {{ position: relative; width: 1920px; height: 1080px; overflow: hidden; }}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="{TOTAL}" data-width="1920" data-height="1080">
{mounts}
    </div>
    <script>
      window.__timelines = window.__timelines || {{}};
      window.__timelines["main"] = gsap.timeline({{ paused: true }});
    </script>
  </body>
</html>
''')
for i, (sid, fn, st, d, title, on, mo) in enumerate(SCENES, 1):
    open(f"{P}/compositions/{fn}", "w").write(scene_html(i, sid, st, d, title, on, mo))
json.dump({"id": "private-by-design", "name": "Private by design (storyboard)", "createdAt": "2026-12-04T00:00:00.000Z"}, open(f"{P}/meta.json", "w"), indent=2)
open(f"{P}/overrides.json", "w").write("{}\n")
open(f"{P}/.scrubline/comments.json", "w").write("[]\n")
print("ok")
