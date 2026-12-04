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
//   9. the dashboard (no session link): the sign-in page (no API calls; the token tucked away); GitHub sign-in back to
//      Home; Home's list (installations, then the 4 newest repositories looked inside: the video's title, length and
//      formats), "Add repositories", search and "nothing matches", a repo with no video, a repo's video and where it is,
//      the review-round choice (branches in plain words, escaped), the main version asking first, a new review round
//      created and opened, "← Projects", "Continue where you left off", a link that doesn't open; GitHub unreachable and
//      Try again; nothing to review yet; then a pasted token: /user/repos, "owner/name", continuing the review round
//  11. studio edits are held and committed in batches: several edits → one commit after the idle timer; Save now; a
//      comment saves pending edits first; a draft survives a reload (on the broker origin only); a remote change merges
//      in live; a same-key conflict is shown, settled and committed; canvas layout edits (held, merged per format and
//      key, conflicts, removed elements); the 10-minute cap; edits on removed elements
//  12. projects on other branches: the automatic scan when the default branch has none (deduped commits scanned once,
//      the budget, "Look in N more places", Stop), a specific branch, a review round made from the branch the project is
//      on and the studio opening on it, the question before writing straight to that branch, and the signed-out budget
//  13. the format switch (16:9 ↔ 9:16): the frame stays on the studio page, the format loads, the playhead is kept,
//      comments are filtered by format; a deep link with ?format=vertical; a project folder URL gets a page, not a bare 404
//  10. back from installing the GitHub App: GitHub's callback with a code, an installation id and no state lands back on
//      the studio without exchanging that code, and the install banner clears; signed out, a fresh sign-in starts; a
//      return address on another origin goes to the broker's root; installed from Home, Home says how many repositories it
//      can now see; a forged callback (code, no state) is refused, with Sign in again and Go to Home
//  15. the studio's panels: a side panel collapses to a rail and comes back, the timeline to its transport (by its key);
//      dragging an edge resizes (the picture refits, the timeline re-renders); a drag past the minimum snaps it shut;
//      the keyboard steps a focused edge; the sizes are remembered across a reload; a double-click resets
//  19. permissions: the Permissions panel (every permission approved; Actions waiting for an organisation's owner, with
//      the link to send them), Home's card, the studio's Export off before acting with a link to the panel, a focus
//      re-check after the update is approved, a pasted token explained, no installation, and the welcome step
//  16. review rounds: the open round is preselected (last change, open notes, who); a new round is named for its purpose,
//      after a one-line "there's already an open round"; two reviewers land on the same round; "Clean up merged rounds"
//      deletes only fully merged scrubline/* branches (never claude/* or main; one that gets a commit meanwhile is kept);
//      older rounds tucked away on the repository page; no "Approve and close" (nothing in the studio merges into main);
//      "Restore this version": an older round made the latest again as one new commit on the round's branch
//
//   npm run test:github  [-- screenshot.png]      (SCRUBLINE_SHOTS=<dir> also saves the dashboard's and sign-in views)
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
import { copySample } from "./sample.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-gh-"));
const run = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();
const BRANCH = "scrubline/review-film";                                  // Scrubline's own branch for this session
const MP3 = "video/assets/audio/northstar-beat.mp3";

// "GitHub": a bare repo with the film on main
const seed = path.join(tmp, "seed"), bare = path.join(tmp, "origin.git");
copySample(path.join(seed, "video"), { recursive: true });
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
  copySample(path.join(labSeed, "late-video"), { recursive: true });
  run(labSeed, "add", "-A"); commit("An old experiment", 2);
  run(labSeed, "switch", "-q", "main");
  for (let i = 1; i <= 12; i++) { run(labSeed, "switch", "-q", "-c", `topic/t${String(i).padStart(2, "0")}`, "main"); commit(`topic ${i}`, 3 + i, "--allow-empty"); }
  run(labSeed, "switch", "-q", "-c", "claude/video-abc", "main");
  copySample(path.join(labSeed, "video"), { recursive: true });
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
const REPOS = { film: bare, empty: emptyBare, lab: labBare, ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((i) => ["demo-" + i, emptyBare])) };   // section 16 adds "rounds" later
const gh = await fakeGitHub({ owner: "example", repos: REPOS });
const site = path.join(tmp, "site");
execFileSync(process.execPath, [path.join(ROOT, "tools", "stage_hosted.mjs"), site], { env: { ...process.env, GITHUB_APP_CLIENT_ID: CLIENT.id, GITHUB_APP_SLUG: CLIENT.slug } });
const srv = await hostedServer({ site, github: { api: gh.url, raw: gh.raw }, env: {
  GITHUB_APP_CLIENT_ID: CLIENT.id, GITHUB_APP_CLIENT_SECRET: CLIENT.secret, SCRUBLINE_OAUTH_TOKEN_URL: gh.url + "/login/oauth/access_token" } });
process.env.SCRUBLINE_BROKER_ORIGINS = srv.broker;                     // the token function only answers the broker origin
const TEST = (u) => `${u}&scenes=${encodeURIComponent(srv.scenes)}&api=${encodeURIComponent(gh.url)}&raw=${encodeURIComponent(gh.raw)}&oauth=${encodeURIComponent(gh.url)}&poll=1`;

const client = new Client({ name: "scrubline-gh-test", version: "0.0.1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, "src", "mcp.mjs")],
  env: { ...process.env, CLAUDE_CODE_REMOTE: "true", SCRUBLINE_STUDIO_URL: srv.broker + "/", SCRUBLINE_PORT: "4393", SCRUBLINE_HOME: tmp, SCRUBLINE_AUTO_THUMB: "0" }, stderr: "inherit" }));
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
  if (gitTab) await until("branch details", () => scenesFrame(page).evaluate(() => !document.getElementById("scrubline-details-btn").hidden).catch(() => false), 15000);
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
    assert.match(hdr(B), new RegExp(`frame-ancestors 'self' ${p.broker}(;|$)`));      // 'self': the before / after frame inside the studio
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
  assert.match((await head(srv.scenes + "/scenes/")).csp, new RegExp(`frame-ancestors 'self' ${srv.broker}`));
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
    // a seek in the public repo's media: just those bytes, from raw (the audio lane's waveform has the whole file cached by now: drop it first)
    await sf.evaluate(() => caches.delete("scrubline-blobs-v2"));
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
  await page.click("#b-account");                                         // signed out in a studio: the designed sign-in page (1.2), then back here
  await page.waitForURL((u) => u.origin === srv.broker && u.pathname === "/" && !u.searchParams.has("repo") && u.hash === "#signin", { timeout: 20000 });
  await page.waitForSelector(".mm-auth__art");
  assert.ok(await page.$eval(".mm-auth__art", (i) => i.complete && i.naturalWidth > 0), "the sign-in page's art loads under the CSP");
  await page.click("#d-signin");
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
  // inserts (07 §2): a file outside the project, markup, or an unknown field never reaches the branch; a typed request needs a known type
  for (const [i, ins] of [{ kind: "image", src: "../../secret.png" }, { kind: "image", src: "https://evil.example/x.png" }, { kind: "text", text: "x", html: "<script>" }, { kind: "text", style: { color: "red; background: url(x)" } }].entries())
    assert.match((await rpc({ id: 9010 + i, op: "overrides.put", args: { value: { inserts: { landscape: { "title:ins-1": ins } } } } })).error, /Bad insert/, JSON.stringify(ins));
  assert.match((await rpc({ id: 9015, op: "comment.add", args: { t: 1, format: "landscape", x: 0, y: 0, text: "x", request: { type: "exec" } } })).error, /Bad request/);
  { // two people's inserts merge key by key (the broker's held edits and the git driver share merge-core); the same id both ways is a conflict, never lost
    const { mergeOverrides } = await import("../src/merge-core.js"), A = { inserts: { landscape: { "title:ins-1": { kind: "text", text: "A" } } } };
    const r = mergeOverrides({}, A, { inserts: { landscape: { "title:ins-2": { kind: "image", src: "assets/icons/star.svg" } } } });
    assert.deepEqual(Object.keys(r.merged.inserts.landscape).sort(), ["title:ins-1", "title:ins-2"]); assert.equal(r.conflicts.length, 0);
    assert.equal(mergeOverrides({}, A, { inserts: { landscape: { "title:ins-1": { kind: "text", text: "B" } } } }).conflicts[0]?.bucket, "inserts");
  }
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
  const list = json(await call("scrubline_comments", { claim: true }));   // (without units: claim them all at once)
  assert.ok(list.some((c) => c.id === c1.id)); assert.match(fs.readFileSync(scene, "utf8"), /claude: wip/);
  assert.ok(Number.isInteger(c1.n) && c1.n >= 1, "a new comment gets a display number");
  assert.equal(JSON.parse(remoteFile("video/.scrubline/comments.json")).find((c) => c.id === c1.id).claim?.by, "claude", "reading the open comments claims them (\"Claude is on it\")");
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
  assert.ok(rep.pushed); assert.equal(rep.status, "fixed", "a reply marks the comment fixed, for the reviewer to resolve"); assert.equal(rep.claim, undefined);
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
    await until("rate note", async () => /Updates paused until/.test(await p7.textContent("#b-live")));
    assert.match(await p7.textContent("#b-banner"), /GitHub only lets us check for new versions 60 times an hour/);
    console.log("7 rate limit:", JSON.stringify(await p7.textContent("#b-live")));
    await c7.close(); gh.setRemaining(60);
  }

  // ------------------------------------------------------------------ 8. the pasted-token fallback
  {
    const c8 = await browser.newContext(); const p8 = await studio(c8, STUDIO); await loaded(p8);
    await p8.click("#b-account"); await p8.waitForSelector("#d-pat");
    await p8.click("#d-pat summary"); await p8.fill("#d-pat-input", "github_pat_fallback"); await p8.click("#d-pat-save");
    await until("signed in with a token, back on the studio", async () => p8.url().startsWith(srv.broker + "/?repo=") && (await p8.textContent("#b-account").catch(() => "")) === "@reviewer");
    console.log("8 pasted token: signed in as @reviewer ✓");
    await c8.close();
  }

  // ------------------------------------------------------------------ 9. the dashboard
  {
    const DASH = `${srv.broker}/?` + TEST("").slice(1);
    const shot = async (pg, n) => { if (process.env.SCRUBLINE_SHOTS) await pg.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, n + ".png"), fullPage: true }); };
    const path0 = (c) => c.path.replace(/\?.*/, "");
    run(bare, "branch", "claude/<b>x</b>", "main");                     // a valid ref name that must be shown as text
    const mainSha = run(bare, "rev-parse", "refs/heads/main");
    const c9 = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });   // a phone
    const a0 = apiCalls().length;
    const p9 = await studio(c9, DASH);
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
    // Sign in opens 1.2, the sign-in page: GitHub first, the token tucked away; not a single API call; its art from the
    // broker origin (CSP img-src 'self')
    await p9.click("#mm-signin");
    await p9.waitForSelector("#d-signin");
    assert.equal(new URL(p9.url()).hash, "#signin");
    assert.equal(await p9.textContent(".d-auth h1"), "Open the videos you already work on.");
    assert.equal((await p9.textContent("#d-signin")).trim(), "Continue with GitHub");
    assert.equal(await p9.textContent("#d-pat summary"), "Other ways to sign in");
    assert.ok(!(await p9.isVisible("#d-pat-input")), "the token field is tucked away");
    assert.ok(await p9.evaluate(() => document.querySelector(".mm-auth__art").complete && document.querySelector(".mm-auth__art").naturalWidth > 0), "the art loads");
    // the redesigned scene: the office painting with its lamp, smoke and ember drawn over it, the form as a letterhead
    assert.equal(await p9.locator(".mm-auth__fx .mm-smoke").count(), 3); assert.equal(await p9.locator(".mm-auth__fx .mm-ember__core").count(), 1);
    assert.ok(!(await p9.isVisible(".b-bar")), "the sign-in page has no bar: the brand sits on the art");
    assert.equal(apiCalls().length, a0, "the signed-out pages make no GitHub API calls");
    await shot(p9, "1-signin");
    if (process.env.SCRUBLINE_SHOTS) { const v = p9.viewportSize(); await p9.setViewportSize({ width: 1440, height: 900 }); await p9.waitForTimeout(400); await shot(p9, "1-signin-1440"); await p9.setViewportSize(v); }
    const tap2 = await p9.locator("#d-signin").boundingBox();
    assert.ok(tap2.height >= 44 && tap2.width >= 300, "a big tap target on a phone");
    // sign in: through the callback (1.4: who, which repositories), back to Home
    const a1 = apiCalls().length;
    await p9.click("#d-signin");
    await p9.waitForURL((u) => u.href.startsWith(srv.broker + "/?scenes=") && !u.hash, { timeout: 20000 });
    await p9.waitForSelector("#d-groups .sl-prow");
    await until("Home looked inside the newest repositories", () => p9.evaluate(() => !/looking in/.test(document.getElementById("d-count")?.textContent || "looking in")));
    // the callback (1.4) asks who signed in and how many repositories the App can open (per_page=1: just the count) ...
    const since = apiCalls().slice(a1), cb = since.findIndex((c) => /^\/user\/installations\/7\/repositories\?per_page=1$/.test(c.path));
    assert.deepEqual(since.slice(0, cb + 1).map((c) => c.path), ["/user", "/user/installations?per_page=100", "/user/installations/7/repositories?per_page=1"], "the callback's steps: 3 calls");
    // ... then Home: the broker's /user, the list (2 calls), and the 4 most recently pushed repositories looked inside
    const listCalls = since.slice(cb + 1);
    console.log(`9 dashboard: signed-out pages 0 API calls · callback 3 · Home ${listCalls.length} (${listCalls.map(path0).join(", ")})`);
    assert.deepEqual(listCalls.slice(0, 3).map(path0), ["/user", "/user/installations", "/user/installations/7/repositories"], "the list: 3 calls");
    assert.equal(listCalls.filter((c) => path0(c) === "/apps/scrubline-test").length, 1, "Home asks once what the App requests (the Permissions check; installations are shared with the list)");
    assert.equal(listCalls.filter((c) => path0(c) === "/user/installations").length, 1, "one installations read for the list and the Permissions check");
    assert.equal(listCalls.length, 3 + 1 + 4 * 3, "then the 4 most recently pushed repositories are looked inside (repo, head, tree each), the rest aren't");
    assert.equal(await p9.locator("#d-permcard-in").count(), 0, "every permission approved: no Permissions card on Home");
    assert.equal(listCalls.filter((c) => c.path.includes("/git/trees/")).length, 4);
    assert.match(await p9.getAttribute("#b-account", "aria-label"), /^Account: Robin Reviewer, @reviewer$/); assert.equal(await p9.locator("#b-account img.b-avatar").count(), 1);
    assert.match(await p9.textContent(".d-hello h1"), /^Good (morning|afternoon|evening), Robin\.$/);
    // first time (the App is on no repository yet): the callback goes on to 1.3, choosing repositories, not to an empty Home
    {
      const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } }); const p1 = await c1.newPage();
      gh.setNoInstallations(true);
      try {
        await p1.goto(DASH + "#signin"); await p1.waitForSelector("#d-signin"); await p1.click("#d-signin");
        await p1.waitForURL((u) => u.hash === "#install", { timeout: 20000 });
        await p1.waitForSelector(".d-auth h1");
        assert.match(await p1.textContent(".d-auth h1"), /Choose which repositories Scrubline can open/);
      } finally { gh.setNoInstallations(false); await c1.close(); }
      console.log("  first sign-in with the App on no repository → 1.3 install ✓");
    }
    await p9.click("#b-account");
    assert.equal(await p9.textContent("#b-who"), "Signed in as @reviewer with GitHub.");
    assert.ok(await p9.isVisible("#b-signout")); assert.ok(!(await p9.isVisible("#b-github")), "signed in: the menu says who, not another Sign in");
    await p9.click("#b-cancel");
    // 2.2 Home: the video, from the repository's own files (title from meta.json, length, both formats, the main version)
    assert.equal(await p9.locator("#d-groups .d-repo").count(), 1);
    assert.equal(await p9.textContent("#d-groups .sl-prow__title b"), "Northstar launch film (Scrubline sample)");
    assert.equal(await p9.textContent("#d-groups .sl-prow__title code"), "video/");
    assert.match(await p9.textContent("#d-groups .sl-prow__meta"), /^film · 0:10 · 16:9 · 9:16$/);
    // the project's thumbnail (.scrubline/thumb.jpg, frames from the first five seconds) fills the filmstrip, through a blob: URL under the CSP
    await p9.waitForSelector("#d-groups .sl-prow .d-thumb--row.is-img img", { state: "attached", timeout: 10000 });
    assert.ok(await p9.$eval("#d-groups .sl-prow .d-thumb--row.is-img img", (i) => i.complete && i.naturalWidth > 0 && i.src.startsWith("blob:")), "the thumbnail shows");
    assert.equal(await p9.locator("#d-others li").count(), 8, "the other repositories are listed to open");
    assert.equal(await p9.textContent("#d-count"), "1 video in 1 repository");
    assert.equal(await p9.getAttribute("#d-addbar", "href"), "#install");
    await shot(p9, "2-home");
    // 1.3 add repositories: plain words, then GitHub; coming back lands on Home
    await p9.click("#d-addbar"); await p9.waitForSelector("#d-install-go");
    assert.equal(await p9.textContent(".d-auth h1"), "Choose which repositories Scrubline can open.");
    assert.match(await p9.getAttribute("#d-install-go", "href"), /^https:\/\/github\.com\/apps\/scrubline-test\/installations\/new$/);
    await shot(p9, "1-install");
    if (process.env.SCRUBLINE_SHOTS) { const v = p9.viewportSize(); await p9.setViewportSize({ width: 1440, height: 900 }); await p9.waitForTimeout(400); await shot(p9, "1-install-1440"); await p9.setViewportSize(v); }
    await p9.click(".mm-auth__card >> text=Not now"); await p9.waitForSelector("#d-groups .sl-prow");
    // search: names, folders and repositories; 2.6 nothing matches
    await p9.fill("#d-search", "fil");
    assert.equal(await p9.locator("#d-groups .sl-prow:not([hidden])").count(), 1); assert.ok(!(await p9.isVisible("#d-others")));
    await p9.fill("#d-search", "dermacare");
    assert.ok(await p9.isVisible("#d-noresults-panel")); assert.match(await p9.textContent("#d-noresults-panel h2"), /Nothing matches “dermacare”\./);
    await shot(p9, "2-noresults");
    await p9.click("#d-clear"); assert.ok(!(await p9.isVisible("#d-noresults-panel"))); assert.ok(await p9.isVisible("#d-groups .sl-prow"));
    // cached: going back home costs no API calls; Refresh drops the cache
    const a2 = apiCalls().length;
    await p9.evaluate(() => { location.hash = "#repo=example/empty"; });
    await p9.waitForSelector("#d-none");
    assert.equal(await p9.textContent("#d-none h2"), "No video here yet.");
    assert.equal(await p9.getAttribute("#d-none a[target]", "href"), "https://github.com/incognitoluke/Scrubline#what-a-project-needs");
    assert.ok(await p9.isVisible("#d-none #d-onbranch-input"), "3.5: the branch field is out in the open");
    assert.equal(await p9.locator("#d-template-hook").count(), 1);
    await shot(p9, "3-none");
    await p9.goBack(); await p9.waitForSelector("#d-groups .sl-prow");
    assert.ok(!apiCalls().slice(a2).some((c) => c.path.startsWith("/user/installations")), "the repo list comes from the cache");
    await p9.click("#b-refresh"); await until("refresh reloads the list", () => apiCalls().slice(a2).some((c) => c.path.startsWith("/user/installations")));
    await p9.waitForSelector("#d-groups .sl-prow");
    // 3.1 the film repo: its video, the facts from its tree, where it is
    await p9.click('#d-groups .d-repo__head a[href="#repo=example%2Ffilm"]');
    await p9.waitForSelector(".d-vid");
    assert.equal(await p9.textContent(".d-vid code"), "video/");
    assert.match(await p9.textContent(".d-vid .d-facts"), /^0:10 · 16:9 and 9:16 · 3 scenes · \d+ files$/);
    assert.equal(await p9.textContent(".d-vid .d-where b"), "Only in the main version.");
    assert.equal(await p9.textContent("#d-repo-sub"), "1 video, found in 1 place");
    await shot(p9, "3-project");
    // 3.2 where the notes go: the open review round (Claude's session, scrubline/review-film, has notes on video/) is
    // preselected and recommended; a new round, Claude's working copies and the main version are under "More options"
    const a4 = apiCalls().length;
    await p9.click(".d-vid .d-choose");
    await p9.waitForSelector("#d-open");
    console.log(`  round view ${apiCalls().length - a4} API calls`);
    const titles = await p9.locator(".d-choice b").allTextContents(), techs = await p9.locator(".d-choice .t-mono").allTextContents();
    assert.equal(titles[0], "Continue review round"); assert.equal(techs[0], "scrubline/review-film");
    assert.equal(await p9.locator('input[name="d-branch"]:checked').getAttribute("value"), "scrubline/review-film", "the open round is preselected");
    assert.match(await p9.textContent(".d-choice:has(input[value='scrubline/review-film'])"), /Recommended/);
    assert.match(await p9.textContent(".d-choice:has(input[value='scrubline/review-film'])"), /Last change .*\d+ open notes? from /);
    assert.ok(!(await p9.isVisible(".d-choice:has(input[value='__review__'])")), "a new round is under More options");
    await p9.click("#d-more summary");
    assert.equal(await p9.textContent(".d-choice:has(input[value='__review__']) .t-mono"), "new branch scrubline/video from main");
    assert.ok(!(await p9.textContent(".d-choice:has(input[value='__review__'])")).includes("Recommended"));
    assert.equal(titles.at(-1), "Main version"); assert.equal(techs.at(-1), "main");
    assert.ok(techs.includes("claude/<b>x</b>"), "session branches: " + techs.join(" | "));
    assert.equal(titles[techs.indexOf("claude/<b>x</b>")], "Claude’s working copy");
    assert.ok(!(await p9.innerHTML("#d-open")).includes("<b>x</b>"), "a branch name is text, not markup");
    await shot(p9, "3-round");
    // 3.3 the main version asks first; "Continue the review round instead" goes back to the open round
    await p9.click(".d-choice:has(input[value='main'])"); await p9.click("#d-open-go");
    await p9.waitForSelector(".sl-dialog[role=alertdialog]");
    assert.equal(await p9.textContent("#d-mw-h"), "Edit the main version directly?");
    assert.match(await p9.textContent(".sl-dialog"), /committed to main in example\/film/);
    await shot(p9, "3-mainwarn");
    await p9.click("#d-mw-review");
    assert.ok(!(await p9.isVisible(".sl-dialog"))); assert.equal(await p9.locator('input[name="d-branch"]:checked').getAttribute("value"), "scrubline/review-film");
    // a new round anyway: it says there's an open one first; then it creates scrubline/video from main and opens the studio on it
    await p9.click(".d-choice:has(input[value='__review__'])"); await p9.click("#d-open-go");
    await p9.waitForSelector("#d-another-p");
    assert.match(await p9.textContent("#d-another-p"), /^There’s already an open round from .+ with (\d+ open notes?|no notes yet)\. Continue that one instead\?$/);
    assert.ok(!gh.requests.slice(-3).some((r) => r.method === "POST"), "nothing is created before the answer");
    await shot(p9, "3-another");
    await p9.click("#d-another-new");
    await p9.waitForURL((u) => u.searchParams.get("branch") === "scrubline/video", { timeout: 20000 });
    assert.equal(run(bare, "rev-parse", "refs/heads/scrubline/video"), mainSha, "the review round starts at main");
    assert.ok(gh.requests.some((r) => r.method === "POST" && r.path.endsWith("/git/refs") && r.status === 201));
    assert.equal(new URL(p9.url()).searchParams.get("project"), "video");
    const sf9 = await loaded(p9);
    assert.ok(await p9.isVisible("#b-back")); assert.equal(await p9.textContent("#b-back"), "Home");
    // Storyboard | Studio in the middle of the broker's bar, clear of the crumbs and buttons; it switches the studio's view
    { const bar = await p9.locator(".b-bar").boundingBox(), seg = await p9.locator("#b-mode").boundingBox(), right = await p9.locator(".b-bar__r").boundingBox();
      const left = await p9.locator(".b-bar__l").boundingBox();
      const firstBtn = await p9.evaluate(() => Math.min(...[...document.querySelectorAll(".b-bar__r > *")].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => r.left)));
      const ownRow = seg.y >= left.y + left.height - 1;                    // a phone: the toggle has its own row under the bar
      assert.ok(seg && (ownRow || (left.x + left.width <= seg.x + 1 && seg.x + seg.width <= firstBtn + 1)), "the crumbs (clipped to their side) and the buttons stay clear of the toggle: " + JSON.stringify({ left, seg, firstBtn }));
      if (ownRow) assert.ok(Math.abs(seg.x + seg.width / 2 - (bar.x + bar.width / 2)) < 4, "centred on its own row");
      if (bar.width >= 1100) assert.ok(Math.abs(seg.x + seg.width / 2 - (bar.x + bar.width / 2)) < 4, "and it's centred in a wide bar");
      await p9.click("#b-mode [data-mode='sb']");
      await until("storyboard view", () => sf9.evaluate(() => !document.getElementById("scrubline-sb").hidden && !!document.querySelector(".scrubline-sb__empty")), 10000);
      await sf9.evaluate(() => document.querySelector(".scrubline-sb__empty [data-sb-mode='studio']").click());
      await until("the bar follows the studio", () => p9.evaluate(() => document.querySelector("#b-mode [data-mode='studio']").getAttribute("aria-current") === "true"), 10000);
      await shot(p9, "3-mode"); }
    // back to Home: the session is first in "Continue where you left off", one tap reopens it
    await p9.click("#b-back"); await p9.waitForSelector("#d-recent-h");
    assert.equal(await p9.textContent("#d-recent-h"), "Continue where you left off");
    assert.match(await p9.textContent(".d-recent li"), /Northstar launch film \(Scrubline sample\)\s*Review round · film\s*Opened just now/);
    await shot(p9, "2-home-recent");
    await p9.click(".d-recent a");
    await p9.waitForURL((u) => u.searchParams.get("branch") === "scrubline/video"); await loaded(p9);
    // 9.4 a link to a video that isn't there
    await p9.goto(DASH + "#repo=example/film&project=teaser&branch=scrubline/teaser"); await p9.waitForSelector("#d-missing");
    assert.equal(await p9.textContent("#d-missing h1"), "We can’t find this video.");
    assert.match(await p9.textContent("#d-missing details"), /scrubline\/teaser[\s\S]*GitHub said\s*422 on \/commits\/scrubline\/teaser/);
    assert.equal(await p9.getAttribute("#d-missing a.sl-btn--primary", "href"), "#repo=example%2Ffilm");
    await shot(p9, "9-missing");
    await p9.goto(DASH + "#repo=example/film&project=nope"); await p9.waitForSelector("#d-missing");
    assert.match(await p9.textContent("#d-missing details"), /no Hyperframes project in nope\//, "a project that isn't on the branch");
    await c9.close();
    console.log("  sign-in page ✓ · sign-in back to Home ✓ · Home: video from meta.json, 0:10, 16:9 · 9:16 ✓ · add repositories ✓ · search, no results ✓ · cache, Refresh ✓ · no video ✓ · repo ✓ · round (escaped) ✓ · main asks first ✓ · round created and opened ✓ · ← Projects ✓ · continue ✓ · not found ✓");

    // 2.5 GitHub unreachable, then Try again; 2.4 nothing to review yet (desktop)
    const c9e = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await c9e.addInitScript((b) => { if (location.origin === b) try { localStorage.setItem("scrubline.auth", JSON.stringify({ kind: "pat", access: "github_pat_home" })); } catch {} }, srv.broker);
    gh.failReads(/^\/user\/repos$/, 503);
    const e = await studio(c9e, DASH); await e.waitForSelector("#d-error");
    assert.match(await e.textContent("#d-error"), /GitHub didn’t answer[\s\S]*GitHub returned an error \(503\)[\s\S]*Next try\s*Automatically at/);
    await shot(e, "2-error");
    gh.failReads(null);
    await e.click("#d-retry"); await e.waitForSelector("#d-groups .sl-prow");
    gh.failReads(/^\/user\/repos$/, 200);                                 // an empty list (200 with no repositories)
    await e.click("#b-refresh"); await e.waitForSelector("#d-empty");
    assert.match(await e.textContent("#d-empty h1"), /^Nothing to review yet, Robin\.$/);
    await shot(e, "2-empty");
    gh.failReads(null); await c9e.close();
    console.log("  GitHub unreachable: the error, then Try again ✓ · nothing to review yet ✓");

    // a pasted token: /user/repos, "owner/name", and continuing the review round reuses it
    const c9b = await browser.newContext(); const q = await studio(c9b, DASH);
    if (process.env.SCRUBLINE_SHOTS) {                                     // the landing, full page, at desktop width
      await q.setViewportSize({ width: 1440, height: 900 }); await q.waitForSelector(".mm-landing");
      const h = await q.evaluate(() => document.getElementById("b-main").scrollHeight);
      await q.setViewportSize({ width: 1440, height: h }); await q.waitForTimeout(500); await shot(q, "1-landing-1440");
      await q.setViewportSize({ width: 1440, height: 900 }); await q.waitForTimeout(2600);   // the load animation: the note lands, its pin, the reply
      for (const y of [0, 260, 600, 1100]) { await q.evaluate((v) => { document.getElementById("b-main").scrollTop = v; }, y); await q.waitForTimeout(350); await shot(q, "1-landing-scroll-" + y); }
      await q.evaluate(() => { document.getElementById("b-main").scrollTop = 0; });
      await q.setViewportSize({ width: 1280, height: 720 });
    }
    {
      // the landing's motion runs in this browser: the navbar darkens and shrinks with the scroll, three notes, the band's timecode moves
      const c9m = await browser.newContext({ viewport: { width: 1440, height: 900 } }); const m = await studio(c9m, DASH); await m.waitForSelector(".mm-landing");
      const nav = () => m.evaluate(() => { const n = document.querySelector(".mm-hero2__nav"), cs = getComputedStyle(n); return { h: n.getBoundingClientRect().height, top: n.getBoundingClientRect().top, ink: cs.color }; });
      const n0 = await nav(); assert.equal(Math.round(n0.h), 76, "the navbar starts at 76 px");
      const op = (sel) => m.evaluate((x) => +getComputedStyle(document.querySelector(x)).opacity, sel);
      await m.waitForTimeout(400); assert.ok((await op(".mm-memo--b")) < 0.05 && (await op(".mm-memo--c")) < 0.05, "at the top, the second and third notes haven't arrived yet");
      assert.equal(await m.locator(".mm-memo").count(), 3, "three notes in the hero"); assert.equal(await m.locator(".mm-hero2__fg").count(), 1);
      await m.evaluate(() => { document.getElementById("b-main").scrollTop = 700; }); await m.waitForTimeout(300);
      assert.ok((await op(".mm-memo--b")) > 0.95 && (await op(".mm-memo--c")) > 0.95, "scrolled: both notes have arrived");
      const n1 = await nav(); assert.ok(Math.round(n1.h) === 54 && Math.abs(n1.top) < 1 && n1.ink !== n0.ink, `scrolled: the navbar sticks, shrinks to 54 px and turns light on dark (${JSON.stringify([n0, n1])})`);
      const tc = () => m.evaluate(() => +getComputedStyle(document.querySelector(".mm-tl__tc")).getPropertyValue("--mm-cs"));   // hundredths of a second
      await m.evaluate(() => document.querySelector(".mm-tl").scrollIntoView({ block: "end" })); await m.waitForTimeout(200); const t1 = await tc();
      await m.evaluate(() => document.querySelector(".mm-tl").scrollIntoView({ block: "start" })); await m.waitForTimeout(200); const t2 = await tc();
      assert.ok(t1 >= 240 && t2 <= 532 && t2 > t1, `the band's playhead timecode follows the scroll (${t1} → ${t2})`);
      await c9m.close();
      console.log(`  landing motion: navbar 76 → 54 px and dark on scroll ✓ · 3 notes ✓ · band timecode ${(t1 / 100).toFixed(2)} → ${(t2 / 100).toFixed(2)} s ✓`);
    }
    await q.click("#mm-nav-signin"); await q.waitForSelector("#d-pat"); await q.click("#d-pat summary"); await q.fill("#d-pat-input", "github_pat_dashboard"); await q.click("#d-pat-save");
    await q.waitForSelector("#d-groups .sl-prow");
    assert.ok(!gh.requests.slice(-16).some((r) => r.path.startsWith("/user/installations")), "a token lists /user/repos, not installations");
    assert.ok(gh.requests.some((r) => r.path.startsWith("/user/repos")));
    assert.equal(await q.locator(".d-footer .d-openname").count(), 0, "the footer card has no Open by name");
    await q.evaluate(() => { location.hash = "#repo=example%2Ffilm"; });
    await q.waitForSelector(".d-vid"); await q.click(".d-vid .d-choose"); await q.waitForSelector("#d-open");
    assert.equal(await q.textContent(".d-choice b"), "Continue review round", "an open round is continued by default");
    assert.equal(await q.textContent(".d-choice:has(input[value='scrubline/video']) b"), "Review round", "the other open round is listed");
    await q.click("#d-more summary");
    const today = new Date().toISOString().slice(0, 10);
    assert.equal(await q.textContent("#d-newname"), `scrubline/video-${today}`, "a new round without a purpose is named by the date, not -2");
    await q.fill("#d-purpose", "Legal pass!"); assert.equal(await q.textContent("#d-newname"), "scrubline/video-legal-pass", "a purpose names the round");
    assert.equal(await q.locator('input[name="d-branch"]:checked').getAttribute("value"), "__review__", "typing a purpose picks the new round");
    const posts = gh.requests.filter((r) => r.method === "POST").length;
    await q.click(".d-choice:has(input[value='scrubline/video'])"); await q.click("#d-open-go");
    await q.waitForURL((u) => u.searchParams.get("branch") === "scrubline/video", { timeout: 20000 }); await loaded(q);
    assert.equal(gh.requests.filter((r) => r.method === "POST").length, posts, "an existing review round is reused, not created again");
    await c9b.close();
    console.log("  pasted token: /user/repos ✓ · owner/name ✓ · review round continued ✓");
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

    // 2.1 installed from Home ("Add repositories" saved Home as the way back): Home says how many repositories it can now see
    const DASH = `${srv.broker}/?` + TEST("").slice(1);
    await p9.goto(DASH + "#install"); await p9.waitForSelector("#d-install-go");
    await p9.evaluate(() => { const a = document.getElementById("d-install-go"); a.addEventListener("click", (e) => e.preventDefault()); a.click(); });   // saves the way back (not following the link to GitHub)
    assert.equal(await p9.evaluate(() => localStorage.getItem("scrubline.installReturn")), DASH);
    await p9.goto(installCallback("install_code_3"));
    await p9.waitForSelector(".sl-banner--resolved");
    assert.match(await p9.textContent(".sl-banner--resolved"), /Scrubline can now see 9 repositories in example\.\s*They’re listed below/);
    assert.ok(!new URL(p9.url()).searchParams.has("installed") && !new URL(p9.url()).searchParams.has("installation"), "a reload doesn't say it again");
    if (process.env.SCRUBLINE_SHOTS) await p9.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, "2-returned.png") });
    await p9.click("#d-banner-x"); assert.ok(!(await p9.isVisible(".sl-banner--resolved")));
    console.log("  installed from Home: back on Home, \"can now see 9 repositories in example\" ✓");

    // a forged callback: a code, no state, no install parameters: refused (1.5), with a way to start again and a way home
    await p9.goto(`${srv.broker}/auth/callback.html?code=forged_1`);
    await p9.waitForSelector("#c-home");
    assert.equal(await p9.textContent(".d-auth h1"), "That sign-in link has expired.");
    assert.match(await p9.textContent(".mm-auth__card"), /Sign-in didn’t finish[\s\S]*only work once, in the tab that started them/);
    assert.equal(await p9.textContent("#c-home"), "Go to Home"); assert.equal(await p9.getAttribute("#c-home", "href"), "/");
    assert.equal(await p9.getAttribute("#c-again", "href"), "/#signin");
    if (process.env.SCRUBLINE_SHOTS) await p9.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, "1-expired.png") });
    assert.ok(!usedCode("forged_1"), "a forged code is never exchanged");
    console.log("  Setup-URL return (no code) with a foreign return address → the broker's root ✓ · forged callback refused, with Sign in again / Go to Home ✓");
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
    assert.equal(await status(), "All changes saved");

    // several edits → nothing committed while editing → one commit after the idle timer (2 s here; 3 min live)
    let t0 = tipOf();
    for (const ch of [["text", "title-w1", "NORTHSTAR!"], ["styles", "title-w1", { color: "#ff0000" }], ["timing", "features:feat-card-board", 0.25], ["tokens", "--brand-accent", "#ffb547"]]) { await edit([ch]); await sleep(300); }
    assert.match(await status(), /^4 unsaved changes · saving in 0:0\d$/);
    assert.equal(since(t0), 0, "nothing committed while editing");
    await until("one commit after the idle timer", () => since(t0) === 1, 10000);
    await sleep(1500); assert.equal(since(t0), 1, "one commit for the batch");
    assert.equal(subject(), "Scrubline studio: 4 edits (text title-w1; color title-w1; token --brand-accent; timing features:feat-card-board)");
    assert.match(run(bare, "log", "-1", "--format=%b", `refs/heads/${B}`), /- text title-w1: "NORTHSTAR\." → "NORTHSTAR!"|- text title-w1: \(none\) → "NORTHSTAR!"/);
    assert.equal(fileAtTip().text["title-w1"], "NORTHSTAR!");
    await until("Saved", async () => (await status()) === "All changes saved");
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
    await until("nothing left unsaved", async () => (await status()) === "All changes saved");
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
    if (process.env.SCRUBLINE_SHOTS) await pg.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, "6-7-conflict.png") });
    assert.equal(await pg.locator(".b-cf").count(), 2);
    assert.match(await pg.textContent("#b-conflicts"), /Someone else changed the same things.*Text of title-sub.*Keep mine.*"Mine again".*Keep theirs.*"Theirs"/s);
    assert.match(await status(), /2 to decide/);
    t0 = tipOf();
    await pg.check('.b-cf:has-text("title-sub") input[value="theirs"]');       // title-eb: the default, keep mine
    await pg.click("#b-cf-save");
    await until("settled and committed", () => since(t0) === 1);
    assert.equal(fileAtTip().text["title-sub"], "Theirs"); assert.equal(fileAtTip().text["title-eb"], "My hello");
    assert.ok(!(await pg.isVisible("#b-conflicts")));
    await until("Saved", async () => (await status()) === "All changes saved");
    console.log("  same-key conflict: shown, settled (theirs / mine), committed ✓");

    // canvas edits (layout, per format): a drag on the frame is held and committed like any studio edit; other keys merge;
    // the same key both sides changed goes to the conflict dialog; a layout edit on a removed element is flagged
    const layout = (key) => sf.evaluate((k) => ((window.scrubline.state.overrides.transform || {}).landscape || {})[k], key);
    await sf.evaluate(() => window.scrubline.seek(1.9));
    const star = await sf.locator("#title-star").boundingBox();
    await pg.mouse.click(star.x + star.width / 2, star.y + star.height / 2);
    await pg.mouse.move(star.x + star.width / 2, star.y + star.height / 2); await pg.mouse.down();
    await pg.mouse.move(star.x + star.width / 2 + 60, star.y + star.height / 2 + 25, { steps: 6 }); await pg.mouse.up();
    await until("drag held", async () => !!(await layout("title:title-star")) && /^1 unsaved change/.test(await status()), 5000);
    const moved = await layout("title:title-star");
    assert.ok(moved.x > 50 && moved.y > 10, "the drag moved the star: " + JSON.stringify(moved));
    assert.ok(await sf.evaluate(() => !!document.querySelector("[data-scrubline-wrap] > #title-star")), "wrapped, never rewritten");
    await remote((v) => { v.transform = { landscape: { "title:title-eb": { y: -30 } } }; });               // another key, same format
    await until("merged live", async () => (await layout("title:title-eb"))?.y === -30 && !!(await layout("title:title-star")), 15000);
    t0 = tipOf(); await pg.click("#b-savenow"); await until("saved", () => since(t0) === 1);
    assert.ok(!(await pg.isVisible("#b-conflicts")), "no conflict");
    assert.deepEqual(fileAtTip().transform.landscape["title:title-star"], moved); assert.equal(fileAtTip().transform.landscape["title:title-eb"].y, -30);
    assert.match(subject(), /layout landscape title:title-star/);
    await sf.evaluate(() => { const o = window.scrubline.state.overrides; o.transform.landscape["title:title-eb"] = { y: -45, rotate: 5 }; return window.SCRUBLINE_API("overrides", { method: "PUT", body: JSON.stringify(o) }); });
    await remote((v) => { v.transform.landscape["title:title-eb"] = { y: 12 }; });
    await until("layout conflict shown", () => pg.isVisible("#b-conflicts"), 15000);
    assert.match(await pg.textContent("#b-conflicts"), /Position, size or rotation of.*title:title-eb.*landscape.*Keep mine.*"rotate":5.*Keep theirs.*"y":12/s);
    t0 = tipOf(); await pg.click("#b-cf-save"); await until("settled", () => since(t0) === 1);
    assert.deepEqual(fileAtTip().transform.landscape["title:title-eb"], { y: -45, rotate: 5 });
    await until("Saved", async () => (await status()) === "All changes saved");
    // keyframes merge per property (spec 03): two people key Tilt X and Opacity on one element, both are kept, no conflict
    const keysOf = (key) => sf.evaluate((k) => ((window.scrubline.state.overrides.keyframes || {}).landscape || {})[k], key);
    await sf.evaluate(() => { const o = window.scrubline.state.overrides; o.keyframes = { landscape: { "title:title-w0": { tiltX: [{ t: 0.6, v: -90 }, { t: 0.92, v: -20 }] } } }; return window.SCRUBLINE_API("overrides", { method: "PUT", body: JSON.stringify(o) }); });
    await remote((v) => { v.keyframes = { landscape: { "title:title-w0": { opacity: [{ t: 0.6, v: 0 }, { t: 1, v: 0.5 }] } } }; });
    await until("keys merged live", async () => { const k = await keysOf("title:title-w0"); return k && k.tiltX && k.opacity; }, 15000);
    assert.ok(!(await pg.isVisible("#b-conflicts")), "no conflict: different properties");
    t0 = tipOf(); await pg.click("#b-savenow"); await until("keys saved", () => since(t0) === 1);
    assert.deepEqual(Object.keys(fileAtTip().keyframes.landscape["title:title-w0"]).sort(), ["opacity", "tiltX"]);
    assert.equal(fileAtTip().keyframes.landscape["title:title-w0"].tiltX[1].v, -20);
    await until("Saved", async () => (await status()) === "All changes saved");
    console.log("  keyframes: Tilt X here and Opacity there on one element merge per property ✓");
    await remote((v) => { v.transform.landscape["title:gone-logo"] = { x: 4 }; v.hidden = { landscape: ["features:gone-card"] }; });
    await pg.reload(); sf = await loaded(pg);
    await until("layout flagged", () => sf.evaluate(() => /2 of your edits no longer apply/.test(document.getElementById("scrubline-insp").textContent)), 15000);
    await sf.click("#scrubline-tab-insp");
    await sf.click('[data-drop-key="title:gone-logo"]'); await sf.click('[data-drop-key="features:gone-card"]');
    t0 = tipOf(); await pg.click("#b-savenow"); await until("saved", () => since(t0) === 1);
    assert.ok(!("title:gone-logo" in fileAtTip().transform.landscape) && !fileAtTip().hidden, "removed");
    console.log("  canvas: a drag is held and committed (wrapped, never rewritten) ✓ · other layout keys merge ✓ · same key → the conflict dialog ✓ · removed elements flagged ✓");

    // edits on elements that no longer exist: flagged in the inspector, removable
    await remote((v) => { v.text["gone-element"] = "x"; v.timing["features:gone-too"] = 0.5; });
    await pg.reload(); sf = await loaded(pg);
    await until("flagged", () => sf.evaluate(() => /2 of your edits no longer apply/.test(document.getElementById("scrubline-insp").textContent)), 15000);
    await sf.click("#scrubline-tab-insp");                                    // the Edit tab
    await sf.click('[data-drop-key="gone-element"]'); await sf.click('[data-drop-key="features:gone-too"]');
    await until("2 unsaved", async () => /^2 unsaved changes/.test(await status()), 5000);
    t0 = tipOf(); await pg.click("#b-savenow"); await until("saved", () => since(t0) === 1);
    assert.ok(!("gone-element" in fileAtTip().text) && !("features:gone-too" in fileAtTip().timing));
    assert.ok(!(await sf.evaluate(() => /no longer appl/.test(document.getElementById("scrubline-insp").textContent))));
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
    await c12.route(/\/git\/trees\//, async (r) => { await sleep(120); r.continue(); });   // slow enough to see the scan's progress
    const a0 = apiCalls().length;                                         // before navigating: the broker's /user call counts too
    const p12 = await studio(c12, DASH + "#repo=example/lab");
    // 3.4: the main version has no video: the scan starts on its own ("Looking in i of n places…", Stop), finds video/ in
    // Claude's working copy, and stops at the budget (10)
    await p12.waitForSelector("#d-scanbox:not([hidden])");
    assert.match(await p12.textContent("#d-scan-status"), /^Looking in \d+ of \d+ places…$/);
    if (process.env.SCRUBLINE_SHOTS) await p12.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, "3-scanning.png"), fullPage: true });
    await p12.waitForSelector(".d-proj");
    await until("first pass done", () => p12.evaluate(() => /^Look in \d+ more places?$/.test(document.getElementById("d-scan-more")?.textContent || "")), 20000);
    const calls = apiCalls().slice(a0), trees = calls.filter((c) => c.path.includes("/git/trees/"));
    console.log(`12 other branches: ${calls.length} API calls (${calls.map((c) => c.path.replace(/\?.*/, "").replace("/repos/example/lab", "").replace(/[0-9a-f]{40}/, "<sha>")).join(", ")})`);
    assert.equal(trees.length, 11, "main's tree + 10 branch scans (the budget)");
    assert.equal(new Set(trees.map((c) => c.path)).size, trees.length, "no commit is scanned twice");
    assert.ok(!trees.some((c) => c.path.includes(sha("main")) && c !== trees[0]), "branches at main's commit aren't scanned again");
    assert.equal(calls.length, 16, "/user + repo + head + main's tree + branches + activity + 10 trees");
    assert.equal(await p12.textContent(".d-proj code"), "video/");
    assert.equal(await p12.textContent(".d-proj .d-where b"), "In 2 places.");                    // claude/video-abc and claude/<i>y</i>, same commit
    const chips = await p12.locator(".d-proj .d-place span").allTextContents();
    assert.deepEqual(chips.sort(), ["claude/<i>y</i>", "claude/video-abc"].sort());
    assert.deepEqual([...new Set(await p12.locator(".d-proj .d-place b").allTextContents())].map((t) => t.replace(/ · .*/, "")), ["Claude’s working copy"]);
    assert.ok(!(await p12.innerHTML(".d-places")).includes("<i>y</i>"), "branch names are text, not markup");
    assert.equal(await p12.textContent("#d-scan-more"), "Look in 5 more places");
    assert.match(await p12.textContent("#d-scan-note"), /^We checked the main version and 13 other places, newest first\.$/);
    const box = await p12.locator(".d-place").first().boundingBox(); assert.ok(box.height >= 44, "places are big enough to tap");
    if (process.env.SCRUBLINE_SHOTS) await p12.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, "3-project-places.png"), fullPage: true });
    // "For builders: look in a specific branch": a branch beyond the budget
    await p12.click("#d-builders summary");
    await p12.fill("#d-onbranch-input", "zz/late"); await p12.click("#d-onbranch button");
    await until("found on zz/late", () => p12.evaluate(() => [...document.querySelectorAll(".d-proj code")].map((b) => b.textContent).join() === "late-video/,video/"));
    assert.equal(await p12.textContent(".d-proj:has-text('late-video') .d-where b"), "Only in another version.");
    assert.equal(await p12.textContent("#d-scan-more"), "Look in 4 more places");
    // Look in more places: the rest, then nothing left to look in
    await p12.click("#d-scan-more");
    await until("all checked", () => p12.evaluate(() => !document.getElementById("d-scan-more") && /We checked the main version and 18 other places/.test(document.getElementById("d-scan-note")?.textContent || "")), 20000);
    console.log("  auto scan found video/ only in Claude's working copy (+1 alias) ✓ · budget 10, Look in 5 more places ✓ · a specific branch zz/late ✓ · the rest checked ✓");
    // the Branch picker: every branch, grouped; picking one shows only its videos, and the video page says (and switches) where it's from
    const groups = await p12.$$eval("#d-repo-branch optgroup", (gs) => gs.map((g) => [g.label, g.querySelectorAll("option").length]));
    assert.deepEqual(groups.map((g) => g[0]), ["Main version", "Claude’s working copies", "Other branches"]);
    assert.equal(await p12.inputValue("#d-repo-branch"), "", "All branches by default");
    await p12.selectOption("#d-repo-branch", "zz/late");
    await until("only zz/late", () => p12.evaluate(() => /^1 video on zz\/late$/.test(document.getElementById("d-repo-sub")?.textContent || "")));
    assert.deepEqual(await p12.locator(".d-proj code").allTextContents(), ["late-video/"]);
    assert.ok(!(await p12.locator("#d-scan-more").count()), "one branch: nothing more to look in");
    if (process.env.SCRUBLINE_SHOTS) await p12.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, "3-branch-picked.png"), fullPage: true });
    await p12.click(".d-proj a.d-choose"); await p12.waitForSelector("#d-open");
    assert.equal(await p12.inputValue("#d-src-branch"), "zz/late");
    if (process.env.SCRUBLINE_SHOTS) await p12.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, "3-branch-video.png"), fullPage: true });
    await p12.goto(DASH + "#repo=example/lab&branch=main"); await p12.waitForSelector("#d-none");
    assert.match(await p12.textContent("#d-none"), /No video on this branch/);
    await p12.selectOption("#d-repo-branch", ""); await p12.waitForSelector(".d-proj");
    assert.equal(await p12.evaluate(() => location.hash), "#repo=example%2Flab");
    console.log("  Branch picker: grouped, one branch at a time, the video page's branch ✓");
    // open it: the review round starts from the commit the video is on, and the studio has the project
    await p12.click('.d-proj:has(code:text-is("video/")) a.d-place:has-text("claude/video-abc")');
    await p12.waitForSelector("#d-open");
    assert.match(await p12.textContent(".d-choice"), /Start a new review round[\s\S]*new branch scrubline\/video from claude\/video-abc/);
    assert.equal(await p12.locator('input[name="d-branch"]:checked').getAttribute("value"), "__review__", "no open round: a new one is the default");
    assert.match(await p12.textContent(".d-choice:has(input[value='__review__'])"), /Recommended/);
    assert.ok(!(await p12.locator("#d-more").count()), "and nothing is tucked under More options");
    assert.ok(!(await p12.locator('input[value="main"]').count()), "the main version doesn't have the video, so it isn't offered");
    await p12.click('.d-choice:has(input[value="claude/video-abc"])'); await p12.click("#d-open-go");
    await p12.waitForSelector(".sl-dialog[role=alertdialog]");
    assert.equal(await p12.textContent("#d-mw-h"), "Edit Claude’s working copy directly?");
    assert.match(await p12.textContent(".sl-dialog"), /committed to claude\/video-abc in example\/lab/);
    await p12.click("#d-mw-review"); assert.equal(await p12.locator('input[name="d-branch"]:checked').getAttribute("value"), "__review__");
    await p12.click("#d-open-go");
    await p12.waitForURL((u) => u.searchParams.get("branch") === "scrubline/video" && u.searchParams.get("repo") === "example/lab", { timeout: 20000 });
    assert.equal(sha("scrubline/video"), sha("claude/video-abc"), "the review round starts where the video is, not at main");
    await loaded(p12, { gitTab: false });
    console.log("  review round from claude/video-abc's commit, studio opened with the project ✓ · writing straight to Claude's working copy asks first ✓");
    await c12.close();

    // signed out: a public repo still opens, with a budget of 3
    const c12b = await browser.newContext(); const b0 = apiCalls().length; const q = await studio(c12b, DASH + "#repo=example/lab");
    await until("signed-out pass done", () => q.evaluate(() => /^Look in \d+ more places?$/.test(document.getElementById("d-scan-more")?.textContent || "")), 20000);
    const anon = apiCalls().slice(b0);
    assert.equal(anon.filter((c) => c.path.includes("/git/trees/")).length, 4, "main's tree + 3 branch scans");
    assert.ok(anon.every((c) => !c.auth));
    assert.equal(anon.length, 8, "repo + head + main's tree + branches + activity + 3 trees");
    assert.equal(await q.textContent(".d-proj code"), "video/", "session branches come first, newest first");
    console.log(`  signed out: ${anon.length} API calls, 3 branch scans, video/ found ✓`);
    await c12b.close();
  }

  // ------------------------------------------------------------------ 13. the format switch in the hosted studio
  {
    const c13 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p13 = await studio(c13, STUDIO); let sf = await loaded(p13);
    const state = () => sf.evaluate(() => { const S = window.scrubline.state; return { url: location.href, fmt: S.fmt.id, w: S.fmt.width, h: S.fmt.height, t: S.cur, layers: S.layers.length,
      shown: document.querySelectorAll("#scrubline-com .sl-thread").length, others: /more on other formats/.test(document.getElementById("scrubline-com").textContent) }; });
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

  // ------------------------------------------------------------------ 14. system states in a studio session (9.2, 9.3) and the conflict dialog's look
  {
    const shot = async (pg, n) => { if (process.env.SCRUBLINE_SHOTS) await pg.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, n + ".png") }); };
    const c14 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await c14.addInitScript((b) => { if (location.origin === b) try { localStorage.setItem("scrubline.auth", JSON.stringify({ kind: "pat", access: "github_pat_states" })); } catch {} }, srv.broker);
    const pg = await studio(c14, STUDIO + "&idle=600"); const sf = await loaded(pg);
    const edit = (changes) => sf.evaluate(async (ch) => { const o = await window.SCRUBLINE_API("overrides"); for (const [b, k, v] of ch) { o[b] ||= {}; o[b][k] = v; }
      return window.SCRUBLINE_API("overrides", { method: "PUT", body: JSON.stringify(o) }); }, changes);
    // 9.3: a save that can't land: the bar says so, the banner offers Retry, nothing is lost
    gh.failWrites(true);
    await edit([["tokens", "--brand-ink", "#123456"]]);
    await pg.click("#b-savenow");
    await until("save failed", () => pg.isVisible("#b-banner"), 15000);
    assert.match(await pg.textContent("#b-banner"), /1 change couldn’t be saved/);
    assert.match(await pg.textContent("#b-savestate"), /Couldn’t save 1 change/);
    await shot(pg, "9-savefailed");
    gh.failWrites(false);
    await pg.click("#b-bn-retry");
    await until("saved on retry", async () => (await pg.textContent("#b-savestate")) === "All changes saved" && !(await pg.isVisible("#b-banner")), 15000);
    // 9.2: the sign-in can read the repo but the App can't write: watch only, with the way to give access
    gh.refuseWrites(true);
    const r = await sf.evaluate(() => window.SCRUBLINE_API("comments", { method: "POST", body: JSON.stringify({ t: 1, format: "landscape", scene: "title", x: 5, y: 5, target: null, text: "Can't land." }) }).then(() => "saved", (e) => e.message));
    assert.match(r, /refused/);
    await until("not installed", () => pg.isVisible("#b-install"), 15000);
    assert.match(await pg.textContent("#b-install"), /You can watch, but not comment yet/);
    assert.equal(await pg.textContent("#b-savestate"), "Watching only");
    await until("the studio's Comment is locked", () => sf.evaluate(() => document.getElementById("scrubline-comment-mode").disabled));
    assert.ok(await sf.evaluate(() => document.getElementById("scrubline-tab-insp").hidden), "no Edit tab when the sign-in can't write");
    await shot(pg, "9-notinstalled");
    gh.refuseWrites(false);
    // theme, Details and Share live in the broker's bar and reach the studio frame
    const light = (f) => f.evaluate(() => document.documentElement.classList.contains("sl-light"));
    const was = await light(pg); assert.equal(await light(sf), was, "the frame starts in the broker's theme");
    await pg.click("#b-theme");
    await until("the other theme on both origins", async () => (await light(pg)) === !was && (await light(sf)) === !was);
    await pg.click("#b-details"); await until("details drawer", () => sf.evaluate(() => !document.getElementById("scrubline-details").hidden));
    assert.match(await sf.textContent("#scrubline-gitp"), /scrubline\/review-film/);
    await shot(pg, "4-6-details-light");
    await pg.click("#b-theme");
    // 6.5 before / after: the round before, in a nested frame on the scenes origin, fed through this page
    await sf.evaluate(() => document.getElementById("scrubline-details-close").click());
    // the last few versions load in the background once the studio is up, so Compare is instant: the round before is warm already
    await until("the previous version warmed in the background", () => sf.evaluate(() => [...document.querySelectorAll(".scrubline-pool iframe")].some((f) => { try { return f.contentWindow.__scrublineReady; } catch { return false; } })), 60000);
    const t0 = Date.now();
    await sf.click("#scrubline-compare-btn");
    await until("the compare view is laid out", () => sf.evaluate(() => { const a = document.querySelector("#scrubline-cmp-before"), b = document.getElementById("scrubline-frame");
      if (!a || !b) return false; const r = a.getBoundingClientRect(), q = b.getBoundingClientRect(); return r.width > 50 && Math.abs(r.width - q.width) < 2 && Math.abs(r.height - q.height) < 2; }));
    await until("the older version shown, the spinner gone", () => sf.evaluate(() => { const bx = document.querySelector("#scrubline-cmp-before"), f = document.querySelector(".scrubline-pool iframe.is-shown");
      return !bx.classList.contains("is-loading") && !!f && bx.querySelector(".scrubline-cmp2__note").hidden; }));
    const shownIn = Date.now() - t0;
    assert.ok(shownIn < 3000, `a warmed version shows at once (took ${shownIn} ms)`);
    assert.ok(await sf.evaluate(() => { const f = document.querySelector(".scrubline-pool iframe.is-shown"); try { return f.contentWindow.scrubline.state.layers.length > 0; } catch { return false; } }), "the before side is a loaded studio");
    // the pooled frame sits exactly over the Before box
    assert.ok(await sf.evaluate(() => { const a = document.querySelector("#scrubline-cmp-before").getBoundingClientRect(), f = document.querySelector(".scrubline-pool iframe.is-shown").getBoundingClientRect();
      return Math.abs(a.left - f.left) < 2 && Math.abs(a.top - f.top) < 2 && Math.abs(a.width - f.width) < 2 && Math.abs(a.height - f.height) < 2; }), "the older version lies over the Before box");
    const at = await sf.evaluate(() => new URL(document.querySelector(".scrubline-pool iframe.is-shown").src).searchParams.get("at"));
    assert.match(at, /^[0-9a-f]{40}$/); assert.notEqual(at, run(bare, "rev-parse", `refs/heads/${BRANCH}`), "the before side is an older commit");
    // side by side (the new design): Before and After captions, the live picture inside "After", one clock, Esc closes
    assert.deepEqual(await sf.$$eval(".scrubline-cmp2 figcaption .t-mono-label", (els) => els.map((e) => e.textContent)), ["Before", "After"]);
    assert.ok(await sf.evaluate(() => !!document.querySelector("#scrubline-cmp-slot > #scrubline-frame")), "the live picture is the After side");
    assert.ok(await sf.evaluate(() => { const a = document.querySelector("#scrubline-cmp-before").getBoundingClientRect(), b = document.getElementById("scrubline-frame").getBoundingClientRect();
      return Math.abs(a.width - b.width) < 2 && Math.abs(a.height - b.height) < 2 && a.right <= b.left; }), "two full frames of the same size, before on the left");
    await sf.evaluate(() => window.scrubline.seek(3.3));
    await until("both sides on the same time", () => sf.evaluate(() => Math.abs(document.querySelector(".scrubline-pool iframe.is-shown").contentWindow.scrubline.state.cur - 3.3) < 0.01 && /00:03:09/.test(document.getElementById("scrubline-cmp-tc").textContent)));
    await shot(pg, "6-5-compare");
    await sf.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await until("compare closed, the picture back on the stage", () => sf.evaluate(() => !document.querySelector(".scrubline-cmp2") && document.getElementById("scrubline-frame").parentElement.id === "scrubline-stagewrap"));
    assert.ok(await sf.evaluate(() => !document.querySelector(".scrubline-pool iframe.is-shown") && document.querySelectorAll(".scrubline-pool iframe").length >= 1), "closed: the older version is hidden but kept warm");
    console.log(`  before / after: the previous version warmed in the background, shown in ${shownIn} ms ✓`);
    await c14.close();
    console.log("14 system states: couldn't save + Retry ✓ · App can't write → watch only, Comment locked ✓ · theme and Details from the bar ✓");
  }

  // ------------------------------------------------------------------ 15. panels: resizable, collapsible, remembered per browser
  {
    const c15 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pg = await studio(c15, STUDIO); let sf = await loaded(pg);
    const box = (s) => sf.$eval(s, (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: Math.round(r.width), h: Math.round(r.height), right: r.right }; });
    const k = () => sf.evaluate(() => window.scrubline.state.k);
    const drag = async (sel, dx, dy) => {                                  // page coordinates: boundingBox() is relative to the top page
      const b = await sf.locator(sel).boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
      await pg.mouse.move(x, y); await pg.mouse.down(); await pg.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 }); await pg.mouse.move(x + dx, y + dy, { steps: 4 }); await pg.mouse.up();
    };
    const lastSceneFits = () => sf.evaluate(() => { const t = document.getElementById("scrubline-tl-tracks").getBoundingClientRect(), s = [...document.querySelectorAll(".sl-tlrow.is-scene .sl-scene")].at(-1).getBoundingClientRect();
      return Math.abs(s.right - t.right) < 3; });
    assert.equal((await box(".sl-studio__left")).w, 272, "the assets panel starts at its designed width");
    assert.equal((await box(".sl-studio__right")).w, 360); assert.equal((await box(".sl-studio__deck")).h, 336); assert.equal((await box("#scrubline-tl-labels")).w, 232);
    const k0 = await k();
    // collapse the assets panel: a rail with its name; the picture refits bigger; one click brings it back
    await sf.click('.scrubline-collapse[data-panel="left"]');
    await until("the assets panel is a rail", async () => (await box(".sl-studio__left")).w === 30);
    assert.ok(await sf.isVisible('.scrubline-rail[data-panel="left"]') && !(await sf.isVisible("#scrubline-left")), "the rail shows, the panel's body doesn't");
    assert.equal(await sf.textContent('.scrubline-rail[data-panel="left"]'), "Assets");
    await until("the picture refits bigger", async () => (await k()) > k0 + 0.005);
    await sf.click('.scrubline-rail[data-panel="left"]');
    await until("the assets panel is back", async () => (await box(".sl-studio__left")).w === 272 && Math.abs((await k()) - k0) < 0.002);
    // the timeline collapses to its transport row with its key (⇧\; \ alone fits the film), and comes back
    await sf.press("body", "Shift+Backslash");
    await until("the timeline is its transport row", async () => (await box(".sl-studio__deck")).h === 49 && !(await sf.isVisible("#scrubline-tl")));
    assert.ok(await sf.isVisible("#scrubline-play") && await sf.isVisible("#scrubline-tc"), "play and the timecode stay");
    assert.equal(await sf.getAttribute('.scrubline-collapse[data-panel="deck"]', "aria-label"), "Expand timeline (⇧\\)");
    await sf.press("body", "Shift+Backslash");
    await until("the timeline is back", async () => (await box(".sl-studio__deck")).h === 336);
    // drag the edges: each panel takes the new size; the picture refits; the timeline re-renders to the new width
    await drag(".scrubline-split--left", 80, 0);
    await drag(".scrubline-split--right", -60, 0);
    await drag(".scrubline-split--deck", 0, 90);
    await drag(".scrubline-split--labels", -60, 0);
    await until("dragged sizes", async () => (await box(".sl-studio__left")).w === 352 && (await box(".sl-studio__right")).w === 420
      && (await box(".sl-studio__deck")).h === 246 && (await box("#scrubline-tl-labels")).w === 172);
    await until("the picture refits to the narrower stage", async () => { const f = await box("#scrubline-frame"), v = await box("#scrubline-stagewrap"); return (await k()) < k0 - 0.01 && f.w <= v.w; });
    await until("the timeline re-rendered to its new width", lastSceneFits);
    assert.equal(await sf.getAttribute(".scrubline-split--left", "aria-valuenow"), "352");
    // the keyboard: a focused edge steps by 16 (64 with Shift); dragging past the minimum snaps the panel shut
    await sf.focus(".scrubline-split--right"); await pg.keyboard.press("ArrowLeft"); await pg.keyboard.press("Shift+ArrowRight");
    await until("stepped from the keyboard", async () => (await box(".sl-studio__right")).w === 420 + 16 - 64);
    await drag(".scrubline-split--right", 400, 0);
    await until("dragged shut", async () => (await box(".sl-studio__right")).w === 30 && await sf.isVisible('.scrubline-rail[data-panel="right"]'));
    await sf.press("body", "BracketRight");
    await until("] brings it back at its size", async () => (await box(".sl-studio__right")).w === 372);
    // remembered across a reload (in the scenes origin's storage)
    await pg.reload(); sf = await loaded(pg);
    await until("the sizes after a reload", async () => (await box(".sl-studio__left")).w === 352 && (await box(".sl-studio__right")).w === 372
      && (await box(".sl-studio__deck")).h === 246 && (await box("#scrubline-tl-labels")).w === 172);
    await until("the timeline fits after a reload", lastSceneFits);
    // a double-click resets an edge to the designed size
    await sf.dblclick(".scrubline-split--left");
    await until("reset", async () => (await box(".sl-studio__left")).w === 272);
    await c15.close();
    console.log("15 panels: collapse to a rail and back ✓ · the timeline to its transport (⇧\\) ✓ · drag resizes, the picture refits, the timeline re-renders ✓ · keys ✓ · remembered across a reload ✓");
  }


  // ------------------------------------------------------------------ 16. review rounds: continue by default, a new round on purpose, finish, clean up
  {
    // a repository whose video has a history of rounds: two numbered ones merged long ago (as on incognitoluke/Scrubline),
    // one with notes (2 open, from sam and priya), one untouched for two months, one that can't merge, a merged round for
    // another folder, and a merged Claude working copy (never a round, never deleted)
    const seedR = path.join(tmp, "rounds-seed"), bareR = path.join(tmp, "rounds.git");
    const ago = (days) => new Date(Date.now() - days * 864e5).toISOString();
    const at = (iso) => ({ ...process.env, GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso });
    const commitR = (msg, iso) => execFileSync("git", ["-c", "user.email=d@x", "-c", "user.name=D", "commit", "-q", "-m", msg], { cwd: seedR, env: at(iso) });
    const write = (f, v) => { fs.mkdirSync(path.dirname(path.join(seedR, f)), { recursive: true }); fs.writeFileSync(path.join(seedR, f), v); run(seedR, "add", "-A"); };
    copySample(path.join(seedR, "video"), { recursive: true });
    run(tmp, "init", "-q", "-b", "main", seedR); run(seedR, "add", "-A"); commitR("The film", ago(12));
    for (const b of ["scrubline/video-2", "scrubline/video-3", "scrubline/elsewhere-merged", "claude/merged"]) run(seedR, "branch", b);
    const note = (id, n, author, status, text) => ({ id, n, t: 2 + n, format: "landscape", scene: null, x: 400 + 50 * n, y: 300, target: null, text, author, status, created: ago(0.2), replies: [] });
    run(seedR, "switch", "-q", "-c", "scrubline/video-client-cut");
    write("video/.scrubline/comments.json", JSON.stringify([note("c1", 1, "sam", "open", "Logo bigger"), note("c2", 2, "priya", "open", "Warmer grade"), note("c3", 3, "sam", "resolved", "Typo")], null, 2) + "\n");
    commitR("Scrubline: comment at 4.00s", ago(0.1));
    run(seedR, "switch", "-q", "-c", "scrubline/video-spring", "main"); write("video/SPRING.md", "spring idea\n"); commitR("Spring idea", ago(60));
    run(seedR, "switch", "-q", "-c", "scrubline/video-conflict", "main"); write("video/NOTES.md", "the round's notes\n"); commitR("Round notes", ago(1));
    run(seedR, "switch", "-q", "main"); write("video/NOTES.md", "main's notes\n"); commitR("Notes on main", ago(11));   // main moves on: -2, -3 and the others are merged
    run(tmp, "clone", "-q", "--bare", "--no-local", seedR, bareR);
    for (const l of run(seedR, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n")) run(bareR, "branch", "-f", l, run(seedR, "rev-parse", l));
    REPOS.rounds = bareR;
    const refs = () => run(bareR, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").sort();
    const shaR = (b) => run(bareR, "rev-parse", "refs/heads/" + b);
    const DASHR = `${srv.broker}/?` + TEST("").slice(1);
    const PICK = DASHR + "#repo=example/rounds&project=video";
    const signed = async (name) => { const c = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      await c.addInitScript(([b, t]) => { if (location.origin === b) try { localStorage.setItem("scrubline.auth", JSON.stringify({ kind: "pat", access: t })); } catch {} }, [srv.broker, "github_pat_" + name]); return c; };
    const checked = (pg) => pg.locator('input[name="d-branch"]:checked').getAttribute("value");

    // 1. the open round is preselected and recommended, with its last change, open notes and who wrote them
    const c16 = await signed("rounds"); const r = await studio(c16, PICK);
    await r.waitForSelector("#d-open");
    assert.equal(await checked(r), "scrubline/video-client-cut", "the open round is preselected");
    const rec = await r.textContent(".d-choice:has(input[value='scrubline/video-client-cut'])");
    assert.match(rec, /^\s*Continue review round/); assert.match(rec, /Recommended/); assert.match(rec, /Last change .*“Scrubline: comment at 4\.00s”/); assert.match(rec, /2 open notes from sam, priya\./);
    assert.match(await r.textContent(".d-choice:has(input[value='scrubline/video-conflict'])"), /^\s*Review round/, "another open round is listed too");
    assert.ok(!(await r.isVisible(".d-choice:has(input[value='__review__'])")), "a new round is under More options");
    assert.equal((await r.textContent("#d-older summary")).trim(), "3 older rounds", "-2, -3 (merged) and spring (two months) are tucked away");
    assert.ok(!(await r.isVisible(".d-choice:has(input[value='scrubline/video-2'])")));
    if (process.env.SCRUBLINE_SHOTS) { await r.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, "16-picker-after.png"), fullPage: true });
      await r.click("#d-more summary"); await r.click("#d-older summary"); await r.fill("#d-purpose", "Legal pass"); await r.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, "16-picker-after-open.png"), fullPage: true }); await r.reload(); await r.waitForSelector("#d-open"); }
    // (with no open round, "Start a new review round" is the default: section 12, the lab repo)
    // 2. a new round on purpose: named for its purpose, and it says first that there's an open round
    await r.click("#d-more summary"); await r.fill("#d-purpose", "Legal pass");
    assert.equal(await r.textContent("#d-newname"), "scrubline/video-legal-pass");
    const posts0 = gh.requests.filter((x) => x.method === "POST").length;
    await r.click("#d-open-go"); await r.waitForSelector("#d-another-p");
    assert.match(await r.textContent("#d-another-p"), /^There’s already an open round from .+ with 2 open notes\. Continue that one instead\?$/);
    assert.equal(gh.requests.filter((x) => x.method === "POST").length, posts0, "nothing created before the answer");
    await r.click("#d-another-new");
    await r.waitForURL((u) => u.searchParams.get("branch") === "scrubline/video-legal-pass", { timeout: 20000 });
    assert.equal(shaR("scrubline/video-legal-pass"), shaR("main"), "the new round starts where the video is");
    // 3. two reviewers opening the same video land on the same round
    const [ca, cb] = [await signed("ann"), await signed("bob")];
    const [ra, rb] = [await studio(ca, PICK), await studio(cb, PICK)];
    await Promise.all([ra.waitForSelector("#d-open"), rb.waitForSelector("#d-open")]);
    assert.equal(await checked(ra), await checked(rb)); assert.equal(await checked(ra), "scrubline/video-client-cut");
    await Promise.all([ra.click("#d-open-go"), rb.click("#d-open-go")]);
    await Promise.all([ra, rb].map((pg) => pg.waitForURL((u) => u.searchParams.get("branch") === "scrubline/video-client-cut", { timeout: 20000 })));
    await ca.close(); await cb.close();
    // 4. clean up: exactly the fully merged scrubline/* branches; one that gets a commit meanwhile is kept
    await r.goto(PICK); await r.waitForSelector("#d-open"); await r.click("#d-older summary"); await r.click("#d-cleanup");
    await r.waitForSelector("#d-clean-list");
    assert.deepEqual((await r.locator("#d-clean-list .t-mono").allTextContents()).sort(), ["scrubline/elsewhere-merged", "scrubline/video-2", "scrubline/video-3"]);
    if (process.env.SCRUBLINE_SHOTS) await r.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, "16-cleanup.png") });
    { const w = path.join(tmp, "race"); run(tmp, "clone", "-q", bareR, w); run(w, "switch", "-q", "scrubline/video-3"); fs.writeFileSync(path.join(w, "video", "LATE.md"), "late\n");
      run(w, "add", "-A"); execFileSync("git", ["-c", "user.email=d@x", "-c", "user.name=D", "commit", "-qm", "A late note"], { cwd: w }); run(w, "push", "-q", "origin", "scrubline/video-3"); }
    await r.click("#d-clean-go"); await r.waitForSelector("#d-clean-done");
    assert.match(await r.textContent("#d-clean-list"), /scrubline\/video-3\s*kept: it has changes that aren’t merged/);
    assert.deepEqual(refs(), ["claude/merged", "main", "scrubline/video-3", "scrubline/video-client-cut", "scrubline/video-conflict", "scrubline/video-legal-pass", "scrubline/video-spring"],
      "only the fully merged rounds were deleted: never claude/*, never main, never a round with unmerged commits");
    assert.ok(gh.requests.filter((x) => x.method === "DELETE").every((x) => /\/git\/refs\/heads\/scrubline\//.test(decodeURIComponent(x.path))));
    await r.click("#d-clean-done");
    // the repository page: older rounds behind "N older rounds", and the clean-up for writers
    await r.goto(DASHR + "#repo=example/rounds"); await r.waitForSelector(".d-vid"); await r.click("#d-scan-more");
    await until("the older rounds tucked away", async () => /^\d+ older rounds?$/.test(((await r.textContent(".d-olderplaces summary").catch(() => "")) || "").trim()));
    assert.ok(!(await r.isVisible(".d-place:has-text('scrubline/video-spring')")), "a round untouched for two months is behind the disclosure");
    // 5. no way to put a round into main: no "Approve and close" in Versions or Details, and the broker has no such call
    const sLink = (b) => TEST(`${srv.broker}/?repo=example/rounds&branch=${encodeURIComponent(b)}&project=video`);
    const main5 = shaR("main"), n5 = gh.requests.length;
    await r.goto(sLink("scrubline/video-client-cut")); const sf = await loaded(r);
    await sf.click("#scrubline-tab-versions"); await sf.waitForSelector(".scrubline-round");
    assert.equal(await sf.locator("[data-finish], .scrubline-finish").count(), 0, "no Approve and close in Versions");
    await r.click("#b-details"); await sf.waitForSelector("#scrubline-gitp .sl-section");
    assert.equal(await sf.locator("#scrubline-gitp [data-finish]").count(), 0, "no Approve and close in Details");
    assert.equal(await sf.evaluate(() => typeof (window.scrublineHosted || {}).finish), "undefined");
    assert.equal(await r.locator("#b-finish").count(), 0);
    assert.equal(shaR("main"), main5, "main unchanged");
    assert.ok(!gh.requests.slice(n5).some((x) => /\/pulls|\/merges/.test(x.path) && x.method !== "GET"), "no pull request or merge from the studio");
    // 6. "Restore this version": an older round becomes the latest again, as one new commit on top (nothing in between lost)
    { const w = path.join(tmp, "second"); run(tmp, "clone", "-q", bareR, w); run(w, "switch", "-q", "scrubline/video-conflict"); fs.writeFileSync(path.join(w, "video", "SECOND.md"), "second pass\n");
      fs.writeFileSync(path.join(w, "video", "NOTES.md"), "the round's notes, edited\n");
      run(w, "add", "-A"); execFileSync("git", ["-c", "user.email=d@x", "-c", "user.name=D", "commit", "-qm", "Second pass"], { cwd: w }); run(w, "push", "-q", "origin", "scrubline/video-conflict"); }
    const round1 = shaR("scrubline/video-conflict~1"), tip6 = shaR("scrubline/video-conflict"), main6 = shaR("main");
    await r.goto(sLink("scrubline/video-conflict")); const sf6 = await loaded(r);
    await sf6.click("#scrubline-tab-versions"); await sf6.waitForSelector('.scrubline-round[data-round="1"]');
    assert.equal(await sf6.locator('.scrubline-round[data-round="2"] [data-restore-round]').count(), 0, "not on the latest round");
    await sf6.click('.scrubline-round[data-round="1"] .scrubline-round-h'); await sf6.click('[data-restore-round="1"]');
    await r.waitForSelector("#b-rs-go");
    assert.match(await r.textContent("#b-restore"), /Restore Round 1\?[\s\S]*nothing is lost/);
    if (process.env.SCRUBLINE_SHOTS) await r.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, "16-restore.png") });
    await r.click("#b-rs-go"); await until("restored", async () => shaR("scrubline/video-conflict") !== tip6).catch(async (e) => { throw new Error(e.message + ": " + (await r.textContent("#b-restore").catch(() => "")) + " " + JSON.stringify(gh.requests.slice(-8).map((x) => [x.method, x.path, x.status]))); });
    const made = shaR("scrubline/video-conflict");
    assert.equal(run(bareR, "rev-parse", made + "^"), tip6, "one new commit on top: the round in between stays in the history");
    assert.match(run(bareR, "log", "-1", "--format=%s", made), /^Scrubline: restore Round 1 \([0-9a-f]{7}\)$/);
    assert.equal(run(bareR, "diff", "--name-only", round1, made, "--", "video"), "", "the project is as it was in round 1");
    assert.equal(shaR("main"), main6, "main unchanged");
    await until("the studio shows the restore as the round in progress", async () => {             // it follows the branch (and may reload: a non-scene file changed)
      const f = scenesFrame(r); if (!f) return false;
      await f.click("#scrubline-tab-versions", { timeout: 1000 }).catch(() => {}); return (await f.locator('.scrubline-round[data-round="3"]').count()) > 0; });
    await c16.close();
    console.log("16 rounds: open round preselected (notes, who) ✓ · new round named for its purpose, after the one-line warning ✓ · two reviewers, one round ✓ · clean-up: only merged scrubline/* (a late commit kept) ✓ · older rounds tucked away ✓ · no merge into main from the studio ✓ · Restore this version: one commit on top, history kept, main untouched ✓");
  }

  // ------------------------------------------------------------------ 17. Claude's work in units: the hosted studio changes one fix at a time
  {
    const c17 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await c17.addInitScript((b) => { if (location.origin === b) try { localStorage.setItem("scrubline.auth", JSON.stringify({ kind: "pat", access: "github_pat_units" })); } catch {} }, srv.broker);
    const pg = await studio(c17, STUDIO + "&idle=600"); const sf = await loaded(pg);
    await sf.evaluate(() => { window.__sameDocument = true; }); await pg.evaluate(() => { window.__sameDocument = true; });
    const shot = async (n, t) => { if (!process.env.SCRUBLINE_SHOTS) return; if (t != null) { await sf.evaluate((x) => window.scrubline.seek(x), t); await pg.waitForTimeout(250); }
      await pg.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, `17-${n}.png`) }); };
    // the reviewer's four notes, and a studio edit of their own, held (not committed) while Claude works
    const post = (t, scene, text) => sf.evaluate(([t, scene, text]) => window.SCRUBLINE_API("comments", { method: "POST", body: JSON.stringify({ t, format: "landscape", scene, x: 960, y: 540, target: null, text }) }), [t, scene, text]).then((c) => c.id);
    const ids = [await post(1.5, "title", "Subtitle: more concrete"), await post(9.0, "outro", "Add /start to the URL"), await post(4.2, "features", "Boards → Roadmaps"), await post(3.3, "features", "PLAN. → PLAN IT.")];
    await sf.evaluate(async () => { const o = await window.SCRUBLINE_API("overrides"); o.tokens ||= {}; o.tokens["--brand-accent"] = "#ff8800"; return window.SCRUBLINE_API("overrides", { method: "PUT", body: JSON.stringify(o) }); });
    await until("the edit is held", async () => /unsaved/.test(await pg.textContent("#b-savestate")));
    json(await call("scrubline_comments"));                              // Claude reads (and syncs) them
    const head0 = run(bare, "rev-parse", `refs/heads/${BRANCH}`);
    const F = { title: "compositions/01-title.html", features: "compositions/02-features.html", outro: "compositions/03-outro.html" };
    json(await call("scrubline_plan", { units: [
      { id: "u1", title: "Subtitle copy", comment_ids: [ids[0]], scenes: ["title"], files: [F.title] },
      { id: "u2", title: "Outro URL", comment_ids: [ids[1]], scenes: ["outro"], files: [F.outro] },
      { id: "u3", title: "Boards card label", comment_ids: [ids[2]], scenes: ["features"], files: [F.features] },
      { id: "u4", title: "Headline words", comment_ids: [ids[3]], scenes: ["features"], files: [F.features], after: ["u3"] } ] }));
    await until("the plan in the studio", () => sf.evaluate(() => /0 of 4 fixed/.test(document.getElementById("scrubline-workstrip")?.textContent || "")).catch(() => false));
    await shot("0-plan", 4.3);
    const text = (id) => sf.evaluate((x) => document.getElementById(x)?.textContent ?? null, id);
    const swaps = () => sf.evaluate(() => window.scrubline.sceneReloads || 0);
    const status = (cid) => sf.evaluate((x) => document.querySelector(`[data-thread="${x}"] .sl-status`)?.textContent || "", cid);
    const edit = (rel, from, to) => { const f = path.join(film, "video", rel); const t = fs.readFileSync(f, "utf8"); assert.ok(t.includes(from), rel + " has " + from); fs.writeFileSync(f, t.replace(from, to)); };
    const lat = [];
    const unit = async (id, rel, from, to, el, want, reply) => {
      await call("scrubline_unit_start", { id, owner: "sub-" + id });
      edit(rel, from, to);
      const r = json(await call("scrubline_unit_done", { id, reply, changes: [rel] }));
      assert.ok(r.pushed, id + " is pushed when it's done");
      const t0 = Date.now();
      await until(`${id} in the studio`, async () => (await text(el)) === want, 20000);
      lat.push([id, Date.now() - t0]);
      return r;
    };
    // u1 ∥ u2 (different scenes)
    const s0 = await swaps();
    await Promise.all([unit("u1", F.title, "Boards that plan themselves.", "Boards that plan your week.", "title-sub", "Boards that plan your week.", "Made the subtitle concrete."),
                       unit("u2", F.outro, ">northstar.example<", ">northstar.example/start<", "outro-url", "northstar.example/start", "Added /start to the URL.")]);
    await shot("1-two-parallel", 9.3);
    assert.equal(await text("feat-t-board"), "Boards", "u3 isn't in yet"); assert.ok((await swaps()) >= s0 + 2);
    // u3, then u4 (same scene): the studio shows u3 on its own first
    await call("scrubline_unit_start", { id: "u3" });
    await until("Claude is on it", async () => /Claude is on it/.test(await status(ids[2])));
    edit(F.features, ">Boards<", ">Roadmaps<");
    json(await call("scrubline_unit_done", { id: "u3", reply: "Renamed the card." }));
    { const t0 = Date.now(); await until("u3 in the studio", async () => (await text("feat-t-board")) === "Roadmaps"); lat.push(["u3", Date.now() - t0]); }
    assert.equal(await text("feat-w0"), "PLAN.", "u4 isn't in yet: the picture changed for u3 alone");
    await until("fixed", () => sf.evaluate((x) => (window.scrubline.state.comments || []).find((c) => c.id === x)?.status === "fixed", ids[2]));   // (the Open filter hides it now)
    await shot("2-third", 4.3);
    const s3 = await swaps();
    await unit("u4", F.features, ">PLAN.<", ">PLAN IT.<", "feat-w0", "PLAN IT.", "Headline now says PLAN IT.");
    assert.ok((await swaps()) > s3, "u4 swapped its scene again");
    await until("4 of 4", () => sf.evaluate(() => /4 of 4/.test(document.getElementById("scrubline-workstrip")?.textContent || "")));
    await shot("3-all", 4.3);
    // four commits on GitHub, each with only its unit's files; the page never reloaded; the reviewer's held edit is intact
    const commits = run(bare, "log", "--format=%H%x00%s", `${head0}..refs/heads/${BRANCH}`).split("\n").map((l) => l.split("\0")).filter(([, x]) => /\(fixes comment /.test(x));
    assert.equal(commits.length, 4);
    const own = [F.title, F.outro, F.features, F.features];
    for (const [sha, subj] of commits) {
      const i = ids.findIndex((x) => subj.includes(x)), files = run(bare, "show", "--name-only", "--format=", sha).split("\n").filter(Boolean);
      assert.ok(files.includes("video/" + own[i]) && files.every((f) => ["video/" + own[i], "video/.scrubline/work.json", "video/.scrubline/comments.json"].includes(f)), `${subj}: ${files.join(", ")}`);
    }
    assert.ok(!fs.existsSync(path.join(film, ".git", "index.lock")));
    assert.ok(await sf.evaluate(() => window.__sameDocument === true) && await pg.evaluate(() => window.__sameDocument === true), "scenes were swapped in place: the studio never reloaded");
    assert.match(await pg.textContent("#b-savestate"), /unsaved/, "the reviewer's held edit is still pending");
    const t0 = run(bare, "rev-parse", `refs/heads/${BRANCH}`); await pg.click("#b-savenow");
    await until("saved", () => run(bare, "rev-parse", `refs/heads/${BRANCH}`) !== t0);
    assert.equal(JSON.parse(remoteFile("video/overrides.json")).tokens["--brand-accent"], "#ff8800", "the held edit, merged and committed");
    assert.match(remoteFile("video/compositions/02-features.html"), />PLAN IT\.</, "Claude's units are untouched by it");
    for (const id of ids) assert.equal(JSON.parse(remoteFile("video/.scrubline/comments.json")).find((c) => c.id === id).status, "fixed");
    await c17.close();
    console.log(`17 units: 4 commits (u1 ∥ u2, then u3 → u4), each only its files ✓ · studio swapped each scene in place, ${await (async () => "no page reload")()} ✓ · strip 0 → 4 of 4 ✓ · comment: Claude is on it → Fixed ✓ · held edit kept and saved after ✓ · unit done → shown in the studio: ${lat.map(([u, ms]) => `${u} ${ms} ms`).join(", ")}`);
  }
  // ------------------------------------------------------------------ 18. Export on the repository's own GitHub Actions
  {
    const c18 = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    await c18.addInitScript((b) => { if (location.origin === b) try { localStorage.setItem("scrubline.auth", JSON.stringify({ kind: "pat", access: "github_pat_export" })); } catch {} }, srv.broker);
    const pg = await studio(c18, STUDIO + "&xpoll=0.3"); const sf = await loaded(pg);
    const panel = () => pg.textContent(".xp");
    const openPanel = async () => { await pg.click("#b-export"); await pg.waitForSelector(".xp-ver"); };
    const closePanel = () => pg.click(".xp [data-x]");
    const shot = async (n) => { if (process.env.SCRUBLINE_SHOTS) await pg.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, "x-" + n + ".png") }); };
    const head18 = run(bare, "rev-parse", `refs/heads/${BRANCH}`);
    const hasWF = () => { try { return run(bare, "show", "main:.github/workflows/scrubline-render.yml"); } catch { return null; } };
    // missing permissions, in plain words: what to approve
    gh.setActions("noActions"); await openPanel();
    assert.match(await panel(), /Your token needs “Actions: Read and write” on example\/film/); assert.ok(!(await pg.isVisible(".xp [data-start]")), "no Export button without Actions");
    await closePanel();
    gh.setActions("noWorkflows"); await openPanel();
    assert.match(await panel(), /Or set up exports on GitHub Actions/); assert.match(await panel(), /\.github\/workflows\/scrubline-render\.yml/);
    // ... and before it, the way that adds nothing to the repository: a prompt for Claude Code or Codex, with a copy button
    assert.ok(await pg.evaluate(() => { const c = document.getElementById("xp-chat"), s = document.querySelector(".xp [data-setup]"); return !!c && !!(c.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING); }), "the chat prompt comes first");
    const prompt = () => pg.inputValue("#xp-prompt");
    assert.equal(await prompt(), `/scrubline:export example/film@${head18.slice(0, 7)} video landscape ${BRANCH}`, "one short command: repo@version, project, format, round");
    assert.match(await pg.textContent("#xp-chat pre"), /\/plugin marketplace add incognitoluke\/Scrubline/);
    await pg.click('[data-agent="codex"]'); assert.match(await prompt(), /^\/scrubline:export example\/film@/);
    assert.match(await pg.textContent("#xp-chat pre"), /codex plugin marketplace add incognitoluke\/Scrubline/);
    await c18.grantPermissions(["clipboard-read", "clipboard-write"], { origin: srv.broker });
    await pg.click("[data-copy-prompt]"); await until("copied", async () => /Copied/.test(await pg.textContent("#xp-copied")));
    assert.equal(await pg.evaluate(() => navigator.clipboard.readText()), await prompt());
    await pg.click('[data-agent="claude"]');
    await shot("0-chat-prompt");
    await pg.click(".xp-card:not(.xp-chat) summary"); assert.match(await pg.textContent(".xp-card:not(.xp-chat) pre"), /workflow_dispatch:[\s\S]*export_id/, "the file is shown before it's added");
    await shot("1-setup");
    await pg.click(".xp [data-setup]"); await pg.waitForSelector("#xp-msg:not(:empty)");
    assert.match(await pg.textContent("#xp-msg"), /“Workflows: Read and write”/); assert.equal(hasWF(), null);
    await closePanel();
    // a protected default branch: the workflow goes into a pull request instead
    gh.setActions("ok"); gh.setProtected(true); await openPanel(); await pg.click(".xp [data-setup]");
    await pg.waitForSelector(".xp-card:has-text('is protected')");
    assert.equal(hasWF(), null); assert.ok(gh.pulls.some((x) => x.head === "scrubline/setup-exports" && x.base === "main"), "a pull request with the workflow");
    assert.ok(run(bare, "show", "scrubline/setup-exports:.github/workflows/scrubline-render.yml").includes("Scrubline render"));
    await closePanel(); gh.setProtected(false);
    // set up: one click commits the workflow to main (the staged file, pinned to a Scrubline ref)
    await openPanel(); await pg.click(".xp [data-setup]"); await pg.waitForSelector(".xp [data-start]");
    const wf = hasWF(); assert.ok(wf && /run-name: "Scrubline export \$\{\{ inputs\.export_id \}\}"/.test(wf) && !wf.includes("__SCRUBLINE_REF__"), "the workflow is on main");
    assert.match(run(bare, "log", "-1", "--format=%s", "main"), /^Scrubline: set up exports/);
    assert.match(await panel(), /on GitHub Actions/, "an estimate");
    // with Export ready, the chat prompt is still there, under the Export button, and follows the format picked
    assert.match(await pg.textContent("#xp-chat > b"), /Or render it in a chat with Claude Code or Codex/);
    await pg.click('.xp input[name="xp-fmt"][value="vertical"]'); assert.match(await prompt(), / video vertical scrubline\//);
    await pg.click('.xp input[name="xp-fmt"][value="landscape"]'); assert.match(await prompt(), / video landscape scrubline\//);
    await shot("0-chat-under-export");
    // and the quick draft in this browser, said plainly to be lower quality than an export
    assert.match(await pg.textContent("#xp-draft"), /Or record a quick draft in this browser[\s\S]*It’s lower quality than an export with Claude, Codex or GitHub Actions/);
    assert.ok(await pg.isVisible("#xp-draft [data-draft]") || /Chrome or Edge/.test(await pg.textContent("#xp-draft")));
    // dispatch, progress, ready
    gh.setRunStep(350); const nRuns = gh.runs.length;
    await pg.click(".xp [data-start]");
    await until("dispatched", () => gh.runs.length === nRuns + 1);
    const run18 = gh.runs.at(-1);
    assert.equal(run18.inputs.sha, head18); assert.equal(run18.inputs.project, "video"); assert.equal(run18.inputs.format, "landscape"); assert.match(run18.inputs.export_id, /^[0-9a-f]{16}$/);
    const stages = new Set();
    await until("ready", async () => { const t = await pg.textContent(".xp"); for (const s of ["Starting on GitHub Actions", "Preparing the runner", "Rendering", "Uploading"]) if (t.includes(s)) stages.add(s); if (/left/.test(t)) stages.add("eta"); return pg.isVisible(".xp [data-dl]"); }, 30000);
    assert.ok(stages.has("Rendering") && stages.has("Preparing the runner") && stages.has("eta"), "progress: " + [...stages].join(", "));
    await shot("2-ready");
    const body = `FAKE-MP4 ${head18} landscape ${run18.inputs.export_id}`;
    assert.match(await panel(), /This version.*video-landscape-review-film-[0-9a-f]{7}\.mp4/s); assert.match(await panel(), /by reviewer/);
    // download: into a Blob through the API when the asset host allows it (CORS) ...
    const grab = async (p) => { const d = await new Promise((ok) => { p.on("download", ok); c18.on("page", (x) => x.on("download", ok)); p.click(".xp [data-dl]"); }); return { name: d.suggestedFilename(), text: fs.readFileSync(await d.path(), "utf8"), url: d.url() }; };
    gh.setAssetCORS(true);
    const d1 = await grab(pg);
    assert.equal(d1.text, body); assert.match(d1.url, /^blob:/); assert.match(d1.name, /^video-landscape-review-film-[0-9a-f]{7}\.mp4$/);
    // ... else (GitHub today: no Access-Control-Allow-Origin) GitHub's own download link, in a new tab
    gh.setAssetCORS(false);
    const pg2 = await studio(c18, STUDIO + "&xpoll=0.3"); await loaded(pg2); await pg2.click("#b-export"); await pg2.waitForSelector(".xp [data-dl]");
    const d2 = await grab(pg2);
    assert.equal(d2.text, body); assert.match(d2.url, /_release-download\//); await pg2.close();
    // reuse: the same sha and format downloads the existing asset; no new run
    assert.equal((await pg.textContent(".xp [data-start]")).trim(), "Download (already exported)");
    const d3 = await grab(pg); assert.equal(d3.text, body); assert.equal(gh.runs.length, nRuns + 1, "reused, not rendered again");
    await closePanel();
    // an earlier version, from the studio (the frame only asks the broker to open its panel), cancelled while it runs
    const older = run(bare, "rev-parse", `refs/heads/${BRANCH}~1`);
    gh.setRunStep(2000);
    await sf.evaluate((x) => window.scrublineHosted.exportOpen({ sha: x, label: "Round 1" }), older); await pg.waitForSelector(".xp [data-start]");
    assert.match(await pg.textContent(".xp-ver"), new RegExp("Round 1 " + older.slice(0, 7)));
    await pg.click(".xp [data-start]"); await pg.waitForSelector(".xp [data-cancel]");
    await until("run found", () => pg.evaluate(() => document.querySelector(".xp a[href*='/actions/runs/']")));
    await pg.click(".xp [data-cancel]"); await pg.waitForSelector(".xp:has-text('Cancelled.')");
    assert.equal(gh.runs.at(-1).conclusion, "cancelled"); assert.equal(gh.runs.at(-1).inputs.sha, older);
    assert.ok(gh.requests.some((x) => x.method === "POST" && /\/actions\/runs\/\d+\/cancel$/.test(x.path) && x.status === 202));
    await closePanel();
    // a render that fails: plain words, and the log on GitHub
    gh.setRunStep(250); gh.setRunFail("Render");
    const older2 = run(bare, "rev-parse", `refs/heads/${BRANCH}~2`);
    await sf.evaluate((x) => window.scrublineHosted.exportOpen({ sha: x }), older2); await pg.waitForSelector(".xp [data-start]"); await pg.click(".xp [data-start]");
    await pg.waitForSelector(".xp:has-text('The render crashed.')", { timeout: 30000 });
    assert.match(await panel(), /It stopped at “Render” on GitHub Actions/); assert.ok(await pg.isVisible(".xp a:has-text('Show the log on GitHub')"));
    await shot("3-failed");
    gh.setRunFail(null); await closePanel();
    // read-only: someone not signed in can download what's exported, but not start one
    const c18r = await browser.newContext({ acceptDownloads: true }); const rp = await studio(c18r, STUDIO); await loaded(rp, { gitTab: false });
    await rp.click("#b-export"); await rp.waitForSelector(".xp [data-dl]");
    assert.match(await rp.textContent(".xp"), /Sign in to export/); assert.ok(!(await rp.isVisible(".xp [data-start]")));
    await c18r.close(); await c18.close();
    // Record a draft, for real: a headed Chromium (tab capture needs a display: Xvfb here) records its own tab, cropped to
    // the studio's picture, while the film plays once; the file is saved from the broker origin
    let draftNote = "skipped (no display for tab capture)";
    {
      let xvfb = null, display = process.env.DISPLAY;
      if (!display && fs.existsSync("/usr/bin/Xvfb")) { const { spawn } = await import("node:child_process"); display = ":" + (90 + Math.floor(Math.random() * 9)); xvfb = spawn("Xvfb", [display, "-screen", "0", "1600x1000x24", "-nolisten", "tcp"], { stdio: "ignore" }); await sleep(800); }
      if (display) {
        const hbOpts = { headless: false, args: ["--auto-accept-this-tab-capture", "--autoplay-policy=no-user-gesture-required"], env: { ...process.env, DISPLAY: display } };
        const hb = await chromium.launch(hbOpts).catch(() => chromium.launch({ ...hbOpts, executablePath: "/opt/pw-browsers/chromium" }));   // as at the top: a preinstalled Chromium
        try {
          const cd = await hb.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
          await cd.addInitScript((b) => { if (location.origin === b) try { localStorage.setItem("scrubline.auth", JSON.stringify({ kind: "pat", access: "github_pat_draft" })); } catch {} }, srv.broker);
          const dp = await studio(cd, STUDIO); const dsf = await loaded(dp);
          await dp.click("#b-export"); await dp.waitForSelector("#xp-draft [data-draft]");
          const got = dp.waitForEvent("download", { timeout: 90000 });
          await dp.click("#xp-draft [data-draft]");
          await dp.waitForSelector("#b-rec:not([hidden])"); assert.ok(!(await dp.isVisible(".xp")), "the panel steps aside while recording");
          await until("recording", async () => /Recording a draft · \d:\d\d \/ 0:10/.test(await dp.textContent("#b-rec")), 20000);
          assert.ok(await dsf.evaluate(() => document.getElementById("scrubline").classList.contains("is-recording") && getComputedStyle(document.querySelector(".scrubline-full")).visibility === "hidden"), "only the picture is on screen");
          const box = await dsf.evaluate(() => { const r = document.getElementById("scrubline-frame").getBoundingClientRect(); return { w: r.width, h: r.height }; });   // Preview's full-size picture
          assert.ok(box.h < 900 - 20, "the picture, not the whole tab");
          const dl = await got, file = await dl.path(), name = dl.suggestedFilename();
          assert.match(name, /^video-landscape-review-film-[0-9a-f]{7}-draft\.(mp4|webm)$/);
          const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", file], { encoding: "utf8" }));
          const v = probe.streams.find((x) => x.codec_type === "video"), secs = +probe.format.duration;
          assert.ok(v && Math.abs(v.width - box.w) <= 4 && Math.abs(v.height - box.h) <= 4, `cropped to the picture (${v && v.width}×${v && v.height} vs ${box.w}×${box.h}), not the whole tab`);
          assert.ok(!(secs > 0) || (secs > 8 && secs < 16), "about the film's length: " + secs);
          await dp.waitForSelector("#xp-draft [data-draft-file]");
          assert.match(await dp.textContent("#xp-draft"), /draft quality/);
          assert.ok(await dsf.evaluate(() => !document.getElementById("scrubline").classList.contains("is-recording") && !document.getElementById("scrubline").classList.contains("is-full")), "the studio's tools are back");
          if (process.env.SCRUBLINE_SHOTS) await dp.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, "x-0-draft-saved.png") });
          draftNote = `${name} ${v.width}×${v.height}${probe.streams.some((x) => x.codec_type === "audio") ? " + audio" : ""}, ${secs > 0 ? secs.toFixed(1) + " s" : "length not in the header"}`;
          await cd.close();
        } finally { await hb.close(); if (xvfb) xvfb.kill(); }
      }
    }
    // what the chat prompt asks for, on the agent's side: in this cloud session, scrubline_export renders a commit from a
    // branch its clone has never fetched, by its short sha as /scrubline:export passes it, and says to hand the MP4 over in the chat
    const other = path.join(tmp, "other18"); run(tmp, "clone", "-q", bare, other);
    for (const [k, v] of [["user.email", "dev@example.com"], ["user.name", "Dev"]]) run(other, "config", k, v);
    run(other, "switch", "-q", "-c", "claude/elsewhere", `origin/${BRANCH}`); fs.writeFileSync(path.join(other, "elsewhere.txt"), "a commit on another branch\n");
    run(other, "add", "-A"); run(other, "commit", "-qm", "Elsewhere"); run(other, "push", "-q", "origin", "claude/elsewhere");
    const far = run(other, "rev-parse", "HEAD");
    assert.throws(() => run(film, "cat-file", "-e", far + "^{commit}"), "the session's clone doesn't have it yet");
    const t18 = Date.now();
    const xr = json(await client.callTool({ name: "scrubline_export", arguments: { sha: far.slice(0, 7), format: "landscape" } }, undefined, { timeout: 15 * 60000 }));
    assert.equal(xr.exports[0].sha, far); assert.ok(xr.exports[0].file && fs.statSync(xr.exports[0].file).size > 10000, "an MP4 in the session");
    assert.match(xr.hosted, /give it to them in the chat/);
    console.log(`18 export: missing Actions / Workflows permissions named ✓ · protected main → pull request ✓ · set up: the workflow committed to main ✓ · dispatch (sha, project, format, id) ✓ · progress ${[...stages].join(" → ")} ✓ · download: Blob (CORS) ✓, GitHub link (no CORS) ✓ · reuse ✓ · cancel ✓ · failure with the log ✓ · reader downloads, can't start ✓ · chat prompt (Claude Code, Codex, copy, follows the format) ✓ · draft in this browser: ${draftNote} ✓ · scrubline_export of a commit on an unfetched branch: ${xr.exports[0].name} in ${Math.round((Date.now() - t18) / 1000)} s ✓`);
  }
  // ------------------------------------------------------------------ 19. Permissions: what the Scrubline app can do on each account
  {
    const DASH = `${srv.broker}/?` + TEST("").slice(1);
    const tok = gh.issueToken();                                          // an App user token, as after "Continue with GitHub"
    const appCtx = async (viewport = { width: 1440, height: 900 }) => { const c = await browser.newContext({ viewport });
      await c.addInitScript(([b, t]) => { if (location.origin === b) try { localStorage.setItem("scrubline.auth", JSON.stringify({ kind: "app", access: t })); } catch {} }, [srv.broker, tok]); return c; };
    const shot = async (pg, n, full = true) => { if (process.env.SCRUBLINE_SHOTS) await pg.screenshot({ path: path.join(process.env.SCRUBLINE_SHOTS, "p-" + n + ".png"), fullPage: full }); };
    const FULL = gh.APP_SET, NO_ACTIONS = { contents: "write", metadata: "read", pull_requests: "write" };
    const ME = { id: 8, account: { login: "reviewer", type: "User" }, repository_selection: "all", repos: [] };
    const ORG = { id: 7, account: { login: "example", type: "Organization" }, repository_selection: "selected", repos: "all" };
    const ORG_URL = "https://github.com/organizations/example/settings/installations/7";
    try {
      // a) every permission approved: every feature works, on both accounts
      gh.setInstallations([{ ...ME, permissions: FULL }, { ...ORG, permissions: FULL }]);
      const c1 = await appCtx(); const p1 = await studio(c1, DASH);
      await p1.waitForSelector("#d-groups .sl-prow");
      await p1.click("#b-account"); assert.ok(await p1.isVisible("#b-perms"), "the account menu has Permissions");
      await p1.click("#b-perms"); await p1.waitForSelector(".d-perm");
      assert.equal(new URL(p1.url()).hash, "#permissions");
      assert.equal(await p1.locator(".d-perm").count(), 2, "one row per installation: the user's account and the organisation");
      for (const id of [8, 7]) {
        assert.equal(await p1.locator(`#d-perm-${id} .d-perm__f`).count(), 2, "two features (Create a repo for me isn't built: not shown)");
        assert.equal(await p1.locator(`#d-perm-${id} .d-perm__f.is-ok`).count(), 2);
        assert.equal(await p1.textContent(`#d-perm-${id} [data-status]`), "Everything works");
        assert.equal(await p1.locator(`#d-perm-${id} a:has-text('Approve new permissions')`).count(), 0, "nothing to approve");
      }
      assert.match(await p1.textContent("#d-perm-8 .d-perm__who"), /Your account · All repositories/);
      await until("the selected repositories counted", async () => /Organization · 10 selected repositories/.test(await p1.textContent("#d-perm-7 .d-perm__who")), 8000).catch(async (e) => { throw new Error(e.message + ": " + JSON.stringify(await p1.textContent("#d-perm-7 .d-perm__who"))); });
      assert.equal(await p1.getAttribute("#d-perm-7 a:has-text('Choose repositories')", "href"), ORG_URL);
      assert.equal(await p1.getAttribute("#d-perm-8 a:has-text('Choose repositories')", "href"), "https://github.com/settings/installations/8");
      assert.equal(await p1.getAttribute(".d-perm-actions a:has-text('Add another account')", "href"), "https://github.com/apps/scrubline-test/installations/new");
      await shot(p1, "1-all-working");
      await c1.close();

      // b) the App now asks for Actions and Workflows; the organisation hasn't approved the update
      gh.setInstallations([{ ...ME, permissions: FULL }, { ...ORG, permissions: NO_ACTIONS }]);
      const c2 = await appCtx(); await c2.grantPermissions(["clipboard-read", "clipboard-write"], { origin: srv.broker });
      // Home: a card, before anyone tries to export
      const home = await studio(c2, DASH); await home.waitForSelector("#d-permcard-in");
      assert.match(await home.textContent("#d-permcard-in"), /Scrubline needs your OK on GitHub[\s\S]*example: Export MP4 on GitHub needs approval \(Only an owner of example can approve this\.\)/);
      assert.equal(await home.getAttribute("#d-permcard-in a", "href"), "#permissions&account=example");
      await shot(home, "2-home-card", false);
      // the studio: Export is off before anything starts, with the reason and a link to the panel, filtered to this account
      const actions0 = gh.requests.length;
      const st = await studio(c2, STUDIO); const sf19 = await loaded(st);
      await until("Export checked before acting", () => st.evaluate(() => document.getElementById("b-export").disabled));
      assert.ok(await st.isVisible("#b-export-why")); assert.match(await st.textContent("#b-export-why"), /Needs approval/);
      assert.match(await st.getAttribute("#b-export", "title"), /Export runs on your repo’s GitHub Actions, so Scrubline needs permission to start and read those runs\./);
      assert.match(await st.getAttribute("#b-export-why", "href"), /^\/\?.*#permissions&account=example$/);
      assert.equal(await st.getAttribute("#b-export-why", "target"), "_blank");
      // the frame's own Export (a version in Versions) opens the broker's panel: no Export button, the reason, the panel link; never a failed run
      await sf19.evaluate(() => window.scrublineHosted.exportOpen({}));
      await st.waitForSelector(".xp-ver");
      assert.ok(!(await st.isVisible(".xp [data-start]")), "no Export button while Actions isn't approved");
      assert.match(await st.textContent("#xp-why"), /Export needs your OK on GitHub first\. Needs Actions: Read and write and Workflows: Read and write\./);
      assert.match(await st.getAttribute(".xp [data-fix]", "href"), /#permissions&account=example$/);
      assert.ok(!gh.requests.slice(actions0).some((r) => /\/actions\//.test(r.path)), "nothing on GitHub Actions was even asked for");
      assert.ok(!(await st.textContent("body")).includes("Settings → Applications"), "no bare GitHub-settings message");
      await shot(st, "3-studio-export-blocked", false);
      await st.click(".xp [data-x]");
      // the link opens the panel, filtered to example
      const [panel] = await Promise.all([c2.waitForEvent("page"), st.click("#b-export-why")]);
      panel.on("pageerror", (e) => errors.push(e.message));
      await panel.waitForSelector(".d-perm");
      assert.equal(await panel.locator(".d-perm").count(), 1, "filtered to the repository's installation");
      assert.match(await panel.textContent(".d-perm-filter"), /Showing example only\./);
      const ex = "#d-perm-7 [data-feature=export]";
      assert.equal(await panel.getAttribute(ex, "class"), "d-perm__f is-approve");
      assert.match(await panel.textContent(ex), /Needs approval[\s\S]*Needs Actions: Read and write and Workflows: Read and write\. Export runs on your repo’s GitHub Actions, so Scrubline needs permission to start and read those runs\./);
      assert.equal(await panel.locator("#d-perm-7 .d-perm__f.is-ok").count(), 1, "comments and studio edits still work");
      assert.match(await panel.textContent("#d-perm-7 .d-perm__pending"), /Scrubline now asks for Actions: Read and write, Workflows: Read and write/);
      assert.equal(await panel.getAttribute("#d-perm-7 a:has-text('Approve new permissions')", "href"), ORG_URL, "Approve opens the installation's own page");
      // c) an organisation the user may not own: who can approve, and the exact link to send them
      assert.match(await panel.textContent("#d-perm-7 .d-perm__owner"), /Only an owner of example can approve this\./);
      assert.equal(await panel.textContent("#d-perm-7 .d-perm__url"), ORG_URL);
      await panel.click("#d-perm-7 [data-copy]");
      await until("copied", async () => /Copied/.test(await panel.textContent("#d-perm-7 [data-copied]")));
      assert.equal(await panel.evaluate(() => navigator.clipboard.readText()), ORG_URL);
      await shot(panel, "4-needs-approval-org");
      // d) the owner approves on GitHub; coming back to the tab checks again and clears the warning
      gh.approveUpdate(7);
      await sleep(3100);                                                  // the panel re-checks at most every 3 s
      await panel.evaluate(() => window.dispatchEvent(new Event("focus")));
      await panel.waitForSelector(".d-permupdated");
      assert.match(await panel.textContent(".d-permupdated"), /Permissions updated\. Export MP4 on GitHub works now in example\./);
      assert.equal(await panel.getAttribute(ex, "class"), "d-perm__f is-ok");
      assert.equal(await panel.locator("#d-perm-7 .d-perm__owner").count(), 0); assert.equal(await panel.textContent("#d-perm-7 [data-status]"), "Everything works");
      await shot(panel, "5-updated");
      await sleep(5100);                                                  // the studio re-checks at most every 5 s
      await st.bringToFront(); await st.evaluate(() => window.dispatchEvent(new Event("focus")));
      await until("the studio's Export is back", () => st.evaluate(() => !document.getElementById("b-export").disabled));
      assert.ok(!(await st.isVisible("#b-export-why")));
      assert.match(await st.textContent("#b-toast"), /Permissions updated\. Export MP4 on GitHub works now\./);
      await c2.close();

      // e) a pasted token: no installations to read, so say what it needs instead of an empty panel
      const c3 = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await c3.addInitScript((b) => { if (location.origin === b) try { localStorage.setItem("scrubline.auth", JSON.stringify({ kind: "pat", access: "github_pat_perms" })); } catch {} }, srv.broker);
      const n3 = gh.requests.length;
      const p3 = await studio(c3, DASH + "#permissions"); await p3.waitForSelector("#d-perm-token");
      assert.equal(await p3.textContent("#d-perm-token h2"), "You’re signed in with a pasted token.");
      assert.match(await p3.textContent("#d-perm-token"), /GitHub doesn’t show them to Scrubline/);
      assert.equal(await p3.locator(".d-perm-need li").count(), 2);
      assert.match(await p3.textContent(".d-perm-need"), /Export MP4 on GitHubActions: Read and write and Workflows: Read and write/);
      assert.ok(!gh.requests.slice(n3).some((r) => r.path.startsWith("/user/installations") || r.path.startsWith("/apps/")), "nothing to ask GitHub for a token");
      assert.ok(await p3.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scroll on a phone");
      await shot(p3, "6-pasted-token");
      await c3.close();
      // and an App sign-in on no account yet: a way to add one, not an empty list
      gh.setNoInstallations(true);
      const c4 = await appCtx({ width: 390, height: 844 }); const p4 = await studio(c4, DASH + "#permissions"); await p4.waitForSelector("#d-perm-none");
      assert.match(await p4.textContent("#d-perm-none"), /Scrubline isn’t on any account yet\./);
      assert.equal(await p4.getAttribute("#d-perm-none a", "href"), "https://github.com/apps/scrubline-test/installations/new");
      await shot(p4, "7-no-installations");
      await c4.close(); gh.setNoInstallations(false);
      // only Workflows missing, and the workflow is already on main (section 18): Export still works (Workflows only adds the file)
      gh.setInstallations([{ ...ORG, permissions: { contents: "write", metadata: "read", pull_requests: "write", actions: "write" } }]);
      const c7 = await appCtx(); const p7 = await studio(c7, STUDIO); await loaded(p7);
      await until("checked", () => p7.evaluate(() => window.__scrublineBroker && !document.getElementById("b-export").disabled));
      await sleep(500); assert.ok(!(await p7.isVisible("#b-export-why")), "Export stays on");
      await p7.click("#b-export"); await p7.waitForSelector(".xp [data-start]");
      await c7.close(); gh.setInstallations(null);
      console.log("19 permissions: all approved → every feature works ✓ · Actions not approved → Export needs approval, the installation's link ✓ · Home card ✓ · studio Export off before acting, link to the panel (filtered) ✓ · org: only an owner can approve, link copied ✓ · approved on GitHub → focus re-check clears it (panel and studio) ✓ · pasted token explained ✓ · no installation ✓ · only Workflows missing with the workflow set up: Export on ✓");
    } finally { gh.setInstallations(null); gh.setAppPermissions(gh.APP_SET); gh.setNoInstallations(false); }
  }
  assert.deepEqual(errors, [], "no page errors");
  const bad = await client.callTool({ name: "scrubline_open", arguments: { repo: (() => { const d = path.join(tmp, "lonely"); copySample(d, { recursive: true }); run(d, "init", "-q"); return d; })(), mode: "github" } });
  assert.ok(bad.isError && /GitHub/.test(bad.content[0].text));
  console.log("OK");
} finally {
  await browser?.close();
  await client.close();
  await gh.close(); await srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(0);
