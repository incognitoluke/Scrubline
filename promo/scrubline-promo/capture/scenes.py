# Writes compositions/03-studio.html … 06-refine.html: the real studio, recorded by record.mjs, in a 3D browser.
# A camera zooms to the feature each shot is about, and that panel (the same recording, cropped) lifts out of the
# page toward the camera. Coordinates are the studio's CSS pixels (1600×900 viewport). Run: python3 capture/scenes.py
import json, os
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "compositions")
BX, BY, BAR = 160, 68, 44          # browser window position in the 1920×1080 scene, and its tab bar height
STAGE = 920                        # the browser stays above this line; captions live below it
XF = 0.4                           # crossfade between clips inside one scene
URL = "scrubline.video/?repo=you/lumen&amp;branch=scrubline/lumen-launch"

# panel rectangles in the studio (x, y, w, h)
P = {
    "strip": (286, 88, 942, 46), "canvas": (410, 155, 692, 390), "stage": (284, 140, 944, 420),
    "left": (0, 46, 272, 520), "right": (1242, 46, 358, 560), "composer": (846, 225, 286, 205),
    "card": (1244, 185, 356, 125), "dialog": (538, 322, 520, 256), "toasts": (818, 400, 404, 150),
    "effects": (962, 138, 638, 462), "text": (962, 190, 638, 115), "canvas2": (295, 170, 642, 360), "timeline": (0, 610, 1240, 290),
}

CSS = """
    #root { position: absolute; inset: 0; }
    .rig { position: absolute; left: 0; top: 0; width: 1920px; height: %dpx; overflow: hidden; perspective: 2400px; perspective-origin: 960px %dpx;
           -webkit-mask-image: linear-gradient(#000 calc(100%% - 70px), transparent); mask-image: linear-gradient(#000 calc(100%% - 70px), transparent); }
    .cam { position: absolute; inset: 0; transform-origin: 0 0; transform-style: preserve-3d; }
    .tilt { position: absolute; inset: 0; transform-origin: 960px 540px; transform-style: preserve-3d; }
    .bw { position: absolute; left: %dpx; top: %dpx; width: 1600px; height: %dpx; border-radius: 16px; overflow: hidden; background: #0B0F0E;
          border: 1px solid #2B3533; box-shadow: 0 60px 160px rgba(0,0,0,.7), 0 0 0 1px rgba(255,255,255,.04) inset, 0 0 120px rgba(158,51,67,.25); }
    .bw .bar { height: %dpx; display: flex; align-items: center; gap: 9px; padding: 0 16px; background: #161C1B; border-bottom: 1px solid #262F2D; }
    .bw .bar .url { margin-left: 18px; flex: 1; height: 28px; border-radius: 8px; background: #0B0F0E; display: flex; align-items: center; padding: 0 14px;
                    font: 400 15px var(--font-mono); color: #8A9694; }
    .bw .bar .url b { color: #78C48C; font-weight: 400; margin-right: 8px; }
    .shot { position: absolute; left: 0; top: %dpx; width: 1600px; height: 900px; object-fit: cover; }
    .pop { position: absolute; overflow: hidden; border-radius: 12px; opacity: 0;
           box-shadow: 0 30px 80px rgba(0,0,0,.75), 0 0 0 2px rgba(228,154,164,.75), 0 0 60px rgba(228,154,164,.35); }
    .pop video { position: absolute; width: 1600px; height: 900px; object-fit: cover; }
    .shade { position: absolute; left: %dpx; top: %dpx; width: 1600px; height: %dpx; border-radius: 16px; background: #000; opacity: 0; pointer-events: none; }
    .floor { position: absolute; left: -400px; right: -400px; top: 760px; height: 900px; transform: rotateX(78deg); transform-origin: 50%% 0;
             background-image: linear-gradient(rgba(228,154,164,.22) 2px, transparent 2px), linear-gradient(90deg, rgba(228,154,164,.22) 2px, transparent 2px);
             background-size: 120px 120px; opacity: .35; }
""" % (STAGE, STAGE // 2, BX, BY, 900 + BAR, BAR, BAR, BX, BY, 900 + BAR)


def scene(cid, segs, pops, shots, dur, enter="dive", tail=None):
    """segs: [(clip, start, duration)]; pops: [(key, seg index, t_in, t_out, z)]; shots: [(t, d, px, py, zoom, rx, ry, ease)]."""
    p = cid[:3]
    vids, popd = [], []
    for i, (clip, st, d) in enumerate(segs):
        # every clip but the last carries XF s more, so the next one can crossfade in over it
        dd = round(d + XF, 3) if i < len(segs) - 1 else d
        vids.append(f'<video id="{p}-v{i}" class="shot" muted playsinline src="assets/video/studio-{clip}.mp4" data-start="{st}" data-duration="{dd}" data-track-index="{i + 1}"></video>')
    for j, (key, si, a, b, z) in enumerate(pops):
        x, y, w, h = P[key]
        clip, st, d = segs[si]
        popd.append(f'<div class="pop" id="{p}-p{j}" style="left:{BX + x}px;top:{BY + BAR + y}px;width:{w}px;height:{h}px">'
                    f'<video id="{p}-pv{j}" muted playsinline src="assets/video/studio-{clip}.mp4" data-start="{st}" data-duration="{d}" data-track-index="{10 + j}" style="left:{-x}px;top:{-y}px"></video></div>')
    js = [f"const S = {json.dumps(shots)};", f"const POPS = {json.dumps([[f'#{p}-p{j}', a, b, z] for j, (k, si, a, b, z) in enumerate(pops)])};",
          f"const F = (px, py) => [{BX} + px, {BY + BAR} + py];",
          "const cam = (px, py, z) => { const [fx, fy] = F(px, py); return { x: 960 - fx * z, y: " + str(STAGE // 2) + " - fy * z, scale: z }; };"]
    js.append(f'tl.fromTo("#{p}-glow", {{ opacity: 0.5, scale: 0.9 }}, {{ opacity: 1, scale: 1.3, duration: {dur}, ease: "sine.inOut" }}, 0);')
    js.append(f'tl.fromTo("#{p}-floor", {{ backgroundPositionY: "0px" }}, {{ backgroundPositionY: "240px", duration: {dur}, ease: "none" }}, 0);')
    t0, d0, px, py, z, rx, ry, e = shots[0]
    # a clean cut in: the camera starts on the wide shot; only the tilt settles, there is no zoom
    js.append(f'tl.fromTo("#{p}-cam", {{ ...cam({px}, {py}, {z}) }}, {{ ...cam({px}, {py}, {z}), duration: 0.01, ease: "none" }}, 0);')
    js.append(f'tl.fromTo("#{p}-tilt", {{ rotationX: {rx}, rotationY: {ry + 6} }}, {{ rotationX: {rx}, rotationY: {ry}, duration: {min(0.6, shots[1][0]) if len(shots) > 1 else 0.6}, ease: "power2.out" }}, 0);')
    # a soft dissolve in and out of each scene through the background, with a little blur
    js.append(f'tl.fromTo("#{p}-rig", {{ opacity: 0, filter: "blur(10px)" }}, {{ opacity: 1, filter: "blur(0px)", duration: 0.3, ease: "power2.out" }}, 0);')
    js.append(f'tl.to("#{p}-rig", {{ opacity: 0, filter: "blur(10px)", duration: 0.25, ease: "power2.in" }}, {dur - 0.25});')
    for i, (clip, st, d) in enumerate(segs[1:], 1):
        js.append(f'tl.fromTo("#{p}-v{i}", {{ opacity: 0 }}, {{ opacity: 1, duration: {XF}, ease: "sine.inOut" }}, {st});')
    js.append("S.slice(1).forEach(([t, d, px, py, z, rx, ry, e]) => {")
    js.append(f'  tl.to("#{p}-cam", {{ ...cam(px, py, z), duration: d, ease: e }}, t);')
    js.append(f'  tl.to("#{p}-tilt", {{ rotationX: rx, rotationY: ry, duration: d, ease: e }}, t);')
    js.append("});")
    # each lifted panel rises toward the camera while the page behind it dims a little
    js.append("POPS.forEach(([id, a, b, z]) => {")
    js.append('  tl.fromTo(id, { opacity: 0, z: 0, scale: 1 }, { opacity: 1, z: z, scale: 1.04, duration: 0.3, ease: "back.out(1.6)" }, a);')
    js.append('  tl.to(id, { opacity: 0, z: 0, scale: 1, duration: 0.22, ease: "power2.in" }, b - 0.22);')
    js.append("});")
    for i, (a, b) in enumerate(_merge([(a, b) for _, _, a, b, _ in pops])):
        js.append(f'tl.fromTo("#{p}-shade", {{ opacity: 0 }}, {{ opacity: 0.38, duration: 0.25, ease: "power2.out" }}, {a});' if i == 0 else
                  f'tl.to("#{p}-shade", {{ opacity: 0.38, duration: 0.25, ease: "power2.out" }}, {a});')
        js.append(f'tl.to("#{p}-shade", {{ opacity: 0, duration: 0.22, ease: "power2.in" }}, {b - 0.22});')
    if tail:
        js.append(tail)
    body = "\n".join("      " + l for l in js)
    return f'''<template>
  <style>{CSS}  </style>
  <div id="root" data-composition-id="{cid}" data-width="1920" data-height="1080" class="scene">
    <div class="bg-grid"></div>
    <div class="bg-glow" id="{p}-glow"></div>
    <div class="rig" id="{p}-rig">
      <div class="cam" id="{p}-cam">
        <div class="tilt" id="{p}-tilt">
          <div class="floor" id="{p}-floor"></div>
          <div class="bw" id="{p}-bw">
            <div class="bar"><i class="dot r"></i><i class="dot y"></i><i class="dot g"></i><span class="url"><b>●</b>{URL}</span></div>
            {chr(10).join("            " + v for v in vids).strip()}
          </div>
          <div class="shade" id="{p}-shade"></div>
          {chr(10).join("          " + v for v in popd).strip()}
        </div>
      </div>
    </div>
  </div>
  <script>
    (() => {{
      const tl = gsap.timeline({{ paused: true }});
{body}
      tl.set({{}}, {{}}, {dur});
      window.__timelines = window.__timelines || {{}};
      window.__timelines["{cid}"] = tl;
    }})();
  </script>
</template>
'''


def _merge(spans):
    out = []
    for a, b in sorted(spans):
        if out and a <= out[-1][1] + 0.3: out[-1][1] = max(out[-1][1], b)
        else: out.append([a, b])
    return out

WIDE = (800, 450)
def shot(t, d, at, z, rx=8, ry=-10, e="power3.inOut"):
    px, py = at
    return [t, d, px, py, z, rx, ry, e]
def wide(t, d=0.45, rx=8, ry=-10):
    return shot(t, d, WIDE, 0.86, rx, ry)

C = lambda k: (P[k][0] + P[k][2] / 2, P[k][1] + P[k][3] / 2)

# The camera stays on the wide shot and only zooms in to highlight a feature, then comes back out.
SCENES = {
    "03-studio.html": scene("studio", [("build", 0, 4.0)],
        [("strip", 0, 1.05, 2.6, 140)],
        [shot(0, 0.6, WIDE, 0.86, 10, -12),
         shot(0.75, 0.45, C("strip"), 1.55, 8, 4),
         wide(2.55, 0.5, 10, -12)], 4.0),
    "04-comments.html": scene("comments", [("comment", 0, 4.0)],
        [("composer", 0, 0.8, 1.75, 150), ("card", 0, 2.4, 3.4, 150)],
        [shot(0, 0.6, WIDE, 0.86, 8, -10),
         shot(0.45, 0.4, (C("composer")[0] + 20, C("composer")[1]), 1.85, 6, -8),
         wide(1.75, 0.4, 8, -4),
         shot(2.15, 0.4, C("card"), 1.85, 6, 12),
         wide(3.4, 0.45, 8, -8)], 4.0),
    "05-versions.html": scene("versions", [("versions", 0, 3.0)],
        [("left", 0, 0.55, 1.25, 130), ("dialog", 0, 1.45, 2.05, 170)],
        [shot(0, 0.6, WIDE, 0.86, 8, 10),
         shot(0.3, 0.4, (C("left")[0] + 40, 360), 1.75, 4, 22),
         shot(1.15, 0.35, C("dialog"), 1.8, 8, 0),
         wide(2.05, 0.45, 10, -8)], 3.0),
    "06-refine.html": scene("refine", [("transform", 0, 2.0), ("keys", 2.0, 2.8), ("copy", 4.8, 1.9), ("assets", 6.7, 1.8)],
        [("canvas", 0, 0.5, 1.65, 120), ("effects", 1, 2.65, 3.6, 130), ("canvas2", 1, 3.85, 4.45, 110),
         ("text", 2, 5.75, 6.45, 170), ("left", 3, 7.05, 8.15, 140)],
        [shot(0, 0.6, WIDE, 0.86, 8, -10),
         shot(0.25, 0.4, (720, 245), 1.8, 8, -10),
         wide(1.6, 0.4, 8, -6),
         shot(2.3, 0.4, (C("effects")[0] - 40, 350), 1.5, 6, 16),
         shot(3.55, 0.35, (660, 320), 1.65, 8, -8),
         wide(4.4, 0.4, 8, -4),
         shot(5.45, 0.35, (1150, 260), 1.95, 4, 16),
         wide(6.42, 0.28, 8, 8),
         shot(6.85, 0.4, (C("left")[0] + 40, 360), 1.8, 4, 24),
         wide(8.1, 0.4, 8, 10)], 8.5),
}

if __name__ == "__main__":
    for name, html in SCENES.items():
        with open(os.path.join(OUT, name), "w") as f: f.write(html)
        print("wrote", name)
