// Scrubline hosted studio: GitHub's callback on the broker origin (docs/github-mode.md, "Sign-in").
//
// Two kinds of visit land here:
//  - A sign-in the broker started: ?code=…&state=… Checks the state against the one saved in this tab, trades the code
//    for a token at /api/github/token (which stores and logs nothing), keeps the token in this origin's storage, and
//    goes back to where sign-in started.
//  - The return from installing the GitHub App (the App asks for user authorization during installation):
//    ?code=…&installation_id=…&setup_action=install|update, with no state. That code is NOT exchanged: with no state
//    it can't be told apart from a forged link (CSRF). Instead it goes back to the page that showed the install link
//    (saved by the broker), with ?installed=1 so the broker says so and checks access again; if nobody is signed in,
//    with &signin=1 too, so the broker starts a normal sign-in (state + PKCE).
// Anything else (a stale tab, a link from elsewhere) is refused, with a way back.
(async () => {
  const box = document.getElementById("b-note");
  const note = (text) => {
    box.replaceChildren(document.createTextNode(text + " "));
    const a = document.createElement("a"); a.href = "/"; a.textContent = "Back to Scrubline"; box.appendChild(a);
  };
  const q = new URLSearchParams(location.search);
  const store = (s, k) => { try { const v = s.getItem(k); s.removeItem(k); return v; } catch { return null; } };

  // 1. back from installing the App
  if (/^(install|update)$/.test(q.get("setup_action") || "") && /^\d{1,20}$/.test(q.get("installation_id") || "")) {
    const saved = store(localStorage, "scrubline.installReturn");
    let dest = new URL("/", location.origin);
    try { const u = new URL(saved || "/", location.origin); if (u.origin === location.origin && u.pathname === "/") dest = u; } catch {}   // only the broker's own page
    dest.searchParams.set("installed", "1");
    let signedIn = false; try { signedIn = !!(JSON.parse(localStorage.getItem("scrubline.auth") || "null") || {}).access; } catch {}
    if (!signedIn) dest.searchParams.set("signin", "1");
    box.textContent = "Scrubline app installed. Taking you back…";
    return location.replace(dest.href);
  }

  // 2. a sign-in started here
  const saved = (() => { try { return JSON.parse(store(sessionStorage, "scrubline.oauth") || "null"); } catch { return null; } })();
  if (q.get("error")) return note(`GitHub sign-in was cancelled (${q.get("error")}).`);
  if (!saved || !q.get("code") || q.get("state") !== saved.state) return note("This sign-in link is stale or wasn't started here. Go back to the studio and press Sign in again.");
  const back = (() => { try { const u = new URL(saved.back); return u.origin === location.origin ? u.href : location.origin + "/"; } catch { return location.origin + "/"; } })();
  const r = await fetch("/api/github/token", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: q.get("code"), code_verifier: saved.verifier, redirect_uri: saved.redirect }) }).catch(() => null);
  const j = r && (await r.json().catch(() => ({})));
  if (!r || !r.ok || !j.access_token) return note(`GitHub sign-in failed: ${(j && (j.error_description || j.error)) || "no answer"}.`);
  localStorage.setItem("scrubline.auth", JSON.stringify({ kind: "app", access: j.access_token, refresh: j.refresh_token || null,
    expiresAt: j.expires_in ? Date.now() + j.expires_in * 1000 : null, refreshExpiresAt: j.refresh_token_expires_in ? Date.now() + j.refresh_token_expires_in * 1000 : null }));
  location.replace(back);
})();
