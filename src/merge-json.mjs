#!/usr/bin/env node
// Git merge driver for Scrubline's JSON files (registered by GitHub-mode sessions in .git/config, never committed):
//   node merge-json.mjs <base> <ours> <theirs> <path>      (git passes %O %A %B %P; the result is written to <ours>)
// .scrubline/comments.json: comments are matched by id; replies are unioned; a changed status or text wins over an
//   unchanged one ("theirs", the studio, wins if both changed). overrides.json: each key merges three ways.
// Exit 0 = merged, 1 = conflict (git then leaves the usual conflict for a person).
import fs from "node:fs";

const [, , O, A, B, P = ""] = process.argv;
const read = (f, d) => { try { const s = fs.readFileSync(f, "utf8"); return s.trim() ? JSON.parse(s) : d; } catch (e) { if (e.code === "ENOENT") return d; throw e; } };
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
/** three-way pick: the side that changed from base; theirs if both did */
const pick = (b, a, t) => (same(a, b) ? t : same(t, b) ? a : t);

function mergeComments(base, ours, theirs) {
  const byId = (l) => new Map((Array.isArray(l) ? l : []).map((c) => [c.id, c]));
  const b = byId(base), a = byId(ours), t = byId(theirs);
  const ids = [...new Set([...a.keys(), ...t.keys()])];
  const out = [];
  for (const id of ids) {
    const cb = b.get(id), ca = a.get(id), ct = t.get(id);
    if (!ca || !ct) {                                                   // only one side has it: keep it, unless the other side deleted it
      const one = ca || ct;
      if (cb && same(one, cb)) continue;                                // deleted on the other side, unchanged here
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

function mergeOverrides(base, ours, theirs) {
  const out = {};
  for (const bucket of new Set(["text", "styles", "tokens", "timing", ...Object.keys(ours || {}), ...Object.keys(theirs || {})])) {
    const b = base?.[bucket] || {}, a = ours?.[bucket] || {}, t = theirs?.[bucket] || {};
    const o = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(t)])) {
      const v = pick(b[k], a[k], t[k]);
      if (v !== undefined) o[k] = v;
    }
    out[bucket] = o;
  }
  return out;
}

try {
  const comments = /(^|\/)\.scrubline\/comments\.json$/.test(P) || Array.isArray(read(A, null)) || Array.isArray(read(B, null));
  const merged = comments ? mergeComments(read(O, []), read(A, []), read(B, []))
                          : mergeOverrides(read(O, {}), read(A, {}), read(B, {}));
  fs.writeFileSync(A, JSON.stringify(merged, null, 2) + "\n");
  process.exit(0);
} catch (e) {
  process.stderr.write(`scrubline merge driver: ${P}: ${e.message}\n`);
  process.exit(1);
}
