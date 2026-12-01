// How Scrubline reads a Hyperframes root page (index.html): the main composition's size and length, the scenes it mounts
// (sub-compositions, `data-composition-src`) and the timed clips authored straight in it. Pure and dependency-free:
// src/studio.mjs uses it, hosted/scenes.js carries the same code (it runs as a classic script on the scenes origin),
// and tools/overrides.py / tools/stage_demo.py follow the same rules in Python.
//
// Hyperframes doesn't fix the order or layout of attributes, so neither does this: a mount may put each attribute on its
// own line (as Hyperframes' own skills and formatters do), leave out data-composition-id (the scene file's root carries
// it), data-start (0) or data-duration (the scene file's, else the rest of the film), and write its src as "./x.html".

/** A tag's attributes, lower-cased names; values unquoted. */
export function attrsOf(tag) {
  const o = {};
  const body = String(tag).replace(/^<[a-z][\w-]*/i, "").replace(/\/?>$/, "");
  for (const m of body.matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) o[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  return o;
}
/** Every opening tag in the page's markup (comments, scripts, styles and templates left out), in document order. */
export function tagsOf(html) {
  const text = String(html).replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, "");
  return [...text.matchAll(/<([a-z][\w-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)].map((m) => ({ name: m[1].toLowerCase(), tag: m[0], attrs: attrsOf(m[0]) }));
}
const num = (v) => (v != null && v !== "" && isFinite(+v) ? +v : null);
const cidOk = (s) => (s && /^[\w-]+$/.test(s) ? s : null);
/** A scene file's own composition id (its root's data-composition-id) and length, if it says. */
export function sceneFileInfo(html) {
  if (html == null) return { cid: null, dur: null };
  const root = tagsOf(String(html).replace(/<\/?template\b[^>]*>/gi, "")).find((t) => t.attrs["data-composition-id"] != null);
  return { cid: cidOk(root && root.attrs["data-composition-id"]), dur: num(root && root.attrs["data-duration"]) };
}
/** A mount's src as a path relative to the page's folder ("./a.html" -> "a.html"); null for URLs or paths that leave it. */
export function sceneSrc(src) {
  const s = String(src || "").trim().replace(/^\.\//, "");
  if (!s || /^[a-z][\w+.-]*:|^\/|\\/i.test(s) || s.split("/").some((x) => x === ".." || x === ".")) return null;
  return s;
}

/**
 * Parse a root page. `read(rel)` returns a file of the same folder as text (or null), used for scenes whose mount has no
 * composition id or length. Returns null when the page has no main composition, else
 *   { width, height, duration, scenes: [{ cid, src, start, dur }], rootLayers, clips: [{ id, tag, start, dur, src }] }
 * Scenes are in document order and may overlap (captions over the whole film, a title over its first seconds).
 */
export function parseRoot(html, read = () => null) {
  const tags = tagsOf(html);
  const main = tags.find((t) => t.attrs["data-composition-id"] === "main");
  if (!main) return null;
  const width = num(main.attrs["data-width"]), height = num(main.attrs["data-height"]), duration = num(main.attrs["data-duration"]);
  if (!width || !height || duration == null) return null;
  const scenes = [], seen = new Set();
  for (const t of tags) {
    if (t === main || t.attrs["data-composition-src"] == null) continue;
    const src = sceneSrc(t.attrs["data-composition-src"]); if (!src) continue;
    const info = t.attrs["data-composition-id"] && t.attrs["data-duration"] != null ? { cid: null, dur: null } : sceneFileInfo(read(src));
    let cid = cidOk(t.attrs["data-composition-id"]) || info.cid || cidOk(t.attrs.id) || cidOk(src.split("/").pop().replace(/\.html?$/i, "").replace(/[^\w-]+/g, "-")) || "scene";
    for (let i = 2; seen.has(cid); i++) cid = cid.replace(/-\d+$/, "") + "-" + i;   // the same file mounted twice
    seen.add(cid);
    const start = num(t.attrs["data-start"]) ?? 0;
    const dur = num(t.attrs["data-duration"]) ?? info.dur ?? Math.max(0, +(duration - start).toFixed(3));
    scenes.push({ cid, src, start, dur });
  }
  return { width, height, duration, scenes, rootLayers: rootHasLayers(html), clips: clipsOf(tags, main) };
}

/** Timed elements authored in the root page itself (video, images, titles: anything with data-start), not scene mounts. */
function clipsOf(tags, main) {
  return tags.filter((t) => t !== main && t.attrs["data-start"] != null && t.attrs["data-composition-src"] == null && t.attrs["data-composition-id"] == null)
    .slice(0, 200).map((t) => ({ id: t.attrs.id || null, tag: t.name, start: num(t.attrs["data-start"]) ?? 0, dur: num(t.attrs["data-duration"]), ...(t.attrs.src ? { src: t.attrs.src } : {}) }));
}

/**
 * Does a root composition (index.html) draw anything itself, beyond its music, scene mounts and scripts? Projects that
 * put their photos, captions and main timeline straight in `main` get them as a whole-film scene in the studio.
 */
export function rootHasLayers(html) {
  const body = (String(html).match(/<body[^>]*>([\s\S]*)<\/body>/i) || [, String(html)])[1]
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|template|audio|noscript)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<audio\b[^>]*>/gi, "")
    .replace(/<([a-z][\w-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*\bdata-composition-src\s*=(?:[^>"']|"[^"]*"|'[^']*')*>\s*<\/\1\s*>/gi, "");
  return (body.match(/<[a-z][\w-]*\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi) || []).some((t) => attrsOf(t)["data-composition-id"] !== "main");
}
