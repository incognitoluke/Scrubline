// End-to-end smoke test, driving the MCP server the way Claude does, with the official MCP client.
// Local mode (GitHub mode has its own test: test/github-mode.mjs). It copies the sample project into a throwaway git repo (so your checkout's branch is never touched), then:
// opens a session → checks the private link → reads comments → grabs a frame → edits → replies → checkpoints → closes.
// The repo also holds code that isn't the video (app/, .env): Scrubline must never commit it, write to main or any branch
// but its own scrubline/* one, and a clone it makes itself checks out only the video's folder.
//
//   npm run smoke  [-- out.png]
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { addVertical } from "./formats.mjs";
import { copySample } from "./sample.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-smoke-"));
const repo = path.join(tmp, "film");
copySample(path.join(repo, "video"), { recursive: true });
addVertical(path.join(repo, "video"));                                   // a second format, to check the format switch
fs.mkdirSync(path.join(repo, "app"), { recursive: true });                 // the rest of the repo: not Scrubline's business
fs.writeFileSync(path.join(repo, "app", "server.js"), "// the product's code\n"); fs.writeFileSync(path.join(repo, ".env"), "API_KEY=not-for-scrubline\n");
const sh = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8" }).trim();
sh("init", "-q", "-b", "main"); sh("config", "user.email", "smoke@example.com"); sh("config", "user.name", "Smoke");
sh("remote", "add", "origin", "https://github.com/example/film.git");
sh("add", "-A"); sh("commit", "-qm", "initial");
// "GitHub" for the clone check at the end: the same repo, bare; example/film's URLs point at it (for the MCP server only)
const bare = path.join(tmp, "film.git"); execFileSync("git", ["clone", "-q", "--bare", repo, bare]);
const toBare = { GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: `url.${bare}.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/example/film.git",
  GIT_CONFIG_KEY_1: `url.${bare}.insteadOf`, GIT_CONFIG_VALUE_1: "git@github.com:example/film.git" };

const client = new Client({ name: "scrubline-smoke", version: "0.0.1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, "..", "src", "mcp.mjs")],
  env: { ...process.env, CLAUDE_CODE_REMOTE: "", SCRUBLINE_MODE: "local", SCRUBLINE_PORT: "4391", SCRUBLINE_AUTO_THUMB: "0", SCRUBLINE_HOME: tmp, ...toBare }, stderr: "inherit" }));
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  if (r.isError) throw new Error(`${name}: ${r.content[0].text}`);
  return r;
};
const json = (r) => JSON.parse(r.content.find((c) => c.type === "text").text);

try {
  const tools = (await client.listTools()).tools.map((t) => t.name);
  console.log("tools:", tools.join(", "));
  // the method reaches any MCP client (no skills needed): the initialize result's instructions, and the key rule in the tools
  const ins = client.getInstructions() || "";
  for (const want of [/^Session start: .*scrubline_open.*studio_link/, /Plan first \(scrubline_plan\)/, /in parallel.*at most 4/, /share a file run one after another/, /npx hyperframes lint/, /Never hold finished work for a final checkpoint/, /skeleton/])
    assert.match(ins, want, "instructions: " + want);
  const desc = Object.fromEntries((await client.listTools()).tools.map((t) => [t.name, t.description]));
  for (const t of ["scrubline_open", "scrubline_comments", "scrubline_checkpoint"]) assert.match(desc[t], /never hold finished work for a final checkpoint/i, t);
  console.log("method: in the server's instructions ✓ · repeated in scrubline_open, scrubline_comments, scrubline_checkpoint ✓");

  const noSession = await client.callTool({ name: "scrubline_comments", arguments: {} });
  assert.ok(noSession.isError && /scrubline_open/.test(noSession.content[0].text), "tools need a session first");

  // only scrubline/* branches: never main, never another branch
  for (const bad of ["main", "claude/session", "feature/x"]) {
    const r = await client.callTool({ name: "scrubline_open", arguments: { repo, branch: bad, open_browser: false } });
    assert.ok(r.isError && /only edits its own branches/.test(r.content[0].text), `branch ${bad} is refused`);
  }
  assert.equal(sh("branch", "--show-current"), "main", "a refused open doesn't touch the working tree");
  // review rounds that already exist: a numbered one that's been merged, one with a purpose and commits in the video,
  // one untouched for two months, and one that's about another folder
  const commitOn = (b, file, msg, date) => { sh("switch", "-q", "-c", b, "main"); fs.writeFileSync(path.join(repo, file), msg + "\n"); sh("add", "-A");
    execFileSync("git", ["commit", "-qm", msg], { cwd: repo, env: { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) } }); sh("switch", "-q", "main"); };
  sh("branch", "scrubline/video-2");                                     // at main, then main moves on: fully merged
  fs.writeFileSync(path.join(repo, "app", "NOTES.md"), "release notes\n"); sh("add", "-A"); sh("commit", "-qm", "Product work on main");
  commitOn("scrubline/video-client-cut", "video/NOTES.md", "Client cut notes");
  commitOn("scrubline/video-spring", "video/SPRING.md", "Spring idea", "2026-01-02T12:00:00Z");
  commitOn("scrubline/app-docs", "app/DOCS.md", "Not the video");
  const branchesBefore = sh("for-each-ref", "--format=%(refname)", "refs/heads").split("\n");
  let open = json(await call("scrubline_open", { repo, open_browser: false }));
  assert.equal(open.branch.name, "scrubline/video", "it resumes scrubline/<project>, never a numbered or new round");
  assert.deepEqual(sh("for-each-ref", "--format=%(refname)", "refs/heads").split("\n").filter((b) => !branchesBefore.includes(b)), ["refs/heads/scrubline/video"], "only scrubline/video was made");
  assert.deepEqual(open.other_review_rounds.other_open.map((r) => r.branch), ["scrubline/video-client-cut"], "the other open round is reported");
  const st0 = json(await call("scrubline_status"));
  assert.deepEqual(st0.review_rounds.other_open.map((r) => r.branch), ["scrubline/video-client-cut"]);
  assert.equal(st0.review_rounds.finished_or_old, 2, "scrubline/video-2 (merged) and scrubline/video-spring (two months old) are counted, not listed");
  const link0 = open.studio_link;
  open = json(await call("scrubline_open", { repo, open_browser: false }));   // opening again resumes the same round, in the same studio
  assert.equal(open.branch.name, "scrubline/video", "opening again resumes the same round");
  assert.equal(open.studio_link, link0, "…and keeps the studio link, so an open tab keeps working");
  console.log("rounds: resumes scrubline/video ✓ · no numbered round ✓ · status lists the other open round, counts merged and old ones ✓");
  assert.equal(open.mode, "local");
  console.log("open:", open.branch.name, "from", open.branch.from, "·", open.project_in_repo, "·", open.studio_link.replace(/k=.*/, "k=…"));
  assert.equal(open.branch.name, "scrubline/video"); assert.equal(open.branch.from, "main");
  assert.equal(sh("branch", "--show-current"), "scrubline/video");

  // the link is private: no token → 401; wrong Host → 403; token → cookie → studio
  const link = new URL(open.studio_link), origin = link.origin;
  assert.equal((await fetch(origin + "/api/project")).status, 401);
  assert.equal((await fetch(origin + "/studio/")).status, 401);
  const rebound = await new Promise((ok, bad) => http.get({ host: "127.0.0.1", port: link.port, path: "/api/project", headers: { Host: "evil.example" } }, (r) => { r.resume(); ok(r.statusCode); }).on("error", bad));
  assert.equal(rebound, 403);
  const hop = await fetch(open.studio_link, { redirect: "manual" });
  assert.equal(hop.status, 302); const ck = hop.headers.get("set-cookie").split(";")[0];
  assert.equal((await fetch(origin + "/studio/", { headers: { Cookie: ck } })).status, 200);
  console.log("link: private ✓ (401 without the key, 403 for other hosts, cookie after the link)");

  // the format switch (16:9 ↔ 9:16), in this local studio and in the static demo (tools/stage_demo.py)
  let pw = null; try { pw = createRequire(path.join(here, "..", "noop.js"))("playwright"); } catch {}
  if (!pw) console.log("formats: skipped (no Playwright)");
  else {
    const browser = await pw.chromium.launch().catch(() => pw.chromium.launch({ executablePath: "/opt/pw-browsers/chromium" }));
    try {
      const switchTo = async (page, id) => {
        await page.evaluate(() => window.scrubline.seek(2.5));
        await page.click(`#scrubline-formats a[data-format="${id}"]`);
        await page.waitForFunction((want) => window.scrubline?.state?.fmt?.id === want && window.scrubline.state.layers.length > 0, id, { timeout: 30000 });
        return page.evaluate(() => ({ fmt: window.scrubline.state.fmt.id, size: `${window.scrubline.state.fmt.width}x${window.scrubline.state.fmt.height}`, t: window.scrubline.state.cur, url: location.href }));
      };
      const pg = await browser.newPage(); await pg.goto(open.studio_link);
      await pg.waitForFunction(() => window.scrubline?.state?.layers?.length > 0, null, { timeout: 60000 });
      // a layout edit is per format: set in 16:9 (through MCP), it wraps the star there and leaves 9:16 alone
      await call("scrubline_set_override", { kind: "transform", format: "landscape", key: "title:title-star", value: JSON.stringify({ x: 200, y: -40, scale: 0.75, rotate: 20 }) });
      await pg.waitForFunction(() => /rotate\(20deg\)/.test(document.querySelector("[data-scrubline-wrap] > #title-star")?.parentElement.style.transform || ""), null, { timeout: 15000 });
      const v = await switchTo(pg, "vertical");
      assert.ok(await pg.evaluate(() => !document.querySelector("[data-scrubline-wrap]") && !!document.getElementById("title-star")), "the 16:9 layout edit moved nothing in 9:16");
      assert.equal(v.size, "1080x1920"); assert.ok(Math.abs(v.t - 2.5) < 0.01); assert.match(new URL(v.url).pathname, /^\/studio\/$/);
      assert.equal((await switchTo(pg, "landscape")).size, "1920x1080");
      assert.ok(await pg.evaluate(() => !!document.querySelector("[data-scrubline-wrap] > #title-star")), "and it's back in 16:9");
      await call("scrubline_set_override", { kind: "transform", format: "landscape", key: "title:title-star" });
      // the static demo: format links are #hash links there
      const demo = path.join(tmp, "demo");
      execFileSync("python3", [path.join(here, "..", "tools", "stage_demo.py"), path.join(repo, "video"), demo], { stdio: "ignore" });
      const web = http.createServer((q, r) => { const f = path.join(demo, decodeURIComponent(new URL(q.url, "http://x").pathname)); if (!f.startsWith(demo) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
        r.writeHead(200, { "Content-Type": { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" }[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r); });
      await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
      const dp = await browser.newPage(); await dp.goto(`http://localhost:${web.address().port}/scrubline.html`);
      await dp.waitForFunction(() => window.scrubline?.state?.layers?.length > 0, null, { timeout: 60000 });
      const dv = await switchTo(dp, "vertical");
      assert.equal(dv.size, "1080x1920"); assert.equal(new URL(dv.url).hash, "#vertical"); assert.ok(Math.abs(dv.t - 2.5) < 0.01);
      web.close();
      console.log("formats: local studio 16:9 → 9:16 → 16:9 ✓ (playhead kept) · a 16:9 layout edit leaves 9:16 untouched ✓ · static demo #vertical ✓");
    } finally { await browser.close(); }
  }

  const proj = json(await call("scrubline_project"));
  console.log("project:", proj.formats.map((f) => `${f.id} ${f.size} ${f.scenes.length} scenes`).join(" | "));

  const com = await call("scrubline_comments");
  const list = com.content[0].text.startsWith("[") ? JSON.parse(com.content[0].text) : [];
  console.log("open comments:", list.length, list[0] ? `${list[0].at} ${list[0].scene} ${list[0].element}: ${list[0].comment}` : "");

  if (list[0]) {
    const t = parseFloat(list[0].at.match(/\(([\d.]+)s\)/)[1]);
    try {
      const fr = await call("scrubline_frame", { t, format: list[0].format, scale: 0.5 });
      const img = fr.content.find((c) => c.type === "image");
      if (img && process.argv[2]) fs.writeFileSync(process.argv[2], Buffer.from(img.data, "base64"));
      console.log("frame:", `${img.mimeType}, ${Math.round(img.data.length * 0.75 / 1024)} KB`);
    } catch (e) { console.log("frame: skipped ·", e.message.split("\n")[0]); }
    const fixed = json(await call("scrubline_reply", { id: list[0].id, reply: "Smoke test: brought the card in on the beat.", changes: ["Timing feat-card-board −0.15 s"] }));
    assert.equal(fixed.status, "fixed"); assert.deepEqual(fixed.replies.at(-1).change, ["Timing feat-card-board −0.15 s"]);
    const rep = json(await call("scrubline_reply", { id: list[0].id, reply: "Smoke: closing it.", resolve: true }));
    assert.equal(rep.status, "resolved");
  }

  // studio edits: a layer's new length and the music's level / fades (overrides.duration, overrides.audio), then cleared
  await call("scrubline_set_override", { kind: "length", key: "features:feat-card-bolt", value: "0.55" });
  await call("scrubline_set_override", { kind: "audio", key: "assets/audio/northstar-beat.mp3", value: JSON.stringify({ gainDb: -3, fadeOut: 0.6 }) });
  let ov = json(await call("scrubline_overrides"));
  assert.equal(ov.duration["features:feat-card-bolt"], 0.55); assert.deepEqual(ov.audio["assets/audio/northstar-beat.mp3"], { gainDb: -3, fadeOut: 0.6 });
  await call("scrubline_set_override", { kind: "length", key: "features:feat-card-bolt" }); await call("scrubline_set_override", { kind: "audio", key: "assets/audio/northstar-beat.mp3" });
  ov = json(await call("scrubline_overrides"));
  assert.ok(!(ov.duration && "features:feat-card-bolt" in ov.duration) && !ov.audio, "cleared");
  assert.ok(!ov.duration || Object.keys(ov.duration).length, "an emptied duration bucket isn't written");   // (the sample may carry length edits of its own)
  // adjustments and an animation preset (keyframes with the studio's "_preset" hint), and a blend mode
  const pk = { bright: [{ t: 0, v: 1.4 }], opacity: [{ t: 1.8, v: 0, ease: "power2.out" }, { t: 2.2, v: 1 }], _preset: { in: { id: "fade", dur: 0.4 } } };
  await call("scrubline_set_override", { kind: "keyframes", key: "features:feat-card-bolt", value: JSON.stringify(pk) });
  await call("scrubline_set_override", { kind: "style", key: "feat-glow", value: JSON.stringify({ mixBlendMode: "screen" }) });
  ov = json(await call("scrubline_overrides"));
  assert.deepEqual(ov.keyframes[Object.keys(ov.keyframes)[0]]["features:feat-card-bolt"], pk); assert.equal(ov.styles["feat-glow"].mixBlendMode, "screen");
  await call("scrubline_set_override", { kind: "keyframes", key: "features:feat-card-bolt" }); await call("scrubline_set_override", { kind: "style", key: "feat-glow" });
  console.log("overrides: length and audio edits round-trip ✓ · adjustments, a preset's keys and a blend mode ✓");
  // a layer's keyframes follow it when Claude moves or stretches it, as a studio drag does; clips read its edits in one place
  {
    const k = "features:feat-w1", kt = (o) => o.keyframes.landscape[k].opacity.map((x) => x.t), near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 2e-3);
    await call("scrubline_set_override", { kind: "keyframes", format: "landscape", key: k, value: JSON.stringify({ opacity: [{ t: 0.7, v: 0 }, { t: 1.0, v: 1 }] }) });
    ov = json(await call("scrubline_overrides")); const k0 = kt(ov);
    assert.ok(ov.clips && ov.clips[k] && ov.clips[k].landscape.keyed.includes("opacity"), "clips: the layer's keyed properties, per format");
    await call("scrubline_set_override", { kind: "timing", key: k, value: "0.25" });
    ov = json(await call("scrubline_overrides"));
    assert.ok(near(kt(ov), k0.map((t) => t + 0.25)), "kind=timing moves the keys: " + kt(ov)); assert.match(ov.clips[k].start, /moved \+0\.25 s/);
    let lenNote = "skipped (no browser)";
    if (pw) {                                                                  // a new length stretches them from the layer's start (its span is read in a headless studio)
      await call("scrubline_set_override", { kind: "length", key: k, value: "0.5" }); const k1 = kt(json(await call("scrubline_overrides")));
      await call("scrubline_set_override", { kind: "length", key: k, value: "1" }); const k2 = kt(json(await call("scrubline_overrides")));
      assert.ok(Math.abs((k2[1] - k2[0]) - 2 * (k1[1] - k1[0])) < 2e-3, `kind=length stretches the keys: ${k1} → ${k2}`);
      await call("scrubline_set_override", { kind: "length", key: k }); lenNote = "stretch ✓";
    }
    await call("scrubline_set_override", { kind: "timing", key: k });
    ov = json(await call("scrubline_overrides")); assert.ok(near(kt(ov), k0), "and back: " + kt(ov));
    await call("scrubline_set_override", { kind: "keyframes", format: "landscape", key: k });
    console.log(`overrides: keys follow kind=timing ✓ · kind=length ${lenNote} · clips summary ✓`);
  }
  // inserts (07 §2): set, read, refused outside the project, cleared
  await call("scrubline_set_override", { kind: "insert", format: "landscape", key: "title:ins-1", value: JSON.stringify({ kind: "text", text: "Out now", at: 0.5, dur: 1, box: { x: 100, y: 200 } }) });
  assert.deepEqual(json(await call("scrubline_overrides")).inserts, { landscape: { "title:ins-1": { kind: "text", text: "Out now", at: 0.5, dur: 1, box: { x: 100, y: 200 } } } });
  const bad = await client.callTool({ name: "scrubline_set_override", arguments: { kind: "insert", format: "landscape", key: "title:ins-2", value: JSON.stringify({ kind: "image", src: "../../etc/passwd" }) } });
  assert.ok(bad.isError && /inside the project/.test(bad.content[0].text), "an insert's file must be in the project");
  await call("scrubline_set_override", { kind: "insert", format: "landscape", key: "title:ins-1" });
  assert.ok(!json(await call("scrubline_overrides")).inserts, "insert cleared");
  // a typed request from the studio's Ask Claude reaches scrubline_comments with its fields
  const reqC = await (await fetch(origin + "/api/comments", { method: "POST", headers: { Cookie: ck, "Content-Type": "application/json" }, body: JSON.stringify({ t: 4.2, format: "landscape", scene: "features", x: null, y: null, text: "A short 'why' scene before the outro", request: { type: "new-scene", after: "features", length: 3 } }) })).json();
  const withReq = JSON.parse((await call("scrubline_comments")).content[0].text).find((c) => c.id === reqC.id);
  assert.deepEqual(withReq.request, { type: "new-scene", after: "features", length: 3 }, "the request reaches scrubline_comments");
  await call("scrubline_reply", { id: reqC.id, reply: "Smoke: noted.", resolve: true });
  console.log("inserts: set, read, refused outside the project, cleared ✓ · a new-scene request reaches scrubline_comments with its fields ✓");
  // 3D keys (spec 03): tiltX and a non-uniform scale are accepted, a bad value refused, then cleared
  await call("scrubline_set_override", { kind: "keyframes", format: "landscape", key: "title:title-w0", value: JSON.stringify({ tiltX: [{ t: 0.6, v: -90 }, { t: 0.92, v: -20 }], scale: [{ t: 0, v: [1.2, 1] }] }) });
  ov = json(await call("scrubline_overrides"));
  assert.deepEqual(ov.keyframes.landscape["title:title-w0"].tiltX.map((k) => k.v), [-90, -20]); assert.deepEqual(ov.keyframes.landscape["title:title-w0"].scale[0].v, [1.2, 1]);
  await assert.rejects(call("scrubline_set_override", { kind: "keyframes", format: "landscape", key: "title:title-w0", value: JSON.stringify({ skew: [{ t: 0, v: 5 }] }) }), /skew key value/);
  await call("scrubline_set_override", { kind: "keyframes", format: "landscape", key: "title:title-w0" });
  ov = json(await call("scrubline_overrides")); assert.ok(!ov.keyframes?.landscape?.["title:title-w0"], "keys cleared");

  // an edit shows up as uncommitted, then as a commit on the branch
  const scene = path.join(repo, "video", proj.formats[0].scenes[0].file);
  fs.appendFileSync(scene, "\n<!-- smoke edit -->\n");
  await new Promise((r) => setTimeout(r, 400));
  const st = json(await call("scrubline_status"));
  assert.ok(st.git.uncommitted >= 1, "edit is visible as uncommitted");
  console.log("status:", st.git.branch, "·", st.git.uncommitted, "uncommitted");
  // a change outside the project: never committed by Scrubline, and not shown as part of the session
  fs.appendFileSync(path.join(repo, "app", "server.js"), "// work in progress, not the video's\n");
  fs.writeFileSync(path.join(repo, "app", "notes.txt"), "draft\n");
  const cp = json(await call("scrubline_checkpoint", { message: "Smoke: retime the first card" }));
  assert.equal(cp.git.uncommitted, 0); assert.equal(cp.git.commits_on_branch, 1);
  // the checkpoint refreshed the thumbnail: one frame from the first five seconds, committed in the project
  assert.ok(cp.thumbnail && cp.thumbnail.file === "video/.scrubline/thumb.jpg", "thumbnail made: " + JSON.stringify(cp.thumbnail));
  assert.ok(cp.thumbnail.times.length === 1 && cp.thumbnail.times[0] > 0 && cp.thumbnail.times[0] < 5, "one frame inside the first five seconds");
  assert.match(sh("ls-tree", "--name-only", "HEAD", "video/.scrubline/"), /video\/\.scrubline\/thumb\.jpg/, "the thumbnail is committed on the branch");
  { const j = fs.readFileSync(path.join(repo, "video/.scrubline/thumb.jpg")); assert.ok(j[0] === 0xff && j[1] === 0xd8, "a JPEG"); }
  console.log("thumbnail:", cp.thumbnail.file, cp.thumbnail.times.join(", ") + " s,", Math.round(cp.thumbnail.bytes / 1024), "KB");
  assert.deepEqual(cp.outside_project.sort(), ["app/notes.txt", "app/server.js"]);
  assert.deepEqual(sh("show", "--name-only", "--format=", "HEAD").split("\n").filter((f) => !f.startsWith("video/")), [], "the commit only touches video/");
  assert.match(sh("status", "--porcelain", "--", "app"), /app\/server\.js/, "the outside change is still there, uncommitted");
  assert.equal(sh("rev-parse", "main"), sh("rev-parse", "scrubline/video~1"), "main never moved");
  assert.match(cp.git.links.compare, /github\.com\/example\/film\/compare\/main\.\.\.scrubline\/video/);
  console.log("checkpoint:", cp.commit.short, cp.commit.subject, "·", cp.git.commits_on_branch, "commit on branch");

  const g = await (await fetch(origin + "/api/git", { headers: { Cookie: ck } })).json();
  assert.equal(g.commits[0].subject, "Smoke: retime the first card");

  console.log("scope: refuses main/claude/feature branches ✓ · commits only video/ (app/ left alone, listed) ✓ · main untouched ✓");

  // ---- work in units: a plan of 5 (4 comments fixed, 1 that can't be), two in parallel on different scenes, two in
  // order on one scene; each unit is its own commit with only its files, and the studio follows unit by unit
  {
    const H = { "Content-Type": "application/json", Cookie: ck };
    const post = async (t, scene, text) => (await (await fetch(origin + "/api/comments", { method: "POST", headers: H, body: JSON.stringify({ t, format: "landscape", scene, x: 960, y: 540, text, author: "sam" }) })).json()).id;
    const c = [await post(1.5, "title", "Subtitle: more concrete"), await post(9.0, "outro", "Add /start to the URL"), await post(4.2, "features", "Boards → Roadmaps"),
      await post(3.3, "features", "PLAN. → PLAN IT."), await post(5.0, "features", "Make the music jazzier")];
    const F = { title: "compositions/01-title.html", features: "compositions/02-features.html", outro: "compositions/03-outro.html" };
    const units = [
      { id: "u1", title: "Subtitle copy", comment_ids: [c[0]], scenes: ["title"], files: [F.title] },
      { id: "u2", title: "Outro URL", comment_ids: [c[1]], scenes: ["outro"], files: [F.outro] },
      { id: "u3", title: "Boards card label", comment_ids: [c[2]], scenes: ["features"], files: [F.features] },
      { id: "u4", title: "Headline words", comment_ids: [c[3]], scenes: ["features"], files: [F.features] },
      { id: "u5", title: "Jazzier music", comment_ids: [c[4]], files: ["overrides.json"] },
    ];
    const bad = await client.callTool({ name: "scrubline_plan", arguments: { units } });
    assert.ok(bad.isError && /u3 and u4 both own compositions\/02-features\.html/.test(bad.content[0].text), "two units on one file without an order are refused: " + bad.content[0].text);
    units[3].after = ["u3"];
    const head0 = sh("rev-parse", "HEAD");
    const plan = json(await call("scrubline_plan", { units }));
    assert.deepEqual(plan.plan.map((u) => u.state), ["queued", "queued", "queued", "queued", "queued"]);
    // the studio, watching: the strip, and each scene swapped in place (no page reload)
    let pg = null, br = null; try { br = await createRequire(path.join(here, "..", "noop.js"))("playwright").chromium.launch(); } catch {}
    if (br) { pg = await br.newPage(); await pg.goto(open.studio_link); await pg.waitForFunction(() => window.scrubline?.state?.layers?.length > 0, null, { timeout: 60000 }); await pg.evaluate(() => { window.__sameDocument = true; });
      await pg.waitForFunction(() => /0 of 5 fixed/.test(document.getElementById("scrubline-workstrip")?.textContent || ""), null, { timeout: 10000 }); }
    const edit = (rel, from, to) => { const f = path.join(repo, "video", rel); const s0 = fs.readFileSync(f, "utf8"); assert.ok(s0.includes(from), rel + " has " + from); fs.writeFileSync(f, s0.replace(from, to)); };
    const work = async (id, rel, from, to, reply) => {
      await call("scrubline_unit_start", { id, owner: "sub-" + id });
      edit(rel, from, to);
      return json(await call("scrubline_unit_done", { id, message: reply.split(".")[0], reply, changes: [rel] }));
    };
    const commentState = async (id) => { const x = (await (await fetch(origin + "/api/comments", { headers: H })).json()).find((y) => y.id === id); return x.status === "open" && x.claim ? "working" : x.status; };
    assert.equal(await commentState(c[0]), "open");
    // u4 can't start before u3; u1, u2 run in parallel (and u5 fails meanwhile)
    const early = await client.callTool({ name: "scrubline_unit_start", arguments: { id: "u4" } });
    assert.ok(early.isError && /after u3/.test(early.content[0].text));
    const [d1, d2] = await Promise.all([
      work("u1", F.title, "Boards that plan themselves.", "Boards that plan your week.", "Made the subtitle concrete."),
      work("u2", F.outro, ">northstar.example<", ">northstar.example/start<", "Added /start to the URL."),
      (async () => { await call("scrubline_unit_start", { id: "u5" }); return json(await call("scrubline_unit_failed", { id: "u5", reason: "The music is a licensed track; I can't change its style." })); })(),
    ]);
    assert.match(d1.commit, /Scrubline: Made the subtitle concrete \(fixes comment /); assert.match(d2.commit, /Scrubline: Added \/start to the URL \(fixes comment /);
    await call("scrubline_unit_start", { id: "u3" });
    assert.equal(await commentState(c[2]), "working", "a working unit's comment shows Claude is on it");
    const busy = await client.callTool({ name: "scrubline_unit_start", arguments: { id: "u4" } });
    assert.ok(busy.isError && /after u3/.test(busy.content[0].text), "the second unit on that file waits");
    edit(F.features, ">Boards<", ">Roadmaps<");
    json(await call("scrubline_unit_done", { id: "u3", message: "Boards card is now Roadmaps", reply: "Renamed the card." }));
    await work("u4", F.features, ">PLAN.<", ">PLAN IT.<", "Headline now says PLAN IT.");
    // four separate unit commits, each with only its unit's files (plus the plan and the comments)
    const unitCommits = sh("log", "--format=%H%x00%s", `${head0}..HEAD`).split("\n").map((l) => l.split("\0")).filter(([, s]) => /\(fixes comment /.test(s));
    assert.equal(unitCommits.length, 4, "one commit per finished unit");
    const own = { "u1": F.title, "u2": F.outro, "u3": F.features, "u4": F.features };
    for (const [sha, subj] of unitCommits) {
      const files = sh("show", "--name-only", "--format=", sha).split("\n").filter(Boolean);
      const unit = Object.keys(own).find((u) => c[+u.slice(1) - 1] && subj.includes(c[+u.slice(1) - 1]));
      assert.ok(files.every((f) => ["video/" + own[unit], "video/.scrubline/work.json", "video/.scrubline/comments.json"].includes(f)) && files.includes("video/" + own[unit]), `${subj}: only its own files (${files.join(", ")})`);
    }
    assert.ok(!fs.existsSync(path.join(repo, ".git", "index.lock")), "no index.lock left behind");
    const w = JSON.parse(fs.readFileSync(path.join(repo, "video/.scrubline/work.json"), "utf8"));
    assert.deepEqual(w.units.map((u) => u.state), ["done", "done", "done", "done", "failed"]);
    for (const id of c.slice(0, 4)) assert.equal(await commentState(id), "fixed");
    const c5 = (await (await fetch(origin + "/api/comments", { headers: H })).json()).find((y) => y.id === c[4]);
    assert.equal(c5.status, "open"); assert.match(c5.replies.at(-1).text, /couldn't fix this one/);
    assert.equal(sh("status", "--porcelain", "--", "video"), "", "nothing of the units is left uncommitted");
    if (pg) {
      await pg.waitForFunction(() => /4 of 5/.test(document.getElementById("scrubline-workstrip")?.textContent || ""), null, { timeout: 10000 });
      const r = await pg.evaluate(() => ({ same: window.__sameDocument === true, swaps: window.scrubline.sceneReloads || 0, sub: document.getElementById("title-sub")?.textContent, url: document.getElementById("outro-url")?.textContent }));
      assert.ok(r.same, "the studio never reloaded the page"); assert.ok(r.swaps >= 3, "scenes swapped in place: " + r.swaps);
      assert.equal(r.sub, "Boards that plan your week."); assert.equal(r.url, "northstar.example/start");
      await br.close();
    }
    // a checkpoint says when units are still open
    await call("scrubline_plan", { units: [{ id: "u6", title: "Later", files: [F.title] }], append: true });
    const cpu = json(await call("scrubline_checkpoint", { message: "Smoke: leftovers", thumbnail: false }));
    assert.deepEqual(cpu.units_still_open, ["u6 (queued)"]);
    await call("scrubline_unit_failed", { id: "u6", reason: "Not needed" });
    console.log("units: overlapping files refused without an order ✓ · u1 ∥ u2 (+ u5 failing) then u3 → u4 ✓ · 4 commits, each only its unit's files ✓ · no index.lock ✓ · comments open → working → fixed ✓ · failed unit leaves the rest ✓ · studio: strip, scenes swapped in place" + (pg ? " ✓" : " (skipped: no Playwright)") + " · checkpoint names open units ✓");
  }

  // ---- export: a studio edit, committed, then the version rendered to a final MP4 on this computer
  if (process.env.SCRUBLINE_SKIP_EXPORT) console.log("export: skipped (SCRUBLINE_SKIP_EXPORT)");
  else {
    const { probe } = await import(path.join(here, "..", "tools", "export.mjs"));
    await call("scrubline_set_override", { kind: "color", key: "title-w1", value: "#ff2a00" });   // NORTHSTAR. in red, big on screen at 1.8 s
    await call("scrubline_checkpoint", { message: "Smoke: NORTHSTAR. in red", thumbnail: false });
    const t0 = Date.now();
    const ex = json(await call("scrubline_export", {}));
    const secs = (Date.now() - t0) / 1000, e = ex.exports[0];
    assert.match(e.name, /^video-landscape-video-[0-9a-f]{7}\.mp4$/, e.name);
    // it downloads (behind the session cookie) as an attachment
    const dl = await fetch(origin + `/api/exports/${path.basename(e.file, ".mp4")}.mp4`, { headers: { Cookie: ck } });
    assert.equal(dl.status, 200); assert.match(dl.headers.get("content-disposition"), new RegExp(`attachment; filename="${e.name}"`));
    assert.equal((await fetch(origin + `/api/exports/${path.basename(e.file, ".mp4")}.mp4`)).status, 401, "the download needs the session too");
    const mp4 = path.join(tmp, e.name); fs.writeFileSync(mp4, Buffer.from(await dl.arrayBuffer()));
    const pr = await probe(mp4);
    assert.deepEqual([pr.width, pr.height, pr.fps, pr.video, pr.profile, pr.pix, pr.audio, pr.faststart], [1920, 1080, 30, "h264", "High", "yuv420p", "aac", true], JSON.stringify(pr));
    assert.ok(Math.abs(pr.duration - 10.2) < 0.1, "duration " + pr.duration);
    // a frame from the MP4 matches scrubline_frame at the same time (and the edit is in it)
    const ssimOf = (a, b) => { const r = spawnSync("ffmpeg", ["-hide_banner", "-i", a, "-i", b, "-lavfi", "[0:v][1:v]ssim", "-f", "null", "-"], { encoding: "utf8" }); return +((r.stderr || "").match(/All:([\d.]+)/) || [])[1]; };
    const T = 1.8, fromMp4 = path.join(tmp, "export-frame.png");
    execFileSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-ss", String(T), "-i", mp4, "-frames:v", "1", "-vf", "scale=960:540", fromMp4]);
    const grab = async (f) => { const fr = await call("scrubline_frame", { t: T, scale: 0.5 }); fs.writeFileSync(f, Buffer.from(fr.content.find((c) => c.type === "image").data, "base64")); return f; };
    const live = await grab(path.join(tmp, "live-frame.png"));
    const same = ssimOf(fromMp4, live);
    if (process.env.SCRUBLINE_SHOTS) for (const f of [fromMp4, live]) fs.copyFileSync(f, path.join(process.env.SCRUBLINE_SHOTS, "export-" + path.basename(f)));
    await call("scrubline_set_override", { kind: "color", key: "title-w1" });             // without the edit, the live frame differs more
    const plain = await grab(path.join(tmp, "live-plain.png"));
    const other = ssimOf(fromMp4, plain);
    assert.ok(same > 0.95, `the exported frame matches the studio's (SSIM ${same})`);
    assert.ok(same - other > 0.003, `the studio edit is in the export (SSIM with it ${same}, without ${other})`);
    // cached: the same version again is instant
    const t1 = Date.now(); const again = json(await call("scrubline_export", {}));
    assert.equal(again.exports[0].file, e.file); assert.ok(Date.now() - t1 < 3000, "a second export of the same version comes from the cache");
    const list = await (await fetch(origin + "/api/exports", { headers: { Cookie: ck } })).json();
    assert.ok(list.exports.some((x) => x.name === e.name && x.state === "ready" && x.bytes === pr.bytes));
    await call("scrubline_checkpoint", { message: "Smoke: back to the brand colour", thumbnail: false });
    console.log(`export: ${e.name} in ${secs.toFixed(1)} s · ${pr.width}×${pr.height} ${pr.fps} fps ${pr.duration} s · ${pr.video} ${pr.profile} ${pr.pix} + ${pr.audio} · faststart ✓ · download (attachment, behind the session) ✓ · frame vs scrubline_frame SSIM ${same.toFixed(3)} (without the edit ${other.toFixed(3)}) ✓ · cached ✓`);
  }

  // a clone Scrubline makes (owner/name): partial, and only the video's folder is checked out
  const c = json(await call("scrubline_open", { repo: "example/film", open_browser: false }));
  const cloned = c.cloned_to;
  assert.equal(c.branch.name, "scrubline/video"); assert.equal(c.branch.from, "main"); assert.equal(c.project_in_repo, "video");
  const top = fs.readdirSync(cloned).filter((f) => f !== ".git").sort();
  assert.deepEqual(top, ["video"], "only the project's folder is on disk: " + top.join(", "));
  assert.ok(fs.existsSync(path.join(cloned, "video", "index.html")) && !fs.existsSync(path.join(cloned, ".env")) && !fs.existsSync(path.join(cloned, "app")));
  assert.equal(execFileSync("git", ["-C", cloned, "branch", "--show-current"], { encoding: "utf8" }).trim(), "scrubline/video");
  assert.equal(execFileSync("git", ["-C", cloned, "branch", "--list", "main"], { encoding: "utf8" }).trim(), "", "no local main branch in the clone");
  fs.appendFileSync(path.join(cloned, "video", "compositions", "01-title.html"), "\n<!-- from the clone -->\n");
  const cc = json(await call("scrubline_checkpoint", { message: "Smoke: an edit in the sparse clone" }));
  assert.ok(cc.commit.short); assert.equal(cc.git.uncommitted, 0);
  assert.deepEqual(fs.readdirSync(cloned).filter((f) => f !== ".git").sort(), ["video"], "still only the video's folder");
  console.log("clone: owner/name → only video/ checked out (no app/, no .env, no local main) ✓ · checkpoint in the clone ✓");

  // the clone is another repository: the first studio keeps running (its link still works); close stops the clone's
  assert.deepEqual(c.other_studios.map((x) => x.studio_link), [open.studio_link], "the first studio is still running");
  assert.equal((await fetch(origin + "/api/project", { headers: { Cookie: ck } })).status, 200, "…and its link still works");
  console.log("close:", (await call("scrubline_close")).content[0].text);
  assert.ok(await fetch(new URL(c.studio_link).origin + "/api/project").then(() => false, () => true), "the clone's studio is down after close");
  assert.equal((await fetch(origin + "/api/project", { headers: { Cookie: ck } })).status, 200, "the first project's studio is untouched");
  console.log("OK");
} finally {
  await client.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(0);
