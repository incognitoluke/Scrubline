// A local stand-in for the Vercel deployment, for tests: serves the built hosted studio (_site) on two localhost
// ports, one per origin (broker and scenes), applies vercel.json's host rules (redirects and headers) through Vercel's own route compiler,
// and runs api/github/token.js. Production hosts in vercel.json are mapped to the two local origins, and GitHub's
// hosts in the headers to the fake GitHub, so the real CSP is exercised.
//
//   const srv = await hostedServer({ site, github: { api, raw }, env });  srv.broker, srv.scenes (origins); await srv.close()
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

// Vercel's own compiler for vercel.json's redirects and headers (a dev dependency), so the tests apply exactly the
// routes a deployment would.
const { getTransformedRoutes } = createRequire(import.meta.url)("@vercel/routing-utils");

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".jpg": "image/jpeg", ".mp4": "video/mp4", ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8" };

export async function hostedServer({ site, github, env = {} }) {
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
  const t = getTransformedRoutes({ redirects: vercel.redirects, headers: vercel.headers, cleanUrls: vercel.cleanUrls, trailingSlash: vercel.trailingSlash });
  if (t.error) throw new Error("vercel.json: " + JSON.stringify(t.error));
  const routes = t.routes.filter((r) => r.src);
  const { pairs } = JSON.parse(fs.readFileSync(path.join(ROOT, "hosted", "origins.json"), "utf8"));
  const prod = pairs[0];                                                     // the local pair plays the first production pair
  Object.assign(process.env, env);
  const token = (await import(path.join(ROOT, "api", "github", "token.js"))).default;
  const servers = {}, origins = {};
  const swap = (s) => s.replaceAll(prod.scenes, origins.scenes).replaceAll(prod.broker, origins.broker)
    .replaceAll("https://api.github.com", github.api).replaceAll("https://raw.githubusercontent.com", github.raw)
    .replace(/ https:(?=[ ;]|$)/g, ` https: ${github.raw} ${github.api}`);
  const make = (role) => http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x"), host = new URL(prod[role]).host;
    const headers = {};
    for (const r of routes) {
      const m = new RegExp(r.src).exec(url.pathname);
      if (!m || (r.has && !r.has.every((h) => h.type === "host" && h.value === host))) continue;
      if (r.status) {                                                         // a redirect: Vercel fills $1… from the match
        const loc = r.headers.Location.replace(/\$(\d+)/g, (_, n) => m[+n] ?? "");
        res.writeHead(r.status, { ...headers, Location: swap(loc) + url.search }); return res.end();
      }
      for (const [k, v] of Object.entries(r.headers || {})) headers[k] = swap(v);
    }
    if (url.pathname === "/api/github/token") {
      for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
      return token(req, res);
    }
    let f = path.join(site, url.pathname);
    if (!f.startsWith(site)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
    if (!fs.existsSync(f)) { res.writeHead(404, headers); return res.end("404"); }
    res.writeHead(200, { ...headers, "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" });
    fs.createReadStream(f).pipe(res);
  });
  for (const role of ["broker", "scenes"]) {
    servers[role] = make(role);
    await new Promise((ok) => servers[role].listen(0, "127.0.0.1", ok));
    origins[role] = `http://localhost:${servers[role].address().port}`;
  }
  return { ...origins, close: () => Promise.all(Object.values(servers).map((s) => new Promise((ok) => { s.closeAllConnections?.(); s.close(() => ok()); }))) };
}
