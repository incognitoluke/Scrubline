"""Apply Scrubline studio overrides (overrides.json) to generated composition HTML, so renders match the studio.

overrides.json:
  { "text":   { "<element id>": "new text" },            the element's leading text (and <br>s) is replaced; a newline is a <br>
    "styles": { "<element id>": { "color": "#hex", "fontFamily": "\"Instrument Serif\"", "fontSize": "96px", "fontWeight": "700",
                                  "fontStyle": "italic", "letterSpacing": "2px", "lineHeight": "110px", "textAlign": "center",
                                  "textTransform": "uppercase", "x": "12px", "y": "-40px", "scale": "1.2", "rotate": "5deg" } },
                                                          inline, !important; x/y/scale/rotate are the CSS translate/scale/rotate
                                                          properties, set once GSAP has read the element (see PLACE_JS)
    "tokens": { "--brand-accent": "#hex" },             CSS custom properties for the whole film
    "timing": { "<scene>:<element id>": 0.326 },        shift every tween of that layer by N seconds
    "duration": { "<scene>:<element id>": 0.55 },       the layer's new length: its tweens keep their order and scale to fit
    "audio":  { "assets/audio/music.mp3": { "gainDb": -3, "fadeIn": 0, "fadeOut": 0.6, "muted": false, "offset": 0 },
                "<scene>:<audio id>": { ... } } }          level, fades, mute and start of the music (by path) or a scene's audio

The generators call apply() on every file they write. Elements are matched by id, which the generators keep stable.
"""
import json, os, re

def load(project_root):
    try:
        o = json.load(open(os.path.join(project_root, "overrides.json")))
    except (OSError, ValueError):
        return {"text": {}, "styles": {}, "tokens": {}, "timing": {}, "duration": {}, "audio": {}}
    return {k: o.get(k) or {} for k in ("text", "styles", "tokens", "timing", "duration", "audio")}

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
XFORM = ("x", "y", "scale", "rotate")

def _css_val(v):
    """A style value safe to put in a style attribute: no declaration breaks, no markup, no url()."""
    v = str(v).strip()
    if not v or len(v) > 200 or re.search(r'[;{}<>\\]|url\(|expression', v, re.I):
        return None
    return v.replace('"', "&quot;")

def _place(st):
    """The translate / scale / rotate declarations for an element's studio position, scale and rotation."""
    out = {}
    x, y = _css_val(st.get("x") or "") , _css_val(st.get("y") or "")
    if x or y:
        out["translate"] = "%s %s" % (x or "0px", y or "0px")
    for k in ("scale", "rotate"):
        v = _css_val(st.get(k) or "")
        if v:
            out[k] = v
    return out

# Position, scale and rotation use the CSS translate/scale/rotate properties, which compose with the transform GSAP animates.
# GSAP folds those properties into its own transform the first time it reads an element, so they're set only after the
# scene's timeline is registered and GSAP has read each element (gsap.getProperty). Runs inside the scene file, before the
# scene's own script; the Scrubline studio sets window.__scrublineLive and applies them itself.
PLACE_JS = ("<script>(function(){if(window.__scrublineLive)return;var P=%s,K=%s,T=window.__timelines=window.__timelines||{},v,"
            "d=Object.getOwnPropertyDescriptor(T,K);function pl(){Object.keys(P).forEach(function(id){var el=document.getElementById(id);if(!el)return;"
            "try{window.gsap&&gsap.getProperty(el,'x')}catch(e){}Object.keys(P[id]).forEach(function(p){el.style.setProperty(p,P[id][p],'important')});});}"
            "Object.defineProperty(T,K,{configurable:true,enumerable:true,get:function(){return d&&d.get?d.get():v},"
            "set:function(tl){if(d&&d.set)d.set(tl);else v=tl;pl();}});})();</script>\n  ")

def _esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

def apply(html, ov, is_index=False):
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
    if m:
        cid = m.group(1)
        place = {}
        for eid, st in ov["styles"].items():
            if isinstance(st, dict) and re.search(r'\bid="%s"' % re.escape(eid), html):
                p = _place(st)
                if p:
                    place[eid] = p
        i = html.rfind("<script>")
        if place and i >= 0:
            html = html[:i] + PLACE_JS % (json.dumps(place).replace("</", "<\\/"), json.dumps(cid)) + html[i:]
    if ov.get("audio"):
        if is_index:
            src_of = lambda tag: (re.search(r'\bsrc="([^"]+)"', tag) or [None, None])[1]
            html = _audio(html, src_of, ov)
        elif m:
            cid = m.group(1)
            id_of = lambda tag: (lambda i: cid + ":" + i.group(1) if i else None)(re.search(r'\bid="([^"]+)"', tag))
            html = _audio(html, id_of, ov)
    if is_index and ov["tokens"]:
        css = ":root { %s }" % "; ".join("%s: %s" % (k, v) for k, v in ov["tokens"].items())
        html = html.replace("</style>", "      /* Scrubline studio overrides */\n      %s\n    </style>" % css, 1)
    return html
