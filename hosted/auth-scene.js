// Scrubline hosted studio: the sign-in scene (flows 1.2–1.5). The office painting is the page; the form is a
// letterhead set into the room, with a lamp, a pool of light, cigarette smoke and an ember drawn over the art in the
// painting's own coordinates (1659×882). Used by dashboard.js (sign in, choose repositories) and callback.js (back from
// GitHub, link expired). Broker origin: no inline styles (CSP style-src 'self'); everything is classes in dashboard.css.
(() => {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const MARK = `<svg width="24" height="24" viewBox="0 0 22 22" aria-hidden="true"><path d="M2 15v4M6 13v6M10 15v4M18 15v4" stroke="currentColor" stroke-width="1.5"/><path d="M14 4v16" stroke="#D8AE2C" stroke-width="2"/><path d="M11 2h6l-3 4z" fill="#D8AE2C"/></svg>`;
  const STATES = {
    signin: { eyebrow: "Sign in", quote: "Every note lands on a moment, and a spot in the frame." },
    install: { eyebrow: "One more step", quote: "You choose what Scrubline sees. Nothing else." },
    signing: { eyebrow: "Back from GitHub", quote: "Lights on. Pulling the reels." },
    error: { eyebrow: "Start again", quote: "It happens. Start again; it takes a moment." },
  };
  const FX = `<svg class="mm-auth__fx" viewBox="0 0 1659 882" preserveAspectRatio="xMinYMid slice" aria-hidden="true">
    <defs>
      <radialGradient id="au-lamp"><stop offset="0" stop-color="#FFE9B0" stop-opacity=".95"/><stop offset=".6" stop-color="#F5C766" stop-opacity=".35"/><stop offset="1" stop-color="#F5C766" stop-opacity="0"/></radialGradient>
      <radialGradient id="au-pool"><stop offset="0" stop-color="#FFD98A" stop-opacity=".55"/><stop offset="1" stop-color="#FFD98A" stop-opacity="0"/></radialGradient>
      <radialGradient id="au-ember"><stop offset="0" stop-color="#FF9A4A" stop-opacity=".55"/><stop offset=".45" stop-color="#E8582A" stop-opacity=".22"/><stop offset="1" stop-color="#E8582A" stop-opacity="0"/></radialGradient>
      <filter id="au-smokeblur" x="-50%" y="-20%" width="200%" height="140%"><feGaussianBlur stdDeviation="2"/></filter>
    </defs>
    <ellipse class="mm-pool" cx="584" cy="382" rx="170" ry="70" fill="url(#au-pool)"/>
    <g filter="url(#au-smokeblur)">
      <path class="mm-smoke" d="M463 354 C457 340 469 330 462 316 C455 302 467 293 459 278 C452 265 462 255 455 240"/>
      <path class="mm-smoke mm-smoke--b" d="M464 352 C469 338 459 326 466 312 C472 299 461 288 467 274 C472 262 464 250 469 236"/>
      <path class="mm-smoke mm-smoke--c" d="M462 350 C456 335 466 323 459 308 C452 294 463 284 456 268 C450 256 459 246 453 232"/>
    </g>
    <circle class="mm-ember__glow" cx="464" cy="356" r="7" fill="url(#au-ember)"/>
    <circle class="mm-ember__core" cx="464" cy="356" r="1.6" fill="#FFB070"/>
    <ellipse class="mm-lamp" cx="576" cy="302" rx="58" ry="16" fill="url(#au-lamp)"/>
  </svg>`;
  /** The whole page for one state; body is the card's content (trusted markup from the caller). */
  window.ScrublineAuthScene = (state, body, { home = "/" } = {}) => {
    const s = STATES[state] || STATES.signin;
    return `<div class="mm-auth" data-state="${esc(state)}">
      <img class="mm-auth__art" src="/art/office-night.jpg" alt="An oil painting of a mid-century office at night: a man in a green leather armchair by the window, a drafting desk lit by a green banker’s lamp, walnut panelling, a sofa and an abstract painting.">
      ${FX}
      <div class="mm-auth__shade"></div>
      <a class="mm-auth__brand" href="${esc(home)}">${MARK}Scrubline</a>
      <p class="mm-auth__quote">${esc(s.quote)}</p>
      <main class="mm-auth__card" aria-labelledby="auth-h">
        <div class="mm-auth__eyebrow"><span class="mm-smallcaps mm-auth__eb">${esc(s.eyebrow)}</span><span class="mm-smallcaps mm-auth__est">Scrubline · Est. 2026</span></div>
        ${body}
      </main>
    </div>`;
  };
})();
