// End-to-end test of GitHub mode (docs/github-mode.md), with a stand-in for GitHub (test/fake-github.mjs):
//
//   Claude, in a "cloud session" (CLAUDE_CODE_REMOTE=true) on a pinned branch, opens the session through MCP
//   -> the branch is pushed and the link is the hosted studio's
//   -> the hosted studio (Chromium, with its service worker) loads the film from the fake GitHub API
//   -> the reviewer comments in the page: a commit on the branch
//   -> Claude, holding an uncommitted edit, reads the comment (sync), while a concurrent comment and a local reply
//      to the same file are merged by the JSON merge driver
//   -> Claude replies (committed and pushed) and the reply shows in the page; a checkpoint reloads the page on it.
//
//   npm run test:github  [-- screenshot.png]
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { fakeGitHub } from "./fake-github.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-gh-"));
const run = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();
const BRANCH = "claude/review-film";

// "GitHub": a bare repo with the film on main
const seed = path.join(tmp, "seed"), bare = path.join(tmp, "origin.git");
fs.cpSync(path.join(ROOT, "examples", "northstar-launch"), path.join(seed, "video"), { recursive: true });
run(tmp, "init", "-q", "-b", "main", seed);
for (const [k, v] of [["user.email", "dev@example.com"], ["user.name", "Dev"]]) run(seed, "config", k, v);
run(seed, "add", "-A"); run(seed, "commit", "-qm", "The film");
run(tmp, "clone", "-q", "--bare", seed, bare);

// the cloud session's clone: origin looks like GitHub, git talks to the bare repo; the session is pinned to BRANCH
const film = path.join(tmp, "film");
run(tmp, "clone", "-q", bare, film);
for (const [k, v] of [["user.email", "claude@example.com"], ["user.name", "Claude"], ["remote.origin.url", "https://github.com/example/film.git"],
                      [`url.${bare}.insteadOf`, "https://github.com/example/film.git"]]) run(film, "config", k, v);
run(film, "switch", "-q", "-c", BRANCH);

// the fake GitHub API and the hosted studio, each on localhost
const gh = await fakeGitHub({ bare, owner: "example", name: "film" });
const site = path.join(tmp, "site");
execFileSync(process.execPath, [path.join(ROOT, "tools", "stage_hosted.mjs"), site]);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
const web = http.createServer((req, res) => {
  const p = new URL(req.url, "http://x").pathname, f = path.join(site, p.endsWith("/") ? p + "index.html" : p);
  if (!f.startsWith(site) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(res);
});
await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
const SITE = `http://localhost:${web.address().port}/`;

const client = new Client({ name: "scrubline-gh-test", version: "0.0.1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, "src", "mcp.mjs")],
  env: { ...process.env, CLAUDE_CODE_REMOTE: "true", SCRUBLINE_STUDIO_URL: SITE, SCRUBLINE_PORT: "4393", SCRUBLINE_HOME: tmp }, stderr: "inherit" }));
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(`${name}: ${r.content[0].text}`); return r; };
const json = (r) => JSON.parse(r.content.find((c) => c.type === "text").text);
const remoteFile = (f) => { try { return run(bare, "show", `refs/heads/${BRANCH}:${f}`); } catch { return null; } };
const until = async (what, fn, ms = 20000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error("timed out: " + what); await new Promise((r) => setTimeout(r, 150)); } };

const { chromium } = createRequire(path.join(ROOT, "noop.js"))("playwright");
let browser;
try {
  // 1. open: github mode by default in a cloud session; stays on the pinned branch; pushes it; hosted link
  const open = json(await call("scrubline_open", { repo: film }));
  assert.equal(open.mode, "github");
  assert.equal(open.branch.name, BRANCH, "stays on the branch the cloud session is pinned to");
  assert.equal(open.branch.from, "main");
  assert.equal(run(bare, "rev-parse", `refs/heads/${BRANCH}`), run(film, "rev-parse", "HEAD"), "branch pushed");
  const link = new URL(open.studio_link);
  assert.equal(link.origin + link.pathname, SITE);
  assert.equal(link.searchParams.get("repo"), "example/film"); assert.equal(link.searchParams.get("branch"), BRANCH); assert.equal(link.searchParams.get("project"), "video");
  assert.match(fs.readFileSync(path.join(film, ".git", "info", "attributes"), "utf8"), /\/video\/\.scrubline\/comments\.json merge=scrubline-json/);
  console.log("open:", open.mode, "·", open.branch.name, "·", open.studio_link);

  // 2. the hosted studio loads the film from "GitHub", through its service worker
  browser = await chromium.launch().catch(() => chromium.launch({ executablePath: "/opt/pw-browsers/chromium" }));
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => { try { localStorage.setItem("scrubline.ghtoken", "test-token"); } catch {} });
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${open.studio_link}&api=${encodeURIComponent(gh.url)}&poll=1`);
  await page.waitForFunction(() => window.scrubline?.state?.layers?.length > 0 && document.getElementById("scrubline-loading").hidden, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.getElementById("scrubline-tab-git").hidden, null, { timeout: 15000 });   // the Branch tab fills in after boot
  const loaded = await page.evaluate(() => ({ scenes: window.scrubline.state.mounts.length, layers: window.scrubline.state.layers.flat().length, sw: !!navigator.serviceWorker.controller,
    account: document.getElementById("scrubline-gh-account")?.textContent, base: document.baseURI, branchTab: !document.getElementById("scrubline-tab-git").hidden }));
  assert.equal(loaded.scenes, 3); assert.ok(loaded.sw, "service worker controls the page"); assert.equal(loaded.account, "@reviewer"); assert.ok(loaded.branchTab);
  assert.match(loaded.base, new RegExp(`/gh/example/film/${run(bare, "rev-parse", `refs/heads/${BRANCH}`)}/video/$`));
  assert.ok(gh.requests.some((r) => r.path.includes("/contents/video/assets/vendor/gsap.min.js") && r.auth), "the project's own scripts come through the service worker, with the token");
  console.log("studio:", loaded.scenes, "scenes ·", loaded.layers, "layers · service worker ✓ ·", loaded.account);

  // 3. the reviewer comments in the page -> a commit on the branch
  await page.keyboard.press("c");
  const box = await page.locator("#scrubline-frame").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.fill("#scrubline-compose-text", "Reviewer: the logo should land on the downbeat.");
  await page.click("#scrubline-compose-send");
  const c1 = await until("comment committed", () => JSON.parse(remoteFile("video/.scrubline/comments.json") || "[]").find((c) => c.text.startsWith("Reviewer:")));
  assert.equal(c1.author, "reviewer");
  console.log("comment: committed from the studio as", c1.id);

  // 4. Claude, with an uncommitted edit, reads it (sync merges the studio's commit and keeps the edit)
  const scene = path.join(film, "video", "compositions", "01-title.html");
  fs.appendFileSync(scene, "\n<!-- claude: wip -->\n");
  const list = json(await call("scrubline_comments"));
  assert.ok(list.some((c) => c.id === c1.id && c.comment.startsWith("Reviewer:")), "Claude sees the studio's comment");
  assert.match(fs.readFileSync(scene, "utf8"), /claude: wip/, "uncommitted edit survived the sync");
  console.log("sync: Claude sees", list.length, "open comments; the uncommitted edit is kept");

  // 5. concurrent writes to comments.json on both sides merge by id (JSON merge driver)
  const cf = path.join(film, "video", ".scrubline", "comments.json");
  const local = JSON.parse(fs.readFileSync(cf, "utf8"));
  local.find((c) => c.id === "example1").replies.push({ author: "claude", text: "Local reply, not pushed yet.", at: "2026-11-29T16:00:00.000Z" });
  local.push({ id: "local1", t: 3, format: "landscape", scene: "title", x: 1, y: 1, target: null, text: "Claude: a note of my own.", author: "claude", status: "open", created: "2026-11-29T16:00:00.000Z", replies: [] });
  fs.writeFileSync(cf, JSON.stringify(local, null, 2) + "\n"); run(film, "commit", "-qm", "Local reply", "--", "video/.scrubline/comments.json");
  await page.evaluate(() => window.SCRUBLINE_API("comments", { method: "POST", body: JSON.stringify({ t: 2, format: "landscape", scene: "title", x: 10, y: 10, text: "Reviewer: second note." }) }));
  const merged = json(await call("scrubline_comments", { status: "all" }));
  assert.ok(merged.some((c) => c.comment === "Reviewer: second note."), "remote comment merged in");
  assert.ok(merged.find((c) => c.id === "example1").replies.some((r) => r.text === "Local reply, not pushed yet."), "local reply kept");
  assert.ok(merged.some((c) => c.id === "local1"), "local comment kept (both sides appended to the list: a textual merge would conflict)");
  assert.equal(run(film, "status", "--porcelain", "--", "video/.scrubline/comments.json"), "", "no conflict left behind");
  console.log("merge: concurrent comment + local reply merged without a conflict");

  // 6. Claude replies -> committed and pushed -> the studio shows it
  const rep = json(await call("scrubline_reply", { id: c1.id, reply: "Moved the logo onto the downbeat (1.50 s)." }));
  assert.equal(rep.status, "resolved"); assert.ok(rep.pushed, "reply pushed");
  await page.waitForFunction(() => document.getElementById("scrubline-com").textContent.includes("Moved the logo onto the downbeat"), null, { timeout: 20000 });
  assert.match(fs.readFileSync(scene, "utf8"), /claude: wip/, "replying didn't commit the scene edit");
  console.log("reply: pushed as", rep.pushed, "and shown in the studio");

  // 7. a checkpoint pushes by default; the studio reloads on the new commit
  const before = await page.evaluate(() => window.scrublineHosted.sha());
  const cp = json(await call("scrubline_checkpoint", { message: "Claude: title timing" }));
  assert.ok(cp.pushed, "checkpoint pushed"); assert.equal(cp.git.uncommitted, 0);
  const head = run(bare, "rev-parse", `refs/heads/${BRANCH}`);
  await until("studio on the new commit", () => page.evaluate((h) => window.scrublineHosted?.sha?.() === h && window.scrubline?.state?.layers?.length > 0, head).catch(() => false), 30000);
  assert.notEqual(before, head);
  console.log("checkpoint:", cp.commit.short, "pushed; the studio reloaded on it");

  if (process.argv[2]) { await page.click("#scrubline-tab-com"); await page.screenshot({ path: process.argv[2] }); console.log("screenshot:", process.argv[2]); }

  // 8. local mode is still there, and a repo without a GitHub remote can't use github mode
  const st = json(await call("scrubline_status"));
  assert.equal(st.mode, "github");
  const lonely = path.join(tmp, "lonely"); fs.cpSync(path.join(ROOT, "examples", "northstar-launch"), lonely, { recursive: true }); run(lonely, "init", "-q");
  const bad = await client.callTool({ name: "scrubline_open", arguments: { repo: lonely, mode: "github" } });
  assert.ok(bad.isError && /GitHub/.test(bad.content[0].text));
  assert.deepEqual(errors, [], "no page errors");
  console.log("OK");
} finally {
  await browser?.close();
  await client.close();
  await gh.close(); web.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(0);
