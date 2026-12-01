// Scrubline hosted studio: Export on the user's own GitHub Actions (README "Export", docs/github-mode.md "Export").
//
// Broker origin only (it calls the GitHub API with the broker's token, through broker.js's gh()). The scenes frame can
// only ask for the panel to open (the "export.open" op); everything that writes (committing the workflow, dispatching
// a run, cancelling it) starts from a click in this panel, on this origin. Nothing is stored anywhere but GitHub: the
// workflow (hosted/scrubline-render.yml, committed once by "Set up exports") renders the commit and attaches the MP4 to
// a pre-release on the tag scrubline-export/<project>/<short sha>, which is where past exports are listed from.
//
//   const x = ScrublineBrokerExports.create(ctx); x.open({ sha, label, round })
(() => {
  "use strict";
  const WF = "scrubline-render.yml", WF_PATH = ".github/workflows/" + WF;
  const SETTINGS_KEY = "h264-high-crf17-slow-aac320k-hyperframes@0.9.104";   // tools/export.mjs SETTINGS_KEY (the pinned Scrubline ref decides it)
  const HEX40 = /^[0-9a-f]{40}$/;
  const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  const err = (msg, extra) => Object.assign(new Error(msg), extra || {});
  const mmss = (s) => (s < 60 ? Math.max(10, Math.round(s / 10) * 10) + " s" : Math.round(s / 60) + " min");
  // Seconds of export per second of film, and the runner's fixed set-up (checkouts, Node, apt ffmpeg, Chrome, the upload).
  // Measured on ubuntu-latest (docs/github-mode.md "Export"): set-up 27 s + ~10 s; the 10.2 s sample 31 s (3.0×); a 10 s WebGL scene 47 s (4.7×).
  const FACTOR = 3.2, SETUP_S = 45;

  function create(ctx) {
    const { OWNER, NAME, R, gh, ghJSON, esc, enc, G, LOCAL } = ctx;
    const PROJ = slug(ctx.project() ? ctx.project().split("/").pop() : NAME) || "video";
    const TAG = `scrubline-export/${PROJ}/`;
    const SK = `scrubline.exports.${OWNER}/${NAME}\u0000${ctx.project()}`;
    const POLL = (LOCAL && +new URLSearchParams(location.search).get("xpoll") * 1000) || 4000;
    const mine = () => { try { const v = JSON.parse(localStorage.getItem(SK) || "[]"); return Array.isArray(v) ? v.filter((j) => j && j.id && HEX40.test(j.sha)) : []; } catch { return []; } };
    const keep = (list) => { try { localStorage.setItem(SK, JSON.stringify(list.slice(0, 20))); } catch {} };
    const live = new Map(mine().filter((j) => j.state === "queued" || j.state === "running").map((j) => [j.id, j]));
    let opened = {}, panel = null, timer = null, formats = null, wf = null, blobBroken = false;

    const exportId = async (sha, format) => [...new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode([sha, format || "default", SETTINGS_KEY].join("|"))))]
      .map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
    const isApp = () => ctx.authKind() === "app";
    // A permission GitHub refused anyway (the check before acting didn't know, or the App changed since): for the App,
    // the way to fix it is the dashboard's Permissions panel, filtered to this account; for a token, the token's settings.
    const fix = () => (isApp() && ctx.permsLink ? { href: ctx.permsLink(), label: "Review permissions" } : null);
    const ask = (perm) => isApp()
      ? `The Scrubline app doesn’t have “${perm}” on ${OWNER} yet. Permissions shows what’s waiting for approval, and who can approve it.`
      : `Your token needs “${perm}” on ${OWNER}/${NAME}: edit it at github.com/settings/personal-access-tokens.`;
    const permErr = (perm) => { if (isApp() && ctx.recheck) ctx.recheck(); return err(ask(perm), { kind: "permission", perm, fix: fix() }); };

    /** The project's formats at a commit, read from its index.html files (as tools/export.mjs formatsIn does; no project code runs). */
    async function formatsAt(sha) {
      if (formats && formats.sha === sha) return formats.list;
      const pre = ctx.project() ? ctx.project() + "/" : "";
      const entries = await ctx.tree(sha), out = [];
      const dirs = [""].concat([...new Set(entries.map((e) => e.p).filter((p) => p.startsWith(pre)).map((p) => (p.slice(pre.length).match(/^([^/.][^/]*)\/index\.html$/) || [])[1]).filter((d) => d && !["node_modules", "dist", "compositions", "assets"].includes(d)))].sort().map((d) => d + "/"));
      for (const b of dirs) {
        const e = entries.find((x) => x.p === pre + b + "index.html"); if (!e) continue;
        const r = await gh(`${R()}/git/blobs/${e.s}`, { accept: "application/vnd.github.raw" }); if (!r.ok) continue;
        const tag = ((await r.text()).match(/<[^>]*\bdata-composition-id="main"[^>]*>/) || [])[0]; if (!tag) continue;
        const at = (n) => (tag.match(new RegExp(`\\b${n}="([^"]*)"`)) || [])[1];
        const w = +at("data-width"), h = +at("data-height");
        out.push({ id: b ? b.replace(/\/$/, "") : (w >= h ? "landscape" : "portrait"), width: w, height: h, duration: +at("data-duration") || 0, fps: +at("data-fps") || 30 });
      }
      formats = { sha, list: out };
      return out;
    }

    /** Is the workflow there and allowed? { ok } | { needed } | { error } (cached until set-up runs). */
    async function workflow(force) {
      if (wf && !force) return wf;
      const r = await gh(`${R()}/actions/workflows/${WF}`);
      if (r.ok) { const j = await r.json(); wf = j.state && j.state !== "active" ? { error: err(`The Scrubline render workflow is turned off (${j.state}). Turn it on in the repository’s Actions tab.`, { kind: "actions_disabled" }) } : { ok: true, url: j.html_url }; return wf; }
      if (r.status === 403) return (wf = { error: permErr("Actions: Read and write") });
      const file = await gh(`${R()}/contents/${enc(WF_PATH)}?ref=${encodeURIComponent(G.defaultBranch)}`);
      if (file.ok) {                                                       // the file is there but Actions doesn't list it
        const list = await gh(`${R()}/actions/workflows?per_page=1`);
        return (wf = { error: list.status === 403 ? permErr("Actions: Read and write") : err("GitHub Actions is turned off for this repository (Settings → Actions → General).", { kind: "actions_disabled" }) });
      }
      return (wf = { needed: true });
    }

    /** Past exports: the assets on this project's scrubline-export/ pre-releases. */
    async function past() {
      const r = await gh(`${R()}/releases?per_page=100`);
      if (!r.ok) return [];
      const out = [];
      for (const rel of await r.json()) {
        if (!rel || typeof rel.tag_name !== "string" || !rel.tag_name.startsWith(TAG) || !HEX40.test(rel.target_commitish || "")) continue;
        const sha = rel.target_commitish, short = sha.slice(0, 7);
        for (const a of rel.assets || []) {
          if (!/\.mp4$/.test(a.name) || a.state === "starter") continue;
          const m = a.name.match(new RegExp(`^${PROJ}-(.+)-[a-z0-9-]*-${short}(-draft)?\\.mp4$`));
          const fl = formats ? formats.list.map((f) => f.id).sort((x, y) => y.length - x.length) : [];
          const format = m ? (fl.find((f) => m[1] === slug(f) || m[1].startsWith(slug(f) + "-")) || m[1].split("-")[0]) : null;
          out.push({ id: await exportId(sha, format), assetId: a.id, sha, short, format, name: a.name, state: "ready", stage: "ready", bytes: a.size, draft: !!(m && m[2]),
            finished: a.updated_at || a.created_at, created: a.created_at, by: ((a.label || "").match(/@([\w-]+)/) || [])[1] || (a.uploader && a.uploader.login) || "",
            link: typeof a.browser_download_url === "string" && (LOCAL || a.browser_download_url.startsWith("https://github.com/")) ? a.browser_download_url : null });
        }
      }
      return out;
    }

    /**
     * Render it in a chat instead: a prompt for Claude Code or Codex with the Scrubline plugin, which renders this commit
     * with the same tools/export.mjs (scrubline_export) in that session and hands over the MP4. Nothing is added to the
     * repository and no Actions permission is needed. One prompt per agent, for the format picked in the panel.
     */
    const chat = (sha) => (fmt) => {
      const b = ctx.branch(), p = ctx.project();
      const open = `open ${OWNER}/${NAME}${p ? ` (the project in ${p}/)` : ""}${/^scrubline\/./.test(b) ? ` on the review round ${b}` : ""}`;
      const what = fmt === "all" ? "every format (format: all)" : `the ${fmt} format`;
      const ask = `Use Scrubline to export this video to an MP4: ${open}, then run scrubline_export for commit ${sha} in ${what}. Don’t change anything in the repository.`;
      return [
        { id: "claude", label: "Claude Code", text: `${ask} When it’s done, send me the MP4 file here in the chat.`,
          how: "In Claude Code (on the web, the desktop app or the terminal), with the Scrubline plugin. To add it:", setup: "/plugin marketplace add incognitoluke/Scrubline\n/plugin install scrubline@scrubline" },
        { id: "codex", label: "Codex", text: `${ask} Save the MP4 outside the repository and tell me where it is.`,
          how: "In Codex, with the Scrubline plugin. To add it, run this, then install Scrubline from the Plugins Directory:", setup: "codex plugin marketplace add incognitoluke/Scrubline" },
      ];
    };
    const setupHTML = (yaml) => `<p class="xp-dim">It adds one file to <code>${esc(G.defaultBranch)}</code>, <code>${esc(WF_PATH)}</code>: a workflow that runs only when someone presses Export here, on this repository’s own GitHub Actions minutes, and writes only the MP4 (to a pre-release on a <code>${esc(TAG)}…</code> tag).</p>
      <details class="xp-log"><summary>Show the file</summary><pre>${esc(yaml)}</pre></details>
      <div class="xp-row"><button class="xp-btn xp-primary" type="button" data-setup="commit">Add it to ${esc(G.defaultBranch)}</button></div>`;
    let yamlText = null;
    const yaml = async () => (yamlText ||= await (await fetch("/" + WF, { cache: "no-store" })).text());

    async function state({ sha }) {
      const head = G.closed ? (await ghJSON(`${R()}/commits/${enc(G.defaultBranch)}`)).sha : G.head;
      const at = sha && HEX40.test(sha) ? sha : head;
      const fl = await formatsAt(at);
      const canWrite = !!G.login && !G.readOnly;
      // checked before acting (hosted/permissions.js), so no dispatch fails later. Workflows alone is only needed to add the
      // workflow: once it's on the default branch, Export works without it.
      const blocked = canWrite && ctx.blocked ? ctx.blocked() : null;
      const wfOnly = !!blocked && blocked.missing.length > 0 && blocked.missing.every((m) => m.key === "workflows");
      let w = blocked && !wfOnly ? { blocked } : canWrite ? await workflow(true).catch((e) => ({ error: e })) : { ok: true };
      if (wfOnly && w.needed) w = { blocked };
      const list = (await past()).concat([...live.values()]);
      const c = (G.commits || []).find((x) => x.sha === at);
      const n = at === G.head && !G.closed ? ctx.pending() : 0;
      return { formats: fl, exports: list, canStart: canWrite && !!w.ok,
        why: !G.login ? "Sign in to export. Anyone who can read the repository can download what’s been exported." : G.readOnly ? `${G.readOnly} You can download exports, but starting one needs write access.`
          : w.blocked ? `Export needs your OK on GitHub first. ${w.blocked.why} You can still download past exports.` : w.error ? w.error.message : "",
        fix: w.blocked ? { href: ctx.permsLink(), label: "Review permissions" } : w.error && w.error.fix ? w.error.fix : null,
        setup: canWrite && w.needed ? { needed: true, text: "Exports render on this repository’s own GitHub Actions. Set it up once:", html: setupHTML(await yaml()) } : null,
        pending: n ? { kind: "unsaved", n } : null,
        chat: { prompts: chat(at), first: !(canWrite && !!w.ok) },
        draft: ctx.draft ? ctx.draft(at) : null,                              // "Record a draft" in this browser (broker.js): quick, lower quality        // first: when Export can't start here (set-up needed, not allowed, signed out)
        estimate: (d, k) => `About ${mmss(k * d * FACTOR + SETUP_S)} on GitHub Actions (an estimate; it uses this repository’s Actions minutes).`,
        version: { sha: at, short: at.slice(0, 7), label: opened.label || (G.closed ? "The final version" : at === head ? "The latest version" : "This version"), subject: c ? c.subject : "" } };
    }

    /** "Set up exports": commit the workflow to the default branch (the person clicked "Add it" after seeing the file). */
    async function setup() {
      if (!G.login || G.readOnly) throw err("Setting up exports needs write access.");
      const content = ctx.b64(await yaml());
      const body = (branch) => ({ message: "Scrubline: set up exports (a GitHub Actions workflow that renders a version to an MP4)", branch, content });
      let r = await gh(`${R()}/contents/${enc(WF_PATH)}`, { method: "PUT", body: body(G.defaultBranch) });
      const why = r.ok ? "" : String((await r.clone().json().catch(() => ({}))).message || "");
      if (!r.ok && /workflow/i.test(why) && (r.status === 403 || r.status === 404 || r.status === 422)) throw permErr("Workflows: Read and write");
      if (!r.ok && (r.status === 409 || (r.status === 422 && /protect|pull request|status check/i.test(why)) || (r.status === 403 && /protect/i.test(why)))) {
        // a protected default branch: the same file on scrubline/setup-exports, and a pull request for someone to merge
        const SB = "scrubline/setup-exports";
        const base = (await ghJSON(`${R()}/commits/${enc(G.defaultBranch)}`)).sha;
        await gh(`${R()}/git/refs`, { method: "POST", body: { ref: "refs/heads/" + SB, sha: base } });
        r = await gh(`${R()}/contents/${enc(WF_PATH)}`, { method: "PUT", body: body(SB) });
        if (!r.ok) throw err(`GitHub ${r.status} adding the workflow.`);
        const p = await gh(`${R()}/pulls`, { method: "POST", body: { title: "Set up Scrubline exports", head: SB, base: G.defaultBranch, body: `Adds ${WF_PATH}, which renders a version of the video to an MP4 when someone presses Export in Scrubline. Opened by @${G.login} because ${G.defaultBranch} is protected.` } });
        const pr = p.ok ? await p.json() : null;
        const S = await state({ sha: null });
        return { ...S, canStart: false, setup: { needed: true, text: `${G.defaultBranch} is protected, so the workflow is in a pull request${pr ? ` (#${pr.number})` : ""}. Exports work once it’s merged.`,
          html: pr && /^https:\/\/github\.com\//.test(pr.html_url || "") || (pr && LOCAL) ? `<div class="xp-row"><a class="xp-btn" href="${esc(pr.html_url)}" target="_blank" rel="noopener noreferrer">Open pull request #${esc(pr.number)}</a></div>` : "" } };
      }
      if (!r.ok) throw err(r.status === 403 || r.status === 404 ? ask("Contents: Read and write") : `GitHub ${r.status} adding the workflow: ${why}`);
      wf = null;
      return state({ sha: null });
    }

    function tell(j) { if (j.state === "queued" || j.state === "running") live.set(j.id, j); else live.delete(j.id); keep([...live.values()]); if (panel) panel.update(j); if (live.size) tick(); }
    async function dispatch(j) {
      const r = await gh(`${R()}/actions/workflows/${WF}/dispatches`, { method: "POST", body: { ref: G.defaultBranch, inputs: { sha: j.sha, project: ctx.project(), format: j.format, round: j.round, export_id: j.id } } });
      if (r.ok) return;
      const why = String((await r.json().catch(() => ({}))).message || "");
      if (r.status === 403) throw permErr("Actions: Read and write");
      if (r.status === 404) { wf = null; throw err("The Scrubline render workflow isn’t on " + G.defaultBranch + " (any more). Open Export again to set it up.", { kind: "setup_missing" }); }
      if (/disabled/i.test(why)) throw err("GitHub Actions is turned off for this repository (Settings → Actions → General).", { kind: "actions_disabled" });
      throw err(`GitHub ${r.status} starting the run: ${why}`);
    }
    async function start({ sha, format, round }) {
      if (!G.login || G.readOnly) throw err("Starting an export needs write access to the repository.");
      let at = sha && HEX40.test(sha) ? sha : G.head;
      if ((!sha || sha === G.head) && ctx.pending()) {                     // unsaved studio edits: saved first, so the file has them
        const s = await ctx.flush();
        if (s === "conflict" || s === "error") throw err("Save your studio edits first (or settle what changed on both sides), then export.");
        at = await ctx.headNow();
      }
      const fl = await formatsAt(at), want = format === "all" ? fl : fl.filter((f) => f.id === format).slice(0, 1);
      if (!want.length) throw err(`This version has no format “${format}”.`);
      const done = await past(), out = [];
      const rd = slug(round || ctx.branch().replace(/^scrubline\//, "")) || "version";
      for (const f of want) {
        const id = await exportId(at, f.id);
        const ready = done.find((x) => x.id === id) || done.find((x) => x.sha === at && x.format === f.id);
        if (ready) { out.push(ready); continue; }                          // the same sha and format: reuse the asset
        if (live.has(id)) { out.push(live.get(id)); continue; }
        const j = { id, sha: at, short: at.slice(0, 7), format: f.id, round: rd, name: `${PROJ}-${slug(f.id)}-${rd}-${at.slice(0, 7)}.mp4`, state: "running", stage: "dispatch", pct: 2, eta: null,
          total: Math.round(f.duration * f.fps), duration: f.duration, created: new Date().toISOString(), dispatched: Date.now(), by: G.login, runId: null, link: null };
        try { await dispatch(j); } catch (e) { Object.assign(j, { state: "failed", error: { kind: e.kind || "render", message: e.message, action: e.fix ? `<a class="xp-btn" href="${esc(e.fix.href)}" target="_blank" rel="noopener">${esc(e.fix.label)}</a>` : "" } }); }
        tell(j); out.push(j);
      }
      return out;
    }

    const STEP = (name) => (/^Render/i.test(name) ? "render" : /^Upload/i.test(name) ? "upload" : "setup");
    async function track(j) {
      if (!j.runId) {                                                     // find the run by its name (run-name: "Scrubline export <id>")
        const r = await gh(`${R()}/actions/workflows/${WF}/runs?event=workflow_dispatch&per_page=20`);
        if (!r.ok) return;
        const run = ((await r.json()).workflow_runs || []).find((x) => x.display_title === `Scrubline export ${j.id}` && new Date(x.created_at) >= new Date(j.created) - 120000);
        if (!run) { if (Date.now() - j.dispatched > 180000) Object.assign(j, { state: "failed", error: { kind: "render", message: "GitHub didn’t start the run. Check the repository’s Actions tab." } }); return tell(j); }
        j.runId = run.id; j.link = LOCAL || /^https:\/\/github\.com\//.test(run.html_url || "") ? run.html_url : null;
      }
      const run = await ghJSON(`${R()}/actions/runs/${j.runId}`);
      if (run.status !== "completed") {
        const el = (Date.now() - new Date(run.run_started_at || run.created_at)) / 1000, total = j.duration * FACTOR + SETUP_S;
        if (run.status !== "in_progress") Object.assign(j, { stage: "dispatch", pct: 3 });
        else {
          const jobs = await ghJSON(`${R()}/actions/runs/${j.runId}/jobs`).catch(() => ({ jobs: [] }));
          const steps = ((jobs.jobs || [])[0] || {}).steps || [];
          const cur = steps.find((s) => s.status === "in_progress") || steps.filter((s) => s.status === "completed").pop();
          j.stage = cur ? STEP(cur.name) : "setup";
          if (j.stage === "render") j.renderAt ||= Date.now();
          j.pct = j.stage === "setup" ? Math.min(14, 4 + Math.round(10 * el / SETUP_S)) : j.stage === "upload" ? 95 : Math.min(92, 15 + Math.round(77 * ((Date.now() - j.renderAt) / 1000) / Math.max(5, j.duration * FACTOR)));
        }
        j.eta = Math.max(5, Math.round(total - el)); j.state = "running";
        return tell(j);
      }
      if (run.conclusion === "success") {
        const got = (await past()).find((x) => x.id === j.id) || (await past()).find((x) => x.sha === j.sha && x.format === j.format);
        if (got) return tell({ ...got, id: j.id });
        return tell(Object.assign(j, { state: "failed", error: { kind: "upload", message: "The run finished but its MP4 isn’t on the release.", action: j.link ? `<a class="xp-btn" href="${esc(j.link)}" target="_blank" rel="noopener noreferrer">Open the run on GitHub</a>` : "" } }));
      }
      if (run.conclusion === "cancelled") return tell(Object.assign(j, { state: "cancelled", stage: "cancelled" }));
      const jobs = await ghJSON(`${R()}/actions/runs/${j.runId}/jobs`).catch(() => ({ jobs: [] }));
      const bad = ((((jobs.jobs || [])[0] || {}).steps) || []).find((s) => s.conclusion === "failure");
      const kind = !bad ? "render" : STEP(bad.name) === "render" ? "render" : /inputs/i.test(bad.name) ? "setup" : STEP(bad.name);
      tell(Object.assign(j, { state: "failed", finished: new Date().toISOString(), error: { kind, message: `It stopped at “${bad ? bad.name : "the run"}” on GitHub Actions${kind === "render" ? " (the log says whether Hyperframes found errors in the project, or the render crashed)" : ""}.`,
        action: j.link ? `<a class="xp-btn" href="${esc(j.link)}" target="_blank" rel="noopener noreferrer">Show the log on GitHub</a>` : "" } }));
    }
    function tick() {
      if (timer) return;
      timer = setTimeout(async () => { timer = null; for (const j of [...live.values()]) { try { await track(j); } catch (e) { console.warn("export", e); } } if (live.size) tick(); }, POLL);
    }
    async function cancel(id) {
      const j = live.get(id); if (!j) return null;
      if (j.runId) { const r = await gh(`${R()}/actions/runs/${j.runId}/cancel`, { method: "POST" }); if (!r.ok && r.status !== 409) throw err(r.status === 403 ? ask("Actions: Read and write") : `GitHub ${r.status} cancelling the run.`); }
      Object.assign(j, { state: "cancelled", stage: "cancelled" }); tell(j); return j;
    }
    /** Into a Blob through the API (needs CORS on GitHub's asset host, which it doesn't send today), else GitHub's own download link. */
    async function download(j) {
      if (!blobBroken && j.assetId) {
        try {
          const r = await gh(`${R()}/releases/assets/${j.assetId}`, { accept: "application/octet-stream" });
          if (r.ok) { const a = document.createElement("a"); a.href = URL.createObjectURL(await r.blob()); a.download = j.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return; }
        } catch { blobBroken = true; }                                        // remembered for this page: CORS (or the CSP) said no
      }
      if (!j.link) throw err("GitHub didn’t give a download link for this file.");
      const a = document.createElement("a"); a.href = j.link; a.target = "_blank"; a.rel = "noopener noreferrer"; document.body.appendChild(a); a.click(); a.remove();
    }

    function open(v = {}) {
      opened = v;
      panel ||= window.ScrublineExportPanel.create(document.body, { engine: "actions", state, start, cancel, download, setup });
      document.querySelector(".xp-scrim")?.classList.toggle("xp-light", document.documentElement.classList.contains("sl-light"));
      panel.open(v);
    }
    if (live.size) tick();
    return { open, jobs: () => [...live.values()] };
  }
  window.ScrublineBrokerExports = Object.freeze({ create });
})();
