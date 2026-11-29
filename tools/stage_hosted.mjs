#!/usr/bin/env node
// Build the hosted studio (GitHub mode) into a static folder: the same UI, with the GitHub adapter and service worker.
//
//   node tools/stage_hosted.mjs [OUT_DIR]        (default _site/)  ->  deploy OUT_DIR to any static HTTPS host
//
// The page is opened with ?repo=<owner>/<name>&branch=<branch>&project=<folder>; see docs/github-mode.md.
// .github/workflows/pages.yml runs this and deploys to GitHub Pages.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.resolve(process.argv[2] || path.join(ROOT, "_site"));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const f of ["app.js", "app.css", "github.js", "sw.js"]) fs.copyFileSync(path.join(ROOT, "public", f), path.join(out, f));

const page = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
const body = page.match(/<body>([\s\S]*)<\/body>/)[1];
const APP = '<script src="/studio/app.js"></script>';
if (!body.includes(APP)) throw new Error("public/index.html no longer loads " + APP + "; update tools/stage_hosted.mjs");
fs.writeFileSync(path.join(out, "index.html"), `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <title>Scrubline Studio</title>
  <link rel="stylesheet" href="app.css" data-scrubline-ui>
  <!-- Hosted studio: github.js reads the project from GitHub, sets <base> to it (served by sw.js), then loads app.js. -->
</head>
<body>${body.replace(APP, '<script src="github.js"></script>')}</body>
</html>
`);
fs.writeFileSync(path.join(out, ".nojekyll"), "");
console.log(`hosted studio -> ${out}`);
