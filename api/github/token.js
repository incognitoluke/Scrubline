// Scrubline hosted studio: GitHub App sign-in, the one server-side step (a Vercel function, no dependencies).
//
//   POST /api/github/token  { code, code_verifier, redirect_uri }     -> GitHub's user access token (+ refresh token)
//   POST /api/github/token  { grant_type: "refresh_token", refresh_token }
//
// It only adds the App's client secret to the exchange with GitHub and passes GitHub's answer back. It stores
// nothing and logs nothing (no console calls; errors are returned, not printed). Only POSTs from the broker's own
// origin are accepted. Environment (Vercel project settings): GITHUB_APP_CLIENT_ID, GITHUB_APP_CLIENT_SECRET,
// and optionally SCRUBLINE_BROKER_ORIGINS (comma-separated; default: DEFAULT_BROKERS, which must match the brokers in
// hosted/origins.json; test/github-mode.mjs checks).
export const DEFAULT_BROKERS = ["https://scrubline.video", "https://scrubline-ten.vercel.app"];

const brokers = () => new Set((process.env.SCRUBLINE_BROKER_ORIGINS || DEFAULT_BROKERS.join(",")).split(",").map((s) => s.trim()).filter(Boolean));
const PASS = ["access_token", "expires_in", "refresh_token", "refresh_token_expires_in", "token_type", "scope", "error", "error_description"];

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.end(JSON.stringify(body));
}
async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};   // Vercel may have parsed it
  let s = "";
  for await (const chunk of req) { s += chunk; if (s.length > 10000) throw new Error("too large"); }
  return JSON.parse(s || "{}");
}

export default async function handler(req, res) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return send(res, 405, { error: "method_not_allowed" }); }
  const origin = req.headers.origin || "";
  if (!brokers().has(origin)) return send(res, 403, { error: "forbidden_origin" });
  const id = process.env.GITHUB_APP_CLIENT_ID, secret = process.env.GITHUB_APP_CLIENT_SECRET;
  if (!id || !secret) return send(res, 501, { error: "not_configured", error_description: "GitHub sign-in isn't set up on this host." });
  let v;
  try { v = await readBody(req); } catch { return send(res, 400, { error: "bad_request" }); }
  const s = (x, max) => typeof x === "string" && x.length > 0 && x.length <= max;
  const form = { client_id: id, client_secret: secret };
  if (v.grant_type === "refresh_token") {
    if (!s(v.refresh_token, 512)) return send(res, 400, { error: "bad_request" });
    Object.assign(form, { grant_type: "refresh_token", refresh_token: v.refresh_token });
  } else {
    if (!s(v.code, 256) || (v.code_verifier != null && !s(v.code_verifier, 256)) || !s(v.redirect_uri, 512)) return send(res, 400, { error: "bad_request" });
    let back; try { back = new URL(v.redirect_uri); } catch { return send(res, 400, { error: "bad_request" }); }
    if (back.origin !== origin) return send(res, 400, { error: "bad_redirect_uri" });       // the callback must be the broker's own
    Object.assign(form, { code: v.code, redirect_uri: v.redirect_uri, ...(v.code_verifier ? { code_verifier: v.code_verifier } : {}) });
  }
  let r, j;
  try {
    r = await fetch(process.env.SCRUBLINE_OAUTH_TOKEN_URL || "https://github.com/login/oauth/access_token",   // the override is for tests only
       { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form) });
    j = await r.json();
  } catch { return send(res, 502, { error: "github_unreachable" }); }
  const out = {};
  for (const k of PASS) if (j && j[k] !== undefined) out[k] = j[k];
  return send(res, r.ok && out.access_token ? 200 : 400, out.access_token ? out : { error: out.error || "exchange_failed", ...(out.error_description ? { error_description: out.error_description } : {}) });
}
