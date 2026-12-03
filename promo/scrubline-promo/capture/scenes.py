# Writes compositions/03-studio.html … 06-refine.html: the real studio, recorded by record.mjs, in a 3D browser.
# A camera zooms to the feature each shot is about, and that panel (the same recording, cropped) lifts out of the
# page toward the camera. Coordinates are the studio's CSS pixels (1600×900 viewport). Run: python3 capture/scenes.py
import json, os
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "compositions")
BX, BY, BAR = 160, 68, 44          # browser window position in the 1920×1080 scene, and its tab bar height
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
    .rig { position: absolute; inset: 0; perspective: 2400px; perspective-origin: 960px 540px; }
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
""" % (BX, BY, 900 + BAR, BAR, BAR, BX, BY, 900 + BAR)


def scene(cid, segs, pops, shots, dur, enter="dive", tail=None):
    """segs: [(clip, start, duration)]; pops: [(key, seg index, t_in, t_out, z)]; shots: [(t, d, px, py, zoom, rx, ry, ease)]."""
    p = cid[:3]
    vids, popd = [], []
    for i, (clip, st, d) in enumerate(segs):
        vids.append(f'<video id="{p}-v{i}" class="shot" muted playsinline src="assets/video/studio-{clip}.mp4" data-start="{st}" data-duration="{d}" data-track-index="{i + 1}"></video>')
    for j, (key, si, a, b, z) in enumerate(pops):
        x, y, w, h = P[key]
        clip, st, d = segs[si]
        popd.append(f'<div class="pop" id="{p}-p{j}" style="left:{BX + x}px;top:{BY + BAR + y}px;width:{w}px;height:{h}px">'
                    f'<video id="{p}-pv{j}" muted playsinline src="assets/video/studio-{clip}.mp4" data-start="{st}" data-duration="{d}" data-track-index="{10 + j}" style="left:{-x}px;top:{-y}px"></video></div>')
    js = [f"const S = {json.dumps(shots)};", f"const POPS = {json.dumps([[f'#{p}-p{j}', a, b, z] for j, (k, si, a, b, z) in enumerate(pops)])};",
          f"const F = (px, py) => [{BX} + px, {BY + BAR} + py];",
          "const cam = (px, py, z) => { const [fx, fy] = F(px, py); return { x: 960 - fx * z, y: 540 - fy * z, scale: z }; };"]
    js.append(f'tl.fromTo("#{p}-glow", {{ opacity: 0.5, scale: 0.9 }}, {{ opacity: 1, scale: 1.3, duration: {dur}, ease: "sine.inOut" }}, 0);')
    js.append(f'tl.fromTo("#{p}-floor", {{ backgroundPositionY: "0px" }}, {{ backgroundPositionY: "240px", duration: {dur}, ease: "none" }}, 0);')
    t0, d0, px, py, z, rx, ry, e = shots[0]
    if enter == "dive":   # the studio opens out of the link: from deep and blurred, tilted hard
        js.append(f'tl.fromTo("#{p}-cam", {{ ...cam({px}, {py}, {z * 0.3}) }}, {{ ...cam({px}, {py}, {z}), duration: {d0}, ease: "expo.out" }}, 0);')
        js.append(f'tl.fromTo("#{p}-tilt", {{ rotationX: 48, rotationY: -34, z: -600 }}, {{ rotationX: {rx}, rotationY: {ry}, z: 0, duration: {d0}, ease: "expo.out" }}, 0);')
        js.append(f'tl.fromTo("#{p}-rig", {{ opacity: 0, filter: "blur(40px)" }}, {{ opacity: 1, filter: "blur(0px)", duration: {d0 * 0.7}, ease: "power3.out" }}, 0);')
    else:                 # whip in from the side
        js.append(f'tl.fromTo("#{p}-cam", {{ ...cam({px + 700}, {py}, {z}) }}, {{ ...cam({px}, {py}, {z}), duration: {d0}, ease: "expo.out" }}, 0);')
        js.append(f'tl.fromTo("#{p}-tilt", {{ rotationX: {rx}, rotationY: {ry - 30}, z: 0 }}, {{ rotationX: {rx}, rotationY: {ry}, z: 0, duration: {d0}, ease: "expo.out" }}, 0);')
        js.append(f'tl.fromTo("#{p}-rig", {{ opacity: 1, filter: "blur(28px)" }}, {{ opacity: 1, filter: "blur(0px)", duration: {d0 * 0.8}, ease: "power3.out" }}, 0);')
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
    # whip out with a motion blur
    js.append(f'tl.to("#{p}-rig", {{ filter: "blur(26px)", opacity: 0.4, x: -260, duration: 0.2, ease: "power3.in" }}, {dur - 0.2});')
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

W = (800, 450, 0.98)   # wide: the whole studio
def shot(t, d, at, z, rx=8, ry=-10, e="power3.inOut"):
    px, py = at
    return [t, d, px, py, z, rx, ry, e]

C = lambda k: (P[k][0] + P[k][2] / 2, P[k][1] + P[k][3] / 2)

SCENES = {
    "03-studio.html": scene("studio", [("build", 0, 5.0)],
        [("strip", 0, 1.0, 2.9, 140), ("canvas", 0, 3.2, 4.75, 110)],
        [shot(0, 0.8, (800, 450), 0.92, 14, -16, "expo.out"),
         shot(0.9, 0.7, C("strip"), 1.55, 10, 10),
         shot(1.7, 1.2, (C("strip")[0] + 120, C("strip")[1] + 10), 1.7, 6, 14, "sine.inOut"),
         shot(3.0, 0.6, C("canvas"), 1.45, 4, -12),
         shot(3.6, 1.2, (C("canvas")[0] - 20, C("canvas")[1]), 1.55, 8, -18, "sine.inOut")], 5.0, enter="dive"),
    "04-comments.html": scene("comments", [("comment", 0, 4.0)],
        [("composer", 0, 0.8, 1.6, 150), ("card", 0, 1.9, 3.1, 150), ("canvas", 0, 3.15, 3.85, 90)],
        [shot(0, 0.45, (840, 230), 1.7, 8, -14, "expo.out"),
         shot(0.55, 0.9, (C("composer")[0] + 20, C("composer")[1]), 1.95, 6, -8, "sine.inOut"),
         shot(1.65, 0.45, C("card"), 1.9, 8, 16),
         shot(2.1, 0.95, (C("card")[0] - 20, C("card")[1] + 10), 2.0, 4, 20, "sine.inOut"),
         shot(3.05, 0.35, C("canvas"), 1.4, 10, -10, "power3.out")], 4.0, enter="whip"),
    "05-versions.html": scene("versions", [("versions", 0, 3.0)],
        [("left", 0, 0.3, 1.25, 130), ("dialog", 0, 1.3, 2.05, 170), ("toasts", 0, 2.2, 2.85, 120)],
        [shot(0, 0.4, (C("left")[0] + 40, 330), 1.7, 6, 22, "expo.out"),
         shot(0.45, 0.75, (C("left")[0] + 40, 380), 1.8, 4, 26, "sine.inOut"),
         shot(1.2, 0.35, C("dialog"), 1.75, 10, 0),
         shot(1.55, 0.55, (C("dialog")[0], C("dialog")[1] - 10), 1.9, 8, -6, "sine.inOut"),
         shot(2.12, 0.5, (760, 380), 1.2, 12, -16, "power3.out")], 3.0, enter="whip"),
    "06-refine.html": scene("refine", [("transform", 0, 1.5), ("keys", 1.5, 2.3), ("copy", 3.8, 1.4), ("assets", 5.2, 1.3)],
        [("canvas", 0, 0.2, 1.45, 120), ("effects", 1, 1.65, 2.75, 130), ("canvas2", 1, 2.85, 3.75, 110),
         ("text", 2, 4.45, 5.15, 170), ("left", 3, 5.3, 6.35, 140)],
        [shot(0, 0.35, (700, 250), 1.75, 6, -16, "expo.out"),
         shot(0.4, 1.0, (720, 240), 1.9, 10, -10, "sine.inOut"),
         shot(1.45, 0.35, (C("effects")[0], 330), 1.45, 6, 18),
         shot(1.8, 0.95, (C("effects")[0] - 40, 350), 1.55, 8, 14, "sine.inOut"),
         shot(2.8, 0.35, (640, 330), 1.6, 10, -14),
         shot(3.15, 0.6, (660, 320), 1.7, 8, -8, "sine.inOut"),
         shot(3.8, 0.3, (1180, 250), 1.9, 8, 20),
         shot(4.1, 1.05, (1150, 260), 2.0, 4, 16, "sine.inOut"),
         shot(5.2, 0.3, (C("left")[0] + 40, 330), 1.8, 6, 24),
         shot(5.5, 0.8, (C("left")[0] + 40, 360), 1.9, 4, 28, "sine.inOut")], 6.5, enter="whip"),
}

if __name__ == "__main__":
    for name, html in SCENES.items():
        with open(os.path.join(OUT, name), "w") as f: f.write(html)
        print("wrote", name)
