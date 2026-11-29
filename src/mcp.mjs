// Scrubline MCP server: Claude's side of an editing session.
//
// scrubline_open picks the GitHub repository and the Hyperframes project in it, puts the work on its own branch
// (scrubline/<project>), and starts a private studio on this computer: the link only works on localhost, with the
// session's secret. Claude edits files on that branch; the studio follows every edit, commit and push live.
//
// As a Claude Code plugin this starts automatically (declared in .claude-plugin/plugin.json). Without the plugin:
//   claude mcp add scrubline -- node /absolute/path/to/scrubline/src/mcp.mjs
// To drive a studio you started yourself with `npm start`, set SCRUBLINE_URL and SCRUBLINE_TOKEN (printed by npm start).
// No dependencies (Playwright is optional, for scrubline_frame).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createServer } from "./mcp-stdio.mjs";
import { createStudio, findProjects, isProject } from "./studio.mjs";
import * as G from "./git.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(path.join(HERE, "..", "package.json"), "utf8")).version;
const text = (v) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const tc = (t) => { const m = Math.floor(t / 60); return `${String(m).padStart(2, "0")}:${(t - m * 60).toFixed(2).padStart(5, "0")}`; };

// ---- the session: one studio per Claude session. External mode drives a studio started with `npm start`.
let S = null;   // { studio?, origin, token, url, repo, project, branch, base }
if (process.env.SCRUBLINE_URL) {
  const origin = process.env.SCRUBLINE_URL.replace(/\/$/, ""), token = process.env.SCRUBLINE_TOKEN || "";
  S = { external: true, origin, token, url: `${origin}/studio/${token ? "?k=" + token : ""}` };
}
const need = () => { if (!S) throw new Error("No Scrubline session yet. Call scrubline_open first (it picks the repo and project, makes the branch and starts the studio)."); return S; };
async function call(p, o = {}) {
  const s = need();
  const r = await fetch(s.origin + "/api/" + p, { ...o, headers: { "Content-Type": "application/json", ...(s.token ? { Authorization: "Bearer " + s.token } : {}) } });
  if (!r.ok) throw new Error(`${p}: HTTP ${r.status} ${await r.text()}`);
  return r.json();
}
function openBrowser(url) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try { const p = spawn(cmd, args, { stdio: "ignore", detached: true }); p.on("error", () => {}); p.unref(); return true; } catch { return false; }
}
function summary(g) {
  if (!g) return null;
  return { repo: g.name, github: g.github?.url || null, branch: g.branch, base: g.base, head: g.head?.short ? `${g.head.short} ${g.head.subject}` : null,
    commits_on_branch: g.commits.length, uncommitted: g.changes.length, ...(g.changes.length ? { changed_files: g.changes.slice(0, 30).map((c) => `${c.status} ${c.path}`) } : {}),
    upstream: g.upstream, ...(g.upstream ? { ahead: g.ahead, behind: g.behind } : { pushed: false }), links: g.links };
}

const server = createServer({ name: "scrubline", version: VERSION, instructions:
  "Scrubline is a live timeline studio for Hyperframes (HTML/GSAP) video projects. Start with scrubline_open, give the user the private studio link it returns, " +
  "then edit the project's files on the session branch: the studio reloads on every change. Read the user's timecoded comments with scrubline_comments, look with scrubline_frame, " +
  "fix the source, reply with scrubline_reply, and commit each round with scrubline_checkpoint so the work shows up on the branch." });

server.tool("scrubline_open", {
  title: "Start an editing session",
  description: "Start (or resume) a Scrubline editing session: picks the GitHub repository and the Hyperframes project inside it, switches the working tree to the session branch " +
    "(creating it from the current branch if needed), and starts a private studio on this computer. Returns the studio link: give it to the user as is. " +
    "The link works only on this machine (localhost) and carries the session's secret. Calling it again with other arguments replaces the session.",
  properties: {
    repo: { type: "string", description: "The project's repository: a local path inside a git checkout (default: the current project directory), or a GitHub repo as owner/name or URL (cloned to ~/.scrubline/repos if needed)." },
    project: { type: "string", description: "Folder of the Hyperframes project, relative to the repo root (only needed when the repo has several; the error lists them)." },
    branch: { type: "string", description: "Branch for this session's changes. Default: scrubline/<project name>. An existing branch (local or on origin) is resumed." },
    open_browser: { type: "boolean", description: "Also open the link in the user's browser (default true)." },
  },
}, async ({ repo, project, branch, open_browser = true }) => {
  // 1. the repository
  let dir, cloned = false;
  const gh = repo ? G.parseRepoRef(repo) : null;
  if (gh) { dir = await G.cloneOrFetch(gh); cloned = true; }
  else dir = path.resolve(repo || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  if (!fs.existsSync(dir)) throw new Error(`No such folder: ${dir}`);
  const root = await G.repoRoot(dir);

  // 2. the project inside it
  let proj;
  if (project) proj = path.resolve(root || dir, project);
  else if (isProject(dir)) proj = dir;
  else {
    const found = findProjects(root || dir);
    if (!found.length) throw new Error(`No Hyperframes project found in ${root || dir} (looked for an index.html with data-composition-id="main", up to 3 folders deep). Pass project, or create one (npx hyperframes init).`);
    if (found.length > 1) throw new Error(`This repo has ${found.length} Hyperframes projects; pass project as one of: ${found.map((f) => f || ".").join(", ")}`);
    proj = path.join(root || dir, found[0]);
  }
  if (!isProject(proj)) throw new Error(`${proj} is not a Hyperframes project (no index.html with data-composition-id="main").`);

  // 3. the branch
  let br = null;
  if (root) br = await G.ensureBranch(root, branch || "scrubline/" + G.slug(path.basename(proj === root ? root : proj)));

  // 4. the studio (replacing any earlier one)
  if (S?.studio) await S.studio.close();
  const studio = await createStudio({ project: proj, repo: root, base: br?.base || null, port: +(process.env.SCRUBLINE_PORT || 4317), log: (m) => process.stderr.write(m + "\n") });
  S = { studio, origin: studio.origin, token: studio.token, url: studio.url, repo: root, project: proj, branch: br?.branch || null, base: br?.base || null };
  const opened = open_browser && openBrowser(studio.url);
  const g = root ? await studio.git() : null;
  return text({
    studio_link: studio.url,
    tell_the_user: `Your Scrubline studio is ready: ${studio.url}  (private: it only opens on this computer, and the link is the key, so don't share it)`,
    opened_in_browser: !!opened,
    repo: root, ...(cloned ? { cloned_to: root, note: "Edit the files under cloned_to (absolute paths)." } : {}),
    project: proj, project_in_repo: root ? path.relative(root, proj) || "." : null,
    branch: br ? { name: br.branch, from: br.base, created: br.created } : "not a git repo: changes are live in the studio but there's no branch to sync",
    git: summary(g),
    next: "Edit files in the project on this branch (the studio reloads live). Then scrubline_comments to see what the user asked for, and scrubline_checkpoint to commit a round of changes.",
  });
});

server.tool("scrubline_status", {
  title: "Session status",
  description: "The current session: studio link, repo, project, branch, commits on the branch and uncommitted changes. Use it to give the user the link again or check what's not committed yet.",
  annotations: { readOnlyHint: true },
}, async () => {
  const s = need();
  return text({ studio_link: s.url, repo: s.repo ?? null, project: s.project ?? null, git: summary(await call("git")) });
});

server.tool("scrubline_checkpoint", {
  title: "Commit a checkpoint",
  description: "Commit everything changed in the repo on the session branch (your edits plus the user's studio edits and comments), so it shows in the studio's Branch panel. " +
    "Optionally push the branch to GitHub so it can be reviewed or opened as a pull request. Use a short message that says what changed and why.",
  properties: { message: { type: "string", description: "Commit message" }, push: { type: "boolean", description: "Push the branch to origin afterwards (default false)" } },
  required: ["message"],
}, async ({ message, push = false }) => {
  const s = need();
  if (!s.repo) throw new Error(s.external ? "Checkpoints need a session started with scrubline_open." : "This project isn't in a git repo, so there's nothing to commit to.");
  const cur = await G.git(s.repo, ["branch", "--show-current"], { allowFail: true });
  if (s.branch && cur !== s.branch) throw new Error(`The working tree is on ${cur || "a detached HEAD"}, not the session branch ${s.branch}. Switch back (git switch ${s.branch}) or call scrubline_open again.`);
  const commit = await G.commitAll(s.repo, message);
  let pushed = null;
  if (push) pushed = await G.push(s.repo);
  const g = await s.studio.git();
  s.studio.notify({ type: "git", git: { ...g, project: path.relative(s.repo, s.project) || "." } });
  return text({ commit: commit || "nothing to commit", pushed: pushed ? `origin/${pushed}` : false, git: summary(g) });
});

server.tool("scrubline_close", {
  title: "End the session",
  description: "Stop the studio (the link stops working). The branch and its commits stay as they are.",
}, async () => {
  if (!S || S.external) return text("No session started by this server.");
  await S.studio.close(); const b = S.branch; S = null;
  return text(`Studio stopped.${b ? ` The work is on branch ${b}.` : ""}`);
});

server.tool("scrubline_project", {
  title: "Project and scenes",
  description: "The video project open in Scrubline: each format (e.g. 16:9, 9:16) with its size, length and scenes (id, start, duration, source file). Use it to map a timecode to the scene file to edit.",
  annotations: { readOnlyHint: true },
}, async () => {
  const p = await call("project");
  return text({ name: p.name, path: S.project ?? null, studio: S.url, formats: p.formats.map((f) => ({ id: f.id, size: `${f.width}x${f.height}`, duration: f.duration,
    scenes: f.scenes.map((s) => ({ id: s.cid, start: s.start, end: +(s.start + s.dur).toFixed(3), file: f.base + s.src })) })) });
});

server.tool("scrubline_comments", {
  title: "Review comments",
  description: "Comments the user pinned to a timecode and a point in the frame (x, y in video pixels), with the scene and the element under the cursor. Default: open comments only. Read these, fix what they ask in the project's source (generator, styles or overrides), then reply with scrubline_reply.",
  properties: { status: { type: "string", enum: ["open", "resolved", "all"], description: "Which comments to return (default open)" } },
  annotations: { readOnlyHint: true },
}, async ({ status = "open" }) => {
  const list = (await call("comments")).filter((c) => status === "all" || c.status === status).sort((a, b) => a.t - b.t);
  if (!list.length) return text(status === "open" ? "No open comments." : "No comments.");
  return text(list.map((c) => ({ id: c.id, at: `${tc(c.t)} (${c.t}s)`, format: c.format, scene: c.scene, element: c.target, point: [c.x, c.y], comment: c.text, status: c.status, replies: c.replies })));
});

server.tool("scrubline_reply", {
  title: "Reply to a comment",
  description: "Reply to a review comment (shown in the studio under the comment) and optionally mark it resolved. Say what you changed.",
  properties: { id: { type: "string" }, reply: { type: "string" }, resolve: { type: "boolean", description: "Mark the comment resolved (default true)" } },
  required: ["id", "reply"],
}, async ({ id, reply, resolve = true }) => text(await call("comments/" + id, { method: "PATCH", body: JSON.stringify({ reply, author: "claude", ...(resolve ? { status: "resolved" } : {}) }) })));

server.tool("scrubline_overrides", {
  title: "Studio edits",
  description: "Text, colour and brand-token edits the user made in the studio (overrides.json). They show live in the studio and the generators apply them at build time. Fold them into the source when you next edit, or leave them as overrides.",
  annotations: { readOnlyHint: true },
}, async () => text(await call("overrides")));

server.tool("scrubline_set_override", {
  title: "Set a studio edit",
  description: "Set or clear one override. kind=text: element id -> new text. kind=color: element id -> CSS colour. kind=token: CSS custom property (e.g. --brand-accent) -> value. kind=timing: '<scene>:<element id>' -> seconds to shift every animation of that layer (negative = earlier). Omit value to clear. The studio updates live; re-run the generator to bake it into renders.",
  properties: { kind: { type: "string", enum: ["text", "color", "token", "timing"] }, key: { type: "string" }, value: { type: "string" } },
  required: ["kind", "key"],
}, async ({ kind, key, value }) => {
  const o = await call("overrides");
  const bucket = kind === "text" ? (o.text ||= {}) : kind === "token" ? (o.tokens ||= {}) : kind === "timing" ? (o.timing ||= {}) : (o.styles ||= {});
  if (value == null || value === "") delete bucket[key];
  else if (kind === "color") bucket[key] = { ...(bucket[key] || {}), color: value };
  else if (kind === "timing") { const v = parseFloat(value); if (isNaN(v)) throw new Error("timing value must be seconds, e.g. 0.326"); bucket[key] = v; }
  else bucket[key] = value;
  await call("overrides", { method: "PUT", body: JSON.stringify(o) });
  return text(o);
});

// Playwright is optional: look for it next to Scrubline, in the project, the repo, then globally (NODE_PATH).
function loadPlaywright() {
  const bases = [path.join(HERE, ".."), S?.project, S?.repo, process.cwd()].filter(Boolean);
  for (const b of bases) { try { return createRequire(path.join(b, "noop.js"))("playwright"); } catch {} }
  try { return createRequire(import.meta.url)("playwright"); } catch {}
  throw new Error("scrubline_frame needs Playwright: run `npm i playwright && npx playwright install chromium` in the Scrubline folder or the project (or set NODE_PATH to a global install).");
}
let browser = null;
server.tool("scrubline_frame", {
  title: "Grab a frame",
  description: "Render one frame of the live project at a time (seconds) and return it as an image, exactly as the studio shows it (including studio overrides). Use it to look at what a comment points at, and to check your fix.",
  properties: { t: { type: "number", description: "Time in seconds" }, format: { type: "string", description: "Format id from scrubline_project (default: the first)" },
                scale: { type: "number", minimum: 0.1, maximum: 1, description: "Output scale, default 0.5" } },
  required: ["t"],
  annotations: { readOnlyHint: true },
}, async ({ t, format, scale = 0.5 }) => {
  const s = need();
  const { chromium } = loadPlaywright();
  const p = await call("project"); const f = p.formats.find((x) => x.id === format) || p.formats[0];
  if (!browser) { try { browser = await chromium.launch(); } catch (e) { browser = await chromium.launch({ executablePath: process.env.SCRUBLINE_CHROMIUM || "/opt/pw-browsers/chromium" }).catch(() => { throw e; }); } }
  const ctx = await browser.newContext({ viewport: { width: f.width, height: f.height }, deviceScaleFactor: Math.max(0.1, Math.min(1, scale)) });
  const page = await ctx.newPage();
  try {
    await page.goto(`${s.origin}/studio/?frame=1&format=${encodeURIComponent(f.id)}&t=${t}${s.token ? "&k=" + s.token : ""}`);
    await page.waitForFunction(() => window.__scrublineReady === true, null, { timeout: 90000 });
    await page.waitForTimeout(150);
    const png = await page.locator("#scrubline-frame").screenshot({ type: "png" });
    return { content: [{ type: "image", data: png.toString("base64"), mimeType: "image/png" }, { type: "text", text: `${f.id} at ${tc(t)} (${t}s)` }] };
  } finally { await ctx.close(); }
});

const bye = async () => { try { await S?.studio?.close(); await browser?.close(); } catch {} process.exit(0); };
process.on("SIGINT", bye); process.on("SIGTERM", bye);
server.start();
