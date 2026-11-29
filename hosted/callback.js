// Scrubline hosted studio: GitHub sign-in callback (broker origin). Checks the state, trades the code for a token at
// /api/github/token (which stores and logs nothing), keeps the token in this origin's storage, and goes back.
(async () => {
  const note = (t) => { document.getElementById("b-note").textContent = t; };
  const q = new URLSearchParams(location.search);
  let saved = null; try { saved = JSON.parse(sessionStorage.getItem("scrubline.oauth") || "null"); sessionStorage.removeItem("scrubline.oauth"); } catch {}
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
