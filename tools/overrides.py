"""Apply Scrubline studio overrides (overrides.json) to generated composition HTML, so renders match the studio.

overrides.json:
  { "text":   { "<element id>": "new text" },            the element's leading text (and <br>s) is replaced; a newline is a <br>
    "styles": { "<element id>": { "color": "#hex", "fontFamily": "\"Instrument Serif\"", "fontSize": "96px", "fontWeight": "700",
                                  "fontStyle": "italic", "letterSpacing": "2px", "lineHeight": "110px", "textAlign": "center",
                                  "textTransform": "uppercase" } },   inline, !important
    "tokens": { "--brand-accent": "#hex" },             CSS custom properties for the whole film
    "timing": { "<scene>:<element id>": 0.326 },        shift every tween of that layer by N seconds
    "duration": { "<scene>:<element id>": 0.55 },       the layer's new length: its tweens keep their order and scale to fit
    "audio":  { "assets/audio/music.mp3": { "gainDb": -3, "fadeIn": 0, "fadeOut": 0.6, "muted": false, "offset": 0 },
                "<scene>:<audio id>": { ... } },         level, fades, mute and start of the music (by path) or a scene's audio
    Per format (format id first; a layout edit in 16:9 never moves anything in 9:16):
    "transform": { "landscape": { "<scene>:<element id>": { "x": 0, "y": -48, "scale": 0.85, "rotate": 0 } } },
                                                          move (video px), scale (or scaleX/scaleY) and rotate (degrees) about the
                                                          element's centre, for its whole life in the scene, on a wrapper around it
    "hidden":    { "landscape": ["<scene>:<element id>"] },   hidden for the whole scene (layout kept), its sound muted
    "box":       { "landscape": { "<scene>:<element id>": { "width": 1180, "fontScale": 1.15 } } },
                                                          a text box: width (video px; the text rewraps) and type size (× its own)
    "trim":      { "landscape": { "<scene>:<element id>": { "in": 0.4, "out": 2.6, "fade": 0.2 } } },
                                                          on-screen time: the entrance starts at in, the exit ends at out (scene s);
                                                          with no exit, hidden from out (fade: optional seconds)
    "scenes":    { "landscape": { "<scene>": { "duration": 5.6, "holdExit": true }, "<scene>": { "removed": true } } } }
                                                          scene lengths and deleted scenes, rippled on the root page; holdExit keeps
                                                          the scene's exit animation at its new end

The generators call apply() on every file they write. Elements are matched by id, which the generators keep stable.
"""
import json, os, re

BUCKETS = ("text", "styles", "tokens", "timing", "duration", "audio")
FORMAT_BUCKETS = ("transform", "box", "hidden", "trim", "scenes")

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
    """Level, fades, mute and offset for <audio> elements: data-volume, data-fade-in, data-fade-out, data-start."""
    def fix(m):
        tag = m.group(0)
        key = key_of(tag)
        a = ov.get("audio", {}).get(key) if key else None
        if not a:
            return tag
        def attr(t, name, val):
            if re.search(r'\b%s="[^"]*"' % name, t):
                return re.sub(r'\b%s="[^"]*"' % name, '%s="%s"' % (name, val), t, count=1)
            return t[:-1] + ' %s="%s">' % (name, val)
        vol = re.search(r'\bdata-volume="([\d.]+)"', tag)
        base = float(vol.group(1)) if vol else 1.0
        level = 0.0 if a.get("muted") else base * (10 ** (float(a.get("gainDb") or 0) / 20))
        if a.get("muted") or a.get("gainDb"):
            tag = attr(tag, "data-volume", ("%.4f" % level).rstrip("0").rstrip("."))
        for k, name in (("fadeIn", "data-fade-in"), ("fadeOut", "data-fade-out")):
            if a.get(k) is not None:
                tag = attr(tag, name, ("%.3f" % float(a[k])).rstrip("0").rstrip(".") or "0")
        if a.get("offset"):
            st = re.search(r'\bdata-start="([\d.]+)"', tag)
            tag = attr(tag, "data-start", ("%.3f" % (float(st.group(1) if st else 0) + float(a["offset"]))).rstrip("0").rstrip("."))
        return tag
    return re.sub(r'<audio\b[^>]*>', fix, html)

STYLE_CSS = {"color": "color", "fontFamily": "font-family", "fontSize": "font-size", "fontWeight": "font-weight", "fontStyle": "font-style",
             "letterSpacing": "letter-spacing", "lineHeight": "line-height", "textAlign": "text-align", "textTransform": "text-transform"}

def _css_val(v):
    """A style value safe to put in a style attribute: no declaration breaks, no markup, no url()."""
    v = str(v).strip()
    if not v or len(v) > 200 or re.search(r'[;{}<>\\]|url\(|expression', v, re.I):
        return None
    return v.replace('"', "&quot;")

def _num(v):
    return ("%.3f" % v).rstrip("0").rstrip(".") or "0"

def _scenes(html, E):
    """Scene edits on the root page: drop deleted mounts, rewrite each mount's data-start and data-duration (scenes stay
    back to back, gaps kept), the film's data-duration, and cut the music (with its fade-out) at the film's new end."""
    if not E:
        return html
    mounts = []
    for m in re.finditer(r'<div\b[^>]*\bdata-composition-src="[^"]*"[^>]*>\s*</div>', html):
        tag = m.group(0)
        cid, st, du = (re.search(r'\b%s="([^"]*)"' % a, tag) for a in ("data-composition-id", "data-start", "data-duration"))
        if cid and st and du:
            mounts.append({"m": m, "cid": cid.group(1), "start": float(st.group(1)), "dur": float(du.group(1))})
    if not mounts:
        return html
    alive = [x for x in mounts if not (E.get(x["cid"]) or {}).get("removed")] or mounts
    t, prev_end0, out, last = 0.0, 0.0, [], 0
    for x in sorted(mounts, key=lambda x: x["start"]):
        e = E.get(x["cid"]) or {}
        gap = max(0.0, x["start"] - prev_end0); prev_end0 = x["start"] + x["dur"]
        if x not in alive:
            x["new"] = None; continue
        x["new"] = (t + gap, max(0.5, float(e.get("duration") or x["dur"])))
        t = x["new"][0] + x["new"][1]
    for x in sorted(mounts, key=lambda x: x["m"].start()):
        out.append(html[last:x["m"].start()])
        if x["new"]:
            tag = x["m"].group(0)
            tag = re.sub(r'\bdata-start="[^"]*"', 'data-start="%s"' % _num(x["new"][0]), tag, count=1)
            tag = re.sub(r'\bdata-duration="[^"]*"', 'data-duration="%s"' % _num(x["new"][1]), tag, count=1)
            out.append(tag)
        last = x["m"].end()
    out.append(html[last:])
    html = "".join(out)
    html = re.sub(r'(<[^>]*\bdata-composition-id="main"[^>]*\bdata-duration=")[^"]*"', lambda mm: mm.group(1) + _num(t) + '"', html, count=1)
    def music(mm):                                         # the root's music: cut at the film's end; its fade-out follows the cut
        tag = mm.group(0); d = re.search(r'\bdata-duration="([\d.]+)"', tag)
        if d and float(d.group(1)) > t:
            tag = tag.replace(d.group(0), 'data-duration="%s"' % _num(t))
        return tag
    return re.sub(r'<audio\b[^>]*>', music, html)

def _esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

def apply(html, ov, is_index=False, fmt=None):
    """Apply overrides to one composition file. fmt: its format id (format_of()); default: from its size."""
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
        html = _scenes(html, _for(ov, "scenes", fmt or _fmt_from_html(html)))
    if is_index and ov["tokens"]:
        css = ":root { %s }" % "; ".join("%s: %s" % (k, v) for k, v in ov["tokens"].items())
        html = html.replace("</style>", "      /* Scrubline studio overrides */\n      %s\n    </style>" % css, 1)
    return html
