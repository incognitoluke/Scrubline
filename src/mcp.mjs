// Scrubline MCP server: lets Claude work the studio. It talks to the running studio server (server.mjs) over HTTP.
//
//   claude mcp add scrubline -- node /absolute/path/to/scrubline/src/mcp.mjs     (SCRUBLINE_URL defaults to http://localhost:4317)
//
// Tools: scrubline_project, scrubline_comments, scrubline_reply, scrubline_overrides, scrubline_set_override, scrubline_frame.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { createRequire } from "node:module";

const BASE = (process.env.SCRUBLINE_URL || "http://localhost:4317").replace(/\/$/, "");
const call = async (p, o = {}) => {
  const r = await fetch(BASE + "/api/" + p, { headers: { "Content-Type": "application/json" }, ...o });
  if (!r.ok) throw new Error(`${p}: HTTP ${r.status} ${await r.text()}`);
  return r.json();
};
const text = (v) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const tc = (t) => { const m = Math.floor(t / 60); return `${String(m).padStart(2, "0")}:${(t - m * 60).toFixed(2).padStart(5, "0")}`; };

const server = new McpServer({ name: "scrubline", version: "0.1.0" });

server.registerTool("scrubline_project", {
  title: "Project and scenes",
  description: "The video project open in Scrubline: each format (e.g. 16:9, 9:16) with its size, length and scenes (id, start, duration, source file). Use it to map a timecode to the scene file to edit.",
  inputSchema: {},
}, async () => {
  const p = await call("project");
  return text({ name: p.name, studio: BASE + "/studio/", formats: p.formats.map((f) => ({ id: f.id, size: `${f.width}x${f.height}`, duration: f.duration,
    scenes: f.scenes.map((s) => ({ id: s.cid, start: s.start, end: +(s.start + s.dur).toFixed(3), file: f.base + s.src })) })) });
});

server.registerTool("scrubline_comments", {
  title: "Review comments",
  description: "Comments the user pinned to a timecode and a point in the frame (x, y in video pixels), with the scene and the element under the cursor. Default: open comments only. Read these, fix what they ask in the project's source (generator, styles or overrides), then reply with scrubline_reply.",
  inputSchema: { status: z.enum(["open", "resolved", "all"]).optional().describe("Which comments to return (default open)") },
}, async ({ status = "open" }) => {
  const list = (await call("comments")).filter((c) => status === "all" || c.status === status).sort((a, b) => a.t - b.t);
  if (!list.length) return text(status === "open" ? "No open comments." : "No comments.");
  return text(list.map((c) => ({ id: c.id, at: `${tc(c.t)} (${c.t}s)`, format: c.format, scene: c.scene, element: c.target, point: [c.x, c.y], comment: c.text, status: c.status, replies: c.replies })));
});

server.registerTool("scrubline_reply", {
  title: "Reply to a comment",
  description: "Reply to a review comment (shown in the studio under the comment) and optionally mark it resolved. Say what you changed.",
  inputSchema: { id: z.string(), reply: z.string(), resolve: z.boolean().optional().describe("Mark the comment resolved (default true)") },
}, async ({ id, reply, resolve = true }) => text(await call("comments/" + id, { method: "PATCH", body: JSON.stringify({ reply, author: "claude", ...(resolve ? { status: "resolved" } : {}) }) })));

server.registerTool("scrubline_overrides", {
  title: "Studio edits",
  description: "Text, colour and brand-token edits the user made in the studio (overrides.json). They show live in the studio and the generators apply them at build time. Fold them into the source when you next edit, or leave them as overrides.",
  inputSchema: {},
}, async () => text(await call("overrides")));

server.registerTool("scrubline_set_override", {
  title: "Set a studio edit",
  description: "Set or clear one override. kind=text: element id -> new text. kind=color: element id -> CSS colour. kind=token: CSS custom property (e.g. --brand-accent) -> value. kind=timing: '<scene>:<element id>' -> seconds to shift every animation of that layer (negative = earlier). Omit value to clear. The studio updates live; re-run the generator to bake it into renders.",
  inputSchema: { kind: z.enum(["text", "color", "token", "timing"]), key: z.string(), value: z.string().optional() },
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

let browser = null;
server.registerTool("scrubline_frame", {
  title: "Grab a frame",
  description: "Render one frame of the live project at a time (seconds) and return it as an image, exactly as the studio shows it (including studio overrides). Use it to look at what a comment points at, and to check your fix.",
  inputSchema: { t: z.number().describe("Time in seconds"), format: z.string().optional().describe("Format id from scrubline_project (default: the first)"),
                 scale: z.number().min(0.1).max(1).optional().describe("Output scale, default 0.5") },
}, async ({ t, format, scale = 0.5 }) => {
  const req = createRequire(import.meta.url);
  let chromium; try { ({ chromium } = req("playwright")); } catch { throw new Error("scrubline_frame needs Playwright: npm i playwright (or set NODE_PATH to a global install)"); }
  const p = await call("project"); const f = p.formats.find((x) => x.id === format) || p.formats[0];
  browser ||= await chromium.launch();
  const page = await browser.newPage({ viewport: { width: f.width, height: f.height }, deviceScaleFactor: scale });
  try {
    await page.goto(`${BASE}/studio/?frame=1&format=${encodeURIComponent(f.id)}&t=${t}`);
    await page.waitForFunction(() => window.__scrublineReady === true, null, { timeout: 90000 });
    await page.waitForTimeout(150);
    const png = await page.locator("#scrubline-frame").screenshot({ type: "png" });
    return { content: [{ type: "image", data: png.toString("base64"), mimeType: "image/png" }, { type: "text", text: `${f.id} at ${tc(t)} (${t}s)` }] };
  } finally { await page.close(); }
});

await server.connect(new StdioServerTransport());
