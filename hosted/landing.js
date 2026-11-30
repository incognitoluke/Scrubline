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

  const STEPS = [
    { n: "I.", tc: "00:00 → 02.40", h: "Claude builds the cut", t: "From a brief, in your GitHub repository. Real scenes, fonts and music: exactly what renders." },
    { n: "II.", tc: "02.40 → 04.80", h: "You watch and pin notes", t: "Press C, click the frame, type. The note keeps the moment, the spot and what it points at." },
    { n: "III.", tc: "04.80 → 07.20", h: "Claude fixes and replies", t: "It looks at that exact frame, changes the source and says what changed. Before and after is one click." },
    { n: "IV.", tc: "07.20 → 10.20", h: "Every round is kept", t: "Each round is a saved version with its notes and fixes. The history is the audit trail." },
  ];
  const FINE = [
    { h: "No copies", t: "Scrubline reads the film straight from GitHub and writes comments and edits back as new versions there." },
    { h: "Your sign-in stays put", t: "It lives in your browser and goes only to GitHub. The film’s own code runs separately and never sees it." },
    { h: "You pick the repositories", t: "GitHub asks which ones Scrubline may open. Change it any time." },
    { h: "Any browser", t: "Desktop for editing, a phone for watching and notes. Nothing to install." },
  ];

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
        <a class="mm-smallcaps mm-plain mm-navtext" href="#how">How it works</a><a class="mm-smallcaps mm-plain mm-navtext" href="#regulated">Regulated teams</a><a class="mm-smallcaps mm-plain mm-navtext" href="${GITHUB}" rel="noopener noreferrer">Docs</a>
        <button class="mm-btn mm-btn--nav mm-nav__btn" type="button" id="mm-nav-signin" data-signin>Sign in</button>
      </nav>
    </div>
  </header>
  <section class="mm-hero2" aria-labelledby="mm-hero-h">
    <img class="mm-hero2__art" src="/art/boardroom.jpg" width="1429" height="1035" alt="A mid-century boardroom painted in oils: walnut panelling, orange curtains and blue blinds. Faceless executives in suits sit around a long table and watch the beam of a slide projector cross the room.">
    ${beam()}
    <div class="mm-hero2__top"></div>
    <div class="mm-hero2__bottom"></div>
    <h1 id="mm-hero-h" class="mm-hero2__title"><span class="mm-line mm-line--a">Storyboard</span><br><span class="mm-line mm-line--b">to Boardroom<span class="mm-dot">.</span></span></h1>
    <aside class="mm-memo" aria-label="Example note">
      <span class="sl-pin is-static" aria-hidden="true">5</span>
      <span class="mm-smallcaps mm-c-burgundy">Note · 0:03.30</span>
      <p class="mm-memo__note">Make the headline bigger. It feels small next to the cards.</p>
      <p class="mm-memo__reply">Claude: raised to 144 px. Check it?</p>
    </aside>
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
  </section>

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
        <p class="mm-band__lede">Claude builds the video. Your people watch it in any browser, pin a note to the exact moment and spot, and Claude fixes it and replies. Every round is kept: who asked for what, and what changed.</p>
        <div class="mm-ctas"><button class="mm-btn mm-btn--solid" type="button" id="mm-signin" data-signin>${GH_ICON}Sign in with GitHub</button>${sampleLink ? `<a class="mm-btn mm-c-paper" id="mm-sample" href="${esc(sampleLink)}">Open the sample</a>` : ""}</div>
      </div>
      <p class="mm-smallcaps mm-c-mute">Free for public repositories · Works on a phone · Open source, MIT</p>
    </div>
  </section>

  <section class="mm-wrap mm-memosec">
    <div class="mm-memosec__head">
      <span class="mm-smallcaps mm-c-burgundy">Memorandum</span>
      <hr class="mm-rule">
      <dl class="t-mono mm-memodl"><dt>To</dt><dd>The creative department</dd><dt>From</dt><dd>Scrubline</dd><dt>Re</dt><dd>Notes, and who fixes them</dd></dl>
      <hr class="mm-rule">
    </div>
    <div class="mm-memosec__body">
      <h2 class="mm-memosec__h">The client wants the headline bigger. Claude can have it done before the coffee’s cold.</h2>
      <div class="mm-columns">
        <p class="mm-dropcap">Videos built as code are easy for an agent to write and hard for a person to review. Scrubline puts the real film in front of everyone who has a say, in any browser, and turns their notes into work Claude can act on.</p>
        <p>Each note is pinned to a moment and a spot in the frame. Claude looks at that exact frame, changes the source, and tells you what it changed. You check the before and after, and resolve it. Small things you can change yourself: a word, a colour, the brand colours for the whole film, the timing of a card or the level of the music.</p>
        <p>Nobody hears the word “branch”. It’s a review round. And because it all lives in your GitHub repository, every round is kept, with the record to prove it.</p>
      </div>
    </div>
  </section>

  <section id="how" class="mm-wood">
    <div class="mm-wrap mm-wood__in">
      <div class="mm-wood__head"><h2 class="mm-caps mm-caps--88">A round, <span class="mm-c-ochre">start to finish.</span></h2><p class="mm-smallcaps mm-c-tan">Laid on the sample film’s own timeline</p></div>
      <ol class="mm-steps">${STEPS.map((s) => `
        <li><span class="mm-steps__n">${s.n}</span><span class="t-mono mm-c-tan">${s.tc}</span><b>${s.h}</b><span class="mm-steps__t">${s.t}</span></li>`).join("")}
      </ol>
    </div>
  </section>

  <section class="mm-wrap mm-fig">
    <div class="mm-fig__head"><span class="mm-smallcaps mm-c-burgundy">Fig. 1</span><h2>The studio, after Claude’s reply.</h2><span class="t-body-s mm-fig__note">Dark for judging colour; a light theme is one click away.</span></div>
    <div class="mm-fig__frame"><img src="/art/studio-replied.jpg" width="1440" height="900" loading="lazy" alt="The Scrubline studio on the sample film: a numbered note pinned to the frame, the layered timeline below, and the note with Claude’s reply on the right."></div>
  </section>

  <section id="regulated" class="mm-reg">
    <img class="mm-reg__art" src="/art/halftone.png" width="1200" height="675" alt="" loading="lazy">
    <div class="mm-wrap mm-reg__in">
      <div class="mm-reg__body">
        <span class="mm-smallcaps mm-c-pink">For medical, legal and regulatory review · coming next</span>
        <h2 class="mm-caps mm-caps--84">Signed off in triplicate. <span class="mm-c-ochre">Without the paper.</span></h2>
        <p class="mm-reg__lede">Medical, legal and regulatory reviewers comment on the frame and approve or request changes on each round. Every note, fix and decision is tied to a version and a time, and goes out as a review report for your file.</p>
        <hr class="mm-rule mm-rule--wine">
        <ul class="mm-reg__list"><li>— Approvals by role on each round; a new round clears them</li><li>— An audit log per comment and per round, read-only</li><li>— A PDF review report, ready for the MLR file</li></ul>
      </div>
    </div>
  </section>

  <section class="mm-wrap mm-fine">${FINE.map((f) => `<div><span class="mm-smallcaps mm-c-burgundy">${f.h}</span><p>${f.t}</p></div>`).join("")}</section>

  <footer class="mm-band">
    <div class="mm-wrap mm-foot">
      <span class="mm-foot__name">Scrubline</span><span class="mm-smallcaps mm-c-mute">Works with Hyperframes and Claude Code</span>
      <nav class="mm-foot__nav" aria-label="Footer"><a class="mm-smallcaps mm-plain" href="${GITHUB}" rel="noopener noreferrer">GitHub</a><button class="mm-smallcaps mm-plain mm-linkbtn" type="button" data-signin>Sign in</button></nav>
    </div>
  </footer>
</div>`;
    main.scrollTop = 0;
    for (const b of main.querySelectorAll("[data-signin]")) b.addEventListener("click", (e) => { e.preventDefault(); signIn(); });
    for (const b of main.querySelectorAll("[data-token]")) b.addEventListener("click", (e) => { e.preventDefault(); if (tokenSignIn) tokenSignIn(); });
    // in-page anchors scroll the landing's own scroller (main), not the window, and keep the URL's hash for the dashboard
    for (const a of main.querySelectorAll('a[href^="#"]')) a.addEventListener("click", (e) => {
      const t = main.querySelector(a.getAttribute("href")); if (!t) return;
      e.preventDefault();
      t.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    });
  }

  window.ScrublineLanding = Object.freeze({ render });
})();
