// Home's thumbnail follows the latest version: after a unit is done (and on open, when there's none yet) the MCP server
// makes .scrubline/thumb.jpg again once the work is quiet, and commits it alone on the session branch.
//
//   npm run test:thumb
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { copySample } from "./sample.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-thumb-"));
const repo = path.join(tmp, "film");
copySample(path.join(repo, "video"));
fs.rmSync(path.join(repo, "video", ".scrubline", "thumb.jpg"), { force: true });
const sh = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8" }).trim();
sh("init", "-q", "-b", "main"); sh("config", "user.email", "t@example.com"); sh("config", "user.name", "T");
sh("add", "-A"); sh("commit", "-qm", "initial");

const client = new Client({ name: "scrubline-thumb", version: "0.0.1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, "..", "src", "mcp.mjs")],
  env: { ...process.env, CLAUDE_CODE_REMOTE: "", SCRUBLINE_MODE: "local", SCRUBLINE_PORT: "4467", SCRUBLINE_HOME: tmp, SCRUBLINE_THUMB_DELAY_MS: "300" }, stderr: "inherit" }));
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(`${name}: ${r.content[0].text}`); return JSON.parse(r.content.find((c) => c.type === "text").text); };
const thumbCommits = () => sh("log", "--format=%s", "--", "video/.scrubline/thumb.jpg").split("\n").filter(Boolean);
const until = async (ok, what, ms = 90000) => { const t0 = Date.now(); while (!ok()) { if (Date.now() - t0 > ms) throw new Error("timed out: " + what); await new Promise((r) => setTimeout(r, 200)); } };

try {
  await call("scrubline_open", { repo, open_browser: false });
  await until(() => thumbCommits().length === 1, "a first thumbnail after open");
  const first = sh("rev-parse", "HEAD:video/.scrubline/thumb.jpg");
  assert.deepEqual(sh("show", "--name-only", "--format=", "HEAD").split("\n"), ["video/.scrubline/thumb.jpg"], "the thumbnail is committed alone");
  console.log("open: no thumbnail yet → one made and committed alone ✓");

  const F = "compositions/01-title.html";
  await call("scrubline_plan", { units: [{ id: "u1", title: "Title colour", files: [F] }] });
  await call("scrubline_unit_start", { id: "u1" });
  const f = path.join(repo, "video", F);
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("</style>", "  body, .scene, [data-composition-id] { background: #c0262d !important; }\n</style>"));
  await call("scrubline_unit_done", { id: "u1", reply: "Red." });
  await until(() => thumbCommits().length === 2, "a fresh thumbnail after the unit");
  assert.notEqual(sh("rev-parse", "HEAD:video/.scrubline/thumb.jpg"), first, "the new thumbnail shows the new version");
  assert.equal(sh("branch", "--show-current"), "scrubline/video", "on the session branch");
  assert.equal(sh("rev-parse", "main"), sh("rev-list", "--max-parents=0", "HEAD"), "main untouched");
  console.log("unit done → the thumbnail is made again from the latest version and committed on scrubline/video ✓");

  await call("scrubline_checkpoint", { message: "leftovers", thumbnail: false }).catch(() => null);
  const n = thumbCommits().length;
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(thumbCommits().length, n, "no new thumbnail commit when nothing changed");
  console.log("quiet → no more thumbnail commits ✓");
  console.log("OK");
} finally { await client.close().catch(() => {}); }
