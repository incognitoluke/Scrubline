// End-to-end test of GitHub mode (docs/github-mode.md), with stand-ins for GitHub (test/fake-github.mjs) and for the
// Vercel deployment (test/hosted-server.mjs: the built _site on two localhost origins, with vercel.json's rules and
// the sign-in function).
//
//   1. config: vercel.json, hosted/origins.json and the function agree; the hosts keep to their own pages; headers
//   2. Claude, in a "cloud session" on its own claude/* branch, opens the session through MCP: Scrubline works on its own
//      scrubline/* branch (never the session's branch or main), pushes it, and returns the hosted link
//   3. a viewer who isn't signed in: the film loads in the scenes frame with few API calls, files from raw, no
//      polling, a "sign in for live updates" note, Refresh works, a media seek is a Range request to raw
//   4. sign-in with the GitHub App (fake OAuth, PKCE, the token function, a refresh), then the token stays on the
//      broker: nothing on the scenes origin can see it, and the broker refuses anything off its narrow API
//   5. the reviewer comments (a commit), Claude syncs it with an uncommitted edit, merges a concurrent change, replies
//      (shown live), checkpoints; the studio reloads and fetches only the changed file; the cache is pruned
//   6. a private repo: files come from the broker (blob API), never from raw; seeking slices the cached blob
//   7. rate limit nearly used: updates pause with a note
//   8. the pasted-token fallback
//   9. the dashboard (no session link): signed-out landing; GitHub sign-in back to the dashboard; the repo list
//      (installations), search, a repo with no project, finding the project, branches (escaped), the warning on main,
//      "Start a review branch" creating scrubline/video and opening the studio on it, "← Projects", recent sessions;
//      then a pasted token: /user/repos, "owner/name", reusing the review branch
//  11. studio edits are held and committed in batches: several edits → one commit after the idle timer; Save now; a
//      comment saves pending edits first; a draft survives a reload (on the broker origin only); a remote change merges
//      in live; a same-key conflict is shown, settled and committed; the 10-minute cap; edits on removed elements
//  12. projects on other branches: the automatic scan when the default branch has none (deduped commits scanned once,
//      the budget and "Check more"), "Look on a branch…", a review branch made from the branch the project is on and
//      the studio opening on it, the warning for writing straight to that branch, and the signed-out budget
//  13. the format switch (16:9 ↔ 9:16): the frame stays on the studio page, the format loads, the playhead is kept,
//      comments are filtered by format; a deep link with ?format=vertical; a project folder URL gets a page, not a bare 404
//  10. back from installing the GitHub App: GitHub's callback with a code, an installation id and no state lands back on
//      the studio without exchanging that code, and the install banner clears; signed out, a fresh sign-in starts; a
//      return address on another origin goes to the broker's root; a forged callback (code, no state) is refused
//
//   npm run test:github  [-- screenshot.png]      (SCRUBLINE_SHOTS=<dir> also saves the dashboard's views, at phone size)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { fakeGitHub, CLIENT } from "./fake-github.mjs";
import { hostedServer } from "./hosted-server.mjs";
import { addVertical } from "./formats.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-gh-"));
const run = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();
const BRANCH = "scrubline/review-film";                                  // Scrubline's own branch for this session
const MP3 = "video/assets/audio/northstar-beat.mp3";

// "GitHub": a bare repo with the film on main
const seed = path.join(tmp, "seed"), bare = path.join(tmp, "origin.git");
fs.cpSync(path.join(ROOT, "examples", "northstar-launch"), path.join(seed, "video"), { recursive: true });
addVertical(path.join(seed, "video"));                                   // a second format (9:16), as in the README's "More formats"
run(tmp, "init", "-q", "-b", "main", seed);
for (const [k, v] of [["user.email", "dev@example.com"], ["user.name", "Dev"]]) run(seed, "config", k, v);
run(seed, "add", "-A"); run(seed, "commit", "-qm", "The film");
run(tmp, "clone", "-q", "--bare", seed, bare);
// a second repository with no Hyperframes project (and six more like it, so the dashboard's search box shows)
const emptySeed = path.join(tmp, "empty-seed"), emptyBare = path.join(tmp, "empty.git");
fs.mkdirSync(emptySeed); fs.writeFileSync(path.join(emptySeed, "README.md"), "# Not a film\n");
fs.mkdirSync(path.join(emptySeed, "site")); fs.writeFileSync(path.join(emptySeed, "site", "index.html"), "<!doctype html><title>a website</title>\n");
run(tmp, "init", "-q", "-b", "main", emptySeed);
for (const [k, v] of [["user.email", "dev@example.com"], ["user.name", "Dev"]]) run(emptySeed, "config", k, v);
run(emptySeed, "add", "-A"); run(emptySeed, "commit", "-qm", "No film here");
run(tmp, "clone", "-q", "--bare", emptySeed, emptyBare);
// a repository whose default branch has no project; a Claude session built one on claude/video-abc (the newest branch).
// Several branches share commits; twelve topic/* branches each have their own; the oldest, zz/late, has another project.
const labSeed = path.join(tmp, "lab-seed"), labBare = path.join(tmp, "lab.git");
{
  fs.mkdirSync(labSeed); fs.writeFileSync(path.join(labSeed, "README.md"), "# Lab\n");
  run(tmp, "init", "-q", "-b", "main", labSeed);
  const at = (day) => ({ ...process.env, GIT_AUTHOR_DATE: `2026-11-${String(day).padStart(2, "0")}T12:00:00Z`, GIT_COMMITTER_DATE: `2026-11-${String(day).padStart(2, "0")}T12:00:00Z` });
  const commit = (msg, day, ...extra) => execFileSync("git", ["-c", "user.email=d@x", "-c", "user.name=D", "commit", "-q", ...extra, "-m", msg], { cwd: labSeed, env: at(day) });
  run(labSeed, "add", "-A"); commit("Lab", 1);
  run(labSeed, "switch", "-q", "-c", "zz/late");
  fs.cpSync(path.join(ROOT, "examples", "northstar-launch"), path.join(labSeed, "late-video"), { recursive: true });
  run(labSeed, "add", "-A"); commit("An old experiment", 2);
  run(labSeed, "switch", "-q", "main");
  for (let i = 1; i <= 12; i++) { run(labSeed, "switch", "-q", "-c", `topic/t${String(i).padStart(2, "0")}`, "main"); commit(`topic ${i}`, 3 + i, "--allow-empty"); }
  run(labSeed, "switch", "-q", "-c", "claude/video-abc", "main");
  fs.cpSync(path.join(ROOT, "examples", "northstar-launch"), path.join(labSeed, "video"), { recursive: true });
  run(labSeed, "add", "-A"); commit("A video for the lab", 28);
  for (const b of ["claude/dup1", "claude/dup2", "feature/same"]) run(labSeed, "branch", b, "main");
  run(labSeed, "branch", "claude/<i>y</i>", "claude/video-abc");
  run(labSeed, "switch", "-q", "main");
  run(tmp, "clone", "-q", "--bare", "--no-local", labSeed, labBare);
  for (const l of run(labSeed, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n")) run(labBare, "branch", "-f", l, run(labSeed, "rev-parse", l));
}

// the cloud session's clone: origin looks like GitHub, git talks to the bare repo; the session itself sits on claude/session
const film = path.join(tmp, "film");
run(tmp, "clone", "-q", bare, film);
for (const [k, v] of [["user.email", "claude@example.com"], ["user.name", "Claude"], ["remote.origin.url", "https://github.com/example/film.git"],
                      [`url.${bare}.insteadOf`, "https://github.com/example/film.git"]]) run(film, "config", k, v);
run(film, "switch", "-q", "-c", "claude/session");

// fake GitHub; the hosted studio built with a GitHub App configured; the local "Vercel"
const gh = await fakeGitHub({ owner: "example", repos: { film: bare, empty: emptyBare, lab: labBare, ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((i) => ["demo-" + i, emptyBare])) } });
const site = path.join(tmp, "site");
execFileSync(process.execPath, [path.join(ROOT, "tools", "stage_hosted.mjs"), site], { env: { ...process.env, GITHUB_APP_CLIENT_ID: CLIENT.id, GITHUB_APP_SLUG: CLIENT.slug } });
const srv = await hostedServer({ site, github: { api: gh.url, raw: gh.raw }, env: {
  GITHUB_APP_CLIENT_ID: CLIENT.id, GITHUB_APP_CLIENT_SECRET: CLIENT.secret, SCRUBLINE_OAUTH_TOKEN_URL: gh.url + "/login/oauth/access_token" } });
process.env.SCRUBLINE_BROKER_ORIGINS = srv.broker;                     // the token function only answers the broker origin
const TEST = (u) => `${u}&scenes=${encodeURIComponent(srv.scenes)}&api=${encodeURIComponent(gh.url)}&raw=${encodeURIComponent(gh.raw)}&oauth=${encodeURIComponent(gh.url)}&poll=1`;

const client = new Client({ name: "scrubline-gh-test", version: "0.0.1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, "src", "mcp.mjs")],
  env: { ...process.env, CLAUDE_CODE_REMOTE: "true", SCRUBLINE_STUDIO_URL: srv.broker + "/", SCRUBLINE_PORT: "4393", SCRUBLINE_HOME: tmp }, stderr: "inherit" }));
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(`${name}: ${r.content[0].text}`); return r; };
const json = (r) => JSON.parse(r.content.find((c) => c.type === "text").text);
const remoteFile = (f) => { try { return run(bare, "show", `refs/heads/${BRANCH}:${f}`); } catch { return null; } };
const until = async (what, fn, ms = 20000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error("timed out: " + what); await new Promise((r) => setTimeout(r, 150)); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const apiCalls = () => gh.requests.filter((r) => !r.path.startsWith("/login/"));

const { chromium } = createRequire(path.join(ROOT, "noop.js"))("playwright");
let browser;
const errors = [];
async function studio(ctx, link) {
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(link);
  return page;
}
const scenesFrame = (page) => page.frames().find((f) => f.url().startsWith(srv.scenes));
async function loaded(page, { gitTab = true } = {}) {
  await until("scenes frame", () => scenesFrame(page), 30000);
  await until("film loaded", () => scenesFrame(page)?.evaluate(() => window.scrubline?.state?.layers?.length > 0 && document.getElementById("scrubline-loading").hidden).catch(() => false), 60000);
  if (gitTab) await until("branch tab", () => scenesFrame(page).evaluate(() => !document.getElementById("scrubline-tab-git").hidden).catch(() => false), 15000);
  return scenesFrame(page);
}

try {
  // ------------------------------------------------------------------ 1. config and hosts
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  const { pairs } = JSON.parse(fs.readFileSync(path.join(ROOT, "hosted", "origins.json"), "utf8"));
  const { DEFAULT_BROKERS } = await import(path.join(ROOT, "api", "github", "token.js"));
  assert.deepEqual(DEFAULT_BROKERS, pairs.map((p) => p.broker), "the function's default brokers match hosted/origins.json");
  assert.equal(vercel.buildCommand, "node tools/stage_hosted.mjs _site"); assert.equal(vercel.outputDirectory, "_site");
  for (const p of pairs) {
    const A = new URL(p.broker).host, B = new URL(p.scenes).host;
    const hdr = (host) => vercel.headers.find((h) => h.has?.[0]?.value === host)?.headers.find((x) => x.key === "Content-Security-Policy")?.value || "";
    assert.match(hdr(A), /frame-ancestors 'none'/); assert.match(hdr(A), new RegExp(`frame-src ${p.scenes}(;|$)`)); assert.match(hdr(A), /script-src 'self';/);
    assert.match(hdr(B), new RegExp(`frame-ancestors ${p.broker}(;|$)`));
    assert.ok(vercel.redirects.some((r) => r.has?.[0]?.value === B && r.destination.startsWith(p.broker)), `${B} sends everything but /scenes/ to ${p.broker}`);
    assert.ok(vercel.redirects.some((r) => r.has?.[0]?.value === A && r.destination.startsWith(p.scenes)), `${A} never serves /scenes/`);
  }
  const head = async (u) => { const r = await fetch(u, { redirect: "manual" }); return { status: r.status, loc: r.headers.get("location"), csp: r.headers.get("content-security-policy") || "", ref: r.headers.get("referrer-policy"), nosniff: r.headers.get("x-content-type-options") }; };
  const bRoot = await head(srv.broker + "/");
  assert.equal(bRoot.status, 200); assert.match(bRoot.csp, /default-src 'none'/); assert.match(bRoot.csp, /frame-ancestors 'none'/); assert.equal(bRoot.ref, "no-referrer"); assert.equal(bRoot.nosniff, "nosniff");
  for (const p of ["/scenes/", "/scenes", "/scenes/index.html", "/scenes/sw.js"]) assert.equal((await head(srv.broker + p)).loc, srv.scenes + p, `the broker host never serves ${p}`);
  assert.equal((await head(srv.scenes + "/?repo=x/y")).loc, srv.broker + "/?repo=x/y", "the scenes host never serves the broker page");
  assert.equal((await head(srv.scenes + "/broker.js")).status, 307);
  for (const p of ["/scenes/", "/scenes"]) assert.notEqual((await head(srv.scenes + p)).status, 307, `${p} stays on the scenes host (no redirect loop)`);
  assert.equal((await head(srv.scenes + "/api/github/token")).status, 307, "the sign-in function only on the broker host");
  assert.match((await head(srv.scenes + "/scenes/")).csp, new RegExp(`frame-ancestors ${srv.broker}`));
  console.log("1 config: vercel.json ↔ origins.json ↔ function ✓ · each host serves only its own pages ✓ · CSP and headers ✓");

  // ------------------------------------------------------------------ 2. Claude opens the session
  for (const b of ["claude/session", "main"]) {
    const r = await client.callTool({ name: "scrubline_open", arguments: { repo: film, branch: b } });
    assert.ok(r.isError && /only edits its own branches|default branch/.test(r.content[0].text), `${b} is refused`);
  }
  const open = json(await call("scrubline_open", { repo: film, branch: BRANCH }));
  assert.equal(open.mode, "github"); assert.equal(open.branch.name, BRANCH); assert.equal(open.branch.from, "main");
  assert.equal(run(bare, "rev-parse", `refs/heads/${BRANCH}`), run(film, "rev-parse", "HEAD"), "branch pushed");
  const link = new URL(open.studio_link);
  assert.equal(link.origin, srv.broker); assert.equal(link.searchParams.get("repo"), "example/film"); assert.equal(link.searchParams.get("branch"), BRANCH); assert.equal(link.searchParams.get("project"), "video");
  assert.match(open.tell_the_user, /Sign in with GitHub|sign in with GitHub/);
  console.log("2 open:", open.branch.name, "·", open.studio_link);

  browser = await chromium.launch().catch(() => chromium.launch({ executablePath: "/opt/pw-browsers/chromium" }));
  const STUDIO = TEST(open.studio_link);

  // ------------------------------------------------------------------ 3. not signed in
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const api0 = apiCalls().length, raw0 = gh.rawRequests.length;
    const page = await studio(ctx, STUDIO);
    const sf = await loaded(page);
    await sleep(500);
    const calls = apiCalls().slice(api0);
    console.log(`3 anonymous load: ${calls.length} API calls (${calls.map((c) => c.path.replace(/\?.*/, "").replace("/repos/example/film", "") || "/repo").join(", ")}), ${gh.rawRequests.length - raw0} from raw`);
    assert.ok(calls.length <= 4, "an anonymous load costs at most 4 API calls");
    assert.ok(calls.every((c) => !c.auth));
    assert.ok(!calls.some((c) => /contents|blobs/.test(c.path)), "files and data come from raw, not the API");
    assert.match(await page.textContent("#b-live"), /Sign in for live updates/);
    assert.equal(await page.textContent("#b-account"), "Sign in");
    const headCalls = () => apiCalls().filter((c) => /\/commits\/scrubline\/review-film/.test(c.path)).length;
    const h0 = headCalls();
    await page.evaluate(() => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); });
    await sleep(2500);
    assert.equal(headCalls(), h0, "no polling while not signed in (focus within the 2-minute floor doesn't poll)");
    await page.click("#b-refresh"); await until("refresh polled", () => headCalls() === h0 + 1);
    // a seek in the public repo's media: just those bytes, from raw
    const seek = await sf.evaluate(async () => { const r = await fetch("assets/audio/northstar-beat.mp3", { headers: { Range: "bytes=1000-1999" } }); return { status: r.status, cr: r.headers.get("content-range"), len: (await r.arrayBuffer()).byteLength }; });
    assert.deepEqual(seek, { status: 206, cr: `bytes 1000-1999/${fs.statSync(path.join(seed, MP3)).size}`, len: 1000 });
    assert.ok(gh.rawRequests.some((r) => r.path.endsWith("northstar-beat.mp3") && r.range === "bytes=1000-1999" && r.status === 206), "the seek went to raw as a Range request");
    console.log("  no polling ✓ · Refresh ✓ · note ✓ · seek: 206", seek.cr, "via raw Range ✓");
    await ctx.close();
  }

  // ------------------------------------------------------------------ 4. sign in with GitHub; the token stays on the broker
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await studio(ctx, STUDIO);
  await page.waitForSelector("#b-account");
  await page.click("#b-account"); await page.click("#b-github");
  await page.waitForURL((u) => u.href.startsWith(srv.broker + "/?repo="), { timeout: 20000 });
  let sf = await loaded(page);
  assert.equal(await page.textContent("#b-account"), "@reviewer");
  assert.equal(gh.oauth.exchanges.length, 1, "one code exchange (PKCE checked)"); assert.ok(gh.oauth.refreshes.length >= 1, "the short-lived token was refreshed");
  const tok = await page.evaluate(() => JSON.parse(localStorage.getItem("scrubline.auth")).access);
  assert.match(tok, /^ghu_/);
  assert.match(await page.textContent("#b-live"), /live/i);
  const seen = await sf.evaluate(async () => {
    const out = { local: JSON.stringify({ ...localStorage }), session: JSON.stringify({ ...sessionStorage }), cookie: document.cookie, caches: [] };
    for (const k of await caches.keys()) { const c = await caches.open(k); for (const r of await c.keys()) out.caches.push(r.url + " " + (await (await c.match(r)).text()).slice(0, 200000)); }
    try { out.parent = String(window.parent.localStorage.length); } catch (e) { out.parent = "blocked: " + e.name; }
    try { window.top.location.href = "about:blank"; out.top = "allowed"; } catch (e) { out.top = "blocked: " + e.name; }
    return out;
  });
  assert.equal(page.url().startsWith(srv.broker), true, "the scenes frame can't navigate the page");
  for (const k of ["local", "session", "cookie", "caches"]) assert.ok(!JSON.stringify(seen[k]).includes(tok), `the token isn't in the scenes origin's ${k}`);
  assert.match(seen.parent, /^blocked: SecurityError/);
  const rpc = (msg) => sf.evaluate((m) => new Promise((ok) => {
    const on = (e) => { if (e.data && e.data.id === m.id) { removeEventListener("message", on); ok(e.data); } };
    addEventListener("message", on); parent.postMessage(m, "*"); setTimeout(() => ok("no answer"), 1500);
  }), msg);
  assert.match((await rpc({ id: 9001, op: "token" })).error, /Not allowed/);
  assert.match((await rpc({ id: 9002, op: "__proto__" })).error, /Not allowed/);
  assert.match((await rpc({ id: 9003, op: "constructor" })).error, /Not allowed/);
  assert.match((await rpc({ id: 9004, op: "tree", args: { commit: "../../../user" } })).error, /Bad commit/);
  assert.match((await rpc({ id: 9005, op: "read", args: { kind: "../../package.json" } })).error, /Bad kind/);
  assert.match((await rpc({ id: 9006, op: "comment.add", args: { t: 1, format: "landscape", x: 0, y: 0, text: "" } })).error, /Bad comment/);
  assert.match((await rpc({ id: 9007, op: "overrides.put", args: { value: { text: { a: { evil: 1 } } } } })).error, /Bad/);
  const hello = (await rpc({ id: 9008, op: "hello" })).result;
  assert.equal(hello.branch, BRANCH); assert.ok(!JSON.stringify(hello).includes(tok), "hello carries no token");
  // a message that isn't from the scenes frame is ignored (here: the broker page posting to itself)
  const stray = sf.evaluate(() => new Promise((ok) => { addEventListener("message", (e) => { if (e.data?.id === 4242) ok("answered"); }); setTimeout(() => ok("ignored"), 1500); }));
  await page.evaluate(() => window.postMessage({ id: 4242, op: "hello" }, "*"));
  assert.equal(await stray, "ignored");
  // the scenes page opened on its own goes back to the broker
  const lone = await ctx.newPage(); await lone.goto(`${srv.scenes}/scenes/?broker=${encodeURIComponent(srv.broker)}`);
  await lone.waitForURL((u) => u.href.startsWith(srv.broker), { timeout: 10000 }); await lone.close();
  console.log("4 sign-in: GitHub App flow ✓ (PKCE, function exchange, refresh) · token only on the broker ✓ · broker API refuses the rest ✓");

  // ------------------------------------------------------------------ 5. the review loop
  await sf.click("#scrubline-frame", { position: { x: 30, y: 30 } });
  await sf.press("body", "c");
  const box = await sf.locator("#scrubline-frame").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sf.fill("#scrubline-compose-text", "Reviewer: the logo should land on the downbeat.");
  await sf.click("#scrubline-compose-send");
  const c1 = await until("comment committed", () => JSON.parse(remoteFile("video/.scrubline/comments.json") || "[]").find((c) => c.text.startsWith("Reviewer:")));
  assert.equal(c1.author, "reviewer", "the broker stamps the author");
  const scene = path.join(film, "video", "compositions", "01-title.html");
  fs.appendFileSync(scene, "\n<!-- claude: wip -->\n");
  const list = json(await call("scrubline_comments"));
  assert.ok(list.some((c) => c.id === c1.id)); assert.match(fs.readFileSync(scene, "utf8"), /claude: wip/);
  // concurrent writes to comments.json on both sides merge by id
  const cf = path.join(film, "video", ".scrubline", "comments.json");
  const local = JSON.parse(fs.readFileSync(cf, "utf8"));
  local.find((c) => c.id === "example1").replies.push({ author: "claude", text: "Local reply, not pushed yet.", at: "2026-11-29T16:00:00.000Z" });
  local.push({ id: "local1", t: 3, format: "landscape", scene: "title", x: 1, y: 1, target: null, text: "Claude: a note of my own.", author: "claude", status: "open", created: "2026-11-29T16:00:00.000Z", replies: [] });
  fs.writeFileSync(cf, JSON.stringify(local, null, 2) + "\n"); run(film, "commit", "-qm", "Local reply", "--", "video/.scrubline/comments.json");
  await rpc({ id: 9100, op: "comment.add", args: { t: 2, format: "landscape", scene: "title", x: 10, y: 10, target: null, text: "Reviewer: second note." } });
  const merged = json(await call("scrubline_comments", { status: "all" }));
  assert.ok(merged.some((c) => c.comment === "Reviewer: second note.")); assert.ok(merged.some((c) => c.id === "local1"));
  assert.equal(run(film, "status", "--porcelain", "--", "video/.scrubline/comments.json"), "");
  const rep = json(await call("scrubline_reply", { id: c1.id, reply: "Moved the logo onto the downbeat (1.50 s)." }));
  assert.ok(rep.pushed);
  await until("reply shown", () => sf.evaluate(() => document.getElementById("scrubline-com").textContent.includes("Moved the logo onto the downbeat")).catch(() => false));
  console.log("5 review: comment from the studio ✓ · Claude syncs, merges, replies ✓ · reply live in the studio ✓");

  // checkpoint: the studio reloads on the new commit and fetches only the changed file
  const raw1 = gh.rawRequests.length, api1 = apiCalls().length;
  const cp = json(await call("scrubline_checkpoint", { message: "Claude: title timing" }));
  assert.ok(cp.pushed);
  const newHead = run(bare, "rev-parse", `refs/heads/${BRANCH}`);
  await until("studio on the new commit", async () => { const f = scenesFrame(page); return f && (await f.evaluate((h) => window.scrublineHosted?.sha?.() === h && window.scrubline?.state?.layers?.length > 0, newHead).catch(() => false)); }, 30000);
  sf = await loaded(page);
  const fetched = gh.rawRequests.slice(raw1).filter((r) => r.path.includes(`/${newHead}/`) && !r.path.endsWith("comments.json") && !r.range);
  const blobs = apiCalls().slice(api1).filter((c) => c.path.includes("/git/blobs/"));
  console.log("  checkpoint", cp.commit.short, "→ reload fetched", fetched.map((r) => r.path.split("/").pop()).join(", ") || "nothing", `(${blobs.length} via the blob API)`);
  assert.deepEqual(fetched.map((r) => r.path.split("/").pop()), ["01-title.html"], "only the changed file is downloaded again");
  const tree = new Set(run(bare, "ls-tree", "-r", newHead).split("\n").map((l) => l.split(/\s+/)[2]));
  const cached = await sf.evaluate(async () => (await (await caches.open("scrubline-blobs-v2")).keys()).map((r) => r.url.split("/").pop()));
  assert.ok(cached.length > 3 && cached.every((s) => tree.has(s)), "the cache holds only blobs of the current tree");
  assert.ok(!(await sf.evaluate(() => caches.keys())).some((k) => k !== "scrubline-blobs-v2"), "no per-commit caches");
  if (process.argv[2]) { await sf.click("#scrubline-tab-com"); await page.screenshot({ path: process.argv[2] }); console.log("  screenshot:", process.argv[2]); }

  // ------------------------------------------------------------------ 6. a private repo: bytes come through the broker
  gh.setPrivate(true);
  await sf.evaluate(() => caches.delete("scrubline-blobs-v2"));
  const raw2 = gh.rawRequests.length, api2 = apiCalls().length;
  await page.reload(); sf = await loaded(page);
  const privBlobs = apiCalls().slice(api2).filter((c) => c.path.includes("/git/blobs/"));
  assert.ok(privBlobs.length > 3 && privBlobs.every((c) => c.auth), "private files come from the blob API, with the token, via the broker");
  assert.equal(gh.rawRequests.length, raw2, "nothing is asked of raw for a private repo");
  const pseek = await sf.evaluate(async () => { const r = await fetch("assets/audio/northstar-beat.mp3", { headers: { Range: "bytes=10-19" } }); return { status: r.status, len: (await r.arrayBuffer()).byteLength }; });
  assert.deepEqual(pseek, { status: 206, len: 10 });
  console.log(`6 private repo: ${privBlobs.length} files via the broker's blob API, 0 from raw ✓ · seek served from the cached blob ✓`);
  gh.setPrivate(false);
  await ctx.close();

  // ------------------------------------------------------------------ 7. the anonymous rate limit nearly used
  {
    gh.setRemaining(6);
    const c7 = await browser.newContext(); const p7 = await studio(c7, STUDIO); await loaded(p7, { gitTab: false });
    await until("rate note", async () => /rate limit/.test(await p7.textContent("#b-live")));
    console.log("7 rate limit:", JSON.stringify(await p7.textContent("#b-live")));
    await c7.close(); gh.setRemaining(60);
  }

  // ------------------------------------------------------------------ 8. the pasted-token fallback
  {
    const c8 = await browser.newContext(); const p8 = await studio(c8, STUDIO); await loaded(p8);
    await p8.click("#b-account"); await p8.click("summary"); await p8.fill("#b-pat", "github_pat_fallback"); await p8.click("#b-save");
    await until("signed in with a token", async () => (await p8.textContent("#b-account").catch(() => "")) === "@reviewer");
    console.log("8 pasted token: signed in as @reviewer ✓");
    await c8.close();
  }

  // ------------------------------------------------------------------ 9. the dashboard
  {
    const DASH = `${srv.broker}/?` + TEST("").slice(1);
    const shot = async (pg, n) => { if (process.env.SCRUBLINE_SHOTS) await pg.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, n + ".png") }); };
    run(bare, "branch", "claude/<b>x</b>", "main");                     // a valid ref name that must be shown as text
    const mainSha = run(bare, "rev-parse", "refs/heads/main");
    const c9 = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });   // a phone
    const p9 = await studio(c9, DASH);
    // signed out: the landing, and not a single API call
    const a0 = apiCalls().length;
    await p9.waitForSelector(".mm-landing #mm-signin");
    assert.match(await p9.textContent(".mm-hero2__title"), /Storyboard\s*to Boardroom/i);
    assert.match(await p9.textContent(".mm-band"), /Claude builds the video/);
    assert.equal(await p9.locator("[data-signin]").count(), 3, "Sign in: the navbar, the band and the footer");
    assert.match(await p9.getAttribute("#mm-sample", "href"), /^\/\?repo=incognitoluke%2FScrubline&branch=main&project=examples%2Fnorthstar-launch/);
    await p9.waitForFunction(() => { const i = document.querySelector(".mm-hero2__art"); return i.complete && i.naturalWidth === 1429; }, null, { timeout: 10000 });   // the art loads under the CSP
    assert.ok(!(await p9.isVisible("#b-refresh")), "nothing to refresh when signed out");
    assert.ok(await p9.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.getElementById("b-main").scrollWidth <= innerWidth), "no sideways scroll on a phone");
    await shot(p9, "1-landing");
    const tap = await p9.locator("#mm-signin").boundingBox();
    assert.ok(tap.height >= 44 && tap.width >= 300, "a big tap target on a phone");
    assert.ok((await p9.locator("#mm-nav-signin").boundingBox()).height >= 44, "the navbar's Sign in is a 44px target on a phone");
    // Sign in opens the sign-in form: GitHub, or a pasted token
    await p9.click("#mm-signin");
    await p9.waitForSelector("#d-signin");
    assert.equal(await p9.locator(".d-pat summary").textContent(), "Use a token instead");
    assert.equal(apiCalls().length, a0, "the signed-out landing makes no GitHub API calls");
    // sign in from the landing: back on the dashboard, with the list
    await p9.click("#d-signin");
    await p9.waitForURL((u) => u.href.startsWith(srv.broker + "/?scenes="), { timeout: 20000 });
    const a1 = apiCalls().length;
    await p9.waitForSelector("#d-groups .d-item");
    const listCalls = apiCalls().slice(a1);
    console.log(`9 dashboard: signed-out landing 0 API calls · signed-in list ${listCalls.length} (${listCalls.map((c) => c.path.replace(/\?.*/, "")).join(", ")})`);
    assert.deepEqual(listCalls.map((c) => c.path.replace(/\?.*/, "")), ["/user", "/user/installations", "/user/installations/7/repositories"], "3 calls, and no repo's tree until it's picked");
    assert.match(await p9.textContent("#b-account"), /@reviewer/); assert.equal(await p9.locator("#b-account img.b-avatar").count(), 1);
    await p9.click("#b-account");
    assert.equal(await p9.textContent("#b-who"), "Signed in as @reviewer with GitHub.");
    assert.ok(await p9.isVisible("#b-signout")); assert.ok(!(await p9.isVisible("#b-github")), "signed in: the menu says who, not another Sign in");
    await p9.click("#b-cancel");
    assert.equal(await p9.textContent(".d-group h3"), "example");
    assert.equal(await p9.locator("#d-groups .d-item").count(), 9);
    assert.match(await p9.getAttribute("a.d-add", "href"), /^https:\/\/github\.com\/apps\/scrubline-test\/installations\/new$/);
    await shot(p9, "2-repositories");
    await p9.fill("#d-search", "fil");
    assert.deepEqual(await p9.locator("#d-groups li:not([hidden]) .d-item b").allTextContents(), ["film"]);
    await p9.fill("#d-search", "");
    // cached: going back home costs no API calls; Refresh drops the cache
    const a2 = apiCalls().length;
    await p9.evaluate(() => { location.hash = "#repo=example/empty"; });
    await p9.waitForSelector(".d-empty");
    assert.match(await p9.textContent(".d-empty"), /No Hyperframes project on main/);
    assert.equal(await p9.getAttribute(".d-empty a", "href"), "https://github.com/incognitoluke/Scrubline#what-a-project-needs");
    assert.equal(await p9.locator("#d-template-hook").count(), 1);
    await p9.goBack(); await p9.waitForSelector("#d-groups .d-item");
    assert.ok(!apiCalls().slice(a2).some((c) => c.path.startsWith("/user/installations")), "the repo list comes from the cache");
    await p9.click("#b-refresh"); await until("refresh reloads the list", () => apiCalls().slice(a2).some((c) => c.path.startsWith("/user/installations")));
    await p9.waitForSelector("#d-groups .d-item");
    // the film repo: its project, with size and length; its tree is only loaded now
    const a3 = apiCalls().length;
    await p9.click('#d-groups a.d-item[href="#repo=example%2Ffilm"]');
    await p9.waitForFunction(() => document.querySelector(".d-sec h2")?.textContent === "example/film" && document.querySelector(".d-list .d-item"));
    const repoCalls = apiCalls().slice(a3);
    assert.deepEqual(await p9.locator(".d-list .d-item b").allTextContents(), ["video/"]);
    assert.match(await p9.textContent(".d-list .d-item span"), /1920×1080 · 10\.2 s/);
    await shot(p9, "3-projects");
    // its branches: session branches with times, escaped names, the review branch as the default, a warning on main
    const a4 = apiCalls().length;
    await p9.click(".d-list a.d-item");
    await p9.waitForSelector("#d-open");
    const branchCalls = apiCalls().slice(a4);
    console.log(`  repo view ${repoCalls.length} API calls (${repoCalls.map((c) => c.path.replace(/\?.*/, "").replace("/repos/example/film", "")).join(", ") || "-"}) · branch view ${branchCalls.length}`);
    const labels = await p9.locator(".d-choice b").allTextContents();
    assert.equal(labels[0], "Start a review branch: scrubline/video");
    assert.ok(labels.includes("scrubline/review-film") && labels.includes("claude/<b>x</b>") && labels.at(-1) === "main", "session branches and main: " + labels.join(" | "));
    assert.ok(!(await p9.innerHTML("#d-open")).includes("<b>x</b>"), "a branch name is text, not markup");
    assert.equal(await p9.locator('input[name="d-branch"]:checked').getAttribute("value"), "__review__");
    assert.match(await p9.textContent(".d-choice:has(input[value='scrubline/review-film']) span span"), /last commit/);
    assert.ok(!(await p9.isVisible("#d-warn")));
    await p9.click(".d-choice:has(input[value='main'])");
    assert.ok(await p9.isVisible("#d-warn")); assert.match(await p9.textContent("#d-warn"), /committed straight to main/);
    await shot(p9, "4-branch-main-warning");
    await p9.click(".d-choice:has(input[value='__review__'])");
    assert.ok(!(await p9.isVisible("#d-warn")));
    // open: creates scrubline/video from main and opens the studio on it
    await p9.click("#d-open-go");
    await p9.waitForURL((u) => u.searchParams.get("branch") === "scrubline/video", { timeout: 20000 });
    assert.equal(run(bare, "rev-parse", "refs/heads/scrubline/video"), mainSha, "the review branch starts at main");
    assert.ok(gh.requests.some((r) => r.method === "POST" && r.path.endsWith("/git/refs") && r.status === 201));
    assert.equal(new URL(p9.url()).searchParams.get("project"), "video");
    await loaded(p9);
    assert.ok(await p9.isVisible("#b-back")); assert.equal(await p9.textContent("#b-back"), "← Projects");
    // back to the dashboard: the session is first in Recent sessions, one tap reopens it
    await p9.click("#b-back"); await p9.waitForSelector(".d-sec h2");
    assert.equal(await p9.textContent(".d-sec h2"), "Recent sessions");
    await shot(p9, "5-recent");
    assert.match(await p9.textContent(".d-sec .d-item"), /example\/film.*scrubline\/video · video\//);
    await p9.click(".d-sec a.d-item");
    await p9.waitForURL((u) => u.searchParams.get("branch") === "scrubline/video"); await loaded(p9);
    await c9.close();
    console.log("  landing ✓ · sign-in back to the dashboard ✓ · list, search, cache, Refresh ✓ · empty repo ✓ · project 1920×1080 · 10.2 s ✓ · branches escaped ✓ · main warning ✓ · review branch created and opened ✓ · ← Projects ✓ · recent ✓");

    // a pasted token: /user/repos, "owner/name", and the review branch is reused
    const c9b = await browser.newContext(); const q = await studio(c9b, DASH);
    if (process.env.SCRUBLINE_SHOTS) {                                     // the landing, full page, at desktop width
      await q.setViewportSize({ width: 1440, height: 900 }); await q.waitForSelector(".mm-landing");
      const h = await q.evaluate(() => document.getElementById("b-main").scrollHeight);
      await q.setViewportSize({ width: 1440, height: h }); await q.waitForTimeout(500); await shot(q, "1-landing-1440");
      await q.setViewportSize({ width: 1280, height: 720 });
    }
    await q.click("#mm-nav-signin"); await q.click(".d-pat summary"); await q.fill("#d-pat-input", "github_pat_dashboard"); await q.click("#d-pat-save");
    await q.waitForSelector("#d-groups .d-item");
    assert.ok(!gh.requests.slice(-6).some((r) => r.path.startsWith("/user/installations")), "a token lists /user/repos, not installations");
    assert.ok(gh.requests.some((r) => r.path.startsWith("/user/repos")));
    await q.fill("#d-other-input", "example/film"); await q.click("#d-other button");
    await q.waitForFunction(() => document.querySelector(".d-sec h2")?.textContent === "example/film" && document.querySelector(".d-list a.d-item"));
    await q.click(".d-list a.d-item"); await q.waitForSelector("#d-open");
    assert.match(await q.textContent(".d-choice"), /already exists/);
    const posts = gh.requests.filter((r) => r.method === "POST").length;
    await q.click("#d-open-go");
    await q.waitForURL((u) => u.searchParams.get("branch") === "scrubline/video", { timeout: 20000 }); await loaded(q);
    assert.equal(gh.requests.filter((r) => r.method === "POST").length, posts, "an existing review branch is reused, not created again");
    await c9b.close();
    console.log("  pasted token: /user/repos ✓ · owner/name ✓ · review branch reused ✓");
  }

  // ------------------------------------------------------------------ 10. back from installing the GitHub App
  {
    gh.setPrivate(true); gh.setInstalled(false);                         // a private repo the App isn't installed on yet
    const c9 = await browser.newContext(); const p9 = await studio(c9, STUDIO);
    await until("the menu opens on its own (can't see the private repo)", () => p9.isVisible("#b-menu"));
    await p9.click("#b-github");
    await p9.waitForURL((u) => u.href.startsWith(srv.broker + "/?repo="), { timeout: 20000 });
    await until("install banner", () => p9.isVisible("#b-install"));
    assert.match(await p9.getAttribute("#b-install a", "href"), /^https:\/\/github\.com\/apps\/scrubline-test\/installations\/new$/);
    const saved = await p9.evaluate(() => localStorage.getItem("scrubline.installReturn"));
    assert.equal(saved, p9.url(), "the page that showed the install link is saved to come back to");
    const same = (u) => { const a = new URL(u), b = new URL(saved); return a.origin === b.origin && ["repo", "branch", "project"].every((k) => a.searchParams.get(k) === b.searchParams.get(k)); };
    // with "Request user authorization (OAuth) during installation" on, GitHub adds a code; as a Setup URL, it doesn't
    const installCallback = (code, action = "install") => `${srv.broker}/auth/callback.html?${code ? "code=" + code + "&" : ""}installation_id=187250183&setup_action=${action}`;
    const usedCode = (code) => gh.oauth.attempts.some((a) => a.code === code);

    // installed: GitHub sends the user to the callback with a code, an installation id, and no state
    gh.setInstalled(true);
    await p9.goto(installCallback("install_code_1"));
    await p9.waitForURL((u) => same(u.href) && !u.searchParams.has("installed"), { timeout: 20000 });
    await loaded(p9);
    assert.ok(!usedCode("install_code_1"), "the install code (no state) is never exchanged");
    assert.ok(!(await p9.isVisible("#b-install")), "the install banner clears once the App can see the repo");
    assert.match(await p9.textContent("#b-installed"), /Scrubline app installed/);
    assert.equal(await p9.evaluate(() => localStorage.getItem("scrubline.installReturn")), null);
    console.log("10 install return: back on the studio, banner cleared, install code not exchanged ✓");

    // the same while signed out: a normal sign-in (state + PKCE) starts from there
    const ex = gh.oauth.exchanges.length;
    await p9.evaluate((u) => { localStorage.removeItem("scrubline.auth"); localStorage.setItem("scrubline.installReturn", u); }, saved);
    await p9.goto(installCallback("install_code_2", "update"));
    await until("signed in again on the studio", async () => same(p9.url()) && !new URL(p9.url()).searchParams.has("signin") && /@reviewer/.test(await p9.textContent("#b-account").catch(() => "")), 30000);
    await loaded(p9);
    assert.equal(gh.oauth.exchanges.length, ex + 1, "one fresh sign-in");
    assert.ok(!usedCode("install_code_2"), "the install code still isn't exchanged");
    console.log("  signed out: a fresh sign-in started and came back to the studio ✓");

    // a saved return address on another origin is ignored: the broker's root instead (here as a Setup URL: no code)
    await p9.evaluate(() => localStorage.setItem("scrubline.installReturn", "https://evil.example/?repo=x/y"));
    await p9.goto(installCallback(null));
    await until("on the broker's root", () => { const u = new URL(p9.url()); return u.origin === srv.broker && u.pathname === "/" && !u.search.includes("evil"); });

    // a forged callback: a code, no state, no install parameters: refused, with a way back
    await p9.goto(`${srv.broker}/auth/callback.html?code=forged_1`);
    await p9.waitForSelector("#b-note a");
    assert.match(await p9.textContent("#b-note"), /stale or wasn't started here/);
    assert.equal(await p9.textContent("#b-note a"), "Back to Scrubline"); assert.equal(await p9.getAttribute("#b-note a", "href"), "/");
    assert.ok(!usedCode("forged_1"), "a forged code is never exchanged");
    console.log("  Setup-URL return (no code) with a foreign return address → the broker's root ✓ · forged callback refused, with Back to Scrubline ✓");
    gh.setPrivate(false); await c9.close();
  }

  // ------------------------------------------------------------------ 11. studio edits, held and committed in batches
  {
    const B = "scrubline/batch", OV = "video/overrides.json";
    run(bare, "branch", B, "main");
    const link = (extra) => `${srv.broker}/?repo=example%2Ffilm&branch=${encodeURIComponent(B)}&project=video` + TEST("").replace("&poll=1", "&poll=1" + extra);
    const tipOf = () => run(bare, "rev-parse", `refs/heads/${B}`);
    const since = (sha) => +run(bare, "rev-list", "--count", `${sha}..refs/heads/${B}`);
    const fileAtTip = () => JSON.parse(run(bare, "show", `refs/heads/${B}:${OV}`));
    const subject = (rev = "") => run(bare, "log", "-1", "--format=%s", `refs/heads/${B}${rev}`);
    const c11 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await c11.addInitScript((b) => { if (location.origin === b) try { localStorage.setItem("scrubline.auth", JSON.stringify({ kind: "pat", access: "github_pat_batch" })); } catch {} }, srv.broker);
    let pg = await studio(c11, link("&idle=2&maxwait=600")), sf = await loaded(pg);
    const status = () => pg.textContent("#b-savestate");
    // an edit, as app.js makes one: the whole overrides object, PUT through the broker
    const edit = (changes) => sf.evaluate(async (ch) => {
      const o = await window.SCRUBLINE_API("overrides");
      for (const [b, k, v] of ch) { o[b] ||= {}; if (v === null) delete o[b][k]; else o[b][k] = v; }
      return window.SCRUBLINE_API("overrides", { method: "PUT", body: JSON.stringify(o) });
    }, changes);
    // a commit made elsewhere (Claude, or another reviewer) to overrides.json on the branch
    async function remote(mutate) {
      const url = `${gh.url}/repos/example/film/contents/${OV}`, h = { Authorization: "Bearer test-token", "Content-Type": "application/json" };
      const g = await (await fetch(`${url}?ref=${encodeURIComponent(B)}`, { headers: h })).json();
      const v = JSON.parse(Buffer.from(g.content, "base64")); mutate(v);
      const r = await fetch(url, { method: "PUT", headers: h, body: JSON.stringify({ message: "Claude: tweak overrides", branch: B, sha: g.sha, content: Buffer.from(JSON.stringify(v, null, 2) + "\n").toString("base64") }) });
      assert.ok(r.ok, "remote commit");
    }
    assert.equal(await status(), "Saved");

    // several edits → nothing committed while editing → one commit after the idle timer (2 s here; 3 min live)
    let t0 = tipOf();
    for (const ch of [["text", "title-w1", "NORTHSTAR!"], ["styles", "title-w1", { color: "#ff0000" }], ["timing", "features:feat-card-board", 0.25], ["tokens", "--brand-accent", "#ffb547"]]) { await edit([ch]); await sleep(300); }
    assert.match(await status(), /^4 unsaved changes · saving in 0:0\d · Claude can't see these yet$/);
    assert.equal(since(t0), 0, "nothing committed while editing");
    await until("one commit after the idle timer", () => since(t0) === 1, 10000);
    await sleep(1500); assert.equal(since(t0), 1, "one commit for the batch");
    assert.equal(subject(), "Scrubline studio: 4 edits (text title-w1; color title-w1; token --brand-accent; timing features:feat-card-board)");
    assert.match(run(bare, "log", "-1", "--format=%b", `refs/heads/${B}`), /- text title-w1: "NORTHSTAR\." → "NORTHSTAR!"|- text title-w1: \(none\) → "NORTHSTAR!"/);
    assert.equal(fileAtTip().text["title-w1"], "NORTHSTAR!");
    await until("Saved", async () => (await status()) === "Saved");
    console.log("11 batching: 4 edits → 1 commit after the idle timer ✓ ·", JSON.stringify(subject()));

    // from here on, a long idle timer: only Save now, a comment or the cap commit
    await pg.goto(link("&idle=600&maxwait=600")); sf = await loaded(pg);
    t0 = tipOf();
    await edit([["text", "title-eb", "Say hello to"]]);
    assert.match(await status(), /^1 unsaved change · saving in (10:00|9:5\d)/);
    await pg.click("#b-savenow");
    await until("Save now commits", () => since(t0) === 1);
    assert.match(subject(), /^Scrubline studio: 1 edit \(text title-eb\)$/);
    // a comment saves the pending edits first: edits commit, then the comment
    t0 = tipOf();
    await edit([["styles", "title-eb", { color: "#00aaff" }]]);
    await sf.evaluate(() => window.SCRUBLINE_API("comments", { method: "POST", body: JSON.stringify({ t: 1, format: "landscape", scene: "title", x: 5, y: 5, target: null, text: "Reviewer: see my colour change." }) }));
    assert.equal(since(t0), 2);
    assert.match(subject("~1"), /^Scrubline studio: 1 edit \(color title-eb\)$/); assert.match(subject(), /^Scrubline: comment at 1\.00s$/);
    console.log("  Save now ✓ · a comment commits the pending edits first ✓");

    // leaving the page tries a best-effort save (keepalive): normally it lands
    t0 = tipOf();
    await edit([["tokens", "--brand-ink", "#eeeeee"]]);
    await pg.reload(); sf = await loaded(pg);
    await until("saved on the way out", () => since(t0) === 1);
    await until("nothing left unsaved", async () => (await status()) === "Saved");
    // if that save fails (offline, the branch moved…), the draft survives the reload, on the broker origin only
    await edit([["tokens", "--brand-ink", "#fafafa"]]);
    assert.ok(await pg.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith("scrubline.draft."))), "the draft is in the broker's storage");
    gh.failWrites(true); t0 = tipOf();
    await pg.reload(); await sleep(500); gh.failWrites(false); sf = await loaded(pg);
    assert.equal(since(t0), 0, "the save on the way out was blocked");
    await until("restored as unsaved", async () => /^1 unsaved change/.test(await status()));
    assert.equal(await sf.evaluate(() => window.scrubline.state.overrides.tokens["--brand-ink"]), "#fafafa", "the studio shows the restored edit");
    assert.ok(!(await sf.evaluate(() => Object.keys(localStorage).some((k) => k.includes("draft")) || JSON.stringify({ ...localStorage }).includes("#fafafa"))), "nothing of the draft on the scenes origin");
    t0 = tipOf(); await pg.click("#b-savenow"); await until("saved", () => since(t0) === 1);
    assert.equal(fileAtTip().tokens["--brand-ink"], "#fafafa");
    console.log("  leaving saves (keepalive) ✓ · when that fails, the draft survives the reload (broker origin only) ✓");

    // a remote change to another key while edits are pending: merged into the live view, then committed together
    await edit([["text", "title-sub", "Mine"]]);
    await remote((v) => { v.tokens["--brand-accent"] = "#123456"; });
    await until("remote change merged live", () => sf.evaluate(() => window.scrubline.state.overrides.tokens["--brand-accent"] === "#123456" && window.scrubline.state.overrides.text["title-sub"] === "Mine"), 15000);
    t0 = tipOf(); await pg.click("#b-savenow"); await until("saved", () => since(t0) === 1);
    assert.ok(!(await pg.isVisible("#b-conflicts")), "no conflict");
    assert.equal(fileAtTip().tokens["--brand-accent"], "#123456"); assert.equal(fileAtTip().text["title-sub"], "Mine");
    console.log("  remote change during pending edits: merged live, committed with no conflict ✓");

    // the same keys changed on both sides: shown, settled per key (keep theirs / keep mine), committed
    await edit([["text", "title-sub", "Mine again"], ["text", "title-eb", "My hello"]]);
    await remote((v) => { v.text["title-sub"] = "Theirs"; v.text["title-eb"] = "Their hello"; });
    await until("conflicts shown", () => pg.isVisible("#b-conflicts"), 15000);
    assert.equal(await pg.locator(".b-cf").count(), 2);
    assert.match(await pg.textContent("#b-conflicts"), /text title-sub.*keep mine "Mine again".*keep theirs "Theirs"/s);
    assert.match(await status(), /to decide below/);
    t0 = tipOf();
    await pg.check('.b-cf:has-text("title-sub") input[value="theirs"]');       // title-eb: the default, keep mine
    await pg.click("#b-cf-save");
    await until("settled and committed", () => since(t0) === 1);
    assert.equal(fileAtTip().text["title-sub"], "Theirs"); assert.equal(fileAtTip().text["title-eb"], "My hello");
    assert.ok(!(await pg.isVisible("#b-conflicts")));
    await until("Saved", async () => (await status()) === "Saved");
    console.log("  same-key conflict: shown, settled (theirs / mine), committed ✓");

    // edits on elements that no longer exist: flagged in the inspector, removable
    await remote((v) => { v.text["gone-element"] = "x"; v.timing["features:gone-too"] = 0.5; });
    await pg.reload(); sf = await loaded(pg);
    await until("flagged", () => sf.evaluate(() => /No longer applies · 2/.test(document.getElementById("scrubline-insp").textContent)), 15000);
    await sf.click('[data-drop-key="gone-element"]'); await sf.click('[data-drop-key="features:gone-too"]');
    await until("2 unsaved", async () => /^2 unsaved changes/.test(await status()), 5000);
    t0 = tipOf(); await pg.click("#b-savenow"); await until("saved", () => since(t0) === 1);
    assert.ok(!("gone-element" in fileAtTip().text) && !("features:gone-too" in fileAtTip().timing));
    assert.ok(!(await sf.evaluate(() => /No longer applies/.test(document.getElementById("scrubline-insp").textContent))));
    console.log("  edits on removed elements: flagged \"no longer applies\", removed ✓");

    // the cap: still editing, but a commit lands at most maxwait after the first pending edit (3 s here; 10 min live)
    await pg.goto(link("&idle=600&maxwait=3")); sf = await loaded(pg);
    t0 = tipOf(); let committedWhileEditing = false;
    for (let i = 0; i < 8; i++) { await edit([["timing", "features:feat-card-board", 0.1 * (i + 1)]]); await sleep(700); if (since(t0) > 0 && i < 7) committedWhileEditing = true; }
    assert.ok(committedWhileEditing, "the cap committed while the user kept editing");
    await until("second batch at the cap", () => since(t0) === 2, 8000);
    console.log("  10-minute cap: committed while still editing ✓");
    await c11.close();
  }

  // ------------------------------------------------------------------ 12. projects on branches other than the default
  {
    const DASH = `${srv.broker}/?` + TEST("").slice(1);
    const sha = (b) => run(labBare, "rev-parse", `refs/heads/${b}`);
    const c12 = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await c12.addInitScript((b) => { if (location.origin === b) try { localStorage.setItem("scrubline.auth", JSON.stringify({ kind: "pat", access: "github_pat_scan" })); } catch {} }, srv.broker);
    const a0 = apiCalls().length;                                         // before navigating: the broker's /user call counts too
    const p12 = await studio(c12, DASH + "#repo=example/lab");
    // main has no project: the scan starts on its own, finds video/ on claude/video-abc, and stops at the budget (10)
    await p12.waitForSelector(".d-proj");
    await until("first pass done", () => p12.evaluate(() => /Check \d+ more branch/.test(document.getElementById("d-scan-actions").textContent)), 20000);
    const calls = apiCalls().slice(a0), trees = calls.filter((c) => c.path.includes("/git/trees/"));
    console.log(`12 other branches: ${calls.length} API calls (${calls.map((c) => c.path.replace(/\?.*/, "").replace("/repos/example/lab", "").replace(/[0-9a-f]{40}/, "<sha>")).join(", ")})`);
    assert.equal(trees.length, 11, "main's tree + 10 branch scans (the budget)");
    assert.equal(new Set(trees.map((c) => c.path)).size, trees.length, "no commit is scanned twice");
    assert.ok(!trees.some((c) => c.path.includes(sha("main")) && c !== trees[0]), "branches at main's commit aren't scanned again");
    assert.equal(calls.length, 16, "/user + repo + head + main's tree + branches + activity + 10 trees");
    assert.equal(await p12.textContent(".d-proj .d-item b"), "video/");
    assert.equal(await p12.textContent(".d-proj .d-where"), "on 2 branches");                   // claude/video-abc and claude/<i>y</i>, same commit
    const chips = await p12.locator(".d-proj .d-chip b").allTextContents();
    assert.deepEqual(chips.sort(), ["claude/<i>y</i>", "claude/video-abc"].sort());
    assert.ok(!(await p12.innerHTML(".d-chips")).includes("<i>y</i>"), "branch names are text, not markup");
    assert.match(await p12.textContent("#d-scan-actions"), /^Check 5 more branches$/);
    const box = await p12.locator(".d-chip").first().boundingBox(); assert.ok(box.height >= 44, "chips are big enough to tap");
    // "Look on a branch…": a branch beyond the budget
    await p12.fill("#d-onbranch-input", "zz/late"); await p12.click("#d-onbranch button");
    await until("found on zz/late", () => p12.evaluate(() => [...document.querySelectorAll(".d-proj .d-item b")].map((b) => b.textContent).join() === "late-video/,video/"));
    assert.equal(await p12.textContent(".d-proj:has-text('late-video') .d-where"), "only on zz/late");
    assert.match(await p12.textContent("#d-scan-actions"), /^Check 4 more branches$/);
    // Check more: the rest, then nothing left to check
    await p12.click("#d-scan-actions button");
    await until("all checked", () => p12.evaluate(() => !document.getElementById("d-scan-actions").textContent && /Checked 19 branches/.test(document.getElementById("d-scan-status").textContent)), 20000);
    console.log("  auto scan found video/ only on claude/video-abc (+1 alias) ✓ · budget 10, Check 5 more ✓ · Look on a branch zz/late ✓ · the rest checked ✓");
    // open it: the review branch starts from the commit the project is on, and the studio has the project
    await p12.click('.d-proj:has-text("video/") a.d-chip:has-text("claude/video-abc")');
    await p12.waitForSelector("#d-open");
    assert.match(await p12.textContent(".d-choice"), /Start a review branch: scrubline\/video\s*New, from claude\/video-abc\./);
    assert.ok(!(await p12.locator('input[value="main"]').count()), "main doesn't have the project, so it isn't offered");
    await p12.click('.d-choice:has(input[value="claude/video-abc"])');
    assert.match(await p12.textContent("#d-warn"), /committed straight to claude\/video-abc/);
    await p12.click('.d-choice:has(input[value="__review__"])'); assert.ok(!(await p12.isVisible("#d-warn")));
    await p12.click("#d-open-go");
    await p12.waitForURL((u) => u.searchParams.get("branch") === "scrubline/video" && u.searchParams.get("repo") === "example/lab", { timeout: 20000 });
    assert.equal(sha("scrubline/video"), sha("claude/video-abc"), "the review branch starts where the project is, not at main");
    await loaded(p12, { gitTab: false });
    console.log("  review branch from claude/video-abc's commit, studio opened with the project ✓ · warning for writing straight to the source ✓");
    await c12.close();

    // signed out: a public repo still opens, with a budget of 3
    const c12b = await browser.newContext(); const b0 = apiCalls().length; const q = await studio(c12b, DASH + "#repo=example/lab");
    await until("signed-out pass done", () => q.evaluate(() => /Check \d+ more branch/.test(document.getElementById("d-scan-actions")?.textContent || "")), 20000);
    const anon = apiCalls().slice(b0);
    assert.equal(anon.filter((c) => c.path.includes("/git/trees/")).length, 4, "main's tree + 3 branch scans");
    assert.ok(anon.every((c) => !c.auth));
    assert.equal(anon.length, 8, "repo + head + main's tree + branches + activity + 3 trees");
    assert.equal(await q.textContent(".d-proj .d-item b"), "video/", "session branches come first, newest first");
    console.log(`  signed out: ${anon.length} API calls, 3 branch scans, video/ found ✓`);
    await c12b.close();
  }

  // ------------------------------------------------------------------ 13. the format switch in the hosted studio
  {
    const c13 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p13 = await studio(c13, STUDIO); let sf = await loaded(p13);
    const state = () => sf.evaluate(() => { const S = window.scrubline.state; return { url: location.href, fmt: S.fmt.id, w: S.fmt.width, h: S.fmt.height, t: S.cur, layers: S.layers.length,
      shown: document.querySelectorAll("#scrubline-com .scrubline-comment").length, others: /more on other formats/.test(document.getElementById("scrubline-com").textContent) }; });
    const links = await sf.$$eval("#scrubline-formats a", (as) => as.map((a) => ({ id: a.dataset.format, href: a.href, current: a.getAttribute("aria-current") === "true" })));
    assert.deepEqual(links.map((l) => l.id), ["landscape", "vertical"]);
    const v = new URL(links[1].href);
    assert.equal(v.origin + v.pathname, srv.scenes + "/scenes/", "the link goes to the studio page, not the project folder <base> points at");
    assert.equal(v.searchParams.get("format"), "vertical"); assert.equal(v.searchParams.get("broker"), srv.broker, "the frame's other parameters are kept");
    const before = await state();
    assert.equal(before.fmt, "landscape"); assert.ok(before.shown > 0 && !before.others);
    await sf.evaluate(() => window.scrubline.seek(3.25));
    await sf.click('#scrubline-formats a[data-format="vertical"]');
    await until("vertical loaded", async () => { sf = scenesFrame(p13); const s = await state().catch(() => null); return s && s.fmt === "vertical" && s.layers > 0; }, 30000);
    let s = await state();
    assert.equal(new URL(s.url).pathname, "/scenes/", "the frame stays on the studio page");
    assert.deepEqual([s.w, s.h], [1080, 1920]); assert.ok(Math.abs(s.t - 3.25) < 0.01, "playhead kept: " + s.t);
    assert.equal(s.shown, 0, "the 16:9 comments aren't shown on 9:16"); assert.ok(s.others, "…and the panel says there are more on other formats");
    await sf.click('#scrubline-formats a[data-format="landscape"]');
    await until("landscape again", async () => { sf = scenesFrame(p13); const x = await state().catch(() => null); return x && x.fmt === "landscape" && x.layers > 0; }, 30000);
    s = await state(); assert.ok(Math.abs(s.t - 3.25) < 0.01); assert.ok(s.shown > 0);
    console.log("13 format switch: 16:9 → 9:16 → 16:9 on the studio page ✓ · 1080×1920 ✓ · playhead kept ✓ · comments by format ✓");
    // a deep link with ?format=vertical (the broker passes it to the studio frame)
    await p13.goto(STUDIO + "&format=vertical"); sf = await loaded(p13);
    s = await state(); assert.equal(s.fmt, "vertical"); assert.equal(new URL(s.url).searchParams.get("format"), "vertical");
    // a stray navigation to a project folder: a page that says so, with a way back; not a bare 404
    await sf.evaluate(() => { location.href = document.baseURI; });
    await until("lost page", async () => /is a folder of the project/.test(await scenesFrame(p13)?.textContent("body").catch(() => "") || ""), 15000);
    const lost = scenesFrame(p13);
    assert.ok(!/isn't in commit/.test(await lost.textContent("body")));
    assert.equal(await lost.textContent("a"), "Back to the studio");
    await lost.click("a"); sf = await loaded(p13);
    console.log("  deep link ?format=vertical ✓ · project folder URL → a page with Back to the studio ✓ (and back) ✓");
    await c13.close();
  }

  assert.deepEqual(errors, [], "no page errors");
  const bad = await client.callTool({ name: "scrubline_open", arguments: { repo: (() => { const d = path.join(tmp, "lonely"); fs.cpSync(path.join(ROOT, "examples", "northstar-launch"), d, { recursive: true }); run(d, "init", "-q"); return d; })(), mode: "github" } });
  assert.ok(bad.isError && /GitHub/.test(bad.content[0].text));
  console.log("OK");
} finally {
  await browser?.close();
  await client.close();
  await gh.close(); await srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(0);
