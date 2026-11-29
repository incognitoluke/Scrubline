// A stand-in for the GitHub REST API, backed by a bare git repository: just the endpoints the hosted studio uses.
// For tests only (test/github-mode.mjs). Any bearer token is accepted and maps to the login "reviewer".
//
//   const gh = await fakeGitHub({ bare: "/path/origin.git", owner: "example", name: "film", port: 0 });
//   gh.url  -> http://localhost:<port>       gh.requests -> [{ method, path, auth }]       await gh.close()
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

export async function fakeGitHub({ bare, owner, name, defaultBranch = "main", port = 0 }) {
  const git = (args, { input, env, buffer } = {}) => {
    const out = execFileSync("git", args, { cwd: bare, input, env: { ...process.env, ...env }, maxBuffer: 64 << 20, stdio: ["pipe", "pipe", "pipe"] });
    return buffer ? out : out.toString("utf8").replace(/\n$/, "");
  };
  const tryGit = (args, o) => { try { return git(args, o); } catch { return null; } };
  const resolve = (ref) => tryGit(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  const html = `https://github.com/${owner}/${name}`;
  const commitJSON = (sha) => {
    const [subject, an, ad, cd] = git(["log", "-1", "--format=%B%x00%an%x00%aI%x00%cI", sha]).split("\0");
    return { sha, html_url: `${html}/commit/${sha}`, commit: { message: subject.trim(), author: { name: an, date: ad }, committer: { date: cd } } };
  };
  const requests = [];
  const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, If-None-Match, X-GitHub-Api-Version",
                 "Access-Control-Allow-Methods": "GET, PUT, OPTIONS", "Access-Control-Expose-Headers": "ETag" };
  const send = (res, code, body, headers = {}) => {
    const raw = Buffer.isBuffer(body) || typeof body === "string";
    res.writeHead(code, { ...CORS, "Content-Type": raw ? "application/octet-stream" : "application/json", "Cache-Control": "no-store", ...headers });
    res.end(raw ? body : JSON.stringify(body));
  };
  const readBody = (req) => new Promise((ok) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => ok(s ? JSON.parse(s) : {})); });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x"), auth = String(req.headers.authorization || "");
    requests.push({ method: req.method, path: url.pathname + url.search, auth: !!auth });
    if (req.method === "OPTIONS") return send(res, 204, "");
    try {
      if (url.pathname === "/user") return auth ? send(res, 200, { login: "reviewer" }) : send(res, 401, { message: "Requires authentication" });
      const pre = `/repos/${owner}/${name}`;
      if (!url.pathname.startsWith(pre)) return send(res, 404, { message: "Not Found" });
      const p = decodeURIComponent(url.pathname.slice(pre.length));
      const accept = String(req.headers.accept || "");
      if (p === "") return send(res, 200, { full_name: `${owner}/${name}`, default_branch: defaultBranch, private: false });

      let m;
      if ((m = p.match(/^\/commits\/(.+)$/))) {
        const sha = resolve(m[1]);
        if (!sha) return send(res, 422, { message: "No commit found for SHA: " + m[1] });
        const etag = `"${sha}"`;
        if (req.headers["if-none-match"] === etag) return send(res, 304, "", { ETag: etag });
        if (accept.includes("vnd.github.sha")) return send(res, 200, sha, { ETag: etag, "Content-Type": "text/plain" });
        return send(res, 200, commitJSON(sha), { ETag: etag });
      }
      if (p === "/commits") {
        const sha = resolve(url.searchParams.get("sha") || defaultBranch);
        const n = +(url.searchParams.get("per_page") || 30);
        return send(res, 200, git(["rev-list", "-n", String(n), sha]).split("\n").filter(Boolean).map(commitJSON));
      }
      if ((m = p.match(/^\/git\/trees\/(.+)$/))) {
        const out = git(["ls-tree", "-r", "-l", "--full-tree", m[1]]);
        const tree = out.split("\n").filter(Boolean).map((l) => { const [meta, file] = l.split("\t"); const [, type, sha, size] = meta.split(/\s+/); return { path: file, type, sha, size: +size || 0 }; });
        return send(res, 200, { sha: m[1], tree, truncated: false });
      }
      if ((m = p.match(/^\/compare\/(.+)\.\.\.(.+)$/))) {
        const a = resolve(m[1]), b = resolve(m[2]);
        if (!a || !b) return send(res, 404, { message: "Not Found" });
        const base = git(["merge-base", a, b]);
        const status = a === b ? "identical" : base === a ? "ahead" : base === b ? "behind" : "diverged";
        const commits = git(["rev-list", "--reverse", `${a}..${b}`]).split("\n").filter(Boolean).map(commitJSON);
        const files = git(["diff", "--name-only", base, b]).split("\n").filter(Boolean).map((filename) => ({ filename }));
        return send(res, 200, { status, ahead_by: commits.length, commits, files });
      }
      if ((m = p.match(/^\/contents\/(.+)$/))) {
        const file = m[1];
        if (req.method === "GET") {
          const ref = url.searchParams.get("ref") || defaultBranch, sha = resolve(ref);
          const blob = sha && tryGit(["rev-parse", "--verify", "--quiet", `${sha}:${file}`]);
          if (!blob) return send(res, 404, { message: "Not Found" });
          const data = git(["cat-file", "blob", blob], { buffer: true });
          if (accept.includes("vnd.github.raw")) return send(res, 200, data);
          return send(res, 200, { type: "file", path: file, sha: blob, encoding: "base64", content: data.toString("base64") });
        }
        if (req.method === "PUT") {
          if (!auth) return send(res, 401, { message: "Requires authentication" });
          const v = await readBody(req);
          const branch = v.branch || defaultBranch, parent = resolve("refs/heads/" + branch);
          if (!parent) return send(res, 404, { message: "Branch not found" });
          const cur = tryGit(["rev-parse", "--verify", "--quiet", `${parent}:${file}`]);
          if (cur && v.sha !== cur) return send(res, 409, { message: `${file} does not match ${v.sha}` });
          if (!cur && v.sha) return send(res, 422, { message: "sha wasn't supplied correctly" });
          const blob = git(["hash-object", "-w", "--stdin"], { input: Buffer.from(v.content, "base64") });
          const idx = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fakegh-")), "index");
          const env = { GIT_INDEX_FILE: idx };
          git(["read-tree", parent], { env });
          git(["update-index", "--add", "--cacheinfo", `100644,${blob},${file}`], { env });
          const tree = git(["write-tree"], { env });
          fs.rmSync(path.dirname(idx), { recursive: true, force: true });
          const commit = git(["commit-tree", tree, "-p", parent, "-m", v.message || `Update ${file}`],
            { env: { GIT_AUTHOR_NAME: "reviewer", GIT_AUTHOR_EMAIL: "reviewer@example.com", GIT_COMMITTER_NAME: "GitHub", GIT_COMMITTER_EMAIL: "noreply@github.com" } });
          if (tryGit(["update-ref", "refs/heads/" + branch, commit, parent]) === null) return send(res, 409, { message: "Branch moved" });
          return send(res, 200, { content: { path: file, sha: blob }, commit: { sha: commit, html_url: `${html}/commit/${commit}` } });
        }
      }
      return send(res, 404, { message: "Not Found" });
    } catch (e) { return send(res, 500, { message: String(e.message || e) }); }
  });
  await new Promise((ok) => server.listen(port, "127.0.0.1", ok));
  return { url: `http://localhost:${server.address().port}`, requests, close: () => new Promise((ok) => { server.closeAllConnections?.(); server.close(() => ok()); }) };
}
