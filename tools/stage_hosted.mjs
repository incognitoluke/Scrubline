#!/usr/bin/env node
// Build the hosted studio (GitHub mode, docs/github-mode.md) into a static folder.
//
//   node tools/stage_hosted.mjs [OUT_DIR]        (default _site/; vercel.json runs this on every deploy)
//
//   OUT/index.html, broker.js, broker.css,     the broker: the link people open; holds the token; runs no project code;
//       dashboard.js, dashboard.css,           with no session link, the dashboard (pick a repo, project and branch)
//       permissions.js                         what the GitHub App may do per account (the Permissions panel, Export's check)
//   OUT/landing.js, landing.css, art/          the signed-out landing page; art/ also has the sign-in pages' art
//   OUT/auth/callback.html, callback.js        GitHub sign-in callback (broker origin)
//   OUT/scenes/index.html, scenes.js, sw.js,   the studio + the project's code, in a sandboxed iframe on the scenes
//              app.js, app.css                 origin; never sees the token
//   OUT/fonts/, OUT/scenes/fonts/            the UI's self-hosted fonts (public/fonts)
//   OUT/config.js, OUT/scenes/config.js        origin pairs (hosted/origins.json) and the GitHub App's public client id
//
// Build environment: GITHUB_APP_CLIENT_ID and GITHUB_APP_SLUG (both public) turn on "Sign in with GitHub"; without
// them the studio offers the pasted-token sign-in only (self-hosting).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.resolve(process.argv[2] || path.join(ROOT, "_site"));
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const put = (rel, body) => { const f = path.join(out, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const copy = (from, rel) => put(rel, fs.readFileSync(path.join(ROOT, from)));

fs.rmSync(out, { recursive: true, force: true });
const { pairs } = JSON.parse(read("hosted", "origins.json"));
const config = `window.SCRUBLINE_HOSTED = Object.freeze(${JSON.stringify({ pairs, clientId: process.env.GITHUB_APP_CLIENT_ID || "", appSlug: process.env.GITHUB_APP_SLUG || "" })});\n`;

// broker origin
put("index.html", read("hosted", "broker.html"));
copy("hosted/broker.js", "broker.js"); copy("hosted/dashboard.js", "dashboard.js"); copy("hosted/permissions.js", "permissions.js"); copy("src/merge-core.js", "merge-core.js"); copy("hosted/broker.css", "broker.css"); copy("hosted/dashboard.css", "dashboard.css"); copy("hosted/auth-scene.js", "auth-scene.js"); put("config.js", config);
copy("hosted/landing.js", "landing.js"); copy("hosted/landing.css", "landing.css");
// Export (README "Export"): the shared panel, the Actions engine, and the workflow "Set up exports" commits, pinned to
// the Scrubline commit this site was built from (so the runner uses the same tools/export.mjs)
copy("public/export-panel.js", "export-panel.js"); copy("public/export-panel.css", "export-panel.css"); copy("hosted/exports.js", "exports.js");
put("scrubline-render.yml", read("hosted", "scrubline-render.yml").replace("__SCRUBLINE_REF__", process.env.SCRUBLINE_REF || process.env.VERCEL_GIT_COMMIT_SHA || "main"));
for (const f of ["favicon.ico", "favicon.svg", "apple-touch-icon.png"]) copy("public/brand/" + f, f); // the tab icon (public/brand/logo-500.png is the logo)
for (const f of fs.readdirSync(path.join(ROOT, "hosted", "art"))) copy("hosted/art/" + f, "art/" + f);
put("auth/callback.html", read("hosted", "callback.html")); copy("hosted/callback.js", "auth/callback.js");
// self-hosted fonts (both origins' CSP allow font-src 'self' only): broker.css and app.css load them from fonts/ beside themselves
for (const f of fs.readdirSync(path.join(ROOT, "public", "fonts"))) { copy("public/fonts/" + f, "fonts/" + f); copy("public/fonts/" + f, "scenes/fonts/" + f); }

// scenes origin
for (const [from, to] of [["public/app.js", "app.js"], ["public/app.css", "app.css"], ["hosted/scenes.js", "scenes.js"], ["hosted/sw.js", "sw.js"]]) copy(from, "scenes/" + to);
put("scenes/config.js", config);
const page = read("public", "index.html");
const body = page.match(/<body>([\s\S]*)<\/body>/)[1];
const APP = '<script src="/studio/app.js"></script>';
if (!body.includes(APP)) throw new Error("public/index.html no longer loads " + APP + "; update tools/stage_hosted.mjs");
put("scenes/index.html", `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <title>Scrubline Studio</title>
  <link rel="stylesheet" href="app.css" data-scrubline-ui>
  <!-- Scenes origin: scenes.js asks the broker (the parent page) for the project, points <base> at it (served by sw.js),
       then loads app.js. Nothing here ever holds a GitHub token. -->
  <script src="config.js"></script>
</head>
<body>${body.replace(APP, '<script src="scenes.js"></script>')}</body>
</html>
`);
console.log(`hosted studio -> ${out}`);
