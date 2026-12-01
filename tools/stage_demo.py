#!/usr/bin/env python3
"""Package a static, hostable demo of the Scrubline studio for one project (no server needed).

    python3 tools/stage_demo.py examples/northstar-launch OUT_DIR     ->  OUT_DIR/scrubline.html + files

The demo runs the full studio with window.SCRUBLINE_STATIC = true: project data comes from frozen JSON, and edits
and comments are saved in the viewer's browser. Live reload and the MCP server need the real server.
Each format's index.html and compositions/ go under f-<format>/; every other project file keeps its path,
because compositions reference assets relative to the page.
"""
import json, os, re, shutil, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import overrides  # noqa: E402  (scene_mounts: the root page read as the studio reads it)

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
SKIP = {"dist", ".scrubline", "node_modules", ".hyperframes", "renders", ".git"}

def formats(project):
    out = []
    for base in [""] + sorted(d + "/" for d in os.listdir(project) if os.path.isdir(os.path.join(project, d)) and d not in SKIP and not d.startswith(".")):
        f = os.path.join(project, base, "index.html")
        if not os.path.exists(f):
            continue
        h = open(f, encoding="utf-8").read()
        def read(rel, d=os.path.join(project, base)):
            try:
                return open(os.path.join(d, rel), encoding="utf-8").read()
            except OSError:
                return None
        _, main, mounts = overrides.scene_mounts(h, read)          # as the studio reads it (src/compositions.js)
        try:
            w, hh, dur = int(main["data-width"]), int(main["data-height"]), float(main["data-duration"])
        except (TypeError, KeyError, ValueError):
            continue
        scenes = [{"cid": x["cid"], "src": x["src"], "start": x["start"], "dur": x["dur"]} for x in mounts]
        fid = base.rstrip("/") or ("landscape" if w >= hh else "portrait")
        out.append({"id": fid, "folder": base, "base": f"f-{fid}/", "res": "", "width": w, "height": hh, "duration": dur, "scenes": scenes})
    return out

def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    project, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
    if os.path.isdir(out):
        shutil.rmtree(out)
    os.makedirs(out)
    fmts = formats(project)
    fmt_dirs = {f["folder"].rstrip("/") for f in fmts if f["folder"]}
    for root, dirs, files in os.walk(project):          # shared files (assets, beats, ...) keep their paths
        rel = os.path.relpath(root, project)
        dirs[:] = [d for d in dirs if d not in SKIP and not (rel == "." and (d in fmt_dirs or d == "compositions"))]
        for f in files:
            if rel == "." and (f == "index.html" or f.startswith(".") or f in ("package.json", "package-lock.json")):
                continue
            os.makedirs(os.path.join(out, rel), exist_ok=True); shutil.copy2(os.path.join(root, f), os.path.join(out, rel, f))
    for f in fmts:                                       # each format's root + scenes under f-<id>/
        src = os.path.join(project, f["folder"]); dst = os.path.join(out, f["base"])
        os.makedirs(os.path.join(dst, "compositions"), exist_ok=True)
        shutil.copy2(os.path.join(src, "index.html"), os.path.join(dst, "index.html"))
        for c in os.listdir(os.path.join(src, "compositions")):
            if c.endswith(".html"):
                shutil.copy2(os.path.join(src, "compositions", c), os.path.join(dst, "compositions", c))
    os.makedirs(os.path.join(out, "studio"), exist_ok=True)
    for f in ("app.js", "app.css"):
        shutil.copy2(os.path.join(REPO, "public", f), os.path.join(out, "studio", f))
    used = {}
    for f in fmts:
        for s in f["scenes"]:
            for a in re.findall(r'(assets/[^"\')\s]+\.(?:jpg|jpeg|png|webp|gif|svg|mp4|webm|mov|mp3|wav))', open(os.path.join(out, f["base"], s["src"]), encoding="utf-8").read()):
                used.setdefault(a, set()).add(s["cid"])
    assets = [{"path": p, "size": os.path.getsize(os.path.join(out, p)) if os.path.exists(os.path.join(out, p)) else 0, "scenes": sorted(sc)} for p, sc in sorted(used.items())]
    os.makedirs(os.path.join(out, "api"), exist_ok=True)
    for f in fmts:
        f.pop("folder")
    json.dump({"name": os.path.basename(project), "formats": fmts}, open(os.path.join(out, "api", "project.json"), "w"))
    json.dump(assets, open(os.path.join(out, "api", "assets.json"), "w"))
    def load(name, dflt):
        try: return json.load(open(os.path.join(project, name)))
        except (OSError, ValueError): return dflt
    json.dump(load("overrides.json", {"text": {}, "styles": {}, "tokens": {}, "timing": {}}), open(os.path.join(out, "api", "overrides.json"), "w"))
    json.dump(load(os.path.join(".scrubline", "comments.json"), []), open(os.path.join(out, "api", "comments.json"), "w"))
    page = open(os.path.join(REPO, "public", "index.html"), encoding="utf-8").read()
    body = re.search(r"<body>(.*)</body>", page, re.S).group(1).replace(
        '<script src="/studio/app.js"></script>', '<script>window.SCRUBLINE_STATIC = true;</script>\n<script src="studio/app.js"></script>')
    open(os.path.join(out, "scrubline.html"), "w", encoding="utf-8").write(
        '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">\n'
        '<title>Scrubline Studio</title>\n<link rel="stylesheet" href="studio/app.css" data-scrubline-ui>\n</head><body>' + body + "</body></html>\n")
    n = sum(len(fs) for _, _, fs in os.walk(out))
    print(f"{n} files -> {os.path.join(out, 'scrubline.html')}")

if __name__ == "__main__":
    main()
