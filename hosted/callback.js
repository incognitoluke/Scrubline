// Scrubline hosted studio: GitHub's callback on the broker origin (docs/github-mode.md, "Sign-in").
//
// Two kinds of visit land here:
//  - A sign-in the broker started: ?code=…&state=… Checks the state against the one saved in this tab, trades the code
//    for a token at /api/github/token (which stores and logs nothing), keeps the token in this origin's storage, and
//    goes back to where sign-in started. While it works it shows the steps (1.4 "Back from GitHub"): GitHub confirmed
//    who you are (/user), which repositories Scrubline can open (the App's installations), then back.
//  - The return from installing the GitHub App (the App asks for user authorization during installation):
//    ?code=…&installation_id=…&setup_action=install|update, with no state. That code is NOT exchanged: with no state
//    it can't be told apart from a forged link (CSRF). Instead it goes back to the page that showed the install link
//    (saved by the broker or the dashboard), with ?installed=1&installation=<id> so the page says so and checks access
//    again; if nobody is signed in, with &signin=1 too, so the broker starts a normal sign-in (state + PKCE).
// Anything else (a stale tab, a link from elsewhere) is refused, with a way back (1.5).
(async () => {
  const root = document.getElementById("b-note");
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const I = (d, cls = "") => `<svg class="sl-i${cls ? " " + cls : ""}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
  const ICON = {
    check: "<path d='M5 12.5l4.5 4.5L19 7'/>", refresh: "<path d='M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4v4h-4'/>", clock: "<circle cx='12' cy='12' r='8'/><path d='M12 7.5V12l3 2'/>",
    alert: "<path d='M12 3.5l9.5 16.5h-19z'/><path d='M12 10v4.5M12 17.2v.3'/>",
    github: "<path d='M9 19c-4 1.3-4-2-5.5-2.5M15 21v-3.4c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.3 4.3 0 0 0-.1-3.2s-1-.3-3.4 1.3a11.6 11.6 0 0 0-6.2 0C6.6 2.9 5.6 3.2 5.6 3.2a4.3 4.3 0 0 0-.1 3.2A4.6 4.6 0 0 0 4.2 9.6c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21'/>",
  };
  const MARK = `<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><path d="M2 15v4M6 13v6M10 15v4M18 15v4" stroke="currentColor" stroke-width="1.5"/><path d="M14 4v16" stroke="#D8AE2C" stroke-width="2"/><path d="M11 2h6l-3 4z" fill="#D8AE2C"/></svg>`;
  /** The split sign-in layout: art left, the column on the right. */
  const page = (error, body) => {
    root.className = "d";
    root.innerHTML = `<div class="d-auth"><div class="d-auth__art${error ? " is-error" : ""}"><img src="/art/${error ? "auth-error" : "auth-signin"}.png" alt=""><a class="sl-mark" href="/">${MARK}Scrubline</a>
      <p class="t-display-m d-auth__quote">${error ? "Start again, it takes a moment." : "Every note lands on a moment and a spot in the frame."}</p></div>
      <main class="d-auth__main"><div class="d-auth__col">${body}</div></main></div>`;
  };
  /** 1.5: sign-in didn't finish. */
  const fail = (title, text, why) => page(true, `
    <div class="d-auth__head" role="alert"><span class="sl-status sl-status--conflict">${I(ICON.alert, "sm")}Sign-in didn’t finish</span><h1 class="t-display-l">${esc(title)}</h1><p class="t-body-m c-2">${esc(text)}</p></div>
    <div class="d-row"><a class="sl-btn sl-btn--primary sl-btn--lg" id="c-again" href="/#signin">${I(ICON.github)}Sign in again</a><a class="sl-btn sl-btn--lg" id="c-home" href="/">Go to Home</a></div>
    ${why ? `<details class="d-more"><summary class="t-body-s c-2">Why this happens</summary><p class="t-caption c-2">${esc(why)}</p></details>` : ""}`);
  /** 1.4: back from GitHub; steps as they happen (done, now, to do). */
  const STEPS = ["Checking with GitHub that it’s you", "Checking which repositories Scrubline can open", "Taking you back to your videos"];
  const steps = (state) => page(false, `
    <div class="d-auth__head" role="status"><span class="t-mono-label c-3">Back from GitHub</span><h1 class="t-display-l">Getting things ready…</h1><p class="t-body-m c-2">This takes a few seconds.</p></div>
    <div class="sl-progress" aria-hidden="true">${state.map((s) => `<i class="${s.s === "done" ? "done" : s.s === "now" ? "" : "todo"}"></i>`).join("")}</div>
    <div class="sl-steps" id="c-steps">${state.map((s) => `<div class="sl-step${s.s === "done" ? " is-done" : s.s === "now" ? " is-now" : ""}">${I(s.s === "done" ? ICON.check : s.s === "now" ? ICON.refresh : ICON.clock)}<span>${esc(s.text)}</span><span class="t-mono c-3">${esc(s.note || "")}</span></div>`).join("")}</div>`);
  const q = new URLSearchParams(location.search);
  const store = (s, k) => { try { const v = s.getItem(k); s.removeItem(k); return v; } catch { return null; } };

  // 1. back from installing the App
  if (/^(install|update)$/.test(q.get("setup_action") || "") && /^\d{1,20}$/.test(q.get("installation_id") || "")) {
    const saved = store(localStorage, "scrubline.installReturn");
    let dest = new URL("/", location.origin);
    try { const u = new URL(saved || "/", location.origin); if (u.origin === location.origin && u.pathname === "/") dest = u; } catch {}   // only the broker's own page
    dest.searchParams.set("installed", "1"); dest.searchParams.set("installation", q.get("installation_id"));
    let signedIn = false; try { signedIn = !!(JSON.parse(localStorage.getItem("scrubline.auth") || "null") || {}).access; } catch {}
    if (!signedIn) dest.searchParams.set("signin", "1");
    steps([{ s: "done", text: "Scrubline app installed" }, { s: "now", text: STEPS[2] }]);
    return location.replace(dest.href);
  }

  // 2. a sign-in started here
  const saved = (() => { try { return JSON.parse(store(sessionStorage, "scrubline.oauth") || "null"); } catch { return null; } })();
  if (q.get("error")) return fail("Sign-in was cancelled.", `GitHub said “${q.get("error_description") || q.get("error")}”. Nothing changed; you can start again.`);
  if (!saved || !q.get("code") || q.get("state") !== saved.state)
    return fail("That sign-in link has expired.", "Sign-in links only work once, in the tab that started them. This one came from another tab or an old page. Nothing is wrong with your account.",
      "Scrubline only accepts a sign-in that this browser started. A link with no matching request could be forged, so we stop and ask you to start again.");
  const back = (() => { try { const u = new URL(saved.back); return u.origin === location.origin ? u.href : location.origin + "/"; } catch { return location.origin + "/"; } })();
  let firstTime = false;
  const state = [{ s: "now", text: STEPS[0] }, { s: "todo", text: STEPS[1] }, { s: "todo", text: STEPS[2] }];
  steps(state);
  const r = await fetch("/api/github/token", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: q.get("code"), code_verifier: saved.verifier, redirect_uri: saved.redirect }) }).catch(() => null);
  const j = r && (await r.json().catch(() => ({})));
  if (!r || !r.ok || !j.access_token) return fail("GitHub didn’t finish the sign-in.", `GitHub said: ${(j && (j.error_description || j.error)) || "no answer"}. Nothing changed; you can start again.`);
  localStorage.setItem("scrubline.auth", JSON.stringify({ kind: "app", access: j.access_token, refresh: j.refresh_token || null,
    expiresAt: j.expires_in ? Date.now() + j.expires_in * 1000 : null, refreshExpiresAt: j.refresh_token_expires_in ? Date.now() + j.refresh_token_expires_in * 1000 : null }));

  // who signed in, and how many repositories the App can open: best effort, straight from GitHub (the token stays on this origin)
  const API = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && /^https?:\/\//.test(saved.api || "") ? saved.api.replace(/\/$/, "") : "https://api.github.com";
  const get = async (p) => { const x = await fetch(API + p, { headers: { Authorization: "Bearer " + j.access_token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" }); if (!x.ok) throw new Error(x.status); return x.json(); };
  try { const u = await get("/user"); state[0] = { s: "done", text: `GitHub confirmed it’s you${typeof u.login === "string" ? ", @" + u.login : ""}` }; }
  catch { state[0] = { s: "done", text: "GitHub confirmed it’s you" }; }
  state[1].s = "now"; steps(state);
  try {
    const inst = (await get("/user/installations?per_page=100")).installations || [];
    firstTime = !inst.length;
    let n = 0; for (const i of inst.slice(0, 10)) n += +(await get(`/user/installations/${encodeURIComponent(i.id)}/repositories?per_page=1`)).total_count || 0;
    state[1] = { s: "done", text: STEPS[1], note: `${n} found` };
  } catch { state[1] = { s: "done", text: STEPS[1] }; }
  state[2].s = "now"; steps(state);
  // first time (the App isn't on any repository yet) and sign-in started on Home: the next step is choosing repositories (1.3)
  const home = (() => { try { const u = new URL(back); return u.pathname === "/" && !new URLSearchParams(u.search).get("repo"); } catch { return false; } })();
  location.replace(firstTime && home ? Object.assign(new URL(back), { hash: "#install" }).href : back);
})();
