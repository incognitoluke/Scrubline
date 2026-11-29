// Smoke test for the Scrubline MCP server, acting as Claude would: list tools, read comments, grab a frame, reply.
//   (studio server running)  npm run smoke  [-- out.png]
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const client = new Client({ name: "scrubline-smoke", version: "0.0.1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, "..", "src", "mcp.mjs")], env: { ...process.env } }));
const tools = (await client.listTools()).tools.map((t) => t.name);
console.log("tools:", tools.join(", "));
const proj = await client.callTool({ name: "scrubline_project", arguments: {} });
console.log("project:", JSON.parse(proj.content[0].text).formats.map((f) => `${f.id} ${f.size} ${f.scenes.length} scenes`).join(" | "));
const com = await client.callTool({ name: "scrubline_comments", arguments: {} });
const open = com.content[0].text.startsWith("[") ? JSON.parse(com.content[0].text) : [];
console.log("open comments:", open.length, open[0] ? `${open[0].at} ${open[0].scene} ${open[0].element}: ${open[0].comment}` : "");
if (open[0]) {
  const t = parseFloat(open[0].at.match(/\(([\d.]+)s\)/)[1]);
  const fr = await client.callTool({ name: "scrubline_frame", arguments: { t, format: open[0].format, scale: 0.5 } });
  const img = fr.content.find((c) => c.type === "image");
  if (img && process.argv[2]) fs.writeFileSync(process.argv[2], Buffer.from(img.data, "base64"));
  console.log("frame:", img ? `${img.mimeType}, ${Math.round(img.data.length * 0.75 / 1024)} KB` : "none", "·", fr.content.find((c) => c.type === "text")?.text);
  const rep = await client.callTool({ name: "scrubline_reply", arguments: { id: open[0].id, reply: "Smoke test: I can see this frame. (No change made.)", resolve: false } });
  console.log("reply:", JSON.parse(rep.content[0].text).replies.length, "reply on", open[0].id);
}
await client.close();
process.exit(0);
