// A minimal MCP server over stdio (newline-delimited JSON-RPC 2.0): initialize, ping, tools/list, tools/call.
// Enough for Claude Code and other MCP clients, with no dependencies, so the plugin runs straight from a checkout.
import readline from "node:readline";

const SUPPORTED = ["2025-06-18", "2025-03-26", "2024-11-05"];

export function createServer({ name, version, instructions }) {
  const tools = new Map();
  const out = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
  const reply = (id, result) => out({ jsonrpc: "2.0", id, result });
  const fail = (id, code, message) => out({ jsonrpc: "2.0", id, error: { code, message } });

  async function handle(msg) {
    const { id, method, params = {} } = msg;
    if (id === undefined || id === null) return;                       // notifications (initialized, cancelled…) need no answer
    if (method === "initialize") {
      const want = params.protocolVersion;
      return reply(id, { protocolVersion: SUPPORTED.includes(want) ? want : SUPPORTED[0], capabilities: { tools: { listChanged: false } },
                         serverInfo: { name, version }, ...(instructions ? { instructions } : {}) });
    }
    if (method === "ping") return reply(id, {});
    if (method === "tools/list") return reply(id, { tools: [...tools.values()].map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, ...(annotations ? { annotations } : {}) })) });
    if (method === "tools/call") {
      const t = tools.get(params.name);
      if (!t) return fail(id, -32602, `Unknown tool: ${params.name}`);
      try { return reply(id, await t.run(params.arguments || {})); }
      catch (e) { return reply(id, { content: [{ type: "text", text: String(e && e.message || e) }], isError: true }); }
    }
    return fail(id, -32601, `Method not found: ${method}`);
  }

  return {
    /** inputSchema: { prop: { type, description, enum?, ... } }, required: [names] */
    tool(name, { title, description, properties = {}, required = [], annotations }, run) {
      tools.set(name, { name, title, description, annotations, inputSchema: { type: "object", properties, required, additionalProperties: false }, run });
    },
    start() {
      const rl = readline.createInterface({ input: process.stdin });
      rl.on("line", (line) => {
        if (!line.trim()) return;
        let msg; try { msg = JSON.parse(line); } catch { return fail(null, -32700, "Parse error"); }
        for (const m of Array.isArray(msg) ? msg : [msg]) handle(m).catch((e) => fail(m.id ?? null, -32603, String(e.message || e)));
      });
      rl.on("close", () => process.exit(0));
    },
  };
}
