#!/usr/bin/env node
// Git merge driver for Scrubline's JSON files (registered by GitHub-mode sessions in .git/config, never committed):
//   node merge-json.mjs <base> <ours> <theirs> <path>      (git passes %O %A %B %P; the result is written to <ours>)
// .scrubline/comments.json: comments are matched by id; replies are unioned; a changed status or text wins over an
//   unchanged one ("theirs", the studio, wins if both changed). overrides.json: each key merges three ways ("theirs"
//   wins a key both sides changed). The merges themselves are in src/merge-core.js, shared with the hosted studio.
// Exit 0 = merged, 1 = conflict (git then leaves the usual conflict for a person).
import fs from "node:fs";
import { mergeComments, mergeOverrides } from "./merge-core.js";

const [, , O, A, B, P = ""] = process.argv;
const read = (f, d) => { try { const s = fs.readFileSync(f, "utf8"); return s.trim() ? JSON.parse(s) : d; } catch (e) { if (e.code === "ENOENT") return d; throw e; } };

try {
  const comments = /(^|\/)\.scrubline\/comments\.json$/.test(P) || Array.isArray(read(A, null)) || Array.isArray(read(B, null));
  const merged = comments ? mergeComments(read(O, []), read(A, []), read(B, []))
                          : mergeOverrides(read(O, {}), read(A, {}), read(B, {})).merged;
  fs.writeFileSync(A, JSON.stringify(merged, null, 2) + "\n");
  process.exit(0);
} catch (e) {
  process.stderr.write(`scrubline merge driver: ${P}: ${e.message}\n`);
  process.exit(1);
}
