"""Apply Scrubline studio overrides (overrides.json) to generated composition HTML, so renders match the studio.

overrides.json:
  { "text":   { "<element id>": "new text" },            first text run of the element is replaced
    "styles": { "<element id>": { "color": "#hex" } },   inline colour, !important
    "tokens": { "--brand-accent": "#hex" },             CSS custom properties for the whole film
    "timing": { "<scene>:<element id>": 0.326 } }        shift every tween of that layer by N seconds

The generators call apply() on every file they write. Elements are matched by id, which the generators keep stable.
"""
import json, os, re

def load(project_root):
    try:
        o = json.load(open(os.path.join(project_root, "overrides.json")))
    except (OSError, ValueError):
        return {"text": {}, "styles": {}, "tokens": {}, "timing": {}}
    return {"text": o.get("text") or {}, "styles": o.get("styles") or {}, "tokens": o.get("tokens") or {}, "timing": o.get("timing") or {}}

# Runs inside a scene file, before the scene's own script: when the scene registers its timeline on
# window.__timelines, every tween whose target (or its nearest ancestor with an id) is a retimed layer
# moves by that layer's offset. The Scrubline studio sets window.__scrublineLive and applies the offsets itself.
RETIME_JS = ("<script>(function(){if(window.__scrublineLive)return;var D=%s,K=%s,T=window.__timelines=window.__timelines||{},v;"
             "function sh(tl){tl.getChildren(true,true,false).forEach(function(tw){var t=[];try{t=tw.targets()}catch(e){}"
             "for(var i=0;i<t.length;i++){var el=t[i];if(!(el instanceof Element))continue;var h=el.id?el:el.closest('[id]');"
             "if(h&&Object.prototype.hasOwnProperty.call(D,h.id)){tw.startTime(tw.startTime()+D[h.id]);break;}}});}"
             "Object.defineProperty(T,K,{configurable:true,enumerable:true,get:function(){return v},set:function(tl){if(tl&&tl.getChildren)sh(tl);v=tl;}});})();</script>\n  ")

def _esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

def apply(html, ov, is_index=False):
    for eid, txt in ov["text"].items():
        # <tag ... id="eid" ...>TEXT  -> replace the first text run after the opening tag
        html = re.sub(r'(<[a-zA-Z0-9]+\b[^>]*\bid="%s"[^>]*>)([^<]*)' % re.escape(eid), lambda m: m.group(1) + _esc(txt), html, count=1)
    for eid, st in ov["styles"].items():
        if not st.get("color"):
            continue
        decl = "color: %s !important" % st["color"]
        def add_style(m):
            tag = m.group(0)
            if 'style="' in tag:
                return tag.replace('style="', 'style="%s; ' % decl, 1)
            return tag[:-1] + ' style="%s">' % decl
        html = re.sub(r'<[a-zA-Z0-9]+\b[^>]*\bid="%s"[^>]*>' % re.escape(eid), add_style, html, count=1)
    m = re.search(r'data-composition-id="([\w-]+)"', html)
    if not is_index and m and ov.get("timing"):
        cid = m.group(1)
        shifts = {k.split(":", 1)[1]: float(v) for k, v in ov["timing"].items() if k.startswith(cid + ":") and float(v)}
        i = html.rfind("<script>")
        if shifts and i >= 0:
            html = html[:i] + RETIME_JS % (json.dumps(shifts), json.dumps(cid)) + html[i:]
    if is_index and ov["tokens"]:
        css = ":root { %s }" % "; ".join("%s: %s" % (k, v) for k, v in ov["tokens"].items())
        html = html.replace("</style>", "      /* Scrubline studio overrides */\n      %s\n    </style>" % css, 1)
    return html
