// Undo Claude's last changes on a comment (the studio's "Undo" on a Fixed comment's replies). No dependencies.
//
// With git, each work unit is its own commit, "Scrubline: <what> (fixes comment <id>)" (scrubline_unit_done), so undoing
// a change reverts that commit's project files (never .scrubline/: the comments and the plan stay as they are) and commits
// the result on the session branch: "Scrubline: undo … (reverts <sha>)". Later commits keep their changes: the revert is a
// three-way patch, and overrides.json is reverted key by key (merge-core), so the reviewer's later studio edits stay.
//
// Without git, scrubline_unit_start keeps a snapshot of the unit's files as they were before Claude edited them
// (<project>/.scrubline/undo/<unit>-<time>/: manifest.json, before/<files>), and scrubline_unit_done records how they
// were after (a hash per file, and overrides.json itself). Undo puts the "before" files back, unless a file changed
// again since (then it says so and changes nothing).
//
// Either way it goes back at most MAX changes per comment, newest first.
//
// restore(sha) is the Versions tab's "Restore this version": a new commit that puts the whole project back as it was in an
// earlier version, keeping every version in between in the history.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import * as G from "./git.mjs";
import { mergeOverrides } from "./merge-core.js";

export const MAX = 2;
const UNIT_SUBJECT = /^Scrubline: (.+) \(fixes comments? ([^)]+)\)$/;
const UNDO_SUBJECT = /\(reverts ([0-9a-f, ]+)\)$/;
const sha1 = (buf) => crypto.createHash("sha1").update(buf).digest("hex");
const hashOf = (f) => { try { return sha1(fs.readFileSync(f)); } catch { return null; } };
const readJSON = (s, d) => { try { return s && String(s).trim() ? JSON.parse(s) : d; } catch { return d; } };

// ---- snapshots (no git): written by the MCP server around a work unit
const undoDir = (project) => path.join(project, ".scrubline", "undo");
const inside = (project, rel) => { const f = path.resolve(project, rel); return f.startsWith(path.resolve(project) + path.sep) && !rel.split("/").includes(".scrubline") ? f : null; };

/** Before Claude edits a unit's files (no repository): copy them as they are. Returns the snapshot's id. */
export function snapshotBefore(project, unit) {
  const id = `${unit.id}-${Date.now().toString(36)}`, dir = path.join(undoDir(project), id), files = {};
  fs.mkdirSync(dir, { recursive: true });
  for (const rel of unit.files || []) {
    const src = inside(project, rel); if (!src) continue;
    const there = fs.existsSync(src) && fs.statSync(src).isFile(); files[rel] = there;
    if (there) { const to = path.join(dir, "before", rel); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(src, to); }
  }
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ unit: unit.id, title: unit.title, comment_ids: unit.comment_ids || [], files, started: new Date().toISOString(), done: null }, null, 2) + "\n");
  return id;
}
/** When the unit is done: how its files look now, so an undo can tell whether anything changed them since. */
export function snapshotAfter(project, id) {
  const dir = path.join(undoDir(project), String(id || "")), mf = path.join(dir, "manifest.json");
  const m = readJSON(fs.existsSync(mf) && fs.readFileSync(mf, "utf8"), null); if (!m) return;
  m.after = {}; for (const rel of Object.keys(m.files)) { const f = inside(project, rel); m.after[rel] = f ? hashOf(f) : null; }
  if ("overrides.json" in m.files && fs.existsSync(path.join(project, "overrides.json"))) fs.copyFileSync(path.join(project, "overrides.json"), path.join(dir, "after-overrides.json"));
  m.done = new Date().toISOString();
  fs.writeFileSync(mf, JSON.stringify(m, null, 2) + "\n");
}
/** Drop a snapshot (the unit failed: nothing of it was kept). */
export function snapshotDrop(project, id) { if (id) fs.rmSync(path.join(undoDir(project), String(id)), { recursive: true, force: true }); }

function snapshots(project) {
  let ents = []; try { ents = fs.readdirSync(undoDir(project), { withFileTypes: true }); } catch { return []; }
  return ents.filter((d) => d.isDirectory()).map((d) => ({ id: d.name, m: readJSON(fs.readFileSync(path.join(undoDir(project), d.name, "manifest.json"), "utf8"), null) }))
    .filter((x) => x.m && x.m.done && !x.m.undone).sort((a, b) => String(b.m.done).localeCompare(String(a.m.done)));
}

/**
 * createUndo({ project, repo, gitLock }) -> { list(ids), undo(id, steps, { beforeCommit }) }
 *   list: { [comment id]: [{ ref, label, at }] } newest first, at most MAX each: the changes an undo would take back
 *   undo: takes back the newest `steps` of them; beforeCommit() runs before the commit (the studio writes the comment there)
 */
export function createUndo({ project, repo = null, gitLock = (fn) => fn() }) {
  const PROJECT = path.resolve(project);
  const REL = repo ? path.relative(repo, PROJECT).split(path.sep).join("/") : null;
  const pre = REL && REL !== "." ? REL + "/" : "";
  const projPath = (rel) => pre + rel;

  async function commitsByComment() {
    const out = await G.git(repo, ["log", "-n", "300", "--format=%H%x00%s%x00%cI", "HEAD", "--", REL || "."], { allowFail: true });
    const rows = (out || "").split("\n").filter(Boolean).map((l) => { const [sha, subject, date] = l.split("\0"); return { sha, subject, date }; });
    const reverted = new Set(rows.flatMap((r) => { const m = r.subject.match(UNDO_SUBJECT); return m ? m[1].split(/[ ,]+/).filter(Boolean) : []; }));
    const by = {};
    for (const r of rows) {                                                 // newest first
      const m = r.subject.match(UNIT_SUBJECT); if (!m || [...reverted].some((x) => r.sha.startsWith(x))) continue;
      for (const id of m[2].split(/,\s*/)) (by[id] ||= []).push({ ref: r.sha, label: `${m[1]} (${r.sha.slice(0, 7)})`, at: r.date });
    }
    return by;
  }
  async function list(ids) {
    const by = repo ? await commitsByComment() : (() => { const b = {}; for (const s of snapshots(PROJECT)) for (const c of s.m.comment_ids) (b[c] ||= []).push({ ref: s.id, label: s.m.title, at: s.m.done }); return b; })();
    const out = {};
    for (const [id, l] of Object.entries(by)) if (!ids || ids.includes(id)) out[id] = l.slice(0, MAX);
    return out;
  }

  // ---- git: take back one unit commit in the working tree and index (the caller commits)
  async function revertCommit(sha, touched) {
    const files = ((await G.git(repo, ["diff-tree", "--no-commit-id", "--name-only", "-r", "--root", sha, "--", REL || "."])) || "").split("\n").filter(Boolean)
      .filter((f) => !f.slice(pre.length).split("/").includes(".scrubline"));
    const ov = projPath("overrides.json");
    const plain = files.filter((f) => f !== ov);
    if (files.includes(ov)) {                                               // key by key: Claude's keys go back, the reviewer's later edits stay
      const show = async (ref) => readJSON(await G.git(repo, ["show", `${ref}:${ov}`], { allowFail: true }), {});
      const cur = readJSON(fs.existsSync(path.join(repo, ov)) && fs.readFileSync(path.join(repo, ov), "utf8"), {});
      const { merged } = mergeOverrides(await show(sha), cur, await show(sha + "^"));
      fs.writeFileSync(path.join(repo, ov), JSON.stringify(merged, null, 2) + "\n");
      touched.add(ov);
    }
    if (!plain.length) return;
    const patch = await new Promise((ok, bad) => {
      const p = spawn("git", ["diff", "--binary", sha + "^", sha, "--", ...plain], { cwd: repo }); const chunks = [];
      p.stdout.on("data", (b) => chunks.push(b)); p.on("error", bad); p.on("close", (c) => (c ? bad(new Error("git diff " + c)) : ok(Buffer.concat(chunks))));
    });
    for (const f of plain) touched.add(f);
    await new Promise((ok, bad) => {
      const p = spawn("git", ["apply", "-R", "--3way", "--binary", "-"], { cwd: repo }); let err = "";
      p.stderr.on("data", (b) => (err += b)); p.on("error", bad);
      p.on("close", (c) => (c ? bad(Object.assign(new Error(`Later changes touch the same part of ${plain.map((f) => f.slice(pre.length)).join(", ")}, so this change can't be taken back by itself. Ask Claude to undo it instead.`), { status: 409, detail: err.trim() })) : ok()));
      p.stdin.end(patch);
    });
  }

  async function undo(id, steps = 1, { beforeCommit = async () => {} } = {}) {
    steps = Math.max(1, Math.min(MAX, Math.floor(+steps) || 1));
    const avail = (await list([id]))[id] || [];
    if (avail.length < steps) throw Object.assign(new Error(avail.length ? `Only ${avail.length} of Claude's changes on this comment can be undone.` : "There's no change of Claude's on this comment to undo."), { status: 409 });
    const take = avail.slice(0, steps);
    if (!repo) return undoSnapshots(take, beforeCommit);
    return gitLock(async () => {
      const branch = await G.git(repo, ["branch", "--show-current"], { allowFail: true });
      G.checkSessionBranch(branch);                                         // undo commits only on the session's own scrubline/* branch
      const files = new Set();
      for (const t of take) {
        const f = ((await G.git(repo, ["diff-tree", "--no-commit-id", "--name-only", "-r", "--root", t.ref, "--", REL || "."])) || "").split("\n").filter((x) => x && x !== projPath("overrides.json") && !x.slice(pre.length).split("/").includes(".scrubline"));
        for (const x of f) files.add(x);
      }
      const dirty = files.size ? ((await G.git(repo, ["status", "--porcelain=v1", "--", ...files], { allowFail: true })) || "").split("\n").filter(Boolean).map((l) => l.slice(3)) : [];
      if (dirty.length) throw Object.assign(new Error(`${dirty.map((f) => f.slice(pre.length)).join(", ")} ${dirty.length === 1 ? "has" : "have"} changes that aren't saved as a version yet. Ask Claude to checkpoint (or finish its work) first.`), { status: 409 });
      const ovFile = path.join(repo, projPath("overrides.json")), ovWas = fs.existsSync(ovFile) ? fs.readFileSync(ovFile) : null;
      const touched = new Set();
      try { for (const t of take) await revertCommit(t.ref, touched); }
      catch (e) {                                                           // nothing half-done: put the files back as they were
        const plain = [...touched].filter((f) => f !== projPath("overrides.json"));
        if (plain.length) { await G.git(repo, ["reset", "--quiet", "HEAD", "--", ...plain], { allowFail: true }); await G.git(repo, ["checkout", "HEAD", "--", ...plain], { allowFail: true });
          await G.git(repo, ["clean", "-fq", "--", ...plain], { allowFail: true }); }
        if (ovWas) fs.writeFileSync(ovFile, ovWas);
        throw e;
      }
      await beforeCommit(take);
      const shorts = take.map((t) => t.ref.slice(0, 7));
      const commit = await G.commitPaths(repo, [...touched, projPath(".scrubline/comments.json")], `Scrubline: undo ${take.length === 1 ? "a change" : take.length + " changes"} on comment ${id} (reverts ${shorts.join(", ")})`);
      return { undone: take.map((t) => t.label), commit: commit ? commit.short : null, files: [...touched].map((f) => f.slice(pre.length)) };
    });
  }

  async function undoSnapshots(take, beforeCommit) {
    const plan = [];
    for (const t of take) {
      const dir = path.join(undoDir(PROJECT), t.ref), m = readJSON(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"), null);
      for (const [rel, there] of Object.entries(m.files)) {
        const f = inside(PROJECT, rel); if (!f) continue;
        if (rel === "overrides.json") { plan.push({ rel, f, ov: true, dir, there }); continue; }
        // a later step (an older change) may restore a file a newer one already restored: its "after" is that newer one's "before"
        const later = plan.find((p) => p.rel === rel);
        if (!later && hashOf(f) !== (m.after || {})[rel]) throw Object.assign(new Error(`${rel} changed after this fix, so it can't be put back by itself. Ask Claude to undo it instead.`), { status: 409 });
        plan.push({ rel, f, dir, there });
      }
    }
    const seen = new Set();
    for (const p of plan) {
      if (p.ov) {
        const after = readJSON(fs.existsSync(path.join(p.dir, "after-overrides.json")) && fs.readFileSync(path.join(p.dir, "after-overrides.json"), "utf8"), {});
        const before = p.there ? readJSON(fs.readFileSync(path.join(p.dir, "before", "overrides.json"), "utf8"), {}) : {};
        const cur = readJSON(fs.existsSync(p.f) && fs.readFileSync(p.f, "utf8"), {});
        fs.writeFileSync(p.f, JSON.stringify(mergeOverrides(after, cur, before).merged, null, 2) + "\n");
      } else if (p.there) { fs.mkdirSync(path.dirname(p.f), { recursive: true }); fs.copyFileSync(path.join(p.dir, "before", p.rel), p.f); }
      else fs.rmSync(p.f, { force: true });
      seen.add(p.rel);
    }
    for (const t of take) {
      const mf = path.join(undoDir(PROJECT), t.ref, "manifest.json"), m = readJSON(fs.readFileSync(mf, "utf8"), {});
      m.undone = new Date().toISOString(); fs.writeFileSync(mf, JSON.stringify(m, null, 2) + "\n");
    }
    await beforeCommit(take);
    return { undone: take.map((t) => t.label), commit: null, files: [...seen] };
  }

  /**
   * Restore an earlier version (the studio's "Restore this version" in Versions): one new commit on the session branch
   * whose project files (overrides.json included, .scrubline/ never) are as they were in `sha`. Nothing is rewritten:
   * the versions in between stay in the history. Uncommitted studio edits (overrides.json) are committed first, as a
   * version of their own; other uncommitted project files (Claude at work) stop it.
   */
  async function restore(sha, label) {
    if (!repo) throw Object.assign(new Error("There are no saved versions to restore: this project isn't in a git repository."), { status: 409 });
    if (typeof sha !== "string" || !/^[0-9a-f]{7,40}$/.test(sha)) throw Object.assign(new Error("Bad version."), { status: 400 });
    label = String(label || sha.slice(0, 7)).replace(/[\r\n]+/g, " ").slice(0, 80);
    return gitLock(async () => {
      const branch = await G.git(repo, ["branch", "--show-current"], { allowFail: true });
      G.checkSessionBranch(branch);                                         // only ever the session's own scrubline/* branch
      const full = await G.git(repo, ["rev-parse", "--verify", "--quiet", sha + "^{commit}"], { allowFail: true });
      const head = await G.git(repo, ["rev-parse", "HEAD"]);
      if (!full) throw Object.assign(new Error("That version isn't in this repository."), { status: 404 });
      if (full === head) throw Object.assign(new Error("That's already the latest version."), { status: 409 });
      if ((await G.git(repo, ["merge-base", "--is-ancestor", full, head], { allowFail: true })) === null) throw Object.assign(new Error("That version isn't in this review round's history."), { status: 409 });
      const ours = (f) => f && !f.slice(pre.length).split("/").includes(".scrubline");
      const ov = projPath("overrides.json");
      const dirty = ((await G.git(repo, ["status", "--porcelain=v1", "-uall", "--", REL || "."], { allowFail: true })) || "").split("\n").filter(Boolean).map((l) => l.slice(3)).filter(ours);
      const others = dirty.filter((f) => f !== ov);
      if (others.length) throw Object.assign(new Error(`${others.map((f) => f.slice(pre.length)).slice(0, 5).join(", ")} ${others.length === 1 ? "has" : "have"} changes that aren't saved as a version yet (Claude may be working). Ask Claude to checkpoint first.`), { status: 409 });
      if (dirty.includes(ov)) await G.commitPaths(repo, [ov], "Scrubline studio: save studio edits before restoring a version");
      const files = async (ref) => ((await G.git(repo, ["ls-tree", "-r", "--name-only", ref, "--", REL || "."])) || "").split("\n").filter(ours);
      const then = await files(full), now = new Set(await files("HEAD")), keep = new Set(then);
      const gone = [...now].filter((f) => !keep.has(f));
      for (const f of gone) fs.rmSync(path.join(repo, f), { force: true });   // still in the index: commitPaths stages the removal
      for (let i = 0; i < then.length; i += 200) await G.git(repo, ["checkout", full, "--", ...then.slice(i, i + 200)]);
      const touched = [...new Set([...then, ...gone])];
      const commit = touched.length ? await G.commitPaths(repo, touched, `Scrubline: restore ${label} (${full.slice(0, 7)})`) : null;
      if (!commit) throw Object.assign(new Error("The project already looks exactly like that version."), { status: 409 });
      return { commit: commit.short, sha: commit.sha, restored: full, files: touched.length };
    });
  }

  return { list, undo, restore };
}
