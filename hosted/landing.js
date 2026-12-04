// Scrubline hosted studio: the landing page (design flow 1.1, "Storyboard to Boardroom").
//
// What the broker origin shows at / when nobody is signed in. Broker origin only, and static: it makes no GitHub API
// calls and holds no data. The dashboard calls ScrublineLanding.render(main, { signIn, tokenSignIn, sampleLink }):
//   signIn       every "Sign in" / "Sign in with GitHub" button (opens the sign-in screen)
//   tokenSignIn  the pasted-token path (the design has no button for it on this page; any [data-token] control calls it)
//   sampleLink   the studio link to the sample film (optional; "Open the sample" is left out without it)
// CSP: no inline styles here. Every per-element value is a class in landing.css (the dust motes' timings included).
(() => {
  "use strict";
  const GITHUB = "https://github.com/incognitoluke/Scrubline";
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  // the navbar's mark: its ink and gold follow the navbar as it darkens on scroll (classes, not attributes: they take CSS variables)
  const LOGO = '<svg class="mm-nav__mark" viewBox="0 0 22 22" aria-hidden="true"><path class="mm-nav__ink" d="M2 15v4M6 13v6M10 15v4M18 15v4" stroke-width="1.5"/><path class="mm-nav__gold" d="M14 4v16" stroke-width="2"/><path class="mm-nav__goldfill" d="M11 2h6l-3 4z"/></svg>';
  const GH_ICON = '<svg class="mm-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 19c-4 1.3-4-2-5.5-2.5M15 21v-3.4c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.3 4.3 0 0 0-.1-3.2s-1-.3-3.4 1.3a11.6 11.6 0 0 0-6.2 0C6.6 2.9 5.6 3.2 5.6 3.2a4.3 4.3 0 0 0-.1 3.2A4.6 4.6 0 0 0 4.2 9.6c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/></svg>';

  // Dust in the projector beam: [cx, cy, r] in the painting's 1429×1035 space. Each mote's opacity, duration and
  // delay are nth-child rules in landing.css, in this order.
  const MOTES = [[744.5,521.1,1.35],[487.6,594.6,0.5],[841.8,530.3,0.79],[989.2,472.0,2.07],[570.9,567.3,0.82],[1048.9,455.6,1.53],[1089.0,450.3,1.22],[1199.1,449.6,1.19],[1136.4,426.9,2.29],[578.4,573.4,0.55],[1277.5,393.6,2.0],[1243.2,464.9,1.6],[1056.9,501.9,1.94],[453.4,602.1,0.6],[556.5,573.8,0.89],[962.5,510.9,1.82],[778.2,545.1,1.76],[657.0,555.1,1.19],[788.4,528.4,1.77],[1085.0,421.1,2.09],[810.7,515.3,0.75],[633.3,551.5,0.9],[529.6,582.7,0.51],[675.3,546.3,0.96],[881.8,502.9,0.76],[1232.5,390.0,0.86],[956.4,455.5,1.41],[683.9,544.8,0.75],[750.1,522.6,1.55],[1222.3,448.8,1.18],[458.6,599.5,0.69],[1337.0,453.0,2.52],[621.6,555.7,1.19],[1062.5,485.8,0.86],[1156.4,438.7,1.06],[1370.4,379.6,1.59],[554.3,572.5,1.4],[1378.8,407.7,1.51],[1369.7,408.7,1.81],[1229.8,395.6,1.23],[682.2,547.0,0.7],[995.2,506.3,1.3],[937.4,460.4,1.28],[598.1,568.5,1.27],[968.3,503.1,0.84],[1177.8,436.5,1.68],[1023.4,471.7,1.45],[893.5,527.1,1.58],[972.2,513.1,1.86],[501.7,587.9,0.54],[580.8,577.9,1.18],[643.7,572.0,0.97],[587.6,570.0,1.04],[1129.4,405.6,1.62],[1034.4,469.7,0.82],[532.8,580.3,0.53],[839.6,535.1,1.67],[982.9,494.4,0.82],[501.5,597.0,1.07],[495.9,597.1,0.9],[690.4,534.9,1.15],[480.2,593.1,0.75],[914.8,476.6,1.13],[1139.9,449.0,1.07],[1222.9,418.8,1.62],[1096.1,494.2,1.27],[822.6,509.8,0.69],[678.5,539.3,0.65],[704.0,535.4,0.9],[685.9,564.8,1.65]];

  // The band: 2 rows × 68 cells = the sample film's 10.2 s at 0.15 s a cell. Gold = a comment (1.2, 3.3, 4.2, 6.2, 9.8 s);
  // lit = the scene cuts (2.4, 7.2 s) and accents. The strip is wider than its window and drifts under a fixed playhead.
  const COLS = 68, col = (t) => Math.round(t / 0.15);
  const NOTES = new Set([1.2, 3.3, 4.2, 6.2, 9.8].flatMap((t) => [col(t), COLS + col(t)]));
  const LIT = new Set([2.4, 7.2].flatMap((t) => [col(t), COLS + col(t)]).concat([4, 12, 34, 55, 60, COLS + 9, COLS + 31, COLS + 37, COLS + 52, COLS + 58]));
  const CELLS = Array.from({ length: COLS * 2 }, (_, i) => (NOTES.has(i) ? "note" : LIT.has(i) ? "lit" : ""));
  const TL_LABELS = ["00:00", "00:02.40", "00:05.10", "00:07.20", "00:10.20"];   // placed by landing.css (.mm-tl__labels > span:nth-child)

  // the fine print's icons: 28px line drawings in the GitHub icon's stroke, burgundy (landing.css)
  const FINE_ICONS = {
    sync: '<path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.7"/><path d="M20 4v4.7h-4.7"/><path d="M20 12a8 8 0 0 1-13.7 5.6L4 15.3"/><path d="M4 20v-4.7h4.7"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="1.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><path d="M12 14.5v2.5"/>',
    repos: '<path d="M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5v9.5a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M9 14l2.2 2.2L15.5 12"/>',
    devices: '<rect x="2.5" y="4.5" width="14" height="10" rx="1"/><path d="M6.5 18.5h6M9.5 14.5v4"/><rect x="15.5" y="9" width="6" height="11" rx="1.2"/><path d="M18 17.5h1"/>',
  };
  const fineIcon = (k) => `<svg class="mm-fine__ico" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${FINE_ICONS[k]}</svg>`;

  const FINE = [
    { i: "sync", h: "No copies", t: "Scrubline reads the film straight from GitHub and writes comments and edits back as new versions there." },
    { i: "lock", h: "Your sign-in stays put", t: "It lives in your browser and goes only to GitHub. The film’s own code runs separately and never sees it." },
    { i: "repos", h: "You pick the repositories", t: "GitHub asks which ones Scrubline may open. Change it any time." },
    { i: "devices", h: "Any browser", t: "Desktop for editing, a phone for watching and notes. Nothing to install." },
  ];

  // Install (README "Quick start"), for Claude Code or Codex: a toggle picks the agent; a step with a command has a copy button.
  // The two marks are from @lobehub/icons (MIT).
  const AGENTS = [
    { id: "claude", label: "Claude Code", logo: `<svg class="mm-agent__logo" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#D97757" fill-rule="nonzero" d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"/></svg>`,
      steps: [
        { n: "Add the marketplace", c: "/plugin marketplace add incognitoluke/Scrubline" },
        { n: "Install the plugin", c: "/plugin install scrubline@scrubline" },
        { n: "Then, in your video’s repository", c: "/scrubline:open" },
      ] },
    { id: "codex", label: "Codex", logo: `<svg class="mm-agent__logo" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" clip-rule="evenodd" d="M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z"/></svg>`,
      steps: [
        { n: "Add the marketplace, in a terminal", c: "codex plugin marketplace add incognitoluke/Scrubline" },
        { n: "Install the plugin", t: "Restart the ChatGPT desktop app and install Scrubline from the Plugins Directory." },
        { n: "Then, in a Codex session in your video’s repository", c: "Open this project in Scrubline." },
      ] },
  ];
  const COPY_ICON = '<svg class="mm-copy__ico mm-copy__ico--copy" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="1.5"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg><svg class="mm-copy__ico mm-copy__ico--done" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg>';

  const beam = () => `<svg class="mm-beam" viewBox="0 0 1429 1035" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <clipPath id="mm-beamclip"><polygon points="392,604 1429,298 1429,458 392,632"/></clipPath>
        <linearGradient id="mm-beamfill" x1="392" y1="618" x2="1429" y2="378" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#FFF1D2" stop-opacity=".7"/><stop offset=".45" stop-color="#F6E2B8" stop-opacity=".3"/><stop offset="1" stop-color="#F6E2B8" stop-opacity=".1"/></linearGradient>
        <filter id="mm-beamsoft" x="-10%" y="-40%" width="120%" height="180%"><feGaussianBlur stdDeviation="7"/></filter>
        <radialGradient id="mm-lenscore"><stop offset="0" stop-color="#FFFFFF" stop-opacity="1"/><stop offset=".55" stop-color="#FFF4D6" stop-opacity=".95"/><stop offset="1" stop-color="#FFE7B0" stop-opacity="0"/></radialGradient>
        <radialGradient id="mm-lens"><stop offset="0" stop-color="#FFF6E0" stop-opacity=".9"/><stop offset="1" stop-color="#FFF6E0" stop-opacity="0"/></radialGradient>
      </defs>
      <polygon class="mm-beam__glow" points="392,604 1429,298 1429,458 392,632" fill="url(#mm-beamfill)" filter="url(#mm-beamsoft)"/>
      <circle class="mm-lamp__halo" cx="385" cy="627" r="46" fill="url(#mm-lens)"/><circle class="mm-lamp__core" cx="385" cy="627" r="12" fill="url(#mm-lenscore)"/><ellipse class="mm-lamp__throat" cx="412" cy="620" rx="34" ry="16" fill="url(#mm-lens)" transform="rotate(-16 412 620)"/>
      <g clip-path="url(#mm-beamclip)">${MOTES.map(([x, y, r]) => `<circle class="mm-mote" cx="${x}" cy="${y}" r="${r}" fill="#FFF4DC"/>`).join("")}</g>
    </svg>`;

  function render(main, opts = {}) {
    const { signIn = () => {}, tokenSignIn = null, sampleLink = null } = opts;
    main.innerHTML = `<div class="mm mm-landing">
  <!-- Sticky navbar: sand over the painting; as you scroll it darkens to black with light type and shrinks (landing.css) -->
  <header class="mm-hero2__nav">
    <div class="mm-wrap mm-navrow">
      <a class="mm-brand" href="/">${LOGO}<span class="mm-nav__word">Scrubline</span></a>
      <nav class="mm-navlinks" aria-label="Site">
        <a class="mm-smallcaps mm-plain mm-navtext" href="${GITHUB}" rel="noopener noreferrer">Docs</a>
        <button class="mm-btn mm-btn--nav mm-nav__btn" type="button" id="mm-nav-signin" data-signin>Sign in</button>
      </nav>
    </div>
  </header>
  <section class="mm-hero2" aria-labelledby="mm-hero-h"><div class="mm-hero2__frame">
    <!-- the painting and what is pinned to it (beam, the cut-out, notes 2 and 3) share one box at the painting's own
         ratio, placed by landing.css: when the hero is capped to the screen, the painting is cut top and bottom -->
    <div class="mm-hero2__stage">
      <img class="mm-hero2__art" src="/art/boardroom.jpg" width="1429" height="1035" alt="A mid-century boardroom painted in oils: walnut panelling, orange curtains and blue blinds. Faceless executives in suits sit around a long table and watch the beam of a slide projector cross the room.">
      ${beam()}
      <aside class="mm-memo mm-memo--b" aria-label="Example note, resolved">
        <span class="sl-pin sl-pin--resolved is-static" aria-hidden="true">6</span>
        <span class="mm-smallcaps mm-c-burgundy">Note · 0:09.80 · Jordan</span>
        <p class="mm-memo__note">Hold the URL on screen a little longer. It’s gone before you can read it.</p>
        <p class="mm-memo__reply mm-memo__reply--ok">✓ Resolved by Sam in version 8. Ready for the boardroom.</p>
      </aside>
      <aside class="mm-memo mm-memo--c" aria-label="Example note, fixed by Claude">
        <span class="sl-pin sl-pin--claude is-static" aria-hidden="true">7</span>
        <span class="mm-smallcaps mm-c-burgundy">Note · 0:06.20 · Priya</span>
        <p class="mm-memo__note">“Insights on every board” is hard to read. More contrast?</p>
        <p class="mm-memo__reply">Claude: darkened the chip, 7.1 : 1 now.</p>
      </aside>
      <img class="mm-hero2__fg" src="/art/hero-fg.webp" alt="" aria-hidden="true">
    </div>
    <div class="mm-hero2__top"></div>
    <div class="mm-hero2__bottom"></div>
    <h1 id="mm-hero-h" class="mm-hero2__title"><span class="mm-line mm-line--a">Storyboard</span><br><span class="mm-line mm-line--b">to Boardroom<span class="mm-dot">.</span></span></h1>
    <aside class="mm-memo" aria-label="Example note">
      <span class="sl-pin is-static" aria-hidden="true">5</span>
      <span class="mm-smallcaps mm-c-burgundy">Note · 0:03.30</span>
      <p class="mm-memo__note">Make the headline bigger. It feels small next to the cards.</p>
      <p class="mm-memo__reply">Claude: raised to 144 px. Check it?</p>
    </aside>
  </div></section>

  <section class="mm-band" aria-label="How it works, in one line">
    <div class="mm-wrap mm-band__in">
      <div class="mm-tl">
        <div class="mm-tl__win"><div class="mm-tl__track">
          <div class="mm-cells" aria-hidden="true">${CELLS.map((c) => `<i${c ? ` class="${c}"` : ""}></i>`).join("")}</div>
          <div class="mm-tl__labels t-mono" aria-hidden="true">${TL_LABELS.map((t) => `<span>${t}</span>`).join("")}</div>
        </div></div>
        <span class="mm-tl__head" aria-hidden="true"><b class="mm-tl__tc"><span class="mm-tl__tcstatic">00:02.40</span></b></span>
      </div>
      <div class="mm-band__row">
        <p class="mm-band__lede">Claude builds the video. Your people watch it in any browser, pin a note to the exact moment and spot, and Claude fixes it and replies.</p>
        <div class="mm-ctas"><button class="mm-btn mm-btn--solid" type="button" id="mm-signin" data-signin>${GH_ICON}Sign in with GitHub</button>${sampleLink ? `<a class="mm-btn mm-c-paper" id="mm-sample" href="${esc(sampleLink)}">Open the sample</a>` : ""}</div>
      </div>
    </div>
  </section>

  <section id="how" class="mm-wrap mm-fig">
    <div class="mm-fig__head"><h2>Get started in a few prompts</h2></div>
    <div class="mm-fig__frame"><video class="mm-fig__video" src="/art/studio-promo.mp4" poster="/art/studio-promo.jpg" width="1920" height="1080" muted loop playsinline preload="metadata" disablepictureinpicture aria-label="The Scrubline studio at work: notes pinned to the frame, the layered timeline, and Claude’s replies alongside."></video></div>
    <div class="mm-install">
      <div class="mm-install__head"><span id="mm-install-h" class="mm-smallcaps mm-c-burgundy">Install in</span>
        <div class="mm-agents" role="tablist" aria-labelledby="mm-install-h">${AGENTS.map((a, i) => `<button class="mm-agent" type="button" role="tab" id="mm-agent-${a.id}" aria-controls="mm-install-${a.id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}" data-agent="${a.id}">${a.logo}<span>${a.label}</span></button>`).join("")}</div></div>
      ${AGENTS.map((a, i) => `<ol class="mm-install__list" role="tabpanel" id="mm-install-${a.id}" aria-labelledby="mm-agent-${a.id}"${i ? " hidden" : ""}>${a.steps.map((s) => `<li class="mm-install__row"><span class="mm-install__note">${s.n}</span>${s.c ? `<code class="mm-install__cmd">${esc(s.c)}</code><button class="mm-copy" type="button" data-copy="${esc(s.c)}" aria-label="Copy ${esc(s.c)}" title="Copy">${COPY_ICON}</button>` : `<span class="mm-install__text">${esc(s.t)}</span>`}</li>`).join("")}</ol>`).join("")}
      <p class="mm-install__status" role="status" aria-live="polite"></p>
    </div>
  </section>

  <section class="mm-wrap mm-fine">${FINE.map((f) => `<div>${fineIcon(f.i)}<span class="mm-smallcaps mm-c-burgundy">${f.h}</span><p>${f.t}</p></div>`).join("")}</section>

  <footer class="mm-band">
    <div class="mm-wrap mm-foot">
      <span class="mm-foot__name">Scrubline</span>
      <nav class="mm-foot__nav" aria-label="Footer"><a class="mm-smallcaps mm-plain" href="${GITHUB}" rel="noopener noreferrer">GitHub</a><button class="mm-smallcaps mm-plain mm-linkbtn" type="button" data-signin>Sign in</button></nav>
    </div>
  </footer>
</div>`;
    main.scrollTop = 0;
    for (const b of main.querySelectorAll("[data-signin]")) b.addEventListener("click", (e) => { e.preventDefault(); signIn(); });
    for (const b of main.querySelectorAll("[data-token]")) b.addEventListener("click", (e) => { e.preventDefault(); if (tokenSignIn) tokenSignIn(); });
    const status = main.querySelector(".mm-install__status");
    for (const b of main.querySelectorAll("[data-copy]")) b.addEventListener("click", async () => {
      const text = b.dataset.copy;
      let ok = false;
      try { await navigator.clipboard.writeText(text); ok = true; } catch {
        const code = b.parentElement.querySelector("code"), r = document.createRange();   // no clipboard: select it for Ctrl+C
        r.selectNodeContents(code); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
      }
      const agent = AGENTS.find((a) => b.closest(`#mm-install-${a.id}`));
      status.textContent = ok ? `Copied “${text}”. Paste it into ${agent.id === "codex" && text.startsWith("codex ") ? "a terminal" : agent.label}.` : "Selected. Press Ctrl+C (⌘C on a Mac) to copy.";
      if (!ok) return;
      b.classList.add("is-done"); clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove("is-done"), 1600);
    });
    // the Claude Code / Codex toggle: tabs, with the arrow keys moving between them
    const tabs = [...main.querySelectorAll("[data-agent]")];
    const pick = (t, focus) => {
      for (const x of tabs) { const on = x === t; x.setAttribute("aria-selected", on); x.tabIndex = on ? 0 : -1; main.querySelector(`#mm-install-${x.dataset.agent}`).hidden = !on; }
      status.textContent = ""; if (focus) t.focus();
    };
    for (const t of tabs) {
      t.addEventListener("click", () => pick(t));
      t.addEventListener("keydown", (e) => {
        const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return;
        e.preventDefault(); pick(tabs[(tabs.indexOf(t) + d + tabs.length) % tabs.length], true);
      });
    }
    // the studio film plays (muted, looping, no controls) while it is in view, and pauses when scrolled away
    const film = main.querySelector(".mm-fig__video");
    if (film) {
      film.muted = true;
      const io = new IntersectionObserver(([e]) => { if (!film.isConnected) return io.disconnect(); if (e.isIntersecting) film.play().catch(() => {}); else film.pause(); }, { threshold: 0.35 });
      io.observe(film);
    }
    // in-page anchors scroll the landing's own scroller (main), not the window, and keep the URL's hash for the dashboard
    for (const a of main.querySelectorAll('a[href^="#"]')) a.addEventListener("click", (e) => {
      const t = main.querySelector(a.getAttribute("href")); if (!t) return;
      e.preventDefault();
      t.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    });
  }

  window.ScrublineLanding = Object.freeze({ render });
})();
