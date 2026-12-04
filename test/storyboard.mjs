// Storyboard, end to end (skills/storyboard): a video from scratch. A fresh repo with an empty Hyperframes project (no scenes yet),
// opened in local mode with the official MCP client; Claude writes a still storyboard (scrubline_storyboard), the person sees it in
// the studio's Storyboard tab, comments on a frame, Claude revises it and replies, the person approves, and the Studio tab takes over.
//
//   npm run test:storyboard  [-- out.png]
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const shot = process.argv[2] || null;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-sb-"));
const repo = path.join(tmp, "launch"), proj = path.join(repo, "film");
fs.mkdirSync(proj, { recursive: true });
fs.writeFileSync(path.join(proj, "index.html"), `<!doctype html>
<html><head><meta charset="utf-8"><title>Orbit launch</title></head>
<body><div id="main" data-composition-id="main" data-width="1920" data-height="1080" data-duration="12"></div></body></html>
`);
fs.writeFileSync(path.join(repo, "README.md"), "# launch\n");
const sh = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8" }).trim();
sh("init", "-q", "-b", "main"); sh("config", "user.email", "sb@example.com"); sh("config", "user.name", "Storyboard");
sh("add", "-A"); sh("commit", "-qm", "initial");

const client = new Client({ name: "scrubline-storyboard", version: "0.0.1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, "..", "src", "mcp.mjs")],
  env: { ...process.env, CLAUDE_CODE_REMOTE: "", SCRUBLINE_MODE: "local", SCRUBLINE_PORT: "4393", SCRUBLINE_AUTO_THUMB: "0", SCRUBLINE_HOME: tmp }, stderr: "inherit" }));
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(`${name}: ${r.content[0].text}`); return r; };
const raw = (r) => r.content.find((c) => c.type === "text").text;
const json = (r) => JSON.parse(raw(r));
const svg = (bg, title) => `<svg viewBox="0 0 1920 1080" width="1920" height="1080"><rect width="1920" height="1080" fill="${bg}"/><circle cx="1500" cy="420" r="220" fill="#ffd34d"/><text x="160" y="560" font-family="sans-serif" font-size="120" fill="#fff">${title}</text></svg>`;
const frames = (v) => [
  { id: "hook", title: "Hook: the night sky", caption: "Stars drift; a line reads “Ever lost track of what's up there?”", duration: 3, svg: svg("#0b1a3a", "Ever lost track?") },
  { id: "app", title: "Meet Orbit", caption: v === 1 ? "The app on a phone, the sky map glowing." : "The app on a phone, the sky map glowing, a constellation tapped.", duration: 4, svg: svg(v === 1 ? "#13284f" : "#1d3d74", "Meet Orbit") },
  { id: "feature", title: "Point and know", caption: "Point the phone up: names appear over each star.", duration: 3, svg: svg("#22305e", "Point and know") },
  { id: "cta", title: "Download", caption: "Logo, “Orbit. Free today.”", duration: 2, svg: svg("#0b1a3a", "Orbit. Free today.") },
];

let browser;
try {
  const ins = client.getInstructions() || "";
  assert.match(ins, /storyboard it first/i, "the method says: a new video is storyboarded first");
  const tools = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(tools.includes("scrubline_storyboard"), "the tool is listed");

  const open = json(await call("scrubline_open", { repo, project: "film", open_browser: false }));
  console.log("studio:", open.studio_link);
  const none = json(await call("scrubline_storyboard"));
  assert.equal(none.storyboard, null, "no storyboard yet");

  // nothing that runs or reaches out in a frame's picture
  const bad = await client.callTool({ name: "scrubline_storyboard", arguments: { frames: [{ id: "x", title: "x", caption: "x", duration: 1, svg: `<svg><script>alert(1)</script></svg>` }] } });
  assert.ok(bad.isError && /still picture/.test(bad.content[0].text), "an svg with a script is refused");
  assert.ok(!fs.existsSync(path.join(proj, ".scrubline", "storyboard.json")), "and nothing was written");

  const t0 = Date.now();
  const v1 = json(await call("scrubline_storyboard", { title: "Orbit launch", frames: frames(1) }));
  assert.equal(v1.version, 1); assert.equal(v1.frames, 4); assert.equal(v1.total_seconds, 12);
  assert.match(v1.commit, /Scrubline: storyboard v1 \(4 frames\)/);
  const files = sh("show", "--name-only", "--format=", "HEAD").split("\n").sort();
  assert.deepEqual(files, ["film/.scrubline/storyboard.json", ...["app", "cta", "feature", "hook"].map((f) => `film/.scrubline/storyboard/${f}.svg`)], "the commit holds the storyboard only");
  assert.match(sh("branch", "--show-current"), /^scrubline\//, "on Scrubline's own branch");
  console.log(`storyboard v1: ${v1.frames} frames, committed in ${Date.now() - t0} ms ✓`);

  // the studio: the Storyboard tab opens by itself, frame by frame
  const { chromium } = createRequire(import.meta.url)("playwright");
  browser = await chromium.launch().catch(() => chromium.launch({ executablePath: "/opt/pw-browsers/chromium" }));
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(open.studio_link);
  await page.waitForSelector("#scrubline-sb .scrubline-sb__card", { timeout: 15000 });
  assert.equal(await page.locator(".scrubline-sb__card").count(), 4, "four frames");
  await page.waitForFunction(() => [...document.querySelectorAll(".scrubline-sb__thumb img")].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 10000 });
  assert.equal(await page.locator(".scrubline-sb__state").innerText(), "Ready for review");
  assert.ok(await page.locator("#scrubline-bar [data-mode-seg] [data-sb-mode='studio']").isVisible(), "the Storyboard | Studio toggle, in the top bar");
  const bar = await page.locator("#scrubline-bar").boundingBox(), seg = await page.locator("#scrubline-bar [data-mode-seg]").boundingBox();
  assert.ok(Math.abs(seg.x + seg.width / 2 - (bar.x + bar.width / 2)) < 2, "centred in the bar");
  console.log("studio: Storyboard tab with 4 frames and their pictures ✓");

  // every card the same size
  const sizes = await page.$$eval(".scrubline-sb__card", (cs) => cs.map((c) => [Math.round(c.getBoundingClientRect().width), Math.round(c.getBoundingClientRect().height)]));
  assert.ok(sizes.every(([w, h]) => w === sizes[0][0] && h === sizes[0][1]), "cards are all the same size: " + JSON.stringify(sizes));

  // the person opens frame 2, draws a box around the sun and comments
  await page.click("[data-sb-frame='app']");
  await page.waitForSelector(".scrubline-sbm [data-sbm-draw].is-on");
  assert.match(await page.locator("[data-sbm-title]").innerText(), /Meet Orbit/);
  await page.click("[data-sbm-tool='box']"); await page.click("[data-sbm-color='yellow']");
  const r = await page.locator("[data-sbm-draw]").boundingBox();
  const at = (fx, fy) => [r.x + fx * r.width, r.y + fy * r.height];
  await page.mouse.move(...at(0.66, 0.18)); await page.mouse.down(); await page.mouse.move(...at(0.75, 0.3), { steps: 4 }); await page.mouse.move(...at(0.9, 0.6), { steps: 4 }); await page.mouse.up();
  await page.click("[data-sbm-tool='pen']");
  await page.mouse.move(...at(0.1, 0.7)); await page.mouse.down(); for (let i = 1; i <= 8; i++) await page.mouse.move(...at(0.1 + i * 0.04, 0.7 + (i % 2) * 0.02)); await page.mouse.up();
  assert.equal(await page.locator("[data-sbm-count]").innerText(), "2 marks on the frame");
  await page.keyboard.press("ControlOrMeta+z");
  assert.equal(await page.locator("[data-sbm-count]").innerText(), "1 mark on the frame", "undo takes back the last mark");
  if (shot) await page.screenshot({ path: shot.replace(/\.png$/, "-modal.png") });
  await page.fill("[data-sbm-form] textarea", "Make this a phone showing the sky map, not a sun.");
  await page.click("[data-sbm-form] button[type=submit]");
  await page.waitForSelector(".scrubline-sbm [data-sbm-thread] .scrubline-sb__c");
  assert.equal(await page.locator("[data-sbm-marks] rect").count(), 1, "the sent box shows on the frame");
  assert.equal(await page.locator("[data-sbm-count]").innerText(), "⌘/Ctrl + Enter", "the draft is cleared");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".scrubline-sbm"));
  assert.equal(await page.locator("[data-sb-frame='app'] .scrubline-sb__marks rect").count(), 1, "the card shows the mark too");
  assert.match(await page.locator("[data-sb-frame='app'] .scrubline-sb__foot").innerText(), /1 comment · 1 open/);
  const cs = JSON.parse(fs.readFileSync(path.join(proj, ".scrubline", "comments.json"), "utf8"));
  const c = cs.find((x) => x.target === "storyboard:app");
  assert.ok(c && c.request.type === "storyboard" && c.request.version === 1 && c.x === null, "a storyboard comment, on its frame");
  assert.equal(c.marks.length, 1); assert.equal(c.marks[0].kind, "box"); assert.equal(c.marks[0].color, "yellow");
  assert.ok(Math.abs(c.marks[0].pts[0][0] - 0.66) < 0.01 && Math.abs(c.marks[0].pts[1][1] - 0.6) < 0.01, "the box in frame fractions");
  assert.match(raw(await call("scrubline_comments")), /No open comments\. \(1 open storyboard comment/, "kept out of the film's comments");
  const read = json(await call("scrubline_storyboard"));
  assert.equal(read.approved, false); assert.equal(read.feedback.length, 1); assert.match(read.feedback[0].frame, /^app \(Meet Orbit\)/);
  const mk = read.feedback[0].drawn_on_the_frame[0];
  assert.ok(Math.abs(mk.area.x - 1267) < 20 && Math.abs(mk.area.y + mk.area.height - 648) < 20, "Claude gets the box in frame pixels: " + mk.says);
  // a bad drawing is refused by the server
  const bad2 = await page.evaluate(async () => (await fetch("/api/comments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ t: 0, format: "landscape", target: "storyboard:app", text: "x", marks: [{ kind: "pen", pts: [[2, 0]] }] }) })).status);
  assert.equal(bad2, 400, "marks outside the frame are refused");
  console.log("equal cards · modal: box drawn, comment sent, marks on frame and card · Claude gets the box in pixels ✓");

  // Claude revises it: v2, with a reply
  const v2 = json(await call("scrubline_storyboard", { frames: frames(2), replies: [{ id: c.id, reply: "Added the tap on a constellation." }] }));
  assert.equal(v2.version, 2); assert.deepEqual(v2.replied_to, [c.id]);
  await page.waitForFunction(() => /v2/.test(document.querySelector(".scrubline-sb__titles")?.textContent || ""), null, { timeout: 10000 });
  assert.equal(await page.locator(".scrubline-sb__state").innerText(), "Revised");
  await page.click("[data-sb-frame='app']");
  await page.waitForSelector(".scrubline-sbm .scrubline-sb__c.is-fixed");
  await page.click(".scrubline-sbm [data-sb-resolve]");
  await page.waitForSelector(".scrubline-sbm .scrubline-sb__c.is-resolved");
  await page.click("[data-sbm-close]");
  console.log("v2 with Claude's reply, resolved by the person ✓");

  // the person approves; Claude acknowledges and builds
  await page.click("[data-sb-approve]");
  await page.waitForFunction(() => document.querySelector(".scrubline-sb__state")?.textContent.trim() === "Approved", null, { timeout: 10000 });
  const r3 = json(await call("scrubline_storyboard"));
  assert.equal(r3.approved, true, "the studio's Approve reaches Claude"); assert.equal(r3.approval.version, 2);
  if (shot) await page.screenshot({ path: shot });
  const ok = json(await call("scrubline_storyboard", { approve: true }));
  assert.equal(ok.approved, true); assert.match(ok.commit, /storyboard v2 approved/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(proj, ".scrubline", "storyboard.json"), "utf8")).status, "approved");
  await page.click("#scrubline-sb [data-sb-mode='studio']");
  await page.waitForFunction(() => document.getElementById("scrubline-sb").hidden && !document.getElementById("scrubline").classList.contains("is-storyboard"));
  assert.ok(await page.locator("#scrubline-bar [data-mode-seg] [data-sb-mode='sb']").isVisible(), "the toggle stays in the top bar");
  await page.reload();
  await page.waitForSelector("#scrubline-bar [data-mode-seg] [data-sb-mode='studio'][aria-current='true']", { timeout: 15000 });
  assert.ok(await page.locator("#scrubline-sb").isHidden(), "an approved storyboard opens in the Studio");
  assert.deepEqual(errors, [], "no page errors");
  console.log("approved → Studio tab ✓");
  console.log("storyboard: all good");
} finally {
  await browser?.close();
  await client.close();
}
