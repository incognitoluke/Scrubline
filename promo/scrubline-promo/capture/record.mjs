// Records the real Scrubline studio for the promo's studio shots (assets/video/studio-*.mp4).
//
//   node promo/scrubline-promo/capture/record.mjs        (Playwright with Chromium, ffmpeg, git)
//
// It opens the Lumen film (capture/lumen-launch) at its skeleton in the studio from src/studio.mjs, in a throwaway git
// repository, and plays both sides in real time:
//   Claude: the same channels the MCP server uses (.scrubline/work.json units, commits on scrubline/lumen-launch,
//           the studio's comments API for "Claude is on it" and the reply);
//   you:    real clicks, drags and typing in the studio (comment on the frame, Versions → Restore, free transform,
//           Effect Controls keyframes, a text edit, the Assets panel).
// The screencast is cut into one clip per beat of the promo, sped to the length each scene needs.
import fs from "node:fs";
import path from "node:path";
import * as L from "./lib.mjs";

const WORK = path.join(process.env.SCRUBLINE_CAPTURE_TMP || "/tmp", "scrubline-capture");
const OUT = path.join(L.HERE, "..", "assets", "video");
const { proj, finals } = L.makeRepo(path.join(WORK, "repo"));
const repo = path.dirname(proj);
const studio = await L.startStudio(proj);
const { chromium } = L.loadPlaywright();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1.5 });
await ctx.addInitScript(() => { try { localStorage.setItem("scrubline.theme", "dark"); } catch {} });
await ctx.addInitScript(L.CURSOR_SCRIPT);
const page = await ctx.newPage();
page.on("pageerror", (e) => console.error("page error:", e.message));
await page.goto(`${studio.origin}/studio/?t=0`);
await page.waitForFunction(() => window.scrubline?.state?.layers?.length > 0, null, { timeout: 60000 });
await L.sleep(1500);

// ---- helpers: a pointer that glides, the frame's coordinates, the ruler, Claude's side
let mx = 1250, my = 820;
const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
async function glide(x, y, ms = 450) { const x0 = mx, y0 = my, t0 = Date.now(); for (;;) { const u = Math.min(1, (Date.now() - t0) / ms), e = ease(u); await page.mouse.move(x0 + (x - x0) * e, y0 + (y - y0) * e); if (u >= 1) break; await L.sleep(12); } mx = x; my = y; }
async function click(x, y, ms) { await glide(x, y, ms); await L.sleep(90); await page.mouse.down(); await L.sleep(70); await page.mouse.up(); await L.sleep(120); }
async function drag(x, y, dx, dy, ms = 700) { await glide(x, y, 350); await page.mouse.down(); await L.sleep(80); await glide(x + dx, y + dy, ms); await L.sleep(80); await page.mouse.up(); await page.evaluate(() => getSelection().removeAllRanges()); await L.sleep(200); }
const rect = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 }; }, sel);
async function clickEl(sel, ms) { const r = await rect(sel); if (!r) throw new Error("missing " + sel); await click(r.cx, r.cy, ms); }
let RULER = null;   // playhead x at 0 s and at the film's end, measured once (the timeline is at Fit and stays there)
async function rulerX(t) {
  if (!RULER) RULER = await page.evaluate(() => { const at = (t) => { window.scrubline.seek(t); const r = document.getElementById("scrubline-head").getBoundingClientRect(); return r.x + r.width / 2; }; const t0 = window.scrubline.state.cur, a = at(0), b = at(12); window.scrubline.seek(t0); return { a, b }; });
  return RULER.a + (RULER.b - RULER.a) * t / 12;
}
async function seekByRuler(t) { const r = await rect("#scrubline-ruler"); await click(await rulerX(t), r.cy, 420); await L.sleep(150); await page.evaluate((t) => window.scrubline.seek(t), t); await L.sleep(150); }
const handles = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("#scrubline-canvas [data-h]")].map((h) => { const r = h.getBoundingClientRect(); return [h.dataset.h, { x: r.x + r.width / 2, y: r.y + r.height / 2 }]; })));
const api = (p, body) => fetch(studio.origin + "/api/" + p, body ? { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined).then((r) => r.json());
const w = L.workFile(proj);
const write = (f, s) => fs.writeFileSync(path.join(proj, "compositions", f), s);
const checkpoint = (msg) => L.git(repo, "commit", "-q", "--allow-empty", "-m", msg);
const playToggle = () => clickEl("#scrubline-play", 300);

// The comment's fix and the grade Claude tries later (the reviewer restores the round before it).
const orbitFix = finals.orbit.replace('<h2 class="lm-big" id="orb-head">Light, shaped.</h2>', '<h2 class="lm-big lm-grad" id="orb-head">Shape the light.</h2>')
  .replace('{ opacity: 0, z: 400, filter: "blur(20px)" }, { opacity: 1, z: 0, filter: "blur(0px)", duration: 0.6', '{ opacity: 0, z: -900, rotationX: -50, filter: "blur(20px)" }, { opacity: 1, z: 0, rotationX: 0, filter: "blur(0px)", duration: 0.7');
const mono = (s) => s.replace("<style>", "<style>\n    .lm-scene { filter: grayscale(1) contrast(1.15); }");

const rec = await L.startRecording(page, path.join(WORK, "frames"));
try {
  // ── A: Claude builds the film, one unit at a time, while the studio plays ─────────────────────────
  rec.mark("build-0");
  await L.sleep(600);
  w.plan(L.SCENES.map(([cid, , label]) => ({ id: cid, title: { core: "Core: glass cube + title", orbit: "Orbit: card carousel", field: "Field: tile wave + spheres", reveal: "Reveal: ring torus + logo" }[cid], scenes: [cid], files: ["compositions/" + L.SCENES.find((s) => s[0] === cid)[1]] })));
  await L.sleep(1100);
  await playToggle();
  for (const [cid, f] of L.SCENES) {
    w.set(cid, "working"); await L.sleep(800);
    write(f, finals[cid]); L.commit(proj, `Scrubline: ${cid} scene (unit ${cid})`); w.set(cid, "done");
    await L.sleep(1100);
  }
  checkpoint("First cut: four scenes");
  await L.sleep(1200);
  rec.mark("build-1");
  await playToggle();

  // ── B: a comment on the frame; Claude picks it up and fixes it ───────────────────────────────────
  rec.mark("comment-0");
  await seekByRuler(4.7);
  await L.sleep(300);
  await page.keyboard.press("c"); await L.sleep(250);
  const head = await rect("#orb-head");
  await click(head.cx + 60, head.cy, 600); await L.sleep(350);
  await page.locator("#scrubline-compose-text").pressSequentially("Make this pop. Shape the light!", { delay: 45 });
  await L.sleep(250);
  await clickEl("#scrubline-compose-send", 350); await L.sleep(700);
  const c = (await api("comments")).at(-1);
  await page.locator("#scrubline-com button", { hasText: /^All/ }).first().click().catch(() => {});
  w.add({ id: "c-" + c.id, title: "Orbit: punchier headline", comment_ids: [c.id], scenes: ["orbit"], files: ["compositions/02-orbit.html"] });
  await api("comments/" + c.id, { claim: { by: "claude" } }); w.set("c-" + c.id, "working");
  await L.sleep(1700);
  write("02-orbit.html", orbitFix); L.commit(proj, `Scrubline: orbit headline (fixes comment ${c.id})`);
  await api("comments/" + c.id, { reply: "Done: “Shape the light.” in the Lumen gradient, flying in from depth.", author: "claude", status: "fixed" }); w.set("c-" + c.id, "done");
  checkpoint("Second cut: punchier orbit");
  await L.sleep(700);
  await page.evaluate(() => window.scrubline.seek(3.3)); await playToggle(); await L.sleep(1500); await playToggle();
  await L.sleep(500);
  rec.mark("comment-1");

  // ── C: Claude tries a grade; the reviewer restores the round before it ───────────────────────────
  w.add({ id: "grade", title: "Grade: monochrome", files: L.SCENES.map((s) => "compositions/" + s[1]) }); w.set("grade", "working");
  await seekByRuler(1.7);
  for (const [cid, f] of L.SCENES) write(f, mono(cid === "orbit" ? orbitFix : finals[cid]));
  L.commit(proj, "Scrubline: monochrome grade (unit grade)"); w.set("grade", "done"); checkpoint("Third cut: monochrome grade");
  await L.sleep(1800);
  rec.mark("versions-0");
  await clickEl("#scrubline-tab-versions", 500); await L.sleep(700);
  await clickEl('.scrubline-round[data-round="2"] .scrubline-round-h', 500); await L.sleep(800);
  await clickEl('[data-restore-round="2"]', 500); await L.sleep(900);
  await click(...await page.locator("#scrubline-confirm button", { hasText: "Restore this version" }).boundingBox().then((b) => [b.x + b.width / 2, b.y + b.height / 2]), 450);
  await L.sleep(2600);
  rec.mark("versions-1");

  // ── D: hands on: free transform, keyframes, copy, assets ─────────────────────────────────────────
  rec.mark("transform-0");
  await seekByRuler(7.6);
  await clickEl("#fld-head", 500); await L.sleep(600);
  let h = await handles();
  await drag(h.rot.x, h.rot.y, -16, 2, 600);
  h = await handles();
  await drag(h.se.x, h.se.y, 70, 40, 800);
  await L.sleep(900);
  rec.mark("transform-1");

  rec.mark("keys-0");
  await seekByRuler(6.5);
  await clickEl("#fld-s1", 450); await L.sleep(500);
  await page.evaluate(() => { const d = document.querySelector('details[data-grp="kf"]'); if (d && !d.open) d.querySelector("summary").click(); });
  await L.sleep(400);
  await page.evaluate(() => document.querySelector('details[data-grp="kf"]')?.scrollIntoView({ block: "start" }));
  await L.sleep(600);
  await seekByRuler(7.4);
  let s1 = await rect("#fld-s1");
  await drag(s1.cx, s1.cy, -200, 60, 650);
  await seekByRuler(8.4);
  s1 = await rect("#fld-s1");
  await drag(s1.cx, s1.cy, -420, -20, 650);
  await L.sleep(500);
  await page.evaluate(() => window.scrubline.seek(6.3)); await playToggle(); await L.sleep(2000); await playToggle();
  await L.sleep(500);
  rec.mark("keys-1");

  rec.mark("copy-0");
  await seekByRuler(10.8);
  await clickEl("#rev-sub", 450); await L.sleep(600);
  await page.evaluate(() => { const t = document.querySelector('[data-text-id="rev-sub"]'); t && t.scrollIntoView({ block: "center" }); });
  await L.sleep(300);
  await clickEl('[data-text-id="rev-sub"]', 450);
  await page.evaluate(() => { const t = document.querySelector('[data-text-id="rev-sub"]'); t.focus(); t.select(); }); await L.sleep(200);
  await page.keyboard.type("Out now. Everywhere.", { delay: 55 });
  await L.sleep(300); await page.keyboard.press("Tab"); await L.sleep(1100);
  rec.mark("copy-1");

  rec.mark("assets-0");
  await clickEl("#scrubline-tab-assets", 450); await L.sleep(500);
  await clickEl("#scrubline-aused", 400).catch(() => {}); await L.sleep(500);
  await clickEl(".sl-asset:nth-child(1)", 450).catch(() => {}); await L.sleep(800);
  await clickEl(".sl-asset:nth-child(4)", 450).catch(() => {}); await L.sleep(1300);
  rec.mark("assets-1");
} finally {
  const r = await rec.stop();
  await browser.close();
  console.log(`${r.frames.length} frames over ${(r.frames.at(-1).t - r.frames[0].t).toFixed(1)} s`);
  fs.writeFileSync(path.join(WORK, "recording.json"), JSON.stringify(r));
  const spans = Object.fromEntries(r.marks.map((m) => [m.name, (m.t - r.frames[0].t).toFixed(2)])); console.log(JSON.stringify(spans));
  if (!process.env.NO_ENCODE) L.encode(r, OUT, (await import("./encode.mjs")).CLIPS);
  process.exit(0);
}
