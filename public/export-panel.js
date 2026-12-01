// Scrubline: the Export panel (README "Export"). One UI, two engines: the local studio renders on this computer
// (src/exports.mjs, through /api/exports), the hosted studio on the user's own GitHub Actions (hosted/broker.js). The
// page that loads this gives it a backend; the panel only draws. Plain JS, no dependencies; styles in export-panel.css.
//
//   const panel = ScrublineExportPanel.create(host, backend)     panel.open({ sha, label }) · panel.update(job) · panel.close()
//
// backend: {
//   engine: "local" | "actions",
//   state({ sha }) -> { formats: [{ id, width, height, duration }], exports: [job], canStart, why, setup: null | { needed: true, ... },
//                       pending: null | { kind: "uncommitted" | "unsaved", n }, estimate: (duration, nFormats) -> string, version: { sha, short, label } }
//                       chat?: { prompts: (format) -> [{ id, label, text, how, setup }], first } (render it in a chat with an agent instead: shown first when
//                       `first`, otherwise under the Export button)
//                       draft?: { record() -> { name, url, bytes, ext }, unsaved } | { why } (record a quick, lower-quality draft in this browser)
//                       fix?: { href, label } (a link that fixes `why`, e.g. the hosted studio's Permissions panel)
//   start({ sha, format, round }) -> [job]     cancel(id)     download(job)     setup?() -> state     onClose?()
// }
// job: { id, sha, short, format, name, state: queued|running|ready|failed|cancelled, stage, done, total, pct, eta, bytes, finished, by,
//        error: { kind, message } | null, log, draft, link? }
(() => {
  "use strict";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const size = (n) => (!n ? "" : n < 1048576 ? Math.round(n / 1024) + " KB" : (n / 1048576).toFixed(1) + " MB");
  const mmss = (s) => (s == null ? "" : s < 60 ? `${Math.max(1, Math.round(s))} s` : `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, "0")} s`);
  const when = (iso) => { if (!iso) return ""; const d = new Date(iso), s = (Date.now() - d) / 1000; return s < 60 ? "just now" : s < 3600 ? Math.round(s / 60) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : d.toLocaleDateString([], { day: "numeric", month: "short" }); };
  const FMT = (f) => (f.width > f.height ? "16:9 · Landscape" : f.width < f.height ? "9:16 · Vertical" : "1:1 · Square") + (/^(landscape|portrait|vertical|square)$/.test(f.id) ? "" : " · " + f.id);
  const STAGE = { queued: "Waiting to start", saving: "Saving edits", dispatch: "Starting on GitHub Actions", setup: "Preparing the runner", lint: "Checking the project", bake: "Baking the studio edits",
    render: "Rendering", encode: "Encoding", upload: "Uploading", ready: "Ready", failed: "Didn’t finish", cancelled: "Cancelled" };
  const ERR = { lint: "The project has errors, so it wasn’t rendered.", permission: "Scrubline isn’t allowed to do that on GitHub yet.", setup_missing: "Exports aren’t set up for this repository yet.",
    actions_disabled: "GitHub Actions is turned off for this repository.", render: "The render crashed.", encode: "Encoding the MP4 failed.", linked: "Some linked footage is missing.", bake: "Baking the studio edits failed." };
  const stageText = (j) => j.state === "running" && j.stage === "render" && j.total ? `Rendering ${j.done || 0} / ${j.total} frames` : STAGE[j.state === "running" || j.state === "queued" ? j.stage : j.state] || j.stage || "";

  function create(host, backend) {
    const box = document.createElement("div"); box.className = "xp-scrim"; box.hidden = true; host.appendChild(box);
    let S = null, ver = null, fmt = null, busy = false, lastFocus = null, agent = "claude", lastDraft = null, draftErr = "";
    const jobs = new Map();
    const keydown = (e) => { if (e.key === "Escape" && !box.hidden) close(); };
    function close() { box.hidden = true; document.removeEventListener("keydown", keydown); backend.onClose && backend.onClose(); if (lastFocus && lastFocus.focus) lastFocus.focus(); }
    async function open(opts = {}) {
      lastFocus = document.activeElement; ver = opts; box.hidden = false; document.addEventListener("keydown", keydown);
      box.innerHTML = `<div class="xp" role="dialog" aria-modal="true" aria-labelledby="xp-h"><div class="xp-head"><h2 id="xp-h">Export MP4</h2><button class="xp-btn xp-quiet" type="button" data-x aria-label="Close">✕</button></div><p class="xp-dim" role="status">Loading…</p></div>`;
      box.querySelector("[data-x]").addEventListener("click", close);
      try { S = await backend.state({ sha: opts.sha || null }); } catch (e) { return error(e); }
      for (const j of S.exports || []) jobs.set(j.id, j);
      fmt = fmt && (fmt === "all" || S.formats.some((f) => f.id === fmt)) ? fmt : (S.formats[0] || {}).id;
      draw();
    }
    function error(e) { const p = box.querySelector(".xp"); if (p) p.insertAdjacentHTML("beforeend", `<p class="xp-err" role="alert">${esc(e.message || e)}</p>`); }
    const vSha = () => (S && S.version ? S.version.sha : ver && ver.sha);
    function draw() {
      if (!S || box.hidden) return;
      const v = S.version || { short: (ver.sha || "").slice(0, 7), label: ver.label || "" };
      const all = [...jobs.values()].sort((a, b) => String(b.created || b.finished || "").localeCompare(String(a.created || a.finished || "")));
      const live = all.filter((j) => j.state === "queued" || j.state === "running" || ((j.state === "failed" || j.state === "cancelled") && j._mine));
      const mine = all.filter((j) => j.state === "ready" && (!vSha() || j.sha === vSha()));
      const others = all.filter((j) => j.state === "ready" && vSha() && j.sha !== vSha()).slice(0, 8);
      const f0 = S.formats.find((f) => f.id === fmt) || S.formats[0];
      const dur = f0 ? f0.duration : 0, nF = fmt === "all" ? S.formats.length : 1;
      const already = fmt !== "all" && mine.find((j) => j.format === fmt);
      const exporting = live.some((j) => (j.state === "queued" || j.state === "running") && j.sha === vSha() && (fmt === "all" || j.format === fmt));
      const row = (j) => `<li class="xp-job" data-job="${esc(j.id)}"><div class="xp-job-h"><b>${esc(j.name || j.format)}</b>${j.draft ? `<span class="xp-tag xp-warn">Draft quality: linked footage used preview copies</span>` : ""}</div>
          ${j.state === "ready" ? `<div class="xp-job-m">${esc([j.format, size(j.bytes), when(j.finished), j.by ? "by " + j.by : ""].filter(Boolean).join(" · "))}</div>
            <div class="xp-row"><button class="xp-btn xp-primary" type="button" data-dl="${esc(j.id)}">Download</button>${j.link ? `<a class="xp-btn" href="${esc(j.link)}" target="_blank" rel="noopener noreferrer">Download from GitHub</a>` : ""}</div>`
          : j.state === "failed" ? `<p class="xp-err">${esc((j.error && (ERR[j.error.kind] ? ERR[j.error.kind] + " " : "")) || "")}${esc(j.error ? j.error.message : "")}</p>
            ${j.error && j.error.action ? `<div class="xp-row">${j.error.action}</div>` : ""}${j.log ? `<details class="xp-log"><summary>Show details</summary><pre>${esc(String(j.log).split("\n").slice(-40).join("\n"))}</pre></details>` : ""}`
          : j.state === "cancelled" ? `<p class="xp-dim">Cancelled.</p>`
          : `<div class="xp-stage"><span>${esc(stageText(j))}</span><span class="xp-dim">${j.eta != null ? esc(mmss(j.eta)) + " left" : ""}</span></div>
            <div class="xp-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${j.pct || 0}"><i data-w="${Math.max(2, j.pct || 0)}"></i></div>
            <div class="xp-row">${j.link ? `<a class="xp-btn xp-quiet" href="${esc(j.link)}" target="_blank" rel="noopener noreferrer">Watch it on GitHub</a>` : ""}<button class="xp-btn" type="button" data-cancel="${esc(j.id)}">Cancel</button></div>`}</li>`;
      const setup = S.setup && S.setup.needed;
      const prompts = S.chat && typeof S.chat.prompts === "function" ? S.chat.prompts(fmt || (f0 && f0.id) || "") : [];
      const cur = prompts.find((x) => x.id === agent) || prompts[0];
      const chatBody = cur ? `<p class="xp-dim">Paste this into a chat with Claude Code or Codex. It renders the same file there and hands you the MP4. Nothing is added to the repository, and it doesn’t use GitHub Actions.</p>
          <div class="xp-tabs" role="tablist" aria-label="Agent">${prompts.map((x) => `<button class="xp-tab" type="button" role="tab" data-agent="${esc(x.id)}" aria-selected="${x === cur}">${esc(x.label)}</button>`).join("")}</div>
          <textarea class="xp-prompt" id="xp-prompt" readonly rows="7" aria-label="Prompt for ${esc(cur.label)}">${esc(cur.text)}</textarea>
          <div class="xp-row"><button class="xp-btn xp-primary" type="button" data-copy-prompt>Copy prompt</button><span class="xp-dim" id="xp-copied" role="status"></span></div>
          <details class="xp-log"><summary>${esc(cur.how)}</summary><pre>${esc(cur.setup)}</pre></details>` : "";
      const chatFirst = cur && S.chat.first;
      const chatHTML = !cur ? "" : chatFirst ? `<div class="xp-card xp-chat" id="xp-chat"><b>Render it in a chat</b>${chatBody}</div>`
        : `<div class="xp-card xp-chat" id="xp-chat"><b>Or render it in a chat with Claude Code or Codex</b>${chatBody}</div>`;
      const D = S.draft;
      const draftHTML = !D ? "" : `<div class="xp-card xp-draft" id="xp-draft"><b>Or record a quick draft in this browser</b>
          <p class="xp-dim">Plays the film once in this tab and records it. <b>It’s lower quality than an export</b> with Claude, Codex or GitHub Actions: it’s the size of the studio on your screen, it can drop frames, and the timing isn’t frame-exact. Good for a quick look, not for publishing.</p>
          ${D.record ? `<p class="xp-dim">When the browser asks what to share, pick <b>This tab</b>, and tick <b>Also share tab audio</b> for sound. It records the format on screen in the studio${D.unsaved ? ", with your unsaved edits" : ""}.</p>
            <div class="xp-row"><button class="xp-btn" type="button" data-draft>Record a draft</button></div>` : `<p class="xp-dim">${esc(D.why || "")}</p>`}
          ${lastDraft ? `<div class="xp-row"><a class="xp-btn xp-primary" data-draft-file href="${esc(lastDraft.url)}" download="${esc(lastDraft.name)}">Download ${esc(lastDraft.name)}</a><span class="xp-dim">${esc(size(lastDraft.bytes))} · draft quality</span></div>` : ""}
          ${draftErr ? `<p class="xp-err" role="alert">${esc(draftErr)}</p>` : ""}</div>`;
      box.querySelector(".xp").innerHTML = `<div class="xp-head"><h2 id="xp-h">Export MP4</h2><button class="xp-btn xp-quiet" type="button" data-x aria-label="Close">✕</button></div>
        <p class="xp-ver">${esc(v.label || "This version")} <code>${esc(v.short || "")}</code>${v.subject ? ` <span class="xp-dim">${esc(v.subject)}</span>` : ""}</p>
        ${chatFirst ? chatHTML + draftHTML : ""}
        ${setup ? `<div class="xp-card"><b>${chatFirst ? "Or set up exports on GitHub Actions" : "Set up exports for this repository"}</b><p class="xp-dim">${esc(S.setup.text || "")}</p>${S.setup.html || ""}</div>` : `
        ${S.formats.length > 1 ? `<fieldset class="xp-fmts"><legend>Format</legend>${S.formats.map((f) => `<label class="xp-chip"><input type="radio" name="xp-fmt" value="${esc(f.id)}"${fmt === f.id ? " checked" : ""}>${esc(FMT(f))} <span class="xp-dim">${f.width}×${f.height}</span></label>`).join("")}
          <label class="xp-chip"><input type="radio" name="xp-fmt" value="all"${fmt === "all" ? " checked" : ""}>All formats</label></fieldset>` : f0 ? `<p class="xp-dim">${esc(FMT(f0))} · ${f0.width}×${f0.height}</p>` : ""}
        <p class="xp-dim">H.264 High, the project’s own size and frame rate, AAC 320 kbit/s. ${dur ? esc(S.estimate(dur, nF)) : ""}</p>
        ${S.pending && S.pending.n ? `<p class="xp-note">${S.pending.kind === "unsaved" ? `Your ${S.pending.n} unsaved edit${S.pending.n === 1 ? "" : "s"} will be saved first, so the file has everything on screen.` : `${S.pending.n} change${S.pending.n === 1 ? " isn’t" : "s aren’t"} committed yet, so ${S.pending.n === 1 ? "it isn’t" : "they aren’t"} in this export (it renders the last commit). Ask Claude to checkpoint first if ${S.pending.n === 1 ? "it" : "they"} should be.`}</p>` : ""}
        <div class="xp-row">${S.canStart ? `<button class="xp-btn xp-primary" type="button" data-start${busy || exporting ? " disabled" : ""}>${exporting ? "Exporting…" : already ? "Download (already exported)" : fmt === "all" ? `Export ${S.formats.length} formats` : "Export"}</button>` : `<p class="xp-dim" id="xp-why">${esc(S.why || "You can download existing exports; starting a new one needs write access to the repository.")}</p>${fixLink(S.fix)}`}</div>`}
        ${chatFirst ? "" : chatHTML + draftHTML}
        <p class="xp-err" id="xp-msg" role="alert"></p>
        ${live.length ? `<h3>In progress</h3><ul class="xp-list">${live.map(row).join("")}</ul>` : ""}
        <h3>This version</h3>${mine.length ? `<ul class="xp-list">${mine.map(row).join("")}</ul>` : `<p class="xp-dim">No exports of this version yet.</p>`}
        ${others.length ? `<details class="xp-more"><summary>Other versions (${others.length})</summary><ul class="xp-list">${others.map((j) => row(j).replace("<b>", `<b><code>${esc(j.short)}</code> `)).join("")}</ul></details>` : ""}`;
      const p = box.querySelector(".xp");
      p.querySelectorAll("[data-w]").forEach((i) => { i.style.width = i.dataset.w + "%"; });   // CSSOM, not a style attribute (the broker's CSP)
      p.querySelector("[data-x]").addEventListener("click", close);
      p.querySelectorAll('input[name="xp-fmt"]').forEach((r) => r.addEventListener("change", () => { fmt = r.value; draw(); }));
      p.querySelector("[data-start]")?.addEventListener("click", start);
      p.querySelector("[data-draft]")?.addEventListener("click", async () => {   // the panel steps aside (it would be in the recording); back with the file
        const keep = ver; draftErr = "";
        const run = S.draft.record();                                         // first, inside the click: the browser asks what to share
        close();
        try { lastDraft = await run; } catch (e) { draftErr = e.message || String(e); }
        open(keep);
      });
      p.querySelectorAll("[data-agent]").forEach((b) => b.addEventListener("click", () => { agent = b.dataset.agent; draw(); p.querySelector(`[data-agent="${CSS.escape(agent)}"]`)?.focus(); }));
      p.querySelector("[data-copy-prompt]")?.addEventListener("click", async () => {
        const t = p.querySelector("#xp-prompt"), out = p.querySelector("#xp-copied");
        try { await navigator.clipboard.writeText(t.value); out.textContent = "Copied. Paste it into a new chat."; }
        catch { t.focus(); t.select(); out.textContent = "Press Ctrl+C (⌘C on a Mac) to copy it."; }
      });
      p.querySelectorAll("[data-dl]").forEach((b) => b.addEventListener("click", async () => { b.disabled = true; try { await backend.download(jobs.get(b.dataset.dl)); } catch (e) { msg(e.message || e); } finally { b.disabled = false; } }));
      p.querySelectorAll("[data-cancel]").forEach((b) => b.addEventListener("click", async () => { b.disabled = true; try { const j = await backend.cancel(b.dataset.cancel); if (j) update(j); } catch (e) { msg(e.message || e); } }));
      p.querySelectorAll("[data-setup]").forEach((b) => b.addEventListener("click", async () => { b.disabled = true; try { S = await backend.setup(b.dataset.setup); draw(); } catch (e) { msg(e.message || e, e.fix); b.disabled = false; } }));
    }
    const fixLink = (f) => (f && typeof f.href === "string" && /^\/(?!\/)/.test(f.href) ? `<a class="xp-btn" data-fix href="${esc(f.href)}" target="_blank" rel="noopener">${esc(f.label || "Fix this")}</a>` : "");
    const msg = (t, f) => { const m = box.querySelector("#xp-msg"); if (m) m.innerHTML = esc(t) + (f ? " " + fixLink(f) : ""); };
    async function start() {
      const already = fmt !== "all" && [...jobs.values()].find((j) => j.state === "ready" && j.sha === vSha() && j.format === fmt);
      if (already) return backend.download(already);
      busy = true; draw();
      try { for (const j of await backend.start({ sha: vSha(), format: fmt, round: ver && ver.round })) { j._mine = true; jobs.set(j.id, j); } }
      catch (e) { busy = false; draw(); return msg(e.message || e, e.fix); }
      busy = false; draw();
    }
    function update(j) { if (!j || !j.id) return; const was = jobs.get(j.id); jobs.set(j.id, { ...was, ...j, _mine: was ? was._mine : j._mine }); draw(); }
    return { open, close, update, isOpen: () => !box.hidden, jobs: () => [...jobs.values()] };
  }
  window.ScrublineExportPanel = Object.freeze({ create });
})();
