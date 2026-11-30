// End-to-end smoke test, driving the MCP server the way Claude does, with the official MCP client.
// Local mode (GitHub mode has its own test: test/github-mode.mjs). It copies the sample project into a throwaway git repo (so your checkout's branch is never touched), then:
// opens a session → checks the private link → reads comments → grabs a frame → edits → replies → checkpoints → closes.
// The repo also holds code that isn't the video (app/, .env): Scrubline must never commit it, write to main or any branch
// but its own scrubline/* one, and a clone it makes itself checks out only the video's folder.
//
//   npm run smoke  [-- out.png]
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { addVertical } from "./formats.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-smoke-"));
const repo = path.join(tmp, "film");
fs.cpSync(path.join(here, "..", "examples", "northstar-launch"), path.join(repo, "video"), { recursive: true });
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
  env: { ...process.env, CLAUDE_CODE_REMOTE: "", SCRUBLINE_MODE: "local", SCRUBLINE_PORT: "4391", SCRUBLINE_HOME: tmp, ...toBare }, stderr: "inherit" }));
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  if (r.isError) throw new Error(`${name}: ${r.content[0].text}`);
  return r;
};
const json = (r) => JSON.parse(r.content.find((c) => c.type === "text").text);

try {
  const tools = (await client.listTools()).tools.map((t) => t.name);
  console.log("tools:", tools.join(", "));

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
  open = json(await call("scrubline_open", { repo, open_browser: false }));   // opening again resumes the same round (a new studio link)
  assert.equal(open.branch.name, "scrubline/video", "opening again resumes the same round");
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
      const v = await switchTo(pg, "vertical");
      assert.equal(v.size, "1080x1920"); assert.ok(Math.abs(v.t - 2.5) < 0.01); assert.match(new URL(v.url).pathname, /^\/studio\/$/);
      assert.equal((await switchTo(pg, "landscape")).size, "1920x1080");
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
      console.log("formats: local studio 16:9 → 9:16 → 16:9 ✓ (playhead kept) · static demo #vertical ✓");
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
  ov = json(await call("scrubline_overrides")); assert.ok(!ov.duration && !ov.audio, "empty new buckets aren't written");
  console.log("overrides: length and audio edits round-trip ✓");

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

  console.log("close:", (await call("scrubline_close")).content[0].text);
  assert.ok(await fetch(origin + "/api/project").then(() => false, () => true), "studio is down after close");
  console.log("OK");
} finally {
  await client.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(0);
