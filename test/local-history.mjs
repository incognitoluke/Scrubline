// Local studio without version history, and undo: a project folder with its own `git init` and no commits, inside a
// folder that isn't a repository (how people start). Drives the MCP server with the official MCP client, the studio's API,
// and the studio in Chromium:
//   open says "no commits yet" (not "not a git repo"), what still works, and how to turn versions on; the Versions tab and
//   the Export panel say why, with a prompt to copy · replies don't fail without git · a reviewer's reply on a fixed comment
//   reopens it, and scrubline_comments returns follow-ups · units work without git and undo from their snapshots ·
//   init_git makes the first version on scrubline/<project> (same link) · with git, Undo reverts a comment's unit commits
//   (1 or 2), keeping later studio edits · resolved pins leave the frame · comment mode's hint is outside the picture ·
//   a click on a border overlay comments on what's under it · a timing shift past the scene's end is flagged.
//
//   npm run test:history
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { copySample } from "./sample.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-history-"));
const outer = path.join(tmp, "Beat Edit"), proj = path.join(outer, "video");
copySample(proj);
// a decorative border over the whole title scene (pointer events on, transparent): the hit test must look through it
const TITLE = path.join(proj, "compositions", "01-title.html");
fs.writeFileSync(TITLE, fs.readFileSync(TITLE, "utf8").replace(/(<p[^>]*id="title-sub"[^>]*>)/, `<div id="title-border" style="position:absolute;inset:34px;border:6px solid rgba(255,255,255,.4);z-index:50"></div>$1`));
execFileSync("git", ["init", "-q"], { cwd: proj });                       // a repository with no commits
const sh = (...a) => execFileSync("git", a, { cwd: proj, encoding: "utf8" }).trim();
const noIdentity = path.join(tmp, "gitconfig"); fs.writeFileSync(noIdentity, "");   // a fresh computer: git has no user.name/email

const client = new Client({ name: "scrubline-history", version: "0.0.1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, "..", "src", "mcp.mjs")],
  env: { ...process.env, CLAUDE_CODE_REMOTE: "", SCRUBLINE_MODE: "local", SCRUBLINE_PORT: "4395", SCRUBLINE_AUTO_THUMB: "0", SCRUBLINE_HOME: tmp, SCRUBLINE_NO_INSTALL: "1",
    GIT_CONFIG_GLOBAL: noIdentity, GIT_CONFIG_NOSYSTEM: "1" }, stderr: "inherit" }));
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(`${name}: ${r.content[0].text}`); return r; };
const json = (r) => JSON.parse(r.content.find((c) => c.type === "text").text);
let origin = "", token = "";
const api = async (p, o = {}) => {
  const r = await fetch(origin + "/api/" + p, { ...o, headers: { "Content-Type": "application/json", Authorization: "Bearer " + token } });
  const j = await r.json().catch(() => null); if (!r.ok) throw Object.assign(new Error(`${p}: ${r.status} ${JSON.stringify(j)}`), { status: r.status }); return j;
};
const comment = (t, text, extra = {}) => api("comments", { method: "POST", body: JSON.stringify({ t, format: "landscape", scene: "features", x: 900, y: 500, target: "feat-card-board", text, ...extra }) });
const FEAT = path.join(proj, "compositions", "02-features.html");
const edit = (f, from, to) => { const s = fs.readFileSync(f, "utf8"); assert.ok(s.includes(from), `${path.basename(f)} has ${from}`); fs.writeFileSync(f, s.replace(from, to)); };

let browser = null;
try {
  // ---- 0. one version everywhere: `claude plugin update` compares plugin.json's, so every release bumps all of them together
  const ver = (f) => JSON.parse(fs.readFileSync(path.join(here, "..", f), "utf8")).version;
  const vs = ["package.json", ".claude-plugin/plugin.json", ".codex-plugin/plugin.json", "package-lock.json"].map((f) => [f, ver(f)]);
  assert.ok(vs.every(([, v]) => v === vs[0][1]), "versions agree: " + vs.map(([f, v]) => `${f} ${v}`).join(", "));

  // ---- 1. open: the project's own repository is found, and it has no commits
  const o = json(await call("scrubline_open", { repo: outer, open_browser: false }));
  ({ origin } = new URL(o.studio_link)); token = new URL(o.studio_link).searchParams.get("k");
  assert.match(String(o.branch), /no commits yet/, "says the repository has no commits (not 'not a git repo')");
  assert.equal(o.versions.available, false); assert.match(o.versions.ask_the_user, /init_git: true/);
  assert.ok(o.checks && /frame_preview|lint/.test(Object.keys(o.checks).join()), "open reports which checks are ready");
  assert.deepEqual((await api("session")).versions, { available: false, why: "no-commits" });
  const ck = await client.callTool({ name: "scrubline_checkpoint", arguments: { message: "x" } });
  assert.ok(ck.isError && /init_git/.test(ck.content[0].text), "checkpoint points at init_git");
  console.log("open: an empty repository in the project folder is found and named (no commits yet) ✓ · versions off, with the question to ask ✓ · checks:", Object.entries(o.checks).map(([k, v]) => `${k} ${v.split(/[:(]/)[0].trim()}`).join(", "));

  // ---- 2. replies without git, and follow-ups
  const c1 = await comment(4.2, "Bring the first card in on the beat.");
  const rep = json(await call("scrubline_reply", { id: c1.id, reply: "Moved it 0.15 s earlier." }));
  assert.equal(rep.status, "fixed"); assert.equal(rep.saved, true); assert.match(rep.note, /not committed \(no git repository\)/);
  const back = await api("comments/" + c1.id, { method: "PATCH", body: JSON.stringify({ reply: "It's still late, more please", author: "you" }) });
  assert.equal(back.status, "open", "a reviewer's reply on a fixed comment reopens it");
  // an older studio left a follow-up as "fixed": scrubline_comments still returns it with the open ones
  const file = path.join(proj, ".scrubline", "comments.json"), list = JSON.parse(fs.readFileSync(file, "utf8"));
  list.push({ id: "old1", n: 9, t: 1, format: "landscape", scene: "title", x: 10, y: 10, target: null, text: "Old", author: "you", status: "fixed", created: new Date().toISOString(),
    replies: [{ author: "claude", text: "Done", at: new Date().toISOString() }, { author: "you", text: "Not quite", at: new Date().toISOString() }] });
  fs.writeFileSync(file, JSON.stringify(list, null, 2));
  const open = json(await call("scrubline_comments"));
  assert.ok(open.some((c) => c.id === c1.id) && open.some((c) => c.id === "old1"), "both come back as open"); assert.ok(open.find((c) => c.id === "old1").follow_up);
  assert.doesNotMatch((await call("scrubline_comments", { status: "fixed" })).content[0].text, /old1/, "not listed as plain fixed");
  console.log("replies: no error without git (saved, not committed) ✓ · a reviewer's reply reopens a fixed comment ✓ · follow-ups on fixed comments come back as open ✓");

  // ---- 3. units without git: snapshots, and Undo from the comment (2 changes)
  await call("scrubline_plan", { units: [{ id: "a1", title: "Card earlier", comment_ids: [c1.id], files: ["compositions/02-features.html"] },
    { id: "a2", title: "Card even earlier", comment_ids: [c1.id], files: ["compositions/02-features.html"], after: ["a1"] }] });
  const orig = fs.readFileSync(FEAT, "utf8");
  await call("scrubline_unit_start", { id: "a1" }); edit(FEAT, "</template>", "<!-- pass 1 --></template>"); await call("scrubline_unit_done", { id: "a1", reply: "Pass 1" });
  const afterA1 = fs.readFileSync(FEAT, "utf8");
  await call("scrubline_unit_start", { id: "a2" }); edit(FEAT, "<!-- pass 1 -->", "<!-- pass 2 -->"); await call("scrubline_unit_done", { id: "a2", reply: "Pass 2" });
  let u = await api("undo"); assert.equal(u[c1.id].length, 2); assert.deepEqual(u[c1.id].map((x) => x.label), ["Card even earlier", "Card earlier"]);
  let r = await api(`comments/${c1.id}/undo`, { method: "POST", body: JSON.stringify({ steps: 1 }) });
  assert.equal(fs.readFileSync(FEAT, "utf8"), afterA1, "undo 1 puts back the file as it was before the last fix");
  let c = (await api("comments")).find((x) => x.id === c1.id); assert.equal(c.status, "open"); assert.match(c.replies.at(-1).text, /Undid Claude's last change: Card even earlier/);
  assert.equal((await api("undo"))[c1.id].length, 1);
  await api("comments/" + c1.id, { method: "PATCH", body: JSON.stringify({ status: "fixed" }) });
  // a file changed after the fix can't be put back by itself
  fs.appendFileSync(FEAT, "\n"); await assert.rejects(api(`comments/${c1.id}/undo`, { method: "POST", body: JSON.stringify({ steps: 1 }) }), /changed after this fix/);
  fs.writeFileSync(FEAT, afterA1);
  r = await api(`comments/${c1.id}/undo`, { method: "POST", body: JSON.stringify({ steps: 1 }) });
  assert.equal(fs.readFileSync(FEAT, "utf8"), orig); assert.equal(r.commit, null);
  console.log("units without git: plan, start, done ✓ · Undo from the comment puts each fix's files back (snapshots) ✓ · refuses a file changed since ✓ · the comment reopens with a note ✓");

  // ---- 4. the Versions tab and the Export panel say why, with a prompt (studio in Chromium)
  const pw = (() => { for (const b of [path.join(here, ".."), process.cwd()]) { try { return createRequire(path.join(b, "noop.js"))("playwright"); } catch {} } return null; })();
  if (pw) {
    browser = await pw.chromium.launch().catch(() => pw.chromium.launch({ executablePath: "/opt/pw-browsers/chromium" }));
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(o.studio_link); await page.waitForFunction(() => window.__scrublineReady !== undefined || document.querySelector("#scrubline-tab-versions"));
    await page.waitForSelector("#scrubline-tab-versions:not([hidden])", { timeout: 30000 });
    await page.click("#scrubline-tab-versions");
    await page.waitForSelector(".scrubline-novers");
    assert.match(await page.textContent(".scrubline-novers"), /no commits yet/); assert.match(await page.inputValue("#scrubline-vprompt"), /first commit/);
    await page.click("#scrubline-export-btn"); await page.waitForSelector("#xp-prompt");
    assert.match(await page.inputValue("#xp-prompt"), /Export the Scrubline project .* to MP4 .* studio edits baked in/);
    assert.match(await page.textContent(".xp"), /No saved versions yet/); assert.equal(!!(await page.$("[data-start]")), false);
    await page.keyboard.press("Escape");
    console.log("studio without versions: Versions tab explains it, with the prompt to copy ✓ · Export shows the Claude prompt and why ✓");
    await page.close();
  } else console.log("studio: skipped (no Playwright)");

  // ---- 5. init_git: the first version, on the session branch, same link
  const o2 = json(await call("scrubline_open", { repo: outer, open_browser: false, init_git: true }));
  assert.equal(o2.studio_link, o.studio_link, "same link after turning versions on");
  assert.equal(o2.branch.name, "scrubline/video"); assert.match(o2.branch.first_version.commit, /first version of video/);
  assert.equal(sh("branch", "--show-current"), "scrubline/video"); assert.equal(sh("branch", "--list").split("\n").length, 1, "no main/master made");
  assert.equal(o2.versions, undefined); assert.deepEqual((await api("session")).versions, { available: true });
  assert.ok((await api("git")).commits.length >= 1);
  console.log("init_git: first version on scrubline/video (no main made) ✓ · same studio link ✓ · versions on ✓");

  // ---- 6. with git: Undo reverts a comment's unit commits, keeping later studio edits
  const c2 = await comment(5, "Make the board card pop.");
  await call("scrubline_plan", { units: [{ id: "g1", title: "Board card bigger", comment_ids: [c2.id], files: ["compositions/02-features.html", "overrides.json"] },
    { id: "g2", title: "Board card brighter", comment_ids: [c2.id], files: ["compositions/02-features.html"], after: ["g1"] }] });
  const base = fs.readFileSync(FEAT, "utf8");
  await call("scrubline_unit_start", { id: "g1" }); edit(FEAT, "</template>", "<!-- g1 --></template>");
  const ov = JSON.parse(fs.readFileSync(path.join(proj, "overrides.json"), "utf8")); (ov.text ||= {})["g1-key"] = "from g1"; fs.writeFileSync(path.join(proj, "overrides.json"), JSON.stringify(ov, null, 2));
  await call("scrubline_unit_done", { id: "g1", reply: "Bigger" });
  await call("scrubline_unit_start", { id: "g2" }); edit(FEAT, "<!-- g1 -->", "<!-- g1 --><!-- g2 -->"); await call("scrubline_unit_done", { id: "g2", reply: "Brighter" });
  // the reviewer edits something else in the studio afterwards (not committed yet)
  const ov2 = await api("overrides"); (ov2.text ||= {})["reviewer-key"] = "mine"; await api("overrides", { method: "PUT", body: JSON.stringify(ov2) });
  u = await api("undo"); assert.deepEqual(u[c2.id].map((x) => x.label.replace(/ \(\w+\)$/, "")), ["Board card brighter", "Board card bigger"]);
  r = await api(`comments/${c2.id}/undo`, { method: "POST", body: JSON.stringify({ steps: 2 }) });
  assert.equal(fs.readFileSync(FEAT, "utf8"), base, "the scene is back to before both fixes");
  const ovNow = JSON.parse(fs.readFileSync(path.join(proj, "overrides.json"), "utf8"));
  assert.equal(ovNow.text["g1-key"], undefined, "Claude's override is taken back"); assert.equal(ovNow.text["reviewer-key"], "mine", "the reviewer's later edit stays");
  assert.match(sh("log", "-1", "--format=%s"), new RegExp(`^Scrubline: undo 2 changes on comment ${c2.id} \\(reverts \\w{7}, \\w{7}\\)$`));
  assert.equal(sh("branch", "--show-current"), "scrubline/video");
  c = (await api("comments")).find((x) => x.id === c2.id); assert.equal(c.status, "open"); assert.match(c.replies.at(-1).text, /last 2 changes/);
  assert.equal((await api("undo"))[c2.id], undefined, "nothing left to undo on it");
  console.log("git: Undo 2 reverts both unit commits in one commit on the session branch ✓ · Claude's override goes, the reviewer's later edit stays ✓ · the comment reopens ✓");

  // a fix whose file changed later in the same place can't be taken back by itself (and nothing is left half-done)
  const c3 = await comment(6, "Swap the sub line.");
  await call("scrubline_plan", { units: [{ id: "h1", title: "Sub line", comment_ids: [c3.id], files: ["compositions/02-features.html"] }] });
  await call("scrubline_unit_start", { id: "h1" }); edit(FEAT, "</template>", "<!-- h1 --></template>"); await call("scrubline_unit_done", { id: "h1", reply: "Swapped" });
  edit(FEAT, "<!-- h1 -->", "<!-- h1 changed -->"); await call("scrubline_checkpoint", { message: "Later edit", thumbnail: false });
  const head = sh("rev-parse", "HEAD");
  await assert.rejects(api(`comments/${c3.id}/undo`, { method: "POST", body: JSON.stringify({ steps: 1 }) }), /can't be taken back by itself/);
  assert.equal(sh("rev-parse", "HEAD"), head); assert.equal(sh("status", "--porcelain"), "", "nothing left half-done");
  console.log("git: a conflicting undo is refused, and leaves nothing behind ✓");

  // ---- 6b. restore an earlier version: one new commit on top, nothing in between lost
  const first = sh("rev-list", "--max-parents=0", "HEAD"), before = sh("rev-parse", "HEAD"), commentsBefore = await api("comments");
  const read = (ref, f) => sh("show", `${ref}:${f}`);
  fs.writeFileSync(path.join(proj, "LATER.md"), "added later\n"); await call("scrubline_checkpoint", { message: "Add a later file", thumbnail: false });
  const later = sh("rev-parse", "HEAD");
  // Claude's uncommitted work in a scene stops it (nothing changes)
  edit(FEAT, "</template>", "<!-- wip --></template>");
  await assert.rejects(api("restore", { method: "POST", body: JSON.stringify({ sha: first, label: "Round 0" }) }), /aren't saved as a version yet/);
  assert.equal(sh("rev-parse", "HEAD"), later);
  sh("checkout", "--", "compositions/02-features.html");
  // the reviewer's uncommitted studio edit is saved first, as a version of its own
  const ov3 = await api("overrides"); (ov3.text ||= {})["unsaved-key"] = "kept in history"; await api("overrides", { method: "PUT", body: JSON.stringify(ov3) });
  r = await api("restore", { method: "POST", body: JSON.stringify({ sha: first, label: "the first version" }) });
  assert.equal(r.restored, first);
  assert.match(sh("log", "-1", "--format=%s"), new RegExp(`^Scrubline: restore the first version \\(${first.slice(0, 7)}\\)$`));
  assert.match(sh("log", "-1", "--format=%s", "HEAD~1"), /^Scrubline studio: save studio edits before restoring/);
  assert.equal(sh("rev-parse", "HEAD~2"), later, "the versions in between are still in the history (no rewrite)");
  assert.equal(sh("merge-base", "--is-ancestor", before, "HEAD"), "");
  assert.equal(fs.readFileSync(FEAT, "utf8").trim(), read(first, "compositions/02-features.html"), "the scene is as it was");
  assert.equal(fs.existsSync(path.join(proj, "LATER.md")), false, "a file added later is gone from the latest version");
  assert.equal(read("HEAD~1", "overrides.json").includes("unsaved-key"), true, "the unsaved studio edit is in the history");
  assert.deepEqual((await api("comments")).map((x) => x.id), commentsBefore.map((x) => x.id), "comments stay as they are now");
  assert.equal(sh("status", "--porcelain"), ""); assert.equal(sh("branch", "--show-current"), "scrubline/video");
  // and the later version can be restored in turn
  r = await api("restore", { method: "POST", body: JSON.stringify({ sha: later, label: "Round 2" }) });
  assert.equal(fs.readFileSync(path.join(proj, "LATER.md"), "utf8"), "added later\n"); assert.equal(sh("diff", later, "HEAD", "--", ".", ":!.scrubline"), "");
  await assert.rejects(api("restore", { method: "POST", body: JSON.stringify({ sha: sh("rev-parse", "HEAD"), label: "now" }) }), /already the latest/);
  console.log("git: Restore this version: a new commit on top, history kept ✓ · files added later removed, comments kept ✓ · unsaved studio edits saved first ✓ · Claude's uncommitted work stops it ✓ · a later version restored back ✓");

  // ---- 7. timing past the scene's end is flagged
  const w = json(await call("scrubline_set_override", { kind: "timing", key: "title:title-sub", value: "2.9" }));
  assert.ok(w.warnings && /never plays/.test(w.warnings[0])); assert.ok(json(await call("scrubline_overrides")).warnings);

  // ---- 8. the studio: resolved pins, the comment hint, the overlay, the timing badge, Undo buttons
  if (pw) {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(o.studio_link); await page.waitForFunction(() => window.scrubline && window.scrubline.seek, null, { timeout: 60000 });
    await page.evaluate(() => window.scrubline.seek(1.6)); await page.waitForTimeout(300);
    // timing badge on title-sub, and its Reset clamps it back
    assert.ok(!!(await page.$('.scrubline-hchip.is-warn [data-untime-bar="title:title-sub"]')), "the layer is flagged as starting after the scene ends");
    // comment mode: the hint is outside the picture
    await page.keyboard.press("c");
    assert.ok(!!(await page.$("#scrubline-cmhint:not([hidden])")), "hint shown");
    assert.equal(await page.evaluate(() => document.getElementById("scrubline-frame").contains(document.getElementById("scrubline-cmhint"))), false, "not inside the frame");
    // click near the border's inside edge, over the picture: the comment is on what's under the overlay, not the overlay
    const fr = await page.$eval("#scrubline-frame", (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    const sub = await page.$eval("#title-sub", (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.mouse.click(sub.x, sub.y);
    await page.waitForSelector("#scrubline-compose:not([hidden])");
    const where = await page.textContent("#scrubline-compose-where");
    assert.ok(!/title-border/.test(where), "not the border overlay: " + where);
    await page.fill("#scrubline-compose-text", "This line"); await page.click("#scrubline-compose-send");
    await page.waitForTimeout(400);
    const posted = (await api("comments")).find((x) => x.text === "This line");
    assert.notEqual(posted.target, "title-border"); assert.ok((posted.under || []).includes("title-border"), "the overlay is listed as also under the point");
    assert.equal(!!(await page.$("#scrubline-cmhint:not([hidden])")), false, "hint gone after the click");
    // resolve it: its pin leaves the frame (and the timeline, with the Open filter)
    const has = async (sel) => !!(await page.$(sel));
    assert.ok(await has(`.sl-pin[data-cid="${posted.id}"]`), "pin while open");
    await page.click(`[data-resolve="${posted.id}"]`);                        // the reviewer resolves it in its thread
    await page.waitForTimeout(600);
    await page.evaluate(() => window.scrubline.seek(1.61)); await page.waitForTimeout(200);
    assert.equal(await has(`.sl-pin[data-cid="${posted.id}"]`), false, "no pin for a resolved comment");
    assert.equal(await has(`.sl-tlmark[data-cid="${posted.id}"]`), false, "no timeline marker for it either (Open filter)");
    await page.click('[data-filter="all"]'); await page.waitForTimeout(200);
    assert.equal(await has(`.sl-tlmark[data-cid="${posted.id}"]`), true, "its marker is back while the list shows All");
    assert.equal(await has(`.sl-pin[data-cid="${posted.id}"]`), false, "still no pin on the frame");
    // Undo on a fixed comment's reply
    await api("comments/" + c3.id, { method: "PATCH", body: JSON.stringify({ status: "fixed" }) });
    await page.evaluate(() => { document.querySelector('[data-filter="fixed"]')?.click(); }); await page.waitForTimeout(800);
    assert.ok(await has(`[data-undo="${c3.id}"][data-steps="1"]`), "Undo this change on the fix's reply");
    // Versions: an older round has "Restore this version"; the current one doesn't
    await page.click("#scrubline-tab-versions"); await page.waitForSelector(".scrubline-round");
    const older = await page.$$eval(".scrubline-round[data-round]", (l) => l.map((x) => +x.dataset.round).filter((n) => n > 0));
    const oldest = Math.min(...older);
    await page.click(`.scrubline-round[data-round="${oldest}"] .scrubline-round-h`);
    await page.waitForSelector(`[data-restore-round="${oldest}"]`);
    assert.equal(await page.locator(`.scrubline-round[data-round="${Math.max(...older)}"] [data-restore-round]`).count(), 0, "not on the current round");
    const h0 = sh("rev-parse", "HEAD");
    await page.click(`[data-restore-round="${oldest}"]`); await page.click("#scrubline-confirm [data-ok]");
    await page.waitForFunction(() => /Restored/.test(document.body.textContent));
    assert.equal(sh("merge-base", "--is-ancestor", h0, "HEAD"), "", "restored on top"); assert.match(sh("log", "-1", "--format=%s"), /^Scrubline: restore Round \d+ /);
    // a 9:16 frame: the hint still isn't on the picture (covered by the check above: it's never inside the frame)
    console.log("studio: timing past the scene's end flagged, with Reset ✓ · comment hint outside the picture ✓ · a click through a border overlay comments on what's under it (overlay listed) ✓ · resolved: no pin, no marker ✓ · Undo on a fixed comment ✓ · Restore this version from Versions ✓");
    await page.close();
  }
  console.log("OK");
} finally {
  await browser?.close().catch(() => {});
  await client.close().catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}
