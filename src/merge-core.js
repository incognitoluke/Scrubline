// Scrubline's three-way merges for its two data files. Pure functions, no dependencies, shared by:
//   - the git merge driver (src/merge-json.mjs), when Claude's clone and the studio both changed a file;
//   - the hosted studio's broker (served as /merge-core.js), when held studio edits meet a newer overrides.json on GitHub.
// An ES module; loaded in a page it also sets window.ScrublineMerge.

const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
export const BUCKETS = ["text", "styles", "tokens", "timing"];

/**
 * overrides.json, key by key: a key changed on one side only takes that side; changed on both to different values is a
 * conflict, reported in `conflicts` ({ bucket, key, base, ours, theirs }; undefined = removed) and resolved in `merged`
 * as "theirs" (the git driver's rule: the studio wins). Callers that ask the user overwrite those keys themselves.
 */
export function mergeOverrides(base, ours, theirs) {
  const merged = {}, conflicts = [];
  for (const bucket of new Set([...BUCKETS, ...Object.keys(obj(ours)), ...Object.keys(obj(theirs))])) {
    const b = obj(obj(base)[bucket]), a = obj(obj(ours)[bucket]), t = obj(obj(theirs)[bucket]);
    const out = {};
    for (const key of new Set([...Object.keys(a), ...Object.keys(t)])) {
      const bv = b[key], av = a[key], tv = t[key];
      let v;
      if (same(av, bv)) v = tv;                       // only theirs changed (or nobody did)
      else if (same(tv, bv) || same(av, tv)) v = av;  // only ours changed, or both made the same change
      else { v = tv; conflicts.push({ bucket, key, base: bv, ours: av, theirs: tv }); }
      if (v !== undefined) out[key] = v;
    }
    merged[bucket] = out;
  }
  return { merged, conflicts };
}

/** What changed from `a` to `b`: [{ bucket, key, from, to }] (undefined = absent). */
export function diffOverrides(a, b) {
  const out = [];
  for (const bucket of new Set([...BUCKETS, ...Object.keys(obj(a)), ...Object.keys(obj(b))])) {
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
    const seen = new Set(), replies = [];
    for (const r of [...(ca.replies || []), ...(ct.replies || [])]) { const k = JSON.stringify([r.author, r.text, r.at]); if (!seen.has(k)) { seen.add(k); replies.push(r); } }
    if (ca.replies || ct.replies) m.replies = replies.sort((x, y) => String(x.at).localeCompare(String(y.at)));
    out.push(m);
  }
  return out;
}

if (typeof window !== "undefined") window.ScrublineMerge = Object.freeze({ mergeOverrides, diffOverrides, mergeComments, BUCKETS });
