// Scrubline's three-way merges for its two data files. Pure functions, no dependencies, shared by:
//   - the git merge driver (src/merge-json.mjs), when Claude's clone and the studio both changed a file;
//   - the hosted studio's broker (served as /merge-core.js), when held studio edits meet a newer overrides.json on GitHub.
// An ES module; loaded in a page it also sets window.ScrublineMerge.

const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
export const BUCKETS = ["text", "styles", "tokens", "timing", "duration", "audio"];
/** Layout and timeline edits, kept per format: { <bucket>: { <format id>: { "scene:id": value } } }; `hidden` holds a list per format. */
export const FORMAT_BUCKETS = ["transform", "box", "hidden", "trim", "scenes", "keyframes", "inserts"];
const isFB = (b) => FORMAT_BUCKETS.includes(b);
/** A format bucket's entries for one format, as a map (a hidden list becomes { key: true }). */
const entries = (o, bucket, fmt) => { const v = obj(obj(o)[bucket])[fmt]; return bucket === "hidden" ? Object.fromEntries((Array.isArray(v) ? v : []).filter((k) => typeof k === "string").map((k) => [k, true])) : obj(v); };
/** Read and write one edit, whatever its bucket: c = { bucket, key } or { bucket, format, key }. Shared with the broker's conflict dialog. */
export function getEdit(o, c) { return c.format != null ? entries(o, c.bucket, c.format)[c.key] : obj(obj(o)[c.bucket])[c.key]; }
export function setEdit(o, c, v) {
  if (c.format == null) { o[c.bucket] = obj(o[c.bucket]); if (v === undefined) delete o[c.bucket][c.key]; else o[c.bucket][c.key] = v; return o; }
  o[c.bucket] = { ...obj(o[c.bucket]) };
  const m = entries(o, c.bucket, c.format); if (v === undefined) delete m[c.key]; else m[c.key] = c.bucket === "hidden" ? true : v;
  const out = c.bucket === "hidden" ? Object.keys(m).sort() : m;
  if (c.bucket === "hidden" ? out.length : Object.keys(out).length) o[c.bucket][c.format] = out; else delete o[c.bucket][c.format];
  return o;
}

/**
 * overrides.json, key by key: a key changed on one side only takes that side; changed on both to different values is a
 * conflict, reported in `conflicts` ({ bucket, key, base, ours, theirs }; undefined = removed) and resolved in `merged`
 * as "theirs" (the git driver's rule: the studio wins). Callers that ask the user overwrite those keys themselves.
 */
export function mergeOverrides(base, ours, theirs) {
  const merged = {}, conflicts = [];
  for (const bucket of new Set([...BUCKETS, ...Object.keys(obj(ours)), ...Object.keys(obj(theirs))])) {
    if (isFB(bucket)) {                                  // per format, then key by key, like the other buckets
      const out = {};
      for (const fmt of new Set([...Object.keys(obj(obj(ours)[bucket])), ...Object.keys(obj(obj(theirs)[bucket]))])) {
        const b = entries(base, bucket, fmt), a = entries(ours, bucket, fmt), t = entries(theirs, bucket, fmt), m = {};
        for (const key of new Set([...Object.keys(a), ...Object.keys(t)])) {
          const bv = b[key], av = a[key], tv = t[key]; let v;
          if (same(av, bv)) v = tv; else if (same(tv, bv) || same(av, tv)) v = av;
          else if (bucket === "keyframes" && (v = mergeProps(obj(bv), av, tv)) !== undefined) { if (!Object.keys(v).length) v = undefined; }   // keys per property: Tilt X and Opacity both win
          else { v = tv; conflicts.push({ bucket, format: fmt, key, base: bv, ours: av, theirs: tv }); }
          if (v !== undefined) m[key] = v;
        }
        const val = bucket === "hidden" ? Object.keys(m).sort() : m;
        if (bucket === "hidden" ? val.length : Object.keys(val).length) out[fmt] = val;
      }
      if (Object.keys(out).length) merged[bucket] = out;
      continue;
    }
    const b = obj(obj(base)[bucket]), a = obj(obj(ours)[bucket]), t = obj(obj(theirs)[bucket]);
    const out = {};
    for (const key of new Set([...Object.keys(a), ...Object.keys(t)])) {
      const bv = b[key], av = a[key], tv = t[key];
      let v;
      if (same(av, bv)) v = tv;                       // only theirs changed (or nobody did)
      else if (same(tv, bv) || same(av, tv)) v = av;  // only ours changed, or both made the same change
      else if ((bucket === "styles" || bucket === "audio") && (v = mergeProps(obj(bv), av, tv)) !== undefined) { if (!Object.keys(v).length) v = undefined; }   // a style edit per property; a sound per field (clips as a whole)
      else { v = tv; conflicts.push({ bucket, key, base: bv, ours: av, theirs: tv }); }
      if (v !== undefined) out[key] = v;
    }
    merged[bucket] = out;
  }
  return { merged, conflicts };
}

/** One element's styles (or keyframes), property by property; undefined when both sides changed the same property differently. */
function mergeProps(b, a, t) {
  if (a !== undefined && (!a || typeof a !== "object" || Array.isArray(a))) return undefined;
  if (t !== undefined && (!t || typeof t !== "object" || Array.isArray(t))) return undefined;
  a = obj(a); t = obj(t);
  const out = {};
  for (const p of new Set([...Object.keys(a), ...Object.keys(t)])) {
    const pb = b[p], pa = a[p], pt = t[p];
    let v;
    if (same(pa, pb)) v = pt; else if (same(pt, pb) || same(pa, pt)) v = pa; else return undefined;
    if (v !== undefined) out[p] = v;
  }
  return out;
}

/** What changed from `a` to `b`: [{ bucket, key, from, to }] (undefined = absent). */
export function diffOverrides(a, b) {
  const out = [];
  for (const bucket of new Set([...BUCKETS, ...Object.keys(obj(a)), ...Object.keys(obj(b))])) {
    if (isFB(bucket)) {
      for (const fmt of new Set([...Object.keys(obj(obj(a)[bucket])), ...Object.keys(obj(obj(b)[bucket]))])) {
        const x = entries(a, bucket, fmt), y = entries(b, bucket, fmt);
        for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) if (!same(x[key], y[key])) out.push({ bucket, format: fmt, key, from: x[key], to: y[key] });
      }
      continue;
    }
    const x = obj(obj(a)[bucket]), y = obj(obj(b)[bucket]);
    for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) if (!same(x[key], y[key])) out.push({ bucket, key, from: x[key], to: y[key] });
  }
  return out;
}

/** .scrubline/comments.json: comments matched by id; replies unioned; a changed field wins over an unchanged one (theirs if both). */
export function mergeComments(base, ours, theirs) {
  const pick = (b, a, t) => (same(a, b) ? t : same(t, b) ? a : t);
  const byId = (l) => new Map((Array.isArray(l) ? l : []).map((c) => [c.id, c]));
  const b = byId(base), a = byId(ours), t = byId(theirs);
  const out = [];
  for (const id of new Set([...a.keys(), ...t.keys()])) {
    const cb = b.get(id), ca = a.get(id), ct = t.get(id);
    if (!ca || !ct) {                                 // only one side has it: keep it, unless the other side deleted it
      const one = ca || ct;
      if (cb && same(one, cb)) continue;
      out.push(one); continue;
    }
    const m = { ...ca };
    for (const k of new Set([...Object.keys(ca), ...Object.keys(ct)])) if (k !== "replies") m[k] = pick(cb?.[k], ca[k], ct[k]);
    if (!same(ca.status, cb?.status) && !same(ct.status, cb?.status) && !same(ca.status, ct.status)) {
      // both sides changed the status: a newer reopen wins; otherwise resolved beats fixed beats open
      const win = statusWinner(ca, ct);
      m.status = win.status; if (win.statusAt !== undefined) m.statusAt = win.statusAt;
      if (m.status !== "open" || win.claim === undefined) delete m.claim; else m.claim = win.claim;
    }
    const seen = new Set(), replies = [];
    for (const r of [...(ca.replies || []), ...(ct.replies || [])]) { const k = JSON.stringify([r.author, r.text, r.at]); if (!seen.has(k)) { seen.add(k); replies.push(r); } }
    if (ca.replies || ct.replies) m.replies = replies.sort((x, y) => String(x.at).localeCompare(String(y.at)));
    out.push(m);
  }
  return numbered(out);
}

/** Comment statuses: open (a person posted it, or reopened it) → fixed (Claude replied with a fix: "Fixed · check it") → resolved (a person confirmed). */
export const STATUSES = ["open", "fixed", "resolved"];
const RANK = { open: 0, fixed: 1, resolved: 2 };
function statusWinner(a, b) {
  const ta = Date.parse(a.statusAt || "") || 0, tb = Date.parse(b.statusAt || "") || 0;
  if (a.status === "open" && ta > tb) return a;
  if (b.status === "open" && tb > ta) return b;
  return (RANK[a.status] ?? -1) >= (RANK[b.status] ?? -1) ? a : b;
}
/** `n` is a comment's display number (pin 5 = marker 5 = thread 5). Two comments added at once can't share one (the
 *  later gets the next free number), and a comment without one (older files, or one written by hand) gets the next
 *  numbers by age. Every writer of comments.json runs this, and the studio numbers the same way when it reads one. */
export function numbered(list) {
  if (!Array.isArray(list)) return list;
  const seen = new Set(); let max = 0;
  for (const c of list) if (c?.kind === "marker") delete c.n; else if (Number.isInteger(c?.n)) max = Math.max(max, c.n);   // markers have no number
  const order = list.filter((c) => c?.kind !== "marker").map((c, i) => [c, i]).sort((x, y) => String(x[0]?.created || "").localeCompare(String(y[0]?.created || "")) || x[1] - y[1]);
  for (const [c] of order) { if (!c || typeof c !== "object" || !Number.isInteger(c.n)) continue; if (seen.has(c.n)) c.n = ++max; seen.add(c.n); }
  for (const [c] of order) if (c && typeof c === "object" && !Number.isInteger(c.n)) c.n = ++max;
  return list;
}
/** The next display number for a new comment (after numbered() has run on the list). */
export const nextN = (list) => { const l = Array.isArray(list) ? list : [];
  return l.reduce((m, c) => Math.max(m, Number.isInteger(c?.n) ? c.n : 0), 0) + l.filter((c) => c && c.kind !== "marker" && !Number.isInteger(c.n)).length + 1; };
/** A marker on the ruler (docs/studio-editor/02 §5.1): kept in comments.json with kind "marker", merged by id like a comment,
 *  never numbered, never a review comment (scrubline_comments leaves markers out). The writable fields, cleaned. */
export const MARKER_COLORS = ["yellow", "red", "orange", "green", "blue", "purple"];
export const markerOf = (v) => ({ kind: "marker", t: +Math.max(0, Math.min(1e5, +v?.t || 0)).toFixed(3), format: String(v?.format ?? "").slice(0, 60), label: String(v?.label ?? "").slice(0, 80),
  color: MARKER_COLORS.includes(v?.color) ? v.color : "yellow" });

// ---------------------------------------------------------------- inserts and requests (docs/studio-editor/07-structural-edits.md)
/** Layers the studio adds to a scene, per format: inserts.<format>["<scene>:ins-<n>"] = { kind, src, text, style, at, dur, box, z }. */
export const INSERT_KINDS = ["image", "video", "text", "shape"];
export const INSERT_KEY = /^[\w-]+:ins-\d+(?:-[a-z0-9]+)?$/;
/** The style properties an insert may set (camelCase → CSS), as the studio and tools/overrides.py write them. */
export const INSERT_STYLE = { color: "color", fontFamily: "font-family", fontSize: "font-size", fontWeight: "font-weight", fontStyle: "font-style", letterSpacing: "letter-spacing",
  lineHeight: "line-height", textAlign: "text-align", textTransform: "text-transform", backgroundColor: "background-color", borderRadius: "border-radius", objectFit: "object-fit", opacity: "opacity" };
/** A project file's path, relative to the project's root and inside it: no scheme, no leading slash, no "..", no hidden folder (.git, .scrubline). */
export const safeSrc = (s) => typeof s === "string" && s.length > 0 && s.length <= 300 && !/^[a-z][\w+.-]*:|^\/|\\|[\0-\x1f"<>]/i.test(s) && s.split("/").every((p) => p && p !== "." && p !== ".." && !p.startsWith("."));
const cssOk = (v) => typeof v === "string" && !!v.trim() && v.length <= 200 && !/[;{}<>\\]|url\(|expression/i.test(v);
const fin = (n, lo, hi) => typeof n === "number" && Number.isFinite(n) && n >= lo && n <= hi;
/** One insert, checked: a clean copy, or null when anything in it is off (an unknown field, a path outside the project, …). */
export function cleanInsert(v) {
  if (!v || typeof v !== "object" || Array.isArray(v) || !INSERT_KINDS.includes(v.kind)) return null;
  const out = { kind: v.kind };
  for (const [k, x] of Object.entries(v)) {
    if (k === "kind") continue;
    if (k === "src") { if (!safeSrc(x)) return null; out.src = x; }
    else if (k === "text") { if (typeof x !== "string" || x.length > 2000) return null; out.text = x; }
    else if (k === "at") { if (!fin(x, 0, 3600)) return null; out.at = x; }
    else if (k === "dur") { if (!fin(x, 0.04, 3600)) return null; out.dur = x; }
    else if (k === "z") { if (x !== "top" && x !== "bottom" && !(x && typeof x === "object" && typeof x.above === "string" && /^[\w-]{1,120}$/.test(x.above) && Object.keys(x).length === 1)) return null; out.z = x; }
    else if (k === "box") {
      if (!x || typeof x !== "object" || Array.isArray(x)) return null; out.box = {};
      for (const [bk, n] of Object.entries(x)) { if (!["x", "y", "w", "h"].includes(bk) || !fin(n, bk === "w" || bk === "h" ? 1 : -1e5, 1e5)) return null; out.box[bk] = n; }
    }
    else if (k === "style") {
      if (!x || typeof x !== "object" || Array.isArray(x)) return null; out.style = {};
      for (const [sk, sv] of Object.entries(x)) { if (!(sk in INSERT_STYLE) || !cssOk(sv)) return null; out.style[sk] = sv; }
    }
    else return null;
  }
  if ((out.kind === "image" || out.kind === "video") && !out.src) return null;
  return out;
}
/** The inserts bucket ({ <format>: { key: insert } }), checked; throws on anything that doesn't pass (the studio server and the broker refuse it). */
export function cleanInserts(b) {
  if (b == null) return {};
  if (typeof b !== "object" || Array.isArray(b)) throw new Error("Bad inserts.");
  const out = {};
  for (const [fmt, m] of Object.entries(b)) {
    if (!/^[\w-]{1,100}$/.test(fmt) || !m || typeof m !== "object" || Array.isArray(m)) throw new Error("Bad inserts format " + fmt + ".");
    const fo = {};
    for (const [key, v] of Object.entries(m)) { const c = INSERT_KEY.test(key) && cleanInsert(v); if (!c) throw new Error("Bad insert " + key + "."); fo[key] = c; }
    if (Object.keys(fo).length) out[fmt] = fo;
  }
  return out;
}
/** Typed requests to Claude: a comment's optional `request` ({ type, ...fields }). */
export const REQUEST_TYPES = ["new-scene", "edit-scene", "text-animation", "make-editable", "captions", "voice-over", "remove-background", "make-permanent", "variant", "storyboard", "storyboard-approve"];
/** A storyboard comment's target: "storyboard:<frame id>", or "storyboard:*" for the whole board (no point in the frame, no scene). */
export const isStoryboardTarget = (t) => typeof t === "string" && /^storyboard:(\*|[\w-]{1,64})$/.test(t);
/** A request, checked: a clean copy, or null. Fields are short strings, finite numbers, booleans or short lists of strings. */
export function cleanRequest(r) {
  if (!r || typeof r !== "object" || Array.isArray(r) || !REQUEST_TYPES.includes(r.type)) return null;
  const out = { type: r.type }; let n = 0;
  for (const [k, v] of Object.entries(r)) {
    if (k === "type" || v == null || v === "") continue;
    if (!/^[a-zA-Z]\w{0,23}$/.test(k) || ++n > 12) return null;
    if (typeof v === "string") { if (v.length > 1000) return null; out[k] = v; }
    else if (typeof v === "number") { if (!Number.isFinite(v)) return null; out[k] = v; }
    else if (typeof v === "boolean") out[k] = v;
    else if (Array.isArray(v) && v.length <= 50 && v.every((x) => typeof x === "string" && x.length <= 200)) out[k] = v.slice();
    else return null;
  }
  return out;
}

/** Marks a person drew over a storyboard frame with a comment: pen strokes, highlighter strokes and boxes, in frame
 *  fractions (0–1 across and down). A clean copy, or null when anything is off. */
export const MARK_KINDS = ["pen", "highlight", "box"];
export const MARK_COLORS = ["red", "yellow", "blue", "green"];
export function cleanMarks(v) {
  if (!Array.isArray(v) || v.length > 30) return null;
  const out = []; let total = 0;
  for (const m of v) {
    if (!m || typeof m !== "object" || Array.isArray(m) || !MARK_KINDS.includes(m.kind) || !Array.isArray(m.pts)) return null;
    if (Object.keys(m).some((k) => k !== "kind" && k !== "color" && k !== "pts")) return null;
    const color = m.color == null ? "red" : m.color; if (!MARK_COLORS.includes(color)) return null;
    const box = m.kind === "box", n = m.pts.length;
    if (n < (box ? 2 : 1) || n > (box ? 2 : 500) || (total += n) > 3000) return null;
    const pts = [];
    for (const p of m.pts) {
      if (!Array.isArray(p) || p.length !== 2 || !p.every((x) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1)) return null;
      pts.push([+p[0].toFixed(4), +p[1].toFixed(4)]);
    }
    out.push({ kind: m.kind, color, pts });
  }
  return out;
}

if (typeof window !== "undefined") window.ScrublineMerge = Object.freeze({ mergeOverrides, diffOverrides, mergeComments, numbered, nextN, markerOf, getEdit, setEdit, BUCKETS, FORMAT_BUCKETS, STATUSES,
  INSERT_KINDS, INSERT_KEY, INSERT_STYLE, REQUEST_TYPES, isStoryboardTarget, MARK_KINDS, MARK_COLORS, cleanMarks, safeSrc, cleanInsert, cleanInserts, cleanRequest });
