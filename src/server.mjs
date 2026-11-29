// Scrubline studio, standalone (without Claude): serve one project and print its private link.
//
//   npm start                                              (project = examples/northstar-launch)
//   npm start -- /path/to/project                          or SCRUBLINE_PROJECT=/path/to/project npm start
//   PORT=4317 SCRUBLINE_HOST=127.0.0.1 SCRUBLINE_TOKEN=… npm start
//
// With the Claude plugin you don't need this: the MCP server starts a studio for each editing session (scrubline_open).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createStudio } from "./studio.mjs";
import { repoRoot, defaultBranch, git } from "./git.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(process.argv[2] || process.env.SCRUBLINE_PROJECT || path.join(HERE, "..", "examples", "northstar-launch"));
const repo = await repoRoot(project);
const cur = repo && await git(repo, ["branch", "--show-current"], { allowFail: true });
const base = repo && await defaultBranch(repo);
const studio = await createStudio({
  project, repo, base: base !== cur ? base : null,
  host: process.env.SCRUBLINE_HOST || "127.0.0.1", port: +(process.env.PORT || 4317),
  token: process.env.SCRUBLINE_TOKEN === "off" ? false : process.env.SCRUBLINE_TOKEN || undefined,
  log: (m) => console.error(m),
});
console.log(`Scrubline studio · ${studio.project}${repo ? ` · branch ${cur || "(detached)"}` : ""}\n  ${studio.url}`);
if (studio.token) console.log(`  MCP without the plugin: SCRUBLINE_URL=${studio.origin} SCRUBLINE_TOKEN=${studio.token} node src/mcp.mjs`);
