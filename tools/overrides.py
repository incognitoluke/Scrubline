"""Apply Scrubline studio overrides (overrides.json) to generated composition HTML, so renders match the studio.

overrides.json:
  { "text":   { "<element id>": "new text" },            the element's leading text (and <br>s) is replaced; a newline is a <br>
    "styles": { "<element id>": { "color": "#hex", "fontFamily": "\"Instrument Serif\"", "fontSize": "96px", "fontWeight": "700",
                                  "fontStyle": "italic", "letterSpacing": "2px", "lineHeight": "110px", "textAlign": "center",
                                  "textTransform": "uppercase", "mixBlendMode": "multiply" } },   inline, !important
    "tokens": { "--brand-accent": "#hex" },             CSS custom properties for the whole film
    "timing": { "<scene>:<element id>": 0.326 },        shift every tween of that layer by N seconds
    "duration": { "<scene>:<element id>": 0.55 },       the layer's new length: its tweens keep their order and scale to fit
    "audio":  { "assets/audio/music.mp3": { "gainDb": -3, "fadeIn": 0, "fadeOut": 0.6, "muted": false, "offset": 0 },
                "<scene>:<audio id>": { ... } },         level, fades, mute and start of the music (by path) or a scene's audio;
                                                          "clips": [{ "at": 0, "from": 4, "dur": 6.2, "fadeIn": 0.5, "fadeOut": 0.8 }]
                                                          replaces offset and fades: one <audio> per clip (the first keeps the id,
                                                          the others are <id>--c2, ...), at in film s (music) or scene s, from = the
                                                          file's in-point (data-media-start)
    Per format (format id first; a layout edit in 16:9 never moves anything in 9:16):
    "transform": { "landscape": { "<scene>:<element id>": { "x": 0, "y": -48, "scale": 0.85, "rotate": 0 } } },
                                                          move (video px), scale (or scaleX/scaleY), rotate and tilt (rotateX /
                                                          rotateY, degrees) about the element's centre, for its whole life in the
                                                          scene, on a wrapper around it
    "hidden":    { "landscape": ["<scene>:<element id>"] },   hidden for the whole scene (layout kept), its sound muted
    "box":       { "landscape": { "<scene>:<element id>": { "width": 1180, "fontScale": 1.15 } } },
                                                          a text box: width (video px; the text rewraps) and type size (× its own)
    "trim":      { "landscape": { "<scene>:<element id>": { "in": 0.4, "out": 2.6, "fade": 0.2 } } },
                                                          on-screen time: the entrance starts at in, the exit ends at out (scene s);
                                                          with no exit, hidden from out (fade: optional seconds)
    "keyframes": { "landscape": { "<scene>:<element id>": { "opacity": [{ "t": 0.0, "v": 0, "ease": "linear" }, { "t": 0.4, "v": 1 }] } } },
                                                          keyframes (Effect Controls), per property: position [x, y] px, scale
                                                          (or [sx, sy]), rotation (deg), opacity (0-1), color / backgroundColor
                                                          (#hex), blur (px), anchor [x, y] % (transformOrigin), tiltX / tiltY
                                                          (rotationX / rotationY, deg), depth (z, px), persp
                                                          (transformPerspective, px; 0 = none), skew [x, y] deg,
                                                          bright / contrast / sat (factor, 1 = 100 %), hue (deg), grey (0-1): the
                                                          adjustments compose into one CSS filter (blur, brightness, contrast,
                                                          saturate, hue-rotate, grayscale) with the element's own;
                                                          t in scene seconds; ease to the next key: linear, hold, a GSAP ease
                                                          name or [x1, y1, x2, y2]. They replace the scene's own animation of
                                                          that property; its other properties keep playing. "_preset" (the
                                                          studio's animation preset hint: { "in" | "out" | "loop": { "id", "dur" } })
                                                          is ignored here and by the runtime.
                                                          A three.js object the scene lists in window.__scrublineObjects is
                                                          keyed "<scene>:@<id>": keyframes pos3 / rot3 (radians) / scale3
                                                          [x, y, z] and fov (cameras); transform { x, y, z, rx, ry, rz, sx,
                                                          sy, sz } added to (scale: times) its own motion. The runtime sets
                                                          them on the object and calls the registry's render()
    "scenes":    { "landscape": { "<scene>": { "duration": 5.6, "holdExit": true }, "<scene>": { "removed": true } } } }
                                                          scene lengths and deleted scenes, rippled on the root page; holdExit keeps
                                                          the scene's exit animation at its new end
    "inserts":   { "landscape": { "<scene>:ins-3": { "kind": "image", "src": "assets/img/badge.png", "at": 1.2, "dur": 3,
                                                     "box": { "x": 1320, "y": 140, "w": 360, "h": 360 }, "z": "top" } } }
                                                          layers added in the studio (image, video, text, shape), from the project's
                                                          own files; written into the baked scene before its scripts run

The generators call apply() on every file they write. Elements are matched by id, which the generators keep stable.
"""
import json, os, re

BUCKETS = ("text", "styles", "tokens", "timing", "duration", "audio")
FORMAT_BUCKETS = ("transform", "box", "hidden", "trim", "scenes", "keyframes", "inserts")

def load(project_root):
    try:
        o = json.load(open(os.path.join(project_root, "overrides.json")))
    except (OSError, ValueError):
        o = {}
    return {k: (o.get(k) if isinstance(o.get(k), dict) else {}) for k in BUCKETS + FORMAT_BUCKETS}

def format_of(project_root, path):
    """The studio's format id for a file: a first-level folder with its own index.html is a format named after the folder;
    the rest belongs to the root format, "landscape" (or "portrait" when the root is taller than wide)."""
    rel = os.path.relpath(os.path.abspath(path), os.path.abspath(project_root)).replace(os.sep, "/")
    top = rel.split("/")[0]
    if "/" in rel and os.path.isfile(os.path.join(project_root, top, "index.html")):
        return top
    try:
        html = open(os.path.join(project_root, "index.html"), encoding="utf-8").read()
        w, h = (int(re.search(r'data-composition-id="main"[^>]*?data-%s="(\d+)"' % k, html).group(1)) for k in ("width", "height"))
        return "landscape" if w >= h else "portrait"
    except (OSError, AttributeError):
        return "landscape"

def _fmt_from_html(html):
    m = re.search(r'data-width="(\d+)"[^>]*data-height="(\d+)"', html)
    return "landscape" if not m or int(m.group(1)) >= int(m.group(2)) else "portrait"

def _for(ov, bucket, fmt):
    v = (ov.get(bucket) or {}).get(fmt)
    if bucket == "hidden":
        return [k for k in v if isinstance(k, str)] if isinstance(v, list) else []
    return v if isinstance(v, dict) else {}

_RUNTIME = None
def runtime_js():
    """The studio's shared runtime (public/app.js, between the <scrubline-runtime> markers): the same code applies hand edits live and in renders."""
    global _RUNTIME
    if _RUNTIME is None:
        src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "app.js"), encoding="utf-8").read()
        m = re.search(r"/\* <scrubline-runtime>.*?/\* </scrubline-runtime> \*/", src, re.S)
        if not m:
            raise RuntimeError("public/app.js has no <scrubline-runtime> block")
        _RUNTIME = m.group(0)
    return _RUNTIME

# Runs inside a scene file, before the scene's own script: when the scene registers its timeline on
# window.__timelines, the tweens of each retimed layer (target, or its nearest ancestor with an id) move by the
# layer's offset (D) and, for a new length (L), scale to fit it, keeping their order. The Scrubline studio sets
# window.__scrublineLive and applies both itself.
RETIME_JS = ("<script>(function(){if(window.__scrublineLive)return;var D=%s,L=%s,K=%s,T=window.__timelines=window.__timelines||{},v,o=Object.prototype.hasOwnProperty;"
             "function sh(tl){var G={};tl.getChildren(true,true,false).forEach(function(tw){var t=[];try{t=tw.targets()}catch(e){}"
             "for(var i=0;i<t.length;i++){var el=t[i];if(!(el instanceof Element))continue;var h=el.id?el:el.closest('[id]');"
             "if(h&&(o.call(D,h.id)||o.call(L,h.id))){(G[h.id]=G[h.id]||[]).push(tw);break;}}});"
             "Object.keys(G).forEach(function(id){var tws=G[id],a=1e9,b=-1e9;tws.forEach(function(tw){var s=tw.startTime();a=Math.min(a,s);b=Math.max(b,s+tw.duration()/tw.timeScale());});"
             "var k=o.call(L,id)&&b>a?L[id]/(b-a):1,d=o.call(D,id)?D[id]:0;"
             "tws.forEach(function(tw){var s=tw.startTime();tw.timeScale(tw.timeScale()/k);tw.startTime(a+d+(s-a)*k);});});}"
             "Object.defineProperty(T,K,{configurable:true,enumerable:true,get:function(){return v},set:function(tl){if(tl&&tl.getChildren)sh(tl);v=tl;}});})();</script>\n  ")

def _audio(html, key_of, ov):
    """Level, fades, mute and offset for <audio> elements: data-volume, data-fade-in, data-fade-out, data-start; with clips,
    one element per clip (data-start, data-media-start, data-duration and fades per clip)."""
    def attr(t, name, val):
        if re.search(r'\b%s="[^"]*"' % name, t):
            return re.sub(r'\b%s="[^"]*"' % name, '%s="%s"' % (name, val), t, count=1)
        return t[:-1] + ' %s="%s">' % (name, val)
    n3 = lambda v: ("%.3f" % float(v)).rstrip("0").rstrip(".") or "0"
    def fix(m):
        tag, close = m.group(1), m.group(2)
        key = key_of(tag)
        a = ov.get("audio", {}).get(key) if key else None
        if not a:
            return m.group(0)
        clips = [c for c in a.get("clips") or [] if isinstance(c, dict)] if isinstance(a.get("clips"), list) else []
        if clips:
            out = []
            for i, c in enumerate(clips):
                t = level(tag, a)
                if i:
                    eid = re.search(r'\bid="([^"]+)"', t)
                    if eid:
                        t = attr(t, "id", "%s--c%d" % (eid.group(1), i + 1))
                for k, name in (("at", "data-start"), ("from", "data-media-start"), ("dur", "data-duration"), ("fadeIn", "data-fade-in"), ("fadeOut", "data-fade-out")):
                    t = attr(t, name, n3(max(0.0, float(c.get(k) or 0))))
                out.append(t + (close or "</audio>"))
            return "\n      ".join(out)
        tag = level(tag, a)
        for k, name in (("fadeIn", "data-fade-in"), ("fadeOut", "data-fade-out")):
            if a.get(k) is not None:
                tag = attr(tag, name, n3(a[k]))
        if a.get("offset"):
            st = re.search(r'\bdata-start="([\d.]+)"', tag)
            tag = attr(tag, "data-start", n3(float(st.group(1) if st else 0) + float(a["offset"])))
        return tag + (close or "")
    def level(tag, a):
        vol = re.search(r'\bdata-volume="([\d.]+)"', tag)
        base = float(vol.group(1)) if vol else 1.0
        level = 0.0 if a.get("muted") else base * (10 ** (float(a.get("gainDb") or 0) / 20))
        if a.get("muted") or a.get("gainDb"):
            tag = attr(tag, "data-volume", ("%.4f" % level).rstrip("0").rstrip(".") or "0")
        return tag
    return re.sub(r'(<audio\b[^>]*>)(\s*</audio\s*>)?', fix, html)

STYLE_CSS = {"color": "color", "fontFamily": "font-family", "fontSize": "font-size", "fontWeight": "font-weight", "fontStyle": "font-style",
             "letterSpacing": "letter-spacing", "lineHeight": "line-height", "textAlign": "text-align", "textTransform": "text-transform",
             "mixBlendMode": "mix-blend-mode"}

def _css_val(v):
    """A style value safe to put in a style attribute: no declaration breaks, no markup, no url()."""
    v = str(v).strip()
    if not v or len(v) > 200 or re.search(r'[;{}<>\\]|url\(|expression', v, re.I):
        return None
    return v.replace('"', "&quot;")

INSERT_CSS = dict(STYLE_CSS, backgroundColor="background-color", borderRadius="border-radius", objectFit="object-fit", opacity="opacity")
_VOID = ("img", "br", "hr", "input", "meta", "link", "source", "wbr", "area", "col", "embed", "param", "track")

def _safe_src(s):
    """A project file's path, relative to the project's root and inside it (src/merge-core.js safeSrc)."""
    return (isinstance(s, str) and 0 < len(s) <= 300 and not re.match(r'^[a-zA-Z][\w+.-]*:|^/', s) and not re.search(r'[\\\x00-\x1f"<>]', s)
            and all(p and p not in (".", "..") and not p.startswith(".") for p in s.split("/")))

def insert_html(iid, v):
    """An insert's markup, as the studio builds it (public/app.js insertEl): a Hyperframes timed clip, positioned in video px."""
    kind = v.get("kind") if isinstance(v, dict) else None
    if kind not in ("image", "video", "text", "shape") or not re.match(r'^ins-\d+(-[a-z0-9]+)?$', iid):
        return None
    if kind in ("image", "video") and not _safe_src(v.get("src")):
        return None
    b = v.get("box") if isinstance(v.get("box"), dict) else {}
    st = v.get("style") if isinstance(v.get("style"), dict) else {}
    css = ["position: absolute"]
    for k, prop in (("x", "left"), ("y", "top"), ("w", "width"), ("h", "height")):
        n = _number(b.get(k))
        if n is not None:
            css.append("%s: %spx" % (prop, _num(n)))
    if kind == "text":
        css.append("white-space: pre-wrap")
    for k, prop in INSERT_CSS.items():
        val = _css_val(st.get(k) or "")
        if val:
            css.append("%s: %s" % (prop, val))
    at, dur = _number(v.get("at")), _number(v.get("dur"))
    attrs = ' id="%s" class="clip" data-scrubline-insert="%s" data-start="%s"%s style="%s"' % (
        iid, kind, _num(max(0.0, at or 0.0)), ' data-duration="%s"' % _num(dur) if dur and dur > 0 else "", "; ".join(css))
    if kind == "image":
        return '<img%s src="%s" alt="">' % (attrs, v["src"])
    if kind == "video":
        return '<video%s src="%s" muted playsinline></video>' % (attrs, v["src"])
    return '<div%s>%s</div>' % (attrs, _esc(str(v.get("text") or "")) if kind == "text" else "")

def _end_of(html, m):
    """Where the element opened by match m ends (after its closing tag; a void element ends with its opening tag)."""
    tag = m.group(1).lower()
    if tag in _VOID or m.group(0).endswith("/>"):
        return m.end()
    depth = 1
    for t in re.finditer(r'<(/?)%s\b[^>]*>' % re.escape(tag), html[m.end():], re.I):
        depth += -1 if t.group(1) else 1
        if depth == 0:
            return m.end() + t.end()
    return None

def _inserts(html, cid, items):
    """Write a scene's inserts into its markup, inside the composition root, before any script runs: z "top" (the root's
    last child, the default), "bottom" (its first) or {"above": id} (right after that element)."""
    root_re = r'<([a-zA-Z][\w-]*)\b[^>]*\bdata-composition-id="%s"[^>]*>' % re.escape(cid)
    order = lambda kv: int(re.match(r'ins-(\d+)', kv[0]).group(1))
    for iid, v in sorted(((k, v) for k, v in items.items() if re.match(r'ins-\d+', k)), key=order):
        el, root = insert_html(iid, v), re.search(root_re, html)
        if not el or not root:
            continue
        z, at = v.get("z") or "top", None
        if isinstance(z, dict) and isinstance(z.get("above"), str):
            ref = re.search(r'<([a-zA-Z][\w-]*)\b[^>]*\bid="%s"[^>]*>' % re.escape(z["above"]), html)
            at = _end_of(html, ref) if ref and ref.start() > root.start() else None
        if at is None and z == "bottom":
            at = root.end()
        if at is None:
            end = _end_of(html, root)
            at = end - len("</%s>" % root.group(1)) if end else root.end()
        html = html[:at] + "\n    " + el + html[at:]
    return html

def _num(v):
    return ("%.3f" % v).rstrip("0").rstrip(".") or "0"

_TAG = r'<([a-zA-Z][\w-]*)\b(?:[^>"\']|"[^"]*"|\'[^\']*\')*>'

def _attrs(tag):
    """A tag's attributes (lower-cased names), as src/compositions.js attrsOf."""
    body = re.sub(r'^<[a-zA-Z][\w-]*', '', tag)
    body = re.sub(r'/?>$', '', body)
    return {k.lower(): (a if a is not None else b if b is not None else c if c is not None else "")
            for k, a, b, c in re.findall(r'([^\s"\'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s"\'=<>`]+)))?', body)}

def _number(v):
    try:
        f = float(v)
        return f if f == f and f not in (float("inf"), float("-inf")) else None
    except (TypeError, ValueError):
        return None

def _set_attr(tag, name, val):
    if re.search(r'\s%s\s*=' % re.escape(name), tag):
        return re.sub(r'(\s%s\s*=\s*)(?:"[^"]*"|\'[^\']*\'|[^\s>]+)' % re.escape(name), lambda mm: mm.group(1) + '"%s"' % val, tag, count=1)
    return re.sub(r'\s*(/?>)$', lambda mm: ' %s="%s"%s' % (name, val, mm.group(1)), tag, count=1)

def scene_mounts(html, read=None):
    """The scene mounts on a root page, as the studio reads them (src/compositions.js parseRoot): any attribute order or
    layout; a mount without data-composition-id takes its scene file's, without data-start starts at 0, without
    data-duration lasts its file's data-duration or the rest of the film. read(rel) returns a scene file's text, or None.
    Each: { "span": (start, end) in html, "tag", "cid", "src", "start", "dur" }. Returns (main tag span, its attrs, mounts)."""
    text = re.sub(r'<!--[\s\S]*?-->', lambda mm: " " * len(mm.group(0)), html)
    text = re.sub(r'<(script|style|template|noscript)\b[\s\S]*?</\1\s*>', lambda mm: " " * len(mm.group(0)), text, flags=re.I)
    tags = [(mm.span(), mm.group(0), _attrs(mm.group(0))) for mm in re.finditer(_TAG, text)]
    main = next((t for t in tags if t[2].get("data-composition-id") == "main"), None)
    if not main:
        return None, None, []
    film = _number(main[2].get("data-duration")) or 0.0
    out, seen = [], set()
    for span, _, at in tags:
        if at is main[2] or "data-composition-src" not in at:
            continue
        src = at["data-composition-src"].strip()
        src = src[2:] if src.startswith("./") else src
        if not src or re.match(r'^[a-zA-Z][\w+.-]*:|^/', src) or "\\" in src or any(x in ("..", ".") for x in src.split("/")):
            continue
        fcid, fdur = None, None
        if not (at.get("data-composition-id") and "data-duration" in at) and read:
            body = read(src)
            if body:
                body = re.sub(r'</?template\b[^>]*>', '', body)
                r = next((_attrs(mm.group(0)) for mm in re.finditer(_TAG, body) if "data-composition-id" in _attrs(mm.group(0))), None)
                if r:
                    fcid = r["data-composition-id"] if re.match(r'^[\w-]+$', r["data-composition-id"] or "") else None
                    fdur = _number(r.get("data-duration"))
        ok = lambda v: v if v and re.match(r'^[\w-]+$', v) else None
        cid = ok(at.get("data-composition-id")) or fcid or ok(at.get("id")) or ok(re.sub(r'[^\w-]+', "-", re.sub(r'\.html?$', "", src.split("/")[-1], flags=re.I))) or "scene"
        i = 2
        while cid in seen:
            cid = re.sub(r'-\d+$', "", cid) + "-%d" % i; i += 1
        seen.add(cid)
        start = _number(at.get("data-start"))
        start = 0.0 if start is None else start
        dur = _number(at.get("data-duration"))
        dur = dur if dur is not None else fdur if fdur is not None else max(0.0, round(film - start, 3))
        out.append({"span": span, "tag": html[span[0]:span[1]], "cid": cid, "src": src, "start": start, "dur": dur})
    return main[0], main[2], out

def _scenes(html, E, read=None):
    """Scene edits on the root page: drop deleted mounts, rewrite each mount's data-start and data-duration, the film's
    data-duration, and cut the music (with its fade-out) at the film's new end. As the studio (applyScenes in
    public/app.js): a scene that overlaps no other is in the sequence, so a longer, shorter or deleted one moves everything
    after it (gaps kept); one that overlaps another (captions over the whole film) is an overlay, and its edits change its
    own length only."""
    if not E:
        return html
    main_span, main_at, mounts = scene_mounts(html, read)
    if not mounts:
        return html
    alive = [x for x in mounts if not (E.get(x["cid"]) or {}).get("removed")]
    eps = 1e-6
    for x in mounts:
        e = E.get(x["cid"]) or {}
        x["removed"] = bool(e.get("removed")) and bool(alive)
        x["new_dur"] = max(0.5, float(e.get("duration") or x["dur"]))
        x["delta"] = -x["dur"] if x["removed"] else x["new_dur"] - x["dur"]
    seq = [x for x in mounts if not any(o is not x and o["start"] < x["start"] + x["dur"] - eps and x["start"] < o["start"] + o["dur"] - eps for o in mounts)]
    shift = lambda t0: sum(o["delta"] for o in seq if o["start"] + o["dur"] <= t0 + eps)
    film0 = _number(main_at.get("data-duration")) or 0.0
    t = film0 + shift(film0)
    out, last = [], 0
    for x in sorted(mounts, key=lambda x: x["span"][0]):
        out.append(html[last:x["span"][0]])
        if not x["removed"]:
            tag = _set_attr(x["tag"], "data-start", _num(x["start"] + shift(x["start"])))
            out.append(_set_attr(tag, "data-duration", _num(x["new_dur"])))
        else:                                              # a deleted mount: the whole element (it's empty)
            rest = re.match(r'\s*</[a-zA-Z][\w-]*\s*>', html[x["span"][1]:])
            x["span"] = (x["span"][0], x["span"][1] + (rest.end() if rest else 0))
        last = x["span"][1]
    out.append(html[last:])
    html = "".join(out)
    html = re.sub(_TAG, lambda m2: _set_attr(m2.group(0), "data-duration", _num(t)) if _attrs(m2.group(0)).get("data-composition-id") == "main" else m2.group(0), html)
    def music(mm):                                         # the root's music: cut at the film's end (with clips: the last one); its fade-out follows the cut
        tag = mm.group(1); d = re.search(r'\bdata-duration="([\d.]+)"', tag); s = re.search(r'\bdata-start="([\d.]+)"', tag)
        at = float(s.group(1)) if s else 0.0
        if at >= t - eps and re.search(r'\bid="[^"]*--c\d+"', tag):   # a later clip that starts after the end: gone
            return ""
        if d and at + float(d.group(1)) > t:
            tag = tag.replace(d.group(0), 'data-duration="%s"' % _num(max(0.0, t - at)))
        return tag + (mm.group(2) or "")
    return re.sub(r'(<audio\b[^>]*>)(\s*</audio\s*>)?', music, html)

def _esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

def apply(html, ov, is_index=False, fmt=None, base_dir=None):
    """Apply overrides to one composition file. fmt: its format id (format_of()); default: from its size. base_dir: the
    file's folder, so a scene mount without an id can be read from its file (as the studio does)."""
    sc0 = None if is_index else re.search(r'data-composition-id="([\w-]+)"', html)
    if sc0:                                    # inserts first: the text and style edits below, and the scene's scripts, see them
        pre = sc0.group(1) + ":"
        items = {k[len(pre):]: v for k, v in _for(ov, "inserts", fmt or _fmt_from_html(html)).items() if k.startswith(pre) and isinstance(v, dict)}
        if items:
            html = _inserts(html, sc0.group(1), items)
    for eid, txt in ov["text"].items():
        # <tag ... id="eid" ...>TEXT<br>MORE  -> replace the leading text (and <br>s) after the opening tag
        new = "<br>".join(_esc(line) for line in str(txt).split("\n"))
        html = re.sub(r'(<[a-zA-Z0-9]+\b[^>]*\bid="%s"[^>]*>)((?:[^<]|<br\s*/?>)*)' % re.escape(eid), lambda m: m.group(1) + new, html, count=1)
    for eid, st in ov["styles"].items():
        if not isinstance(st, dict):
            continue
        decls = []
        for k, prop in STYLE_CSS.items():
            v = _css_val(st.get(k) or "")
            if v:
                decls.append("%s: %s !important" % (prop, v))
        if not decls:
            continue
        decl = "; ".join(decls)
        def add_style(m):
            tag = m.group(0)
            if 'style="' in tag:
                return tag.replace('style="', 'style="%s; ' % decl, 1)
            return tag[:-1] + ' style="%s">' % decl
        html = re.sub(r'<[a-zA-Z0-9]+\b[^>]*\bid="%s"[^>]*>' % re.escape(eid), add_style, html, count=1)
    m = re.search(r'data-composition-id="([\w-]+)"', html)
    if not is_index and m and (ov.get("timing") or ov.get("duration")):
        cid = m.group(1)
        shifts = {k.split(":", 1)[1]: float(v) for k, v in (ov.get("timing") or {}).items() if k.startswith(cid + ":") and float(v)}
        lengths = {k.split(":", 1)[1]: float(v) for k, v in (ov.get("duration") or {}).items() if k.startswith(cid + ":") and float(v) > 0}
        i = html.rfind("<script>")
        if (shifts or lengths) and i >= 0:
            html = html[:i] + RETIME_JS % (json.dumps(shifts), json.dumps(lengths), json.dumps(cid)) + html[i:]
    if m and not is_index:
        cid = m.group(1)
        fmt = fmt or _fmt_from_html(html)
        pre = cid + ":"
        sc = _for(ov, "scenes", fmt).get(cid) or {}
        edits = {
            "transform": {k[len(pre):]: v for k, v in _for(ov, "transform", fmt).items() if k.startswith(pre) and isinstance(v, dict)},
            "box": {k[len(pre):]: v for k, v in _for(ov, "box", fmt).items() if k.startswith(pre) and isinstance(v, dict)},
            "hidden": [k[len(pre):] for k in _for(ov, "hidden", fmt) if k.startswith(pre)],
            "trim": {k[len(pre):]: v for k, v in _for(ov, "trim", fmt).items() if k.startswith(pre) and isinstance(v, dict)},
            "keyframes": {k[len(pre):]: v for k, v in _for(ov, "keyframes", fmt).items() if k.startswith(pre) and isinstance(v, dict) and v},
            "exitTo": float(sc["duration"]) if sc.get("holdExit") and sc.get("duration") and not sc.get("removed") else None,
        }
        edits = {k: v for k, v in edits.items() if v not in (None, {}, [])}
        for eid in edits.get("hidden", []):        # a hidden video or sound is silent in the mix too
            html = re.sub(r'(<(?:video|audio)\b[^>]*\bid="%s"[^>]*?)(/?>)' % re.escape(eid), lambda mm: mm.group(1) + (' muted' if ' muted' not in mm.group(1) else '') + mm.group(2), html, count=1)
            html = re.sub(r'(<(?:video|audio)\b[^>]*\bid="%s"[^>]*?)\bdata-volume="[^"]*"' % re.escape(eid), r'\1data-volume="0"', html, count=1)
        i = html.rfind("<script>")
        if edits and i >= 0:
            data = json.dumps(edits, sort_keys=True).replace("</", "<\\/")
            html = html[:i] + "<script>" + runtime_js() + "</script>\n  <script>ScrublineRuntime.install(%s, %s, document, window);</script>\n  " % (json.dumps(cid), data) + html[i:]
    if ov.get("audio"):
        if is_index:
            src_of = lambda tag: (re.search(r'\bsrc="([^"]+)"', tag) or [None, None])[1]
            html = _audio(html, src_of, ov)
        elif m:
            cid = m.group(1)
            id_of = lambda tag: (lambda i: cid + ":" + i.group(1) if i else None)(re.search(r'\bid="([^"]+)"', tag))
            html = _audio(html, id_of, ov)
    if is_index:
        read = None
        if base_dir:
            def read(rel):
                try:
                    return open(os.path.join(base_dir, rel), encoding="utf-8").read()
                except OSError:
                    return None
        html = _scenes(html, _for(ov, "scenes", fmt or _fmt_from_html(html)), read)
    if is_index and ov["tokens"]:
        css = ":root { %s }" % "; ".join("%s: %s" % (k, v) for k, v in ov["tokens"].items())
        html = html.replace("</style>", "      /* Scrubline studio overrides */\n      %s\n    </style>" % css, 1)
    return html
