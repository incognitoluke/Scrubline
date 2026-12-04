// Scrubline studio client. Loads the real compositions, drives them from one clock, and builds the layer
// timeline from each scene's own GSAP timeline (so layers always match what renders).
// The markup and classes follow the design system (sl-*): the bar, assets / versions, the stage with pins and the
// comment popover, transport + timeline with audio lanes, comments / edit, the details drawer and the full-screen preview.
/* <scrubline-runtime>
 * Hand edits from the studio, applied to a scene's elements by wrapping them, never by rewriting them. Shared by the
 * studio (live) and tools/overrides.py, which inlines this block into baked scenes so renders match the studio.
 * GSAP writes the CSS translate/rotate/scale properties of the elements it animates (it folds them into its own transform
 * the first time it reads one), so a move, resize or rotation goes on a <div data-scrubline-wrap> around the element,
 * which no animation touches: the element's own animation plays inside it, from the new place. Hidden items are a
 * stylesheet rule (!important beats the inline styles animations write). Deterministic: no clock, no randomness.
 */
window.ScrublineRuntime = window.ScrublineRuntime || (function () {
  var WRAP = "data-scrubline-wrap";
  var num = function (v, d) { v = parseFloat(v); return isFinite(v) ? v : d; };
  function wrapOf(el) { var p = el && el.parentElement; return p && p.hasAttribute(WRAP) ? p : null; }
  /** Put the element in a wrapper that takes its place in the layout: the whole containing block for a positioned element, its own box otherwise. */
  function wrap(el) {
    var w = wrapOf(el); if (w) return w;
    var cs = getComputedStyle(el), p = el.parentElement, pcs = getComputedStyle(p), s;
    w = el.ownerDocument.createElement("div"); w.setAttribute(WRAP, el.id || "");
    if (cs.position === "absolute" || cs.position === "fixed") s = "position:absolute;left:0;top:0;right:0;bottom:0;margin:0;padding:0;border:0;" + (cs.zIndex !== "auto" ? "z-index:" + cs.zIndex + ";" : "");
    else {
      var inl = /^inline/.test(cs.display);
      s = "display:" + (inl ? "inline-block" : "block") + ";margin:0;padding:0;border:0;flex:" + cs.flexGrow + " " + cs.flexShrink + " " + cs.flexBasis + ";align-self:" + cs.alignSelf + ";order:" + cs.order + ";"
        + (inl ? "vertical-align:" + cs.verticalAlign + ";" : "");
    }
    if (pcs.perspective !== "none" || pcs.transformStyle === "preserve-3d") s += "transform-style:preserve-3d;";
    w.style.cssText = s;
    p.insertBefore(w, el); w.appendChild(el);
    return w;
  }
  /** The element's resting box in its wrapper's coordinates (video pixels): without its animation and without our edit. */
  function rest(el, w) {
    var it = el.style.getPropertyValue("transform"), ip = el.style.getPropertyPriority("transform"), wt = w.style.transform, shown = showHidden(el);   // a scene not on screen yet: measure it as laid out
    el.style.removeProperty("transform"); w.style.transform = "none";
    var er = el.getBoundingClientRect(), wr = w.getBoundingClientRect(), k = w.offsetWidth && wr.width ? w.offsetWidth / wr.width : 1;
    var out = { cx: (er.left + er.width / 2 - wr.left) * k, cy: (er.top + er.height / 2 - wr.top) * k, w: er.width * k, h: er.height * k };
    if (it) el.style.setProperty("transform", it, ip);
    w.style.transform = wt;
    unshow(shown);
    return out;
  }
  var ident = function (t) { return !t || (!num(t.x, 0) && !num(t.y, 0) && !num(t.rotate, 0) && !num(t.rotateX, 0) && !num(t.rotateY, 0) && num(t.scaleX, num(t.scale, 1)) === 1 && num(t.scaleY, num(t.scale, 1)) === 1); };
  /** Move, scale and rotate an element about its centre ({ x, y, scale | scaleX, scaleY, rotate, rotateX, rotateY }, video pixels and
   *  degrees); null clears it. A tilt (rotateX / rotateY) is seen through the parent's CSS perspective, or 1000 px when it has none. */
  function transform(el, t) {
    var w = wrapOf(el);
    if (ident(t)) { if (w) { w.style.transform = ""; w.style.transformOrigin = ""; } return; }
    w = w || wrap(el);
    var r = rest(el, w), sx = num(t.scaleX, num(t.scale, 1)), sy = num(t.scaleY, num(t.scale, 1));
    w.style.transformOrigin = r.cx + "px " + r.cy + "px";
    var rx = num(t.rotateX, 0), ry = num(t.rotateY, 0), tilt = rx || ry ? (getComputedStyle(w.parentElement).perspective === "none" ? "perspective(1000px) " : "") : "";
    w.style.transform = "translate(" + num(t.x, 0) + "px, " + num(t.y, 0) + "px) " + tilt + "rotate(" + num(t.rotate, 0) + "deg)" + (rx || ry ? " rotateX(" + rx + "deg) rotateY(" + ry + "deg)" : "") + " scale(" + sx + ", " + sy + ")";
  }
  /** Hide elements by id for the whole scene (their layout stays, so neighbours don't move); their sound is muted. */
  function hide(doc, ids, tag) {
    var st = doc.querySelector('style[data-scrubline-hidden="' + tag + '"]');
    if (!st) { st = doc.createElement("style"); st.setAttribute("data-scrubline-hidden", tag); (doc.head || doc.documentElement).appendChild(st); }
    st.textContent = ids.length ? ids.map(function (id) { return "#" + CSS.escape(id); }).join(",") + "{visibility:hidden!important}" : "";
    ids.forEach(function (id) { var el = doc.getElementById(id); if (!el) return;
      [el].concat([].slice.call(el.querySelectorAll("video,audio"))).forEach(function (m) { if (m.tagName === "VIDEO" || m.tagName === "AUDIO") { m.muted = true; if (!m.paused) m.pause(); } }); });
  }
  /** A text box: { width } (video px; the text rewraps) and { fontScale } (times the font size it has without this edit); null clears it.
   *  Inline !important, over the scene's styles and the studio's own style edits. */
  var boxOrig = typeof WeakMap === "function" ? new WeakMap() : null;
  function box(el, b) {
    var o = boxOrig.get(el);
    if (o) { Object.keys(o).forEach(function (p) { if (o[p][0]) el.style.setProperty(p, o[p][0], o[p][1]); else el.style.removeProperty(p); }); boxOrig.delete(el); }
    if (!b || (!num(b.width, 0) && num(b.fontScale, 1) === 1)) return;
    o = {}; boxOrig.set(el, o);
    var set = function (p, v) { o[p] = [el.style.getPropertyValue(p), el.style.getPropertyPriority(p)]; el.style.setProperty(p, v, "important"); };
    if (num(b.fontScale, 1) !== 1) { var shown = showHidden(el), fs = parseFloat(getComputedStyle(el).fontSize) || 16; unshow(shown); set("font-size", +(fs * num(b.fontScale, 1)).toFixed(3) + "px"); }
    if (num(b.width, 0) > 0) { set("width", num(b.width, 0) + "px"); set("max-width", num(b.width, 0) + "px"); set("box-sizing", "border-box"); }
  }
  function showHidden(el) {
    var shown = [];
    for (var n = el; n && n.nodeType === 1; n = n.parentElement) if (getComputedStyle(n).display === "none") {
      shown.push([n, n.style.getPropertyValue("display"), n.style.getPropertyPriority("display")]); n.style.setProperty("display", "block", "important"); }
    return shown;
  }
  function unshow(shown) { shown.forEach(function (x) { if (x[1]) x[0].style.setProperty("display", x[1], x[2]); else x[0].style.removeProperty("display"); }); }
  // ---- tween clusters: a gap of at least GAP seconds between tweens starts a new cluster. An item's (or a scene's)
  // entrance is its first cluster; its exit is its last, when that ends at the item's end and takes it away.
  var GAP = 0.05;
  function clusters(items) {           // items: [{ s, e, … }] → [[…], …], in time order
    var l = items.slice().sort(function (a, b) { return a.s - b.s || a.e - b.e; }), out = [], cur = null, end = -1e9;
    l.forEach(function (it) { if (!cur || it.s - end >= GAP) { cur = []; out.push(cur); end = -1e9; } cur.push(it); end = Math.max(end, it.e); });
    return out;
  }
  /** Does this tween take its target(s) away: opacity or autoAlpha to 0, scale to 0, or moving off-frame (W × H)? */
  function away(tw, W, H) {
    if (tw.getChildren) { var k = tw.getChildren(false, true, true); return k.length > 0 && k.every(function (c) { return away(c, W, H); }); }
    var v = tw.vars || {}, n = function (x) { return typeof x === "number" ? x : parseFloat(x); };
    if (n(v.opacity) === 0 || n(v.autoAlpha) === 0 || n(v.scale) === 0 || (n(v.scaleX) === 0 && n(v.scaleY) === 0)) return true;
    return Math.abs(n(v.x)) >= W || Math.abs(n(v.y)) >= H || Math.abs(n(v.xPercent)) >= 100 || Math.abs(n(v.yPercent)) >= 100;
  }
  var span = function (c) { var s = c.startTime(), ts = c.timeScale ? c.timeScale() || 1 : 1; return { s: s, e: s + c.duration() / ts, c: c }; };
  /** A scene's exit: the last cluster of the tweens (direct children) that take something away, when it isn't the
   *  scene's start. Ambient tweens that run the whole scene (a glow) don't hide it. */
  function exitOf(tl, W, H) {
    var all = tl.getChildren(false, true, true).filter(function (c) { return !ours(c); }).map(span), first = Math.min.apply(null, all.map(function (i) { return i.s; }).concat([1e9]));
    var cl = clusters(all.filter(function (it) { return away(it.c, W, H); })), last = cl[cl.length - 1];
    if (!last || Math.min.apply(null, last.map(function (i) { return i.s; })) <= first + GAP) return null;
    return { items: last, s: Math.min.apply(null, last.map(function (i) { return i.s; })), e: Math.max.apply(null, last.map(function (i) { return i.e; })) };
  }
  // ---- an item's on-screen time (trim): its entrance starts at `in`, its exit ends at `out` (scene seconds); with no exit,
  // it's hidden from `out` on (a `fade` in seconds, optional). Tweens Scrubline adds itself carry data "scrubline".
  var ours = function (c) { return c && c.data === "scrubline"; };
  function hostOf(x) { return x instanceof Element ? (x.id ? x : x.closest("[id]")) : null; }
  function tweensOf(tl, el) {
    return tl.getChildren(true, true, false).filter(function (tw) {
      if (ours(tw)) return false; var t = []; try { t = tw.targets(); } catch (e) {}
      return t.some(function (x) { return hostOf(x) === el; });
    });
  }
  function absSpan(c, tl) {                     // a tween's span in the scene's own time, through nested timelines
    var s = c.startTime(), e = s + c.duration() / (c.timeScale() || 1), p = c.parent;
    while (p && p !== tl && p.parent) { var k = p.timeScale() || 1; s = p.startTime() + s / k; e = p.startTime() + e / k; p = p.parent; }
    return { s: s, e: e, c: c };
  }
  /** An item's entrance (first cluster), exit (last cluster, when it takes the item away), and every tween's span. */
  function phases(tl, el, W, H) {
    var items = tweensOf(tl, el).map(function (c) { return absSpan(c, tl); }); if (!items.length) return null;
    var cl = clusters(items), sp = function (l) { return l && { s: Math.min.apply(null, l.map(function (i) { return i.s; })), e: Math.max.apply(null, l.map(function (i) { return i.e; })), items: l }; };
    var last = cl[cl.length - 1], exit = cl.length > 1 && last.every(function (i) { return away(i.c, W, H); }) ? sp(last) : null;
    return { entrance: sp(cl[0]), exit: exit, all: sp(items) };
  }
  var hideTw = typeof WeakMap === "function" ? new WeakMap() : null;
  /** Apply a trim: move the entrance and the exit, or hide the item from `out` (on a wrapper, so its own opacity stays its own). */
  function trim(tl, el, t, W, H, gs) {
    var old = hideTw.get(el); if (old) { old.kill(); hideTw.delete(el); var w0 = wrapOf(el); if (w0) w0.style.opacity = ""; }
    var ph = phases(tl, el, W, H); if (!ph || !t) return ph;
    var shift = function (x, d) { if (!x || !isFinite(d) || Math.abs(d) < 1e-6) return; x.items.forEach(function (i) { i.c.startTime(i.c.startTime() + d); }); };
    if (t["in"] != null) shift(ph.entrance, num(t["in"], 0) - ph.entrance.s);
    if (t.out != null) {
      if (ph.exit && ph.exit !== ph.entrance) shift(ph.exit, num(t.out, 0) - ph.exit.e);
      else {
        var w = wrap(el), f = Math.max(0.001, num(t.fade, 0)), at = Math.max(0, num(t.out, 0) - f);
        var tw = (gs || window.gsap).fromTo(w, { opacity: 1 }, { opacity: 0, duration: f, ease: "none", immediateRender: false }); tw.data = "scrubline";
        tl.add(tw, at); hideTw.set(el, tw);
      }
    }
    return ph;
  }
  // ---- keyframes (Effect Controls): per element, per property, [{ t (scene s), v, ease }] that replaces the scene's own
  // animation of that property; its other properties keep playing. Two driver tweens (data "scrubline") on a proxy span the
  // scene, one first and one last among the scene timeline's children: GSAP renders children first → last going forward and
  // last → first going back, so either way a driver renders after the scene's own tweens and its values are the ones drawn.
  // They write through GSAP's own setters (x, y, scale, rotation, opacity, the 3D parts, origin, skew: one gs.set per element per
  // draw, so GSAP composes the transform once and keeps the parts that aren't keyed) or inline styles (colours) or the composed filter (blur and the adjustments).
  var KF_PROPS = { position: 1, scale: 1, rotation: 1, opacity: 1, color: 1, backgroundColor: 1, blur: 1, bright: 1, contrast: 1, sat: 1, hue: 1, grey: 1,
    anchor: 1,          // transformOrigin: [x, y] % of the box
    tiltX: 1,           // rotationX (deg)
    tiltY: 1,           // rotationY (deg)
    depth: 1,           // z (px)
    persp: 1,           // transformPerspective (px; 0 = none)
    skew: 1             // [skewX, skewY] (deg)
  };
  var lin = function (p) { return p; };
  /** A CSS-style cubic-bezier(x1, y1, x2, y2) as an ease function (bisection on x; deterministic). */
  function cubic(x1, y1, x2, y2) {
    x1 = Math.max(0, Math.min(1, x1)); x2 = Math.max(0, Math.min(1, x2));
    var b = function (a1, a2, t) { var u = 1 - t; return 3 * a1 * t * u * u + 3 * a2 * t * t * u + t * t * t; };
    return function (p) {
      if (p <= 0) return 0; if (p >= 1) return 1;
      var lo = 0, hi = 1, t = p;
      for (var i = 0; i < 40; i++) { var x = b(x1, x2, t); if (Math.abs(x - p) < 1e-7) break; if (x < p) lo = t; else hi = t; t = (lo + hi) / 2; }
      return b(y1, y2, t);
    };
  }
  /** A key's ease (the segment from it to the next key): "linear", "hold", a GSAP ease name, or [x1, y1, x2, y2]. */
  function easeOf(e, gs) {
    if (e === "hold") return function (p) { return p >= 1 ? 1 : 0; };
    if (Array.isArray(e) && e.length === 4) return cubic(+e[0], +e[1], +e[2], +e[3]);
    if (!e || e === "linear" || e === "none") return lin;
    try { var f = gs && gs.parseEase && gs.parseEase(e); if (typeof f === "function") return f; } catch (er) {}
    return lin;
  }
  function rgba(c) {
    c = String(c == null ? "" : c).trim(); var m = c.match(/^#([0-9a-f]{3,8})$/i);
    if (m) { var h = m[1]; if (h.length < 6) h = h.split("").map(function (x) { return x + x; }).join("");
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1]; }
    m = c.match(/rgba?\(([^)]*)\)/i);
    if (m) { var p = m[1].split(/[\s,\/]+/).filter(Boolean).map(parseFloat); return [p[0] || 0, p[1] || 0, p[2] || 0, p.length > 3 && isFinite(p[3]) ? p[3] : 1]; }
    return [0, 0, 0, c === "transparent" ? 0 : 1];
  }
  function hexOf(a) {
    var h = function (n) { return ("0" + Math.round(Math.max(0, Math.min(255, n))).toString(16)).slice(-2); };
    return ("#" + h(a[0]) + h(a[1]) + h(a[2]) + (a[3] < 0.999 ? h(a[3] * 255) : "")).toUpperCase();
  }
  function mix(a, b, p) {
    if (typeof a === "number" && typeof b === "number") return a + (b - a) * p;
    if (typeof a === "number" && Array.isArray(b)) a = b.map(function () { return a; });     // uniform scale to [sx, sy] and back
    if (Array.isArray(a) && typeof b === "number") b = a.map(function () { return b; });
    if (Array.isArray(a) && Array.isArray(b)) return a.map(function (x, i) { return mix(+x || 0, +b[i] || 0, p); });
    if (typeof a === "string" && typeof b === "string") { if (p <= 0) return a; if (p >= 1) return b; var x = rgba(a), y = rgba(b); return hexOf(x.map(function (v, i) { return v + (y[i] - v) * p; })); }
    return p < 1 ? a : b;
  }
  /** A property's value at scene time t, from its keys (sorted by t): the first value before them, the last after. */
  function kfAt(keys, t, gs) {
    if (!keys || !keys.length) return null;
    if (t <= keys[0].t) return keys[0].v;
    var n = keys.length; if (t >= keys[n - 1].t) return keys[n - 1].v;
    for (var i = 0; i < n - 1; i++) {
      var k = keys[i], k2 = keys[i + 1]; if (t >= k2.t) continue;
      var d = k2.t - k.t, p = d > 0 ? (t - k.t) / d : 1;
      return mix(k.v, k2.v, easeOf(k.ease, gs)(p));
    }
    return keys[n - 1].v;
  }
  // ---- filters (adjustments): every keyed filter part of an element composes into one `filter`, in a fixed order, with the
  // element's own filter (its other functions kept; a keyed one replaces the element's own of the same kind). The element's
  // own is what it had when its first part was keyed, or what the scene's animation last wrote there (not what we wrote).
  var FILTERS = [["blur", "blur", "px"], ["bright", "brightness", ""], ["contrast", "contrast", ""], ["sat", "saturate", ""], ["hue", "hue-rotate", "deg"], ["grey", "grayscale", ""]];
  var FILTER_P = {}; FILTERS.forEach(function (f) { FILTER_P[f[0]] = f; });
  var fState = typeof WeakMap === "function" ? new WeakMap() : null;
  /** A filter string's functions: [[name, args], …]. */
  function fParse(f) { var out = [], re = /([\w-]+)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g, m; f = f && f !== "none" ? String(f) : ""; while ((m = re.exec(f))) out.push([m[1], m[2]]); return out; }
  function fDraw(el, s) {
    var cur = el.style.getPropertyValue("filter");
    if (cur !== s.wrote) s.own = cur || s.own0;            // the scene's animation (or nothing) wrote the filter since our last draw
    var own = fParse(s.own), parts = [];
    FILTERS.forEach(function (f) {
      if (s.parts[f[0]] != null) { var v = +s.parts[f[0]] || 0; if (f[0] !== "hue") v = Math.max(0, v); parts.push(f[1] + "(" + +v.toFixed(4) + f[2] + ")"); }
      else own.forEach(function (o) { if (o[0] === f[1]) parts.push(o[0] + "(" + o[1] + ")"); });
    });
    own.forEach(function (o) { if (!FILTERS.some(function (f) { return f[1] === o[0]; })) parts.push(o[0] + "(" + o[1] + ")"); });
    s.wrote = parts.join(" ") || "none"; el.style.setProperty("filter", s.wrote, s.prio);
  }
  function fSet(el, prop, v) { var s = fState.get(el); if (!s) return; s.parts[prop] = v; fDraw(el, s); }
  function fSnap(el, prop) {
    var s = fState.get(el), inl = el.style.getPropertyValue("filter"), cf;
    if (!s) { cf = inl || getComputedStyle(el).filter; s = { inl: inl, prio: el.style.getPropertyPriority("filter"), own0: cf && cf !== "none" ? cf : "", parts: {}, wrote: null }; s.own = s.own0; fState.set(el, s); }
    return { filter: prop };
  }
  function fRestore(el, prop) {
    var s = fState.get(el); if (!s) return; delete s.parts[prop];
    if (Object.keys(s.parts).length) return fDraw(el, s);
    if (s.inl) el.style.setProperty("filter", s.inl, s.prio); else el.style.removeProperty("filter");
    fState.delete(el);
  }
  var CSSP = { color: "color", backgroundColor: "background-color" };
  var GSP = { position: ["x", "y", "xPercent", "yPercent"], scale: ["scaleX", "scaleY"], rotation: ["rotation"], opacity: ["opacity"],
    anchor: ["transformOrigin"],
    tiltX: ["rotationX"],
    tiltY: ["rotationY"],
    depth: ["z"],
    persp: ["transformPerspective"],
    skew: ["skewX", "skewY"]
  };
  /** Draw one property's value on an element: inline styles at once; GSAP's into acc when given (the caller sets them all in one gs.set). */
  function kfSet(el, prop, v, gs, acc) {
    if (el.__slo) return objSet(el, prop, v);
    if (v == null) return;
    if (FILTER_P[prop]) return fSet(el, prop, v);
    if (CSSP[prop]) { var css = CSSP[prop]; el.style.setProperty(css, String(v), el.style.getPropertyPriority(css)); return; }
    if (!gs) return;
    var o = acc || {};
    if (prop === "position") { o.x = +v[0] || 0; o.y = +v[1] || 0; o.xPercent = 0; o.yPercent = 0; }
    else if (prop === "scale") { if (Array.isArray(v)) { o.scaleX = +v[0]; o.scaleY = +v[1]; } else { o.scaleX = +v; o.scaleY = +v; } }   // [sx, sy]: non-uniform
    else if (prop === "rotation") o.rotation = +v;
    else if (prop === "opacity") { o.opacity = Math.max(0, Math.min(1, +v)); el.style.visibility = o.opacity <= 0 ? "hidden" : "inherit"; }   // as GSAP's autoAlpha does
    else if (prop === "anchor") o.transformOrigin = (+v[0] || 0) + "% " + (+v[1] || 0) + "%";
    else if (prop === "tiltX") o.rotationX = +v;
    else if (prop === "tiltY") o.rotationY = +v;
    else if (prop === "depth") o.z = +v;
    else if (prop === "persp") o.transformPerspective = Math.max(0, +v);
    else if (prop === "skew") { o.skewX = +v[0] || 0; o.skewY = +v[1] || 0; }
    if (!acc) gs.set(el, o);
  }
  /** What a property was before keyframes drew it, to put back when its keys are removed. */
  function kfSnap(el, prop, gs) {
    if (el.__slo) return { obj: 1 };
    if (FILTER_P[prop]) return fSnap(el, prop);
    if (CSSP[prop]) return { css: [el.style.getPropertyValue(CSSP[prop]), el.style.getPropertyPriority(CSSP[prop])] };
    var o = {}; (GSP[prop] || []).forEach(function (k) { o[k] = gs ? gs.getProperty(el, k) : 0; });
    return { gs: o, vis: prop === "opacity" ? el.style.visibility : null };
  }
  function kfRestore(el, prop, b, gs) {
    if (el.__slo) return objRestore(el, prop);
    if (b.filter) return fRestore(el, prop);
    if (b.css) { if (b.css[0]) el.style.setProperty(CSSP[prop], b.css[0], b.css[1]); else el.style.removeProperty(CSSP[prop]); return; }
    if (gs && b.gs) gs.set(el, b.gs);
    if (b.vis != null) el.style.visibility = b.vis;
  }
  // ---- three.js / WebGL objects (docs/studio-editor/04-3d-models.md). A scene lists what's editable in
  // window.__scrublineObjects[cid] = { render, objects: { id: { target, label, kind: "mesh" | "camera" | … } } }. Keys "@id" in
  // keyframes and transform resolve through it (late: the registry comes after the timeline): values are set on the object
  // directly (radians, scene units), then the registry's render() once per draw. A static offset (transform "scene:@id":
  // x/y/z, rx/ry/rz added, sx/sy/sz multiplied) goes on top of the scene's own motion, as the pseudo-property "off3".
  var OBJ_PROPS = { pos3: 1, rot3: 1, scale3: 1, fov: 1 }, OBJ_V3 = { pos3: "position", rot3: "rotation", scale3: "scale" };
  var OBJ_OFF = { pos3: ["x", "y", "z"], rot3: ["rx", "ry", "rz"], scale3: ["sx", "sy", "sz"] };
  function objReg(cid, win) { var R = (win || window).__scrublineObjects; return R && R[cid] && typeof R[cid] === "object" ? R[cid] : null; }
  /** The stable handle of an object for the drivers' maps (one per window, scene and id). */
  function objRef(cid, id, win) {
    win = win || window; var c = win.__slObjRefs || (win.__slObjRefs = {}), k = cid + ":@" + id;
    return c[k] || (c[k] = { __slo: 1, cid: cid, id: id, win: win, snap: {}, last: {}, pre: {} });
  }
  function objTarget(r) { var R = objReg(r.cid, r.win), o = R && R.objects && R.objects[r.id]; return o && o.target && typeof o.target === "object" ? o.target : null; }
  /** A property's value on an object: [x, y, z] for pos3 / rot3 / scale3, a number for fov. */
  function objGet(t, p) { if (!t) return null; if (p === "fov") return +t.fov; var v = t[OBJ_V3[p]]; return v ? [+v.x, +v.y, +v.z] : null; }
  function objPut(t, p, v) {
    if (!t || v == null) return;
    if (p === "fov") { t.fov = +v; if (typeof t.updateProjectionMatrix === "function") t.updateProjectionMatrix(); return; }
    var o = t[OBJ_V3[p]]; if (!o) return; if (!Array.isArray(v)) v = [v, v, v];
    o.x = +v[0] || 0; o.y = +v[1] || 0; o.z = +v[2] || 0;
  }
  var v3un = function (cur, last, pre) { return cur.map(function (x, i) { return last && pre && x === last[i] ? pre[i] : x; }); };   // per axis: the value before ours where it is still ours
  function objSet(r, p, v) {
    var t = objTarget(r); if (!t || v == null) return;
    if (p !== "off3") { if (!(p in r.snap)) r.snap[p] = objGet(t, p); return objPut(t, p, v); }
    Object.keys(OBJ_OFF).forEach(function (q) {                  // the offset: on the scene's value now, or (unchanged since we drew) the one before ours
      var ks = OBJ_OFF[q], mul = q === "scale3", d = ks.map(function (k) { var n = parseFloat(v[k]); return isFinite(n) ? n : mul ? 1 : 0; });
      var cur = objGet(t, q); if (!cur) return;
      var base = v3un(cur, r.last[q], r.pre[q]), out = base.map(function (x, i) { return mul ? x * d[i] : x + d[i]; });
      r.pre[q] = base; objPut(t, q, out); r.last[q] = objGet(t, q);
    });
  }
  function objRestore(r, p) {
    var t = objTarget(r); if (!t) return;
    if (p === "off3") Object.keys(OBJ_OFF).forEach(function (q) { var c = objGet(t, q); if (c && r.last[q]) objPut(t, q, v3un(c, r.last[q], r.pre[q])); delete r.last[q]; delete r.pre[q]; });
    else if (p in r.snap) { objPut(t, p, r.snap[p]); delete r.snap[p]; }
    objRender(new Map([[r, 1]]));
  }
  /** Each scene registry in the map draws once (after all its objects are set). */
  function objRender(map) {
    var seen = [];
    map.forEach(function (_v, r) { if (!r || !r.__slo) return; var R = objReg(r.cid, r.win); if (R && typeof R.render === "function" && seen.indexOf(R) < 0) { seen.push(R); try { R.render(); } catch (er) {} } });
  }
  /** The objects' own tweens render at once too (see keyframes: "lazy"). */
  function objLazy(tl, map) {
    var ts = []; map.forEach(function (_v, r) { var t = r && r.__slo && objTarget(r); if (t) ts.push(t, t.position, t.rotation, t.scale, t.material); });
    if (ts.length) tl.getChildren(true, true, false).forEach(function (tw) { if (ours(tw)) return; var tg = []; try { tg = tw.targets(); } catch (er) {} if (tg.some(function (x) { return x && ts.indexOf(x) >= 0; })) tw.vars.lazy = false; });
  }
  /** Add objects' static offsets (transform entries keyed "@id") to a drivers' map. */
  function objOffsets(map, T, cid, win) {
    Object.keys(T || {}).forEach(function (id) { if (id.charAt(0) !== "@" || !T[id] || typeof T[id] !== "object") return;
      var r = objRef(cid, id.slice(1), win), o = map.get(r) || {}; o.off3 = [{ t: 0, v: T[id] }]; map.set(r, o); });
  }
  /** Move a child to the head (or the tail) of a timeline's child list, whatever its start time. */
  function relink(tl, c, head) {
    var p = c._prev, n = c._next;
    if (p) p._next = n; else if (tl._first === c) tl._first = n;
    if (n) n._prev = p; else if (tl._last === c) tl._last = p;
    if (head) { c._prev = null; c._next = tl._first; if (tl._first) tl._first._prev = c; tl._first = c; if (!tl._last) tl._last = c; }
    else { c._next = null; c._prev = tl._last; if (tl._last) tl._last._next = c; tl._last = c; if (!tl._first) tl._first = c; }
  }
  /** GSAP re-sorts a timeline's children by start time when one is added or removed (a fromTo's start values, a kill), on its
   *  next render, which moves the tail driver back among them. After each render of the scene timeline: if a driver isn't
   *  where it belongs any more, put it back and draw again, so this frame shows the keyed values too. */
  function heal(tl) {
    if (tl.__slheal) return; tl.__slheal = 1;
    var r0 = tl.render;
    tl.render = function () {
      var out = r0.apply(this, arguments), k = this.__slkf, d = k && k.drivers;
      if (d && d.length === 2 && (this._first !== d[0] || this._last !== d[1])) { relink(this, d[0], true); relink(this, d[1], false); k.draw(this.time()); }
      return out;
    };
  }
  /** Drive keyframes on one scene timeline. map: Map(element → { prop: [keys] }). Replaces what was installed before; a property
   *  no longer keyed gets its value from before back, and the scene's own animation draws it again. Call it again after
   *  anything that moves the timeline's children (startTime re-sorts them). */
  function keyframes(tl, map, gs) {
    gs = gs || window.gsap; if (!tl || !gs) return;
    var st = tl.__slkf || { map: new Map(), base: new Map(), drivers: [] }, restored = false;
    st.drivers.forEach(function (d) { d.kill(); });
    st.map.forEach(function (props, el) {
      var now = map.get(el) || {}, b = st.base.get(el) || {};
      Object.keys(props).forEach(function (p) { if (!now[p] && b[p]) { kfRestore(el, p, b[p], gs); delete b[p]; restored = true; } });
    });
    map.forEach(function (props, el) {
      var b = st.base.get(el); if (!b) st.base.set(el, (b = {}));
      Object.keys(props).forEach(function (p) { if (!b[p]) b[p] = kfSnap(el, p, gs); props[p] = props[p].slice().sort(function (x, y) { return x.t - y.t; }); });
    });
    tl.__slkf = { map: map, base: st.base, drivers: [], sort: st.sort != null ? st.sort : tl._sort };
    if (restored) { var t0 = tl.time(); tl.time(t0 > 0 ? 0 : Math.min(1e-3, tl.duration()), true); tl.time(t0, true); }
    if (!map.size) { tl._sort = tl.__slkf.sort; return; }
    // GSAP defers a tween's first render to the end of the tick ("lazy") when it starts mid-render: that render would come
    // after the drivers and win, depending on timing. The keyed elements' own tweens render at once instead (same values).
    tl.getChildren(true, true, false).forEach(function (tw) { if (ours(tw)) return; var tg = []; try { tg = tw.targets(); } catch (er) {} if (tg.some(function (x) { return map.has(x); })) tw.vars.lazy = false; });
    objLazy(tl, map);
    var draw = function (t) { map.forEach(function (props, el) { var o = {}; Object.keys(props).forEach(function (p) { kfSet(el, p, kfAt(props[p], t, gs), gs, o); }); if (Object.keys(o).length) gs.set(el, o); }); };
    var draw0 = draw; draw = function (t) { draw0(t); objRender(map); };
    var D = Math.max(tl.duration(), 1e-3);
    var mk = function () {
      var cur = 0, px = { t: function (v) { if (!arguments.length) return cur; cur = v; draw(v); } };
      var d = gs.fromTo(px, { t: 0 }, { t: D, duration: D, ease: "none", immediateRender: false, lazy: false });
      d.data = "scrubline"; tl.add(d, 0); return d;
    };
    var a = mk(), z = mk(); relink(tl, a, true); relink(tl, z, false);
    tl._sort = false;                     // or GSAP re-sorts the children by start time when the timeline is next dirty, and the tail driver is no longer last
    tl.__slkf.drivers = [a, z];
    // GSAP re-sorts a dirty timeline's children by start time when it measures its duration, at the top of its next render
    // (initialising a fromTo marks it dirty), and that puts the tweens that start later after the tail driver: put the drivers
    // back at the ends right after, before the render goes through the children.
    if (!tl.__slTD) { var td = tl.totalDuration; tl.__slTD = 1; tl.totalDuration = function () {
      var r = td.apply(tl, arguments), k = tl.__slkf, d = k && k.drivers; if (!arguments.length && d && d.length === 2) { if (tl._first !== d[0]) relink(tl, d[0], true); if (tl._last !== d[1]) relink(tl, d[1], false); } return r; }; }
    tl.__slkf.draw = draw; heal(tl);
    draw(tl.time());
  }
  /** For a baked scene: apply this format's edits to scene `cid` now, when its timeline registers, and once fonts are in.
   *  doc and win are the scene script's own: Hyperframes runs each scene's scripts with a document and window scoped to it. */
  function install(cid, E, doc, win) {
    doc = doc || document; win = win || window;
    if (win.__scrublineLive) return;
    var T = win.__timelines = win.__timelines || {}, v, d = Object.getOwnPropertyDescriptor(T, cid);
    var scope = function () { return doc.querySelector('[data-composition-id="' + cid + '"]') || doc; };
    var el = function (id) { var r = scope(); return (r.querySelector && r.querySelector("#" + CSS.escape(id))) || doc.getElementById(id); };
    var run = function () {
      hide(doc, E.hidden || [], cid);
      Object.keys(E.box || {}).forEach(function (id) { var e = el(id); if (e) box(e, E.box[id]); });
      Object.keys(E.transform || {}).forEach(function (id) { var e = el(id); if (e) transform(e, E.transform[id]); });
    };
    var timed = function (tl) {           // a scene that's longer or shorter now, keeping its exit at the end ("Hold before the exit" / "Keep the exit")
      if (!tl || !tl.getChildren || (E.exitTo == null && !E.trim && !E.keyframes && !objs)) return;
      var r = scope(), root = r.getAttribute ? r : r.querySelector("[data-composition-id]") || {}, W = +(root.getAttribute && root.getAttribute("data-width")) || 1920, H = +(root.getAttribute && root.getAttribute("data-height")) || 1080;
      var x = E.exitTo != null && exitOf(tl, W, H); if (x) x.items.forEach(function (it) { it.c.startTime(it.s + (E.exitTo - x.e)); });
      Object.keys(E.trim || {}).forEach(function (id) { var e = el(id); if (e) trim(tl, e, E.trim[id], W, H, win.gsap || window.gsap); });
      kf(tl);
    };
    var objs = Object.keys(E.keyframes || {}).concat(Object.keys(E.transform || {})).some(function (id) { return id.charAt(0) === "@"; });
    var kf = function (tl) {
      if (E.keyframes || objs) {          // last: it puts its drivers at the head and the tail of the children
        var map = new Map();
        Object.keys(E.keyframes || {}).forEach(function (id) { var e = id.charAt(0) === "@" ? objRef(cid, id.slice(1), win) : el(id), P = E.keyframes[id] || {}, o = {};
          Object.keys(P).forEach(function (p) { if ((KF_PROPS[p] || OBJ_PROPS[p]) && Array.isArray(P[p]) && P[p].length) o[p] = P[p]; });
          if (e && Object.keys(o).length) map.set(e, o); });
        objOffsets(map, E.transform, cid, win);
        keyframes(tl, map, win.gsap || window.gsap);
      }
    };
    if (objs) {                           // objects resolve once the scene lists them (after its timeline): install the drivers again then
      var R = win.__scrublineObjects = win.__scrublineObjects || {}, rv = R[cid];
      Object.defineProperty(R, cid, { configurable: true, enumerable: true, get: function () { return rv; }, set: function (x) { rv = x; if (T[cid]) kf(T[cid]); } });
      if (win.addEventListener) win.addEventListener("hf-seek", function () { var tl = T[cid], k = tl && tl.__slkf; if (k && k.draw) k.draw(tl.time()); });   // Hyperframes renders tweens one by one when it seeks: draw the keys last
    }
    Object.defineProperty(T, cid, { configurable: true, enumerable: true, get: function () { return d && d.get ? d.get() : v; },
      set: function (tl) { if (d && d.set) d.set(tl); else v = tl; timed(tl); run(); } });
    run();
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(run);
  }
  return { OBJ_PROPS: OBJ_PROPS, objRef: objRef, objReg: objReg, objTarget: objTarget, objGet: objGet, objOffsets: objOffsets, KF_PROPS: KF_PROPS, FILTERS: FILTERS, fParse: fParse, keyframes: keyframes, kfAt: kfAt, easeOf: easeOf, cubic: cubic, rgba: rgba, hexOf: hexOf, absSpan: absSpan, tweensOf: tweensOf, WRAP: WRAP, GAP: GAP, phases: phases, trim: trim, ours: ours, wrap: wrap, wrapOf: wrapOf, rest: rest, transform: transform, box: box, hide: hide, clusters: clusters, away: away, exitOf: exitOf, install: install, ident: ident };
})();
/* </scrubline-runtime> */

(() => {
  let FPS = 30;                                      // the format's frame rate (data-fps on its main composition, as tools/export.mjs reads it), set at boot
  window.__scrublineLive = true;   // scene files carry baked retiming for renders; the studio applies it live instead
  const $ = (id) => document.getElementById(id);
  const qs = new URLSearchParams(location.search);
  const FRAME_MODE = qs.has("frame");
  const AT = FRAME_MODE && /^[\w./-]{1,100}$/.test(qs.get("at") || "") ? qs.get("at") : null;   // frame mode at an older commit (before / after)
  const stage = $("stage"), frame = $("scrubline-frame"), view = $("scrubline-stagewrap"), tracks = $("scrubline-tl-tracks"), audio = $("scrubline-audio");
  const root = $("scrubline");
  window.__timelines = window.__timelines || {};
  const S = { project: null, fmt: null, mounts: [], videos: [], media: [], beats: [], cur: 0, playing: false, clock0: 0,
              overrides: { text: {}, styles: {}, tokens: {}, timing: {}, duration: {}, audio: {} }, orig: new Map(), origDur: new Map(), rt: null, comments: [], layers: [], sel: null, selLane: null, focus: null,
              v0: 0, v1: 1, commenting: false, draft: null, assets: [], k: 1, git: null, touched: new Set(), lanes: [], canComment: true, canEdit: true,
              filter: "open", mine: false, sceneFilter: "", selComment: null, leftTab: "assets", aview: "grid", asort: "name", atype: "all", aquery: "", aused: true, aSel: null,
              openRound: null, snap: true, vol: 0.8, muted: false, cmp: null, full: false, saveState: "saved", lastClaude: null, mute: {} };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const res = (u) => (/^(https?:)?\/\//.test(u) ? u : (S.fmt.res ?? S.fmt.base) + u);
  /** Timecode in the mode a click on it chose (S.tc): frames MM:SS:FF (HH:MM:SS:FF past an hour, the default) · seconds 00:05.12 · beats Bar 3 · 2. */
  const fmtTC = (t, mode = S.tc) => {
    if (mode === "beats" && S.beats.length) { const i = beatAt(t); return "Bar " + (Math.floor(i / 4) + 1) + " · " + (i % 4 + 1); }
    if (mode === "seconds") { const m = Math.floor(t / 60), s = t - m * 60; return String(m).padStart(2, "0") + ":" + s.toFixed(2).padStart(5, "0"); }
    const r = Math.round(FPS) || 30, f = Math.round(t * FPS + 1e-6), s = Math.floor(f / FPS + 1e-9), p = (n) => String(n).padStart(2, "0");
    return (s >= 3600 ? p(Math.floor(s / 3600)) + ":" : "") + p(Math.floor(s / 60) % 60) + ":" + p(s % 60) + ":" + p(Math.min(r - 1, Math.round(f - s * FPS)));
  };
  const fmtT = (t) => { const m = Math.floor(t / 60), s = t - m * 60; return m + ":" + s.toFixed(2).padStart(5, "0"); };   // 0:03.30, as in a thread
  const STATIC = !!window.SCRUBLINE_STATIC;          // hosted demo: no server; edits and comments live in this browser
  const HOSTED = () => !!window.SCRUBLINE_API;
  const store = { get(k, d) { try { const v = localStorage.getItem("scrubline." + k); return v ? JSON.parse(v) : d; } catch { return d; } },
                  set(k, v) { try { localStorage.setItem("scrubline." + k, JSON.stringify(v)); } catch {} } };
  const ss = { get(k) { try { return sessionStorage.getItem(k); } catch { return null; } }, set(k, v) { try { sessionStorage.setItem(k, v); } catch {} }, del(k) { try { sessionStorage.removeItem(k); } catch {} } };
  // workspace (docs/studio-editor/02): timecode mode, playback rate (speed menu × J/K/L shuttle; negative plays backwards), loop range, solo, lock
  Object.assign(S, { tc: store.get("tc", "frames"), speed: 1, rate: 1, loop: null, markers: [], solo: [], locks: [] });
  { let list = [];   // .scrubline/comments.json holds the ruler's markers too (kind "marker"): S.comments is the review comments only, S.markers the markers
    Object.defineProperty(S, "comments", { enumerable: true, get: () => list, set: (l) => { l = Array.isArray(l) ? l : [];
      // storyboard comments (target "storyboard:<frame>") belong to the Storyboard tab, never to the film's comments, pins or timeline
      const sb = (c) => c && typeof c.target === "string" && c.target.startsWith("storyboard:");
      list = l.filter((c) => c && c.kind !== "marker" && !sb(c)); S.markers = l.filter((c) => c && c.kind === "marker"); S.sbComments = l.filter(sb); } }); }
  const MARKER_COLORS = ["yellow", "red", "orange", "green", "blue", "purple"];          // as src/merge-core.js markerOf()
  const markerOf = (v) => ({ kind: "marker", t: +clamp(+v.t || 0, 0, 1e5).toFixed(3), format: String(v.format || "").slice(0, 60), label: String(v.label || "").slice(0, 80), color: MARKER_COLORS.includes(v.color) ? v.color : "yellow" });
  async function staticApi(p, o) {
    const m = (o.method || "GET").toUpperCase(), seed = async (k) => store.get(k, null) ?? (await (await fetch("api/" + k + ".json")).json());
    if (p === "project" || p === "assets") return (await fetch("api/" + p + ".json")).json();
    if (p === "overrides") { if (m === "PUT") { store.set("overrides", JSON.parse(o.body)); return { ok: true }; } return seed("overrides"); }
    if (p === "comments") {
      const list = await seed("comments"); if (m !== "POST") return list;
      if (JSON.parse(o.body).kind === "marker") { const c = { id: Math.random().toString(36).slice(2, 10), ...markerOf(JSON.parse(o.body)), author: "you", created: new Date().toISOString() }; list.push(c); store.set("comments", list); return c; }
      const v = JSON.parse(o.body), n = list.reduce((a, c) => Math.max(a, Number.isInteger(c.n) ? c.n : 0), 0) + list.filter((c) => !Number.isInteger(c.n)).length + 1;
      const c = { id: Math.random().toString(36).slice(2, 10), n, ...v, author: "you", status: "open", created: new Date().toISOString(), replies: [] };
      list.push(c); store.set("comments", list); return c;
    }
    const cm = p.match(/^comments\/(.+)$/);
    if (cm) { const list = await seed("comments"), c = list.find((x) => x.id === cm[1]), v = JSON.parse(o.body || "{}");
      if (c && c.kind === "marker") { if (m === "DELETE") list.splice(list.indexOf(c), 1); else Object.assign(c, markerOf({ ...c, ...v })); store.set("comments", list); return c; }
      if (c) { if (v.status) { c.status = v.status; c.statusAt = new Date().toISOString(); delete c.claim; } if (v.reply) (c.replies ||= []).push({ author: v.author || "you", text: v.reply, at: new Date().toISOString() }); store.set("comments", list); } return c; }
    return {};
  }
  // window.SCRUBLINE_API: an adapter that stands in for the server (the hosted studio: hosted/scenes.js, which asks the broker)
  const api = (p, o = {}) => window.SCRUBLINE_API ? window.SCRUBLINE_API(p, o) : STATIC ? staticApi(p, o)
    : fetch("/api/" + p, { headers: { "Content-Type": "application/json" }, ...o }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error((j && j.error) || "HTTP " + r.status); return j; });
  const KIND = { text: ["i-text", "var(--sl-layer-text)"], media: ["i-image", "var(--sl-layer-media)"], shape: ["i-shape", "var(--sl-layer-shape)"], fx: ["i-fx", "var(--sl-layer-fx)"], "3d": ["i-cube", "var(--sl-layer-3d)"], audio: ["i-audio", "var(--sl-layer-audio)"] };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const icon = (n, cls = "sm") => `<span class="sl-i ${cls} ${n}" aria-hidden="true"></span>`;
  const plural = (n, w, ws) => `${n} ${n === 1 ? w : ws || w + "s"}`;
  const title = (s) => String(s || "").replace(/[-_]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
  const sceneName = (cid) => { const m = S.mounts.find((x) => x.cid === cid); return (m && m.label) || title(cid); };
  const ago = (iso) => { const s = (Date.now() - new Date(iso)) / 1000; if (!isFinite(s)) return ""; return s < 45 ? "just now" : s < 3600 ? Math.max(1, Math.round(s / 60)) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : s < 172800 ? "Yesterday" : Math.round(s / 86400) + " days ago"; };
  const agoS = (iso) => { const s = Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000)); return s < 60 ? s + " s ago" : ago(iso); };
  const kb = (n) => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : n >= 1024 ? Math.round(n / 1024) + " KB" : (n || 0) + " B";

  // ------------------------------------------------------------ theme: dark by default; light is the same tokens with other values
  const theme = { get() { try { const t = localStorage.getItem("scrubline.theme"); if (t === "light" || t === "dark") return t; } catch {} return window.matchMedia && matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"; },
    apply(t) { document.documentElement.classList.toggle("sl-light", t === "light"); root.classList.toggle("sl-light", t === "light"); const b = $("scrubline-theme"); if (!b) return;
      const label = t === "light" ? "Switch to dark theme" : "Switch to light theme"; b.setAttribute("aria-label", label); b.title = label; b.innerHTML = icon(t === "light" ? "i-moon" : "i-sun"); },
    set(t) { try { localStorage.setItem("scrubline.theme", t); } catch {} theme.apply(t); },
    toggle() { theme.set(theme.get() === "light" ? "dark" : "light"); } };
  theme.apply(theme.get());
  const playBtn = (on) => { const b = $("scrubline-play"), l = on ? "Pause (Space)" : "Play (Space)"; b.innerHTML = icon(on ? "i-pause" : "i-play", ""); b.setAttribute("aria-label", l); b.title = l; };
  if (FRAME_MODE) document.body.classList.add("frame-mode");

  // ------------------------------------------------------------ panels: the left and right panels, the timeline deck and its
  // layer-name column. Each shared edge drags to resize (double-click resets, arrows step, Enter collapses); each panel
  // collapses to a rail (the deck to its transport row). Sizes are CSS variables; they persist per browser. The picture
  // refits and the timeline re-renders through their ResizeObservers. Frame mode has none of this.
  const panels = (() => {
    const DEF = { left: 272, leftBrowse: 376, right: 360, rightKf: 640, deck: 336, labels: 232 };
    const MIN = { left: 200, leftBrowse: 240, right: 300, rightKf: 480, deck: 160, labels: 140 };
    const MAX = { left: 560, leftBrowse: 640, right: 600, rightKf: 1000, deck: 720, labels: 420 };
    const OFF = { left: 30, right: 30, deck: 49, labels: 28 };        // a rail; the deck keeps its transport row (48 + its edge)
    const STAGE_W = 360, STAGE_H = 200, TRACKS_W = 240, SNAP = 48, STEP = 16, BIG = 64;
    const NAMES = { left: "assets panel", right: "comments panel", deck: "timeline", labels: "layer names" };
    const KEYS = { left: "[", right: "]", deck: "⇧\\" };
    const tl = $("scrubline-tl"), viewEl = $("scrubline-view"), handles = [...document.querySelectorAll(".scrubline-split[data-panel]")];
    const saved = store.get("panels", null) || {}, num = (v, d) => (Number.isFinite(v) ? v : d);
    const P = { off: {} }, E = {};                                     // P: what the person chose; E: what fits right now
    for (const k in DEF) P[k] = num(saved.size?.[k], DEF[k]);
    for (const p in OFF) P.off[p] = saved.off?.[p] === true;
    const key = (p) => (p === "left" && root.classList.contains("sl-studio--assets") ? "leftBrowse" : p === "right" && root.classList.contains("sl-studio--kf") ? "rightKf" : p);   // wider while browsing assets / keyframing
    const wide = () => !matchMedia("(max-width: 900px)").matches;
    const save = () => store.set("panels", { size: Object.fromEntries(Object.keys(DEF).map((k) => [k, P[k]])), off: P.off });
    function bounds(p) {                                               // the stage, the deck's tracks and a thread keep their room
      const k = key(p), W = root.clientWidth;
      let max = MAX[k];
      if (p === "left") max = Math.min(max, W - (E.right ?? DEF.right) - STAGE_W);
      else if (p === "right") max = Math.min(max, W - (E.left ?? DEF.left) - STAGE_W);
      else if (p === "deck") max = Math.min(max, root.clientHeight - viewEl.offsetTop - STAGE_H);
      else max = Math.min(max, W - (E.right ?? DEF.right) - TRACKS_W);
      return { min: MIN[k], max: Math.max(MIN[k], max) };
    }
    function apply() {
      if (FRAME_MODE) return;
      const W = root.clientWidth, want = (p) => (P.off[p] ? OFF[p] : clamp(P[key(p)], MIN[key(p)], MAX[key(p)]));
      let l = want("left"), r = want("right");
      const over = l + r + STAGE_W - W;                                // a narrow window: the open panels give way, down to their minimum
      if (over > 0) {
        const lr = P.off.left ? 0 : l - MIN[key("left")], rr = P.off.right ? 0 : r - MIN[key("right")], f = lr + rr > 0 ? Math.min(1, over / (lr + rr)) : 0;
        l -= lr * f; r -= rr * f;
      }
      E.left = Math.round(l); E.right = Math.round(r);
      E.deck = P.off.deck ? OFF.deck : Math.round(clamp(P.deck, MIN.deck, bounds("deck").max));
      E.labels = P.off.labels ? OFF.labels : Math.round(clamp(P.labels, MIN.labels, bounds("labels").max));
      root.style.setProperty("--scrubline-left", E.left + "px"); root.style.setProperty("--scrubline-right", E.right + "px");
      root.style.setProperty("--scrubline-deck", E.deck + "px"); tl.style.setProperty("--scrubline-labels", E.labels + "px");
      root.classList.toggle("is-left-off", P.off.left); root.classList.toggle("is-right-off", P.off.right); root.classList.toggle("is-deck-off", P.off.deck);
      tl.classList.toggle("is-lbl-off", P.off.labels);
      for (const h of handles) {
        const p = h.dataset.panel, b = bounds(p);
        h.setAttribute("aria-valuenow", E[p]); h.setAttribute("aria-valuemin", OFF[p]); h.setAttribute("aria-valuemax", b.max);
        h.setAttribute("aria-valuetext", P.off[p] ? "Collapsed" : E[p] + " pixels");
        h.title = `Drag to resize the ${NAMES[p]} · double-click to reset`;
      }
      for (const p of ["deck", "labels"]) {                            // these keep one button that toggles
        const b = document.querySelector(`.scrubline-collapse[data-panel="${p}"]`), l = (P.off[p] ? "Expand " : "Collapse ") + NAMES[p] + (KEYS[p] ? ` (${KEYS[p]})` : "");
        b.setAttribute("aria-label", l); b.title = l; b.setAttribute("aria-expanded", !P.off[p]);
      }
    }
    // the panels slide (a grid transition): when they settle, lay Compare's before frame over its box again, and undo any
    // scroll the browser gave the studio meanwhile (old engines without overflow: clip)
    root.addEventListener("transitionend", (e) => { if (e.target === root || e.target === tl) { root.scrollLeft = root.scrollTop = 0; if (S.fmt) fit(); } });
    root.addEventListener("scroll", () => { if (root.scrollLeft || root.scrollTop) { root.scrollLeft = root.scrollTop = 0; if (S.fmt) fit(); } });
    function toggle(p, on = P.off[p]) {
      const had = document.activeElement, from = had && had.closest && had.closest("[data-panel]");
      P.off[p] = !on; apply(); save();
      if (from && from.dataset.panel === p && !from.matches(".scrubline-split") && !from.offsetParent) {   // its button went with it: focus the other one
        const to = [...document.querySelectorAll(`button[data-panel="${p}"]`)].find((b) => b.offsetParent); if (to) to.focus({ preventScroll: true });
      }
    }
    function set(p, size) {                                            // below the minimum (less a margin) it snaps shut
      const { min, max } = bounds(p);
      if (size < min - SNAP) P.off[p] = true; else { P.off[p] = false; P[key(p)] = Math.round(clamp(size, min, max)); }
      apply();
    }
    const grow = (p) => (p === "deck" ? { ArrowUp: 1, ArrowDown: -1 } : p === "right" ? { ArrowLeft: 1, ArrowRight: -1 } : { ArrowRight: 1, ArrowLeft: -1 });
    function init() {
      if (FRAME_MODE) return;
      for (const h of handles) {
        const p = h.dataset.panel, x = p !== "deck", sign = p === "right" || p === "deck" ? -1 : 1;
        h.addEventListener("pointerdown", (e) => {
          if (e.button !== 0 || !wide()) return;
          e.preventDefault(); h.focus({ preventScroll: true });
          const at = x ? e.clientX : e.clientY, from = E[p], k = key(p), was = P[k];   // dragged shut, it reopens at its size from before
          let moved = false;
          h.setPointerCapture(e.pointerId); h.classList.add("is-dragging"); root.classList.add("is-resizing"); document.body.classList.add(x ? "scrubline-resizing-x" : "scrubline-resizing-y");
          const move = (ev) => { const d = sign * ((x ? ev.clientX : ev.clientY) - at); if (!moved && Math.abs(d) < 3) return; moved = true; set(p, from + d); };
          const up = () => {
            h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up);
            h.classList.remove("is-dragging"); root.classList.remove("is-resizing"); document.body.classList.remove("scrubline-resizing-x", "scrubline-resizing-y");
            if (P.off[p]) P[k] = was;
            if (moved) save();
          };
          h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
        });
        h.addEventListener("dblclick", () => { P[key(p)] = DEF[key(p)]; P.off[p] = false; apply(); save(); });
        h.addEventListener("keydown", (e) => {
          if (/^Arrow/.test(e.key)) {
            e.preventDefault(); e.stopPropagation();
            const g = grow(p)[e.key]; if (!g) return;
            const { min } = bounds(p), step = e.shiftKey ? BIG : STEP;
            set(p, P.off[p] ? (g > 0 ? min : OFF[p]) : g < 0 && E[p] <= min ? -Infinity : E[p] + g * step); save();
          } else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); toggle(p); }
          else if (e.key === "Home" || e.key === "End") { e.preventDefault(); e.stopPropagation(); const b = bounds(p); set(p, e.key === "Home" ? b.min : b.max); save(); }
        });
      }
      document.querySelectorAll("button[data-panel]").forEach((b) => b.addEventListener("click", () => toggle(b.dataset.panel)));
      addEventListener("resize", apply);
      apply();
      requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add("is-settled")));   // animate changes, not the first layout
    }
    return { init, apply, toggle };
  })();
  panels.init();

  // ------------------------------------------------------------ boot
  function loading(head, steps, note) {
    $("scrubline-loading").hidden = false; $("scrubline-loading-title").textContent = head;
    $("scrubline-loading-bar").innerHTML = (steps || []).map((d) => `<i class="${d ? "" : "todo"}"></i>`).join("");
    $("scrubline-loading-note").textContent = note || "";
  }
  async function boot() {
    S.project = await api(AT && !HOSTED() ? "project?at=" + encodeURIComponent(AT) : "project");
    if (AT && !HOSTED()) { const b = document.querySelector("base"); if (b) b.href = "/at/" + S.project.at + "/"; }   // the server resolved the ref to a commit
    $("scrubline-project").textContent = S.project.title || title(S.project.name);
    const want = qs.get("format") && FRAME_MODE ? qs.get("format") : (STATIC ? location.hash.slice(1) : qs.get("format")) || ss.get("scrubline.format");
    S.fmt = S.project.formats.find((f) => f.id === want) || S.project.formats[0];
    if (!AT) ss.set("scrubline.format", S.fmt.id);
    if (STATIC) window.addEventListener("hashchange", () => location.reload());
    // The format links are absolute URLs built from this page's own address: in the hosted studio the document has a
    // <base> pointing at the project's folder, so a relative "?format=" would leave the studio. They stay real links
    // (keyboard, middle-click); a click keeps the playhead, as live reload does.
    const formatHref = (id) => { const u = new URL(location.href); if (STATIC) u.hash = id; else { u.searchParams.set("format", id); u.searchParams.delete("t"); u.hash = ""; } return u.href; };
    const fname = (f) => (f.width > f.height ? "16:9 · Landscape" : f.width < f.height ? "9:16 · Vertical" : "1:1 · Square") + (/^(landscape|portrait|vertical|square)$/.test(f.id) ? "" : " · " + f.id);
    $("scrubline-formats").innerHTML = S.project.formats.map((f) => `<a class="sl-seg__opt" href="${esc(formatHref(f.id))}" data-format="${esc(f.id)}" aria-current="${f.id === S.fmt.id}">${esc(fname(f))}</a>`).join("");
    $("scrubline-formats").addEventListener("click", (e) => { const a = e.target.closest("a[data-format]"); if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; ss.set("scrubline.t", S.cur.toFixed(3)); ss.set("scrubline.format", a.dataset.format); });
    S.v1 = S.fmt.duration;
    S.overrides = normOv(AT ? await fetch("overrides.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({})) : await api("overrides"));
    hist.top = JSON.stringify(S.overrides);
    S.comments = AT ? [] : await api("comments");
    loadSb(true);                                                            // the storyboard, if Claude made one: shown at once, while the scenes load
    // size the picture now, before the film's own scripts and styles load (they can take seconds): it never spills out meanwhile
    stage.style.width = S.fmt.width + "px"; stage.style.height = S.fmt.height + "px";
    fit(); new ResizeObserver(fit).observe(view);
    const n = S.fmt.scenes.length, steps = () => S.fmt.scenes.map((m) => !!m.done);
    loading(`Loading scenes · 0 of ${n}`, steps(), "");
    const doc = new DOMParser().parseFromString(await (await fetch(S.fmt.base + "index.html")).text(), "text/html");
    FPS = +(doc.querySelector('[data-composition-id="main"]') || { getAttribute: () => 0 }).getAttribute("data-fps") || 30;   // as tools/export.mjs formatsIn()
    // load the project's own head resources (stylesheets, then scripts one by one, in document order)
    const ui = document.querySelector("link[data-scrubline-ui]"), addCss = (css) => { const st = document.createElement("style"); st.textContent = css; ui ? ui.before(st) : document.head.prepend(st); };
    for (const l of doc.querySelectorAll('head link[rel="stylesheet"]')) {   // scoped to the stage, so the film's rules never restyle the studio
      const href = new URL(res(l.getAttribute("href")), document.baseURI).href;
      try { const r = await fetch(href); if (!r.ok) throw new Error(r.status); addCss(scopeCss(await r.text(), href)); }
      catch { const el = document.createElement("link"); el.rel = "stylesheet"; el.href = href; document.head.appendChild(el); }
    }
    for (const sc of doc.querySelectorAll("head script[src]")) {
      await new Promise((ok) => { const el = document.createElement("script"); el.src = res(sc.getAttribute("src")); el.onload = ok; el.onerror = ok; document.head.appendChild(el); });
    }
    for (const sc of doc.querySelectorAll("head script:not([src])")) { const el = document.createElement("script"); el.textContent = sc.textContent; document.head.appendChild(el); }
    window.__timelines = window.__timelines || {};
    addCss(scopeCss([...doc.querySelectorAll("style")].map((s) => s.textContent).join("\n").replace(/html,\s*body\s*\{[^}]*\}/g, ""), new URL(res("index.html"), document.baseURI).href));
    fit();                                                                   // again, with the film's styles in
    const au = doc.querySelector("audio");
    if (au) {
      const src = au.getAttribute("src");
      audio.src = res(src); S.fade = +(au.dataset.fadeOut || 0); S.fadeIn = +(au.dataset.fadeIn || 0);
      S.lanes.push({ key: src, root: true, name: au.dataset.scrublineLabel || (au.id ? title(au.id) : "Music"), file: src.split("/").pop(), path: src, el: audio, start: 0, dur: S.fmt.duration, icon: "i-audio", peaks: null, order: 0,
        src0: { at: +(au.dataset.start || 0), from: +(au.dataset.mediaStart || 0), dur: Infinity, fadeIn: S.fadeIn, fadeOut: S.fade, vol: au.dataset.volume != null && au.dataset.volume !== "" ? +au.dataset.volume : 1 } });
    }
    try { const bm = (au && au.getAttribute("src") || "").split("/").pop().replace(/\.\w+$/, ".json"); S.beatMap = (await (await fetch("beats/" + bm)).json()); S.beats0 = S.beatMap.beatTimes || []; } catch { S.beats0 = []; }
    applyBeats();
    $("scrubline-dur").textContent = "/ " + fmtTC(S.fmt.duration);
    const root = doc.querySelector('[data-composition-id="main"]');
    if (root && rootHasLayers(root)) {                                       // visuals authored straight in the root composition: a whole-film scene
      const m = { cid: "main", src: "index.html", start: 0, dur: S.fmt.duration, root: true };
      await mountRoot(m, doc, root, au); S.mounts.push(m);
    }
    for (const [i, m] of S.fmt.scenes.entries()) {
      loading(`Loading scenes · ${i + 1} of ${n}`, steps(), S.fmt.scenes.map((x, j) => j < i ? `${x.cid} ✓` : j === i ? `${x.cid}…` : null).filter(Boolean).join(" · "));
      mountScene(m, await (await fetch(S.fmt.base + m.src)).text());
      S.mounts.push(m); m.done = true;
    }
    S.lanes.sort((a, b) => a.order - b.order);
    const t0 = performance.now();
    while (S.mounts.some((m) => !window.__timelines[m.cid]) && performance.now() - t0 < 45000) {
      loading("Loading 3D and scripts", steps(), "waiting for " + S.mounts.filter((m) => !window.__timelines[m.cid]).map((m) => m.cid).join(", "));
      await new Promise((r) => setTimeout(r, 120));
    }
    $("scrubline-loading").hidden = true;
    S.allMounts = S.mounts.slice();
    applyScenes();                                                           // scene edits first: the clock, the layers and the timeline follow
    applyOverrides();
    S.layers = S.mounts.map(buildLayers);
    applyTiming();
    const t = qs.has("t") ? +qs.get("t") : +(ss.get("scrubline.t") || 0);
    if (FRAME_MODE) { seek(t); requestAnimationFrame(() => requestAnimationFrame(() => { window.__scrublineReady = true; })); return; }
    try { S.mute = JSON.parse(sessionStorage.getItem("scrubline.lanes") || "{}") || {}; } catch { S.mute = {}; }
    try { S.peek = JSON.parse(sessionStorage.getItem("scrubline.peek." + S.fmt.id) || "[]") || []; } catch { S.peek = []; }
    for (const k of ["solo", "locks"]) try { S[k] = JSON.parse(ss.get(`scrubline.${k}.${S.fmt.id}`) || "[]") || []; } catch { S[k] = []; }
    applyPeek();
    S.vol = clamp(+store.get("vol", 0.8), 0, 1); $("scrubline-vol").value = Math.round(S.vol * 100);
    loadAssets(); if (!STATIC) api("git").then((g) => { renderGit(g); afterReload(); }).catch(() => {});
    if (!STATIC && !HOSTED()) api("session").then((x) => { S.versionsOff = x && x.versions && !x.versions.available ? x.versions.why : null; renderBar(); if (S.leftTab === "versions") renderLeft(); }).catch(() => {});
    loadUndo();
    if (STATIC) setLive("demo"); else live();
    S.filter = store.get("filter." + S.project.name, "open");
    const sv = store.get(viewKey(), null);                                   // the timeline opens fitted, or at the view saved for this project
    if (sv && sv.v1 > sv.v0 && sv.v1 <= S.fmt.duration + 1e-6) { S.v0 = sv.v0; S.v1 = sv.v1; } else { S.v0 = 0; S.v1 = S.fmt.duration; }
    seek(t); renderTimeline(); renderInspector(); renderComments(); renderBar(); renderSave(); syncCompareBtn(); loadWork(); renderTransport();
    setInterval(renderWork, 30000);                                          // "· 2 min ago", and hiding a finished plan after 10 minutes
    for (const l of S.lanes) loadPeaks(l);
    S.booted = true; schedulePreload();                                       // then warm the last few versions for Compare
    const c0 = qs.get("comment"); if (c0) { const c = S.comments.find((x) => x.id === c0); if (c) openThread(c); }
  }
  /**
   * Mount a scene from its file: the <template>'s markup, then its scripts (they register window.__timelines[cid]), its
   * videos and sounds. At boot it's appended to the stage; for a hot swap (one scene's file changed: a work unit's
   * commit, or an edit on disk) it takes the old mount's place, so the rest of the film, the playhead and the studio's
   * state stay as they are.
   */
  function mountScene(m, html, old = null) {
    const tpl = new DOMParser().parseFromString(html, "text/html").querySelector("template");
    if (!tpl) throw new Error(`${m.src} has no <template>`);
    // laid out but invisible while its scripts build the timeline: on a display:none mount, GSAP measures transforms by
    // moving each element out and back, and puts it back before its next *element*, so whitespace between words moves
    // ("MEET NORTHSTAR." became " MEETNORTHSTAR."); the renderer never hides scenes like that, so neither do we
    const el = document.createElement("div"); el.className = "scrubline-mount"; el.id = "m-" + m.cid; el.style.visibility = "hidden";
    if (old) old.replaceWith(el); else stage.appendChild(el);
    const scripts = [];
    for (const nd of [...tpl.content.childNodes]) nd.nodeName === "SCRIPT" ? scripts.push(nd.textContent) : el.appendChild(document.importNode(nd, true));
    el.querySelectorAll("style").forEach((st) => { st.textContent = scopeCss(st.textContent, new URL(res(m.src), document.baseURI).href); });
    m.html = html; addInserts(m, el);                                         // studio inserts: in the DOM before the scene's scripts run
    for (const code of scripts) { const sc = document.createElement("script"); sc.textContent = code; el.appendChild(sc); }
    el.style.visibility = ""; el.hidden = old ? old.hidden : true;
    registerMedia(m, el);
    const lab = tpl.content.querySelector("[data-scrubline-label][data-composition-id]");
    m.el = el; m.label = lab ? lab.dataset.scrublineLabel : null;
  }
  /**
   * The film's CSS, scoped to the stage: every selector gets "#stage " in front (":root", "html", "body" become #stage), so
   * a film's "img { … }" or "* { … }" styles its own picture and never the studio's panels. url()s are made absolute, as
   * the rules move from their stylesheet into a <style>. @font-face, @keyframes and the like stay as they are.
   */
  function scopeCss(css, base) {
    css = css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, q, u) => /^(data:|blob:|#|[a-z][\w+.-]*:)/i.test(u.trim()) ? all : `url("${new URL(u.trim(), base).href}")`);
    const imports = (css.match(/@import\s[^;]+;/g) || []).join("\n");          // replaceSync drops them; they stay at the top
    let sheet; try { sheet = new CSSStyleSheet(); sheet.replaceSync(css.replace(/@import\s[^;]+;/g, "")); } catch { return css; }
    const one = (sel) => {
      sel = sel.trim(); if (!sel) return sel;
      const m = sel.match(/^(:root|html|body)\b(.*)$/i);
      if (m) return "#stage" + m[2].replace(/^\s*>?\s*body\b/i, "");
      if (/^#stage\b/.test(sel)) return sel;
      return "#stage " + sel;
    };
    const split = (txt) => { const out = []; let d = 0, cur = ""; for (const ch of txt) { if ("([".includes(ch)) d++; else if (")]".includes(ch)) d--; if (ch === "," && !d) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out; };
    const walk = (rules) => [...rules].map((r) => {
      if (r instanceof CSSStyleRule) return `${split(r.selectorText).map(one).join(", ")} { ${r.style.cssText} }`;
      if (r.cssRules && (r instanceof CSSMediaRule || r instanceof CSSSupportsRule || (window.CSSContainerRule && r instanceof CSSContainerRule) || (window.CSSLayerBlockRule && r instanceof CSSLayerBlockRule)))
        return r.cssText.slice(0, r.cssText.indexOf("{")) + "{\n" + walk(r.cssRules) + "\n}";
      return r.cssText;
    }).join("\n");
    return (imports ? imports + "\n" : "") + walk(sheet.cssRules);
  }
  /** Does the root composition draw anything itself (not only the music, scene mounts and scripts)? */
  const SCENE_HOST = "[data-composition-src]";
  function rootHasLayers(root) {
    const skip = (n) => /^(SCRIPT|STYLE|TEMPLATE|AUDIO|LINK|META|NOSCRIPT)$/.test(n.nodeName) || (n.matches && n.matches(SCENE_HOST));
    return [...root.childNodes].some((n) => n.nodeType === 1 ? !skip(n) : n.nodeType === 3 && n.textContent.trim());
  }
  /**
   * The root composition's own layers (photos, captions, … authored straight in index.html, animated by its main timeline):
   * a copy of the root element without the music and the scene mounts (those are mounted from their own files), under
   * every scene and on screen for the whole film. Its scripts and the body's (window.__timelines["main"]) run after it.
   */
  async function mountRoot(m, doc, root, music) {
    const el = document.createElement("div"); el.className = "scrubline-mount scrubline-mount--root"; el.id = "m-" + m.cid;
    stage.appendChild(el);
    const copy = document.importNode(root, false); el.appendChild(copy);
    const scripts = [];
    for (const nd of [...root.childNodes]) {
      if (nd.nodeName === "SCRIPT") scripts.push(nd);
      else if (nd === music || (nd.matches && nd.matches(SCENE_HOST))) continue;
      else copy.appendChild(document.importNode(nd, true));
    }
    for (const nd of doc.body.querySelectorAll("script")) if (!root.contains(nd)) scripts.push(nd);
    for (const nd of scripts) {
      const sc = document.createElement("script");
      if (nd.getAttribute("src")) await new Promise((ok) => { sc.src = res(nd.getAttribute("src")); sc.onload = ok; sc.onerror = ok; el.appendChild(sc); });
      else { sc.textContent = nd.textContent; el.appendChild(sc); }
    }
    registerMedia(m, el, music);
    m.el = el; m.label = root.dataset.scrublineLabel || "Whole film";
  }
  function registerMedia(m, el, skip = null) {
    // timed elements (Hyperframes clips: data-start / data-duration, seconds in the file that declares them), shown only in
    // their window, as the runtime does; data-hidden ones never. Scene hosts and composition roots are timed by their mounts.
    m.timed = [...el.querySelectorAll("[data-start]")].filter((n) => n.tagName !== "AUDIO" && !n.hasAttribute("data-composition-id") && !n.hasAttribute("data-composition-src"))
      .map((n) => ({ el: n, at: +n.dataset.start || 0, dur: n.dataset.duration != null && n.dataset.duration !== "" && isFinite(+n.dataset.duration) ? +n.dataset.duration : Infinity }));
    el.querySelectorAll("[data-hidden]").forEach((n) => n.setAttribute("data-scrubline-off", ""));
    el.querySelectorAll("video[data-start]").forEach((v) => { v.muted = true; v.preload = "auto"; S.videos.push({ v, m, at: +v.dataset.start, dur: +(v.dataset.duration || 1e9), from: +(v.dataset.mediaStart || 0) }); });
    el.querySelectorAll("audio[data-start]").forEach((a) => {
      if (skip && a.getAttribute("src") === skip.getAttribute("src")) { a.remove(); return; }   // the music: the studio plays it itself
      a.preload = "auto"; const xm = { v: a, m, at: +a.dataset.start, dur: +(a.dataset.duration || 1e9), from: +(a.dataset.mediaStart || 0), audio: true };
      S.media.push(xm); const src = a.getAttribute("src") || "", vo = /^vo-/.test(a.id), sfx = /^sfx-/.test(a.id);
      S.lanes.push({ key: m.cid + ":" + (a.id || src), name: a.dataset.scrublineLabel || (vo ? "Voice-over" : a.id ? title(a.id.replace(/^sfx-/, "")) : src.split("/").pop()), file: src.split("/").pop(), path: src, el: a,
        start: m.start + xm.at, dur: Math.min(xm.dur, m.dur - xm.at), icon: vo ? "i-mic" : "i-audio", order: vo ? 1 : sfx ? 3 : 2, peaks: null, media: xm,
        src0: { at: xm.at, from: xm.from, dur: xm.dur >= 1e9 ? Infinity : xm.dur, fadeIn: +(a.dataset.fadeIn || 0), fadeOut: +(a.dataset.fadeOut || 0), vol: a.dataset.volume != null && a.dataset.volume !== "" ? +a.dataset.volume : 1 } });
    });
  }
  // ------------------------------------------------------------ Claude's work units (.scrubline/work.json), live
  async function loadWork() {
    if (STATIC || AT || FRAME_MODE) return;
    try { S.work = await api("work"); } catch { S.work = null; }
    renderWork(); renderComments(); renderPins();
  }
  const UNIT_ICON = { queued: "i-clock", working: "i-refresh", done: "i-check", failed: "i-alert" };
  function renderWork() {
    const box = $("scrubline-workstrip"); if (!box) return;
    const units = (S.work && Array.isArray(S.work.units) ? S.work.units : []).filter((u) => u && typeof u.id === "string");
    const active = units.some((u) => u.state === "queued" || u.state === "working" || u.state === "failed");
    const lastAt = units.map((u) => u.finished || u.started || "").sort().at(-1);
    const recent = lastAt && Date.now() - new Date(lastAt) < 10 * 60000;
    box.hidden = !units.length || (!active && !recent) || S.workHidden === (S.work && S.work.created);
    if (box.hidden) return;
    const done = units.filter((u) => u.state === "done").length, failed = units.filter((u) => u.state === "failed").length;
    const fixes = units.some((u) => (u.comment_ids || []).length);
    const head = active ? `Claude is working · ${done} of ${units.length} ${fixes ? "fixed" : "done"}` : `Claude finished ${done} of ${units.length}${lastAt ? " · " + ago(lastAt) : ""}`;
    const cm = (u) => (u.comment_ids || []).map((id) => S.comments.find((c) => c.id === id)).filter(Boolean);
    box.innerHTML = `<div class="scrubline-workstrip__h"><span class="sl-av sl-av--claude sl-av--sm"></span><b class="t-body-s-strong" id="scrubline-work-head">${esc(head)}</b>${failed ? `<span class="sl-status sl-status--conflict">${icon("i-alert")}${failed} couldn’t be done</span>` : ""}</div>
      <div class="scrubline-units">${units.map((u) => { const c = cm(u)[0]; return `<button type="button" class="scrubline-unit" data-unit="${esc(u.id)}" data-state="${esc(u.state)}" title="${esc(`${u.title} · ${u.state}${u.reason ? ": " + u.reason : ""}`)}">${icon(UNIT_ICON[u.state] || "i-clock")}<span>${c ? "#" + nOf(c) + " " : ""}${esc(u.title)}</span></button>`; }).join("")}</div>
      ${active ? "" : `<button class="sl-btn sl-btn--sm sl-btn--quiet sl-btn--icon" type="button" id="scrubline-work-x" aria-label="Hide">${icon("i-x")}</button>`}
      <div class="sl-progress" aria-hidden="true">${units.map((u) => `<i class="${u.state === "done" ? "" : u.state === "working" ? "is-working" : u.state === "failed" ? "is-failed" : "todo"}" style="flex:1"></i>`).join("")}</div>`;
    box.querySelectorAll("[data-unit]").forEach((b) => b.addEventListener("click", () => {
      const u = units.find((x) => x.id === b.dataset.unit), c = u && cm(u)[0];
      if (c) return openThread(c);
      const m = u && (u.scenes || []).map((id) => S.mounts.find((x) => x.cid === id)).find(Boolean); if (m) seek(m.start + 0.01);
    }));
    const x = $("scrubline-work-x"); if (x) x.addEventListener("click", () => { S.workHidden = S.work && S.work.created; renderWork(); });
  }
  /** Swap in the scenes whose files changed; the playhead, zoom, selection and held edits stay. Returns false to fall back to a full reload. */
  async function reloadScenes(files) {
    if (files.includes(S.fmt.base + "index.html")) return false;
    const ms = S.mounts.filter((m) => !m.root && files.includes(S.fmt.base + m.src));
    if (!ms.length || ms.length !== new Set(files.filter((f) => f.startsWith(S.fmt.base + "compositions/"))).size) return false;   // a new or removed scene: the root changed too
    const list = [];
    for (const m of ms) {
      const url = window.scrublineHosted && window.scrublineHosted.url ? window.scrublineHosted.url(S.fmt.base + m.src) : S.fmt.base + m.src + "?v=" + Date.now();
      list.push([m, await (await fetch(url, { cache: "no-store" })).text()]);
    }
    await swapScenes(list);
    S.sceneReloads = (S.sceneReloads || 0) + ms.length;
    window.scrubline && (window.scrubline.sceneReloads = S.sceneReloads);
    return true;
  }
  /** Mount these scenes again from their markup ([mount, html]), in place: the playhead, zoom and selection stay. */
  async function swapScenes(list) {
    const t = S.cur;
    for (const [m, html] of list) {
      const old = window.__timelines[m.cid]; try { old && old.kill && old.kill(); } catch {}
      delete window.__timelines[m.cid];
      S.videos = S.videos.filter((x) => x.m !== m); S.media = S.media.filter((x) => x.m !== m); S.lanes = S.lanes.filter((l) => !(l.media && l.media.m === m));
      mountScene(m, html, m.el);
      const t0 = performance.now();
      while (!window.__timelines[m.cid] && performance.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 60));
      S.lanes.sort((a, b) => a.order - b.order);
      for (const l of S.lanes) if (l.media && l.media.m === m) loadPeaks(l);
    }
    applyOverrides(); S.layers = S.mounts.map(buildLayers); applyTiming();
    applyPeek(); S.cur = -1; seek(t);
    renderTimeline(); renderInspector(); renderPins(); drawSel();
  }

  // ------------------------------------------------------------ inserts: layers added in the studio (docs/studio-editor/07-structural-edits.md §2)
  // overrides.inserts[<format>]["<scene>:ins-<n>"] = { kind: image|video|text|shape, src, text, style, at, dur, box, z }. Never a
  // source edit: plain markup per kind (text by textContent only), added to the scene's DOM before its scripts run, here and
  // in the bake (tools/overrides.py insert_html, which builds the same element), so a tween by class treats it like the scene's
  // own. Adding or removing one mounts its scene again (swapScenes). From then on it's a layer like the others (timed clip).
  const INS_CSS = { color: "color", fontFamily: "font-family", fontSize: "font-size", fontWeight: "font-weight", fontStyle: "font-style", letterSpacing: "letter-spacing", lineHeight: "line-height",
    textAlign: "text-align", textTransform: "text-transform", backgroundColor: "background-color", borderRadius: "border-radius", objectFit: "object-fit", opacity: "opacity" };
  const cssV = (v) => { v = typeof v === "string" ? v.trim() : ""; return v && v.length <= 200 && !/[;{}<>\\]|url\(|expression/i.test(v) ? v : null; };
  const safeSrc = (s) => typeof s === "string" && s.length > 0 && s.length <= 300 && !/^[a-z][\w+.-]*:|^\/|\\|[\0-\x1f"<>]/i.test(s) && s.split("/").every((p) => p && p !== "." && p !== ".." && !p.startsWith("."));
  const insN = (k) => +((/ins-(\d+)/.exec(k) || [])[1] || 0);
  const insOf = (cid) => Object.entries(fov("inserts")).filter(([k, v]) => sceneOfKey(k) === cid && v && typeof v === "object").sort((a, b) => insN(a[0]) - insN(b[0]));
  const isInsert = (key) => !!key && key in fov("inserts");
  function insertEl(id, v) {
    const b = v.box || {}, st = v.style || {}, css = ["position: absolute"];
    if ((v.kind === "image" || v.kind === "video") && !safeSrc(v.src)) return null;
    for (const [k, p] of [["x", "left"], ["y", "top"], ["w", "width"], ["h", "height"]]) if (Number.isFinite(b[k])) css.push(`${p}: ${fmtN(b[k], 3)}px`);
    if (v.kind === "text") css.push("white-space: pre-wrap");
    for (const [k, p] of Object.entries(INS_CSS)) { const val = cssV(st[k]); if (val) css.push(`${p}: ${val}`); }
    const el = document.createElement(v.kind === "image" ? "img" : v.kind === "video" ? "video" : "div");
    el.id = id; el.className = "clip"; el.setAttribute("data-scrubline-insert", v.kind); el.dataset.start = fmtN(Math.max(0, +v.at || 0), 3); if (+v.dur > 0) el.dataset.duration = fmtN(v.dur, 3);
    if (v.kind !== "text") el.dataset.scrublineLabel = v.kind === "shape" ? "Shape" : title(v.kind) + " · " + String(v.src).split("/").pop();   // its layer's name (studio only)
    el.setAttribute("style", css.join("; "));
    if (v.kind === "image" || v.kind === "video") {
      el.setAttribute("src", v.src); el.addEventListener("error", () => el.setAttribute("data-scrubline-missing", v.src));   // a file no longer in the project: a placeholder box
      if (v.kind === "image") el.alt = ""; else { el.muted = true; el.setAttribute("muted", ""); el.setAttribute("playsinline", ""); }
    } else if (v.kind === "text") el.textContent = v.text || "";
    return el;
  }
  function addInserts(m, el) {
    const root = el.querySelector("[data-composition-id]") || el, list = S.fmt ? insOf(m.cid) : [];
    for (const [k, v] of list) {
      const ins = insertEl(idOfKey(k), v); if (!ins) continue;
      const ref = v.z && v.z.above ? root.querySelector("#" + CSS.escape(v.z.above)) : null;
      if (ref) ref.after(ins); else if (v.z === "bottom") root.prepend(ins); else root.appendChild(ins);
    }
    m.insSig = stable(list);
  }
  /** The inserts changed (an edit, undo, someone else's edit): mount the scenes they're in again. */
  let insBusy = null;
  function syncInserts() {
    if (insBusy || !S.fmt) return;
    const ms = S.mounts.filter((m) => !m.root && m.html != null && m.insSig !== stable(insOf(m.cid)));
    if (ms.length) insBusy = swapScenes(ms.map((m) => [m, m.html])).catch((e) => console.warn("inserts:", e)).finally(() => { insBusy = null; syncInserts(); });
  }
  /** ins-<n>: unique in the project, never reused (a removed insert's id may still be in comments). */
  function nextInsId() {
    let n = 0; for (const mm of (JSON.stringify(S.overrides) + JSON.stringify(S.comments || [])).matchAll(/ins-(\d+)/g)) n = Math.max(n, +mm[1]);
    while (stage.querySelector("#ins-" + (n + 1))) n++;
    return "ins-" + (n + 1);
  }
  function addInsert(m, v) {
    const key = m.cid + ":" + nextInsId();
    setFov("inserts", { ...fov("inserts"), [key]: v }); S.sel = key; S.selLane = null; S.selScene = null; clearMulti();
    saveOverrides(); return key;
  }
  /** Remove an insert, and the edits on it (layout, time, keyframes, text and style), so nothing points at it. */
  function removeInsert(key, { save = true } = {}) {
    for (const b of ["inserts", "transform", "box", "trim", "keyframes"]) if (key in fov(b)) { const v = { ...fov(b) }; delete v[key]; setFov(b, v); }
    if (fov("hidden").includes(key)) setFov("hidden", fov("hidden").filter((k) => k !== key));
    for (const b of ["timing", "duration"]) delete (S.overrides[b] || {})[key];
    for (const b of ["text", "styles"]) delete (S.overrides[b] || {})[idOfKey(key)];
    if (S.sel === key) S.sel = null;
    if (save) { saveOverrides(); applyTiming(); renderInspector(); renderTimeline(); drawSel(); }
  }
  /** A scene (not the root's own layers) on screen at t. */
  const sceneFor = (t) => { const now = sceneAt(t); return now && !now.root ? now : S.mounts.find((m) => !m.root && sceneOn(m, t)); };
  const natSize = (src, kind) => new Promise((ok) => {
    const done = (w, h) => ok(w > 0 && h > 0 ? { w, h } : kind === "video" ? { w: 1280, h: 720 } : { w: 400, h: 400 }); setTimeout(() => done(0, 0), 3000);
    if (kind === "video") { const v = document.createElement("video"); v.muted = true; v.preload = "metadata"; v.onloadedmetadata = () => done(v.videoWidth, v.videoHeight); v.onerror = () => done(0, 0); v.src = src; }
    else { const i = new Image(); i.onload = () => done(i.naturalWidth, i.naturalHeight); i.onerror = () => done(0, 0); i.src = src; }
  });
  /** An image or video from Assets, dropped on the picture (px, py in video pixels: where) or on the timeline (t: when). */
  async function dropAsset(src, { px = null, py = null, t = null } = {}) {
    if (!S.canEdit) return toast({ icon: "i-lock", title: "You can watch, but not edit", text: S.cantWhy || "" });
    const kind = typeOf(src), tt = t != null ? clamp(t, 0, S.fmt.duration) : S.cur, m = sceneFor(tt);
    if (kind !== "image" && kind !== "video") return toast({ icon: "i-alert", title: "Only images and videos can be added for now", text: "Ask Claude for anything else." });
    if (!safeSrc(src)) return toast({ icon: "i-alert", title: "That file isn't in the project" });
    if (!m) return toast({ icon: "i-alert", title: "Drop it on a scene", text: "There's no scene at that time." });
    const at = +clamp(tt - m.start, 0, Math.max(0, m.dur - 0.1)).toFixed(3), dur = +Math.max(0.1, Math.min(3, m.dur - at)).toFixed(3);
    const n = await natSize(src, kind), k = Math.min(1, S.fmt.width * 0.4 / n.w, S.fmt.height * 0.4 / n.h), w = Math.round(n.w * k), h = Math.round(n.h * k);
    const cx = px ?? S.fmt.width / 2, cy = py ?? S.fmt.height / 2;
    addInsert(m, { kind, src, at, dur, box: { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h }, z: "top" });
    showTab("insp");
  }
  /** The Text tool (T): click in the picture, type in place. */
  function setTextTool(on) {
    if (on && !S.canEdit) return;
    if (on && S.commenting) setCommenting(false);
    S.textTool = on; frame.classList.toggle("is-texting", on); const b = $("scrubline-text-tool"); if (b) b.setAttribute("aria-pressed", on);
  }
  function addText(px, py) {
    setTextTool(false);
    const m = sceneFor(S.cur); if (!m) return toast({ icon: "i-alert", title: "No scene here to add text to" });
    const root = m.el.querySelector("[data-composition-id]") || m.el, fam = famOf(getComputedStyle(root).fontFamily), tok = brandTokens()[0], col = tok && cssV(tokenVal(tok));
    const at = +clamp(S.cur - m.start, 0, Math.max(0, m.dur - 0.1)).toFixed(3);
    const key = addInsert(m, { kind: "text", text: "Text", style: { ...(fam ? { fontFamily: cssFam(fam) } : {}), fontSize: "64px", color: col || "#ffffff" }, at, dur: +Math.max(0.1, Math.min(3, m.dur - at)).toFixed(3),
      box: { x: Math.round(px), y: Math.round(py - 40) }, z: "top" });
    S.typeIn = key;                                                         // once its scene is mounted again: type in place
    const t0 = performance.now(), go = () => { const el = elOfKey(key); if (el && !insBusy) editText(key, el, true); else if (performance.now() - t0 < 10000) setTimeout(go, 60); };
    go();
  }
  /** Type in an inserted text where it is (studio only: contenteditable on the element). Enter or clicking away keeps it; Esc too. */
  function editText(key, el, fresh = false) {
    if (S.typeIn !== key && !fresh) return; S.typeIn = null;
    el.contentEditable = "plaintext-only"; el.spellcheck = false; el.focus();
    const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    const stop = (e) => e.stopPropagation();
    const done = () => {
      el.removeEventListener("keydown", key2); el.removeEventListener("pointerdown", stop); el.removeEventListener("blur", done); el.removeAttribute("contenteditable");
      const v = fov("inserts")[key]; if (!v) return;
      const txt = el.innerText.replace(/\n$/, "");
      if (!txt.trim()) return removeInsert(key);
      if (txt !== v.text) { setFov("inserts", { ...fov("inserts"), [key]: { ...v, text: txt } }); saveOverrides(); }
      selectLayer(key, { noSeek: true });
    };
    const key2 = (e) => { e.stopPropagation(); if ((e.key === "Enter" && !e.shiftKey) || e.key === "Escape") { e.preventDefault(); el.blur(); } };
    el.addEventListener("keydown", key2); el.addEventListener("pointerdown", stop); el.addEventListener("blur", done);
  }

  // ------------------------------------------------------------ requests to Claude: typed comments (07 §7). A comment's request
  // ({ type, ...fields }) says what kind of change it is, so Claude can plan it exactly; pending ones show on the timeline as ghosts.
  const REQ = {
    "new-scene": ["New scene", [["after", "After", "scene"], ["length", "Length (s)", "num"], ["purpose", "Purpose", "text"]]],
    "edit-scene": ["Change a scene", [["scene", "Scene", "scene"]]],
    "text-animation": ["Animate text", [["layer", "Layer", "text"], ["preset", "Style", ["words-up", "letters-fade", "typewriter", "pop", "slide"]]]],
    "make-editable": ["Make editable", [["layer", "Layer", "text"], ["reason", "Why", ["css-string", "3d", "css-animation", "script"]]]],
    "captions": ["Captions", [["lane", "Sound", "lane"], ["style", "Style", "text"]]],
    "voice-over": ["Voice-over", [["text", "Script", "text"], ["voice", "Voice", "text"], ["at", "At (s)", "num"]]],
    "remove-background": ["Remove background", [["layer", "Layer", "text"]]],
    "make-permanent": ["Make edits permanent", [["layers", "Layers (blank: all edits)", "list"]]],
    "variant": ["Another format", [["format", "Format", ["9:16", "1:1", "4:5", "16:9"]]]],
  };
  const reqName = (r) => (REQ[r && r.type] || [r && r.type])[0];
  /** The composer's request fields (type chosen in its select), filled from r. */
  function renderReq(r) {
    const box = $("scrubline-compose-req"); if (!box) return;
    const def = r && REQ[r.type], scenes = S.mounts.filter((m) => !m.root);
    const ctl = (f, lab, kind) => {
      const v = r[f] ?? "", nm = `data-req="${f}" aria-label="${esc(lab)}"`;
      if (kind === "scene") return `<select class="sl-input scrubline-sel" ${nm}>${scenes.map((m) => `<option value="${esc(m.cid)}"${m.cid === v ? " selected" : ""}>${esc(sceneName(m.cid))}</option>`).join("")}</select>`;
      if (kind === "lane") return `<select class="sl-input scrubline-sel" ${nm}>${S.lanes.map((l) => `<option value="${esc(l.key)}"${l.key === v ? " selected" : ""}>${esc(l.name)}</option>`).join("")}</select>`;
      if (Array.isArray(kind)) return `<select class="sl-input scrubline-sel" ${nm}>${kind.map((o) => `<option${o === v ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
      return `<input class="sl-input" ${nm} data-kind="${kind}" value="${esc(Array.isArray(v) ? v.join(", ") : v)}"${kind === "num" ? ' inputmode="decimal"' : ""}>`;
    };
    box.innerHTML = `<label class="scrubline-reqrow"><span class="t-caption c-3">Ask Claude for</span><select class="sl-input scrubline-sel" id="scrubline-req-type" aria-label="Request type"><option value="">A change (free text)</option>${Object.entries(REQ).map(([k, [l]]) => `<option value="${k}"${r && r.type === k ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`
      + (def ? def[1].map(([f, lab, kind]) => `<label class="scrubline-reqrow"><span class="t-caption c-3">${esc(lab)}</span>${ctl(f, lab, kind)}</label>`).join("") : "");
    $("scrubline-req-type").addEventListener("change", (e) => {
      const ty = e.target.value, n = ty ? { type: ty, ...(S.draftReqBase || {}) } : null;
      if (n && ty === "new-scene") { n.after ??= (sceneFor(S.cur) || {}).cid; n.length ??= 3; }
      renderReq(n); const ta = $("scrubline-compose-text"); if (n && !ta.value.trim()) { ta.value = reqName(n) + ": "; $("scrubline-compose-send").disabled = false; }
    });
    box.querySelectorAll("input, select").forEach((x) => x.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") closeCompose(); }));
  }
  /** The request the composer holds now, or null. */
  function readReq() {
    const ty = $("scrubline-req-type") && $("scrubline-req-type").value; if (!ty) return null;
    const r = { type: ty };
    $("scrubline-compose-req").querySelectorAll("[data-req]").forEach((x) => {
      const v = x.value.trim(); if (!v) return;
      r[x.dataset.req] = x.dataset.kind === "num" ? (Number.isFinite(+v) ? +v : undefined) : x.dataset.kind === "list" ? v.split(/\s*,\s*/).filter(Boolean) : v;
    });
    return r;
  }
  /** Ask Claude about a layer (from its inspector, or a "can't edit this" place) or a scene: the composer, with a request chosen. */
  function askClaude(ly, sceneCid) {
    if (ly) {
      const el = ly.el, ek = el && editKind(el), m = S.mounts.find((x) => x.cid === ly.scene), g = el && el.isConnected ? geom(el) : null;
      const r = !el || !ek || !isRetimable(ly) ? { type: "make-editable", layer: ly.key, reason: el ? (/canvas/i.test(el.tagName) || el.querySelector("canvas") ? "3d" : "script") : "script" } : { type: "edit-scene", scene: ly.scene, layer: ly.key };
      if (m && (S.cur < m.start || S.cur > m.start + m.dur)) seek(m.start + 0.01);
      openCompose(g ? g.cx + g.x : null, g ? g.cy + g.y : null, el ? el.id : null, "", r);
    } else if (sceneCid) openCompose(null, null, null, "", { type: "new-scene", after: sceneCid, length: 3 });
  }
  /** Requests still waiting for (or with) Claude in this format: [comment, its layer key or null]. */
  const pendingReqs = () => fmtComments().filter((c) => c.request && REQ[c.request.type] && c.status !== "resolved").map((c) => {
    const l = c.request.layer, key = typeof l === "string" && l.includes(":") ? l : (l || c.target) && c.scene ? c.scene + ":" + (l || c.target) : null;
    return [c, key];
  });
  try { S.grp = JSON.parse(sessionStorage.getItem("scrubline.grp") || "null") || {}; } catch { S.grp = {}; }
  const stable = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
  const normOv = (o) => ({ text: {}, styles: {}, tokens: {}, timing: {}, duration: {}, audio: {}, ...(o && typeof o === "object" ? o : {}) });

  function fit() {
    if (FRAME_MODE) { S.k = 1; frame.style.width = S.fmt.width + "px"; frame.style.height = S.fmt.height + "px"; stage.style.transform = "none"; return; }
    const r = view.getBoundingClientRect(), padX = S.full ? 0 : 48, padY = S.full ? 0 : 28;
    if (S.cmp && !S.full) {                                                  // two frames side by side, full frame each, captions above, a bar below
      const narrow = r.width < 640;                                          // a narrow view stacks them (before above after)
      const w = narrow ? r.width - 32 : (r.width - 48 - 16) / 2, h = narrow ? (r.height - 28 - 2 * 28 - 12 - 44) / 2 : r.height - 28 - 28 - 8 - 12 - 44;
      S.k = Math.max(0.05, Math.min(w / S.fmt.width, h / S.fmt.height));
    } else
    S.k = Math.max(0.05, Math.min((r.width - padX) / S.fmt.width, (r.height - padY) / S.fmt.height));
    frame.style.width = S.fmt.width * S.k + "px"; frame.style.height = S.fmt.height * S.k + "px"; stage.style.transform = `scale(${S.k})`;
    if (S.cmp && S.cmp.bx) { S.cmp.bx.style.width = S.fmt.width * S.k + "px"; S.cmp.bx.style.height = S.fmt.height * S.k + "px"; placeBefore(); requestAnimationFrame(placeBefore); }
    renderPins(); drawSel();
  }

  // ------------------------------------------------------------ layers from each scene's GSAP timeline, with human names
  function kindOf(el) {
    if (!el) return "shape";
    if (el.tagName === "CANVAS" || el.querySelector?.("canvas")) return "3d";
    if (el.tagName === "VIDEO" || el.querySelector?.("video")) return "media";
    if (el.tagName === "IMG" || el.querySelector?.(":scope > img")) return "media";
    if (/glow|pulse|flash|pt-/.test(el.className + " " + el.id)) return "fx";
    return el.textContent.trim() ? "text" : "shape";
  }
  const NOT_NOUN = /^(w|scene|night|accent|head|sub|is-|has-|js-|u-)/;
  /** "“SHARE.”" for a short text, "Card · Boards" for a card with a heading, "Glow" for a glow; data-scrubline-label wins. */
  function humanName(el) {
    if (!el) return "Layer";
    const lab = el.dataset && el.dataset.scrublineLabel; if (lab) return lab;
    if (el.tagName === "CANVAS") return "3D view";
    const txt = textOf(el);
    const hasKids = [...el.children].some((c) => !/^(BR|SPAN|B|I|EM|STRONG)$/.test(c.tagName));
    if (txt && !hasKids && txt.length <= 40) return "“" + txt + "”";
    const cls = [...el.classList].find((c) => !NOT_NOUN.test(c));
    const tag = { IMG: "Image", VIDEO: "Video", H1: "Heading", H2: "Heading", H3: "Heading", P: "Text", svg: "Graphic", SVG: "Graphic" }[el.tagName];
    const noun = cls ? title(cls) : tag || title(String(el.id).replace(/^[a-z]+-/, "")) || "Layer";
    const h = el.querySelector("h1,h2,h3,h4,h5,h6");
    const first = ((h ? textOf(h) : txt) || "").split(/\s+/)[0].replace(/[.,:;!?“”"]+$/g, "");
    return first && first.length <= 20 ? `${noun} · ${first}` : noun;
  }
  function buildLayers(m) {
    const tl = window.__timelines[m.cid]; const map = new Map();
    const add = (key, id, kind, a, d, el, tw, name) => {
      let L = map.get(key); if (!L) map.set(key, (L = { key, id, kind, segs: [], el, scene: m.cid, tws: [], name: name || humanName(el) }));
      if (tw && L.tws.includes(tw)) return;
      if (tw) { L.tws.push(tw); if (!S.orig.has(tw)) { S.orig.set(tw, tw.startTime()); S.origDur.set(tw, tw.timeScale()); } }
      L.segs.push([m.start + a, Math.max(d, 0.03)]);
    };
    for (const tw of tl && tl.getChildren ? tl.getChildren(true, true, false) : []) {
      if (window.ScrublineRuntime.ours(tw)) continue;                       // a trim's own fade-out, not the scene's
      const a = tw.startTime(), d = tw.duration() / (tw.timeScale() || 1); let targets = [];
      try { targets = tw.targets(); } catch {}
      for (const t of targets) {
        if (t instanceof Element) {
          const host = t.id ? t : t.closest("[id]");
          const id = host && m.el.contains(host) ? host.id : "(unnamed)";
          if (/-pt-/.test(id)) add(m.cid + ":particles", "particles", "fx", a, d, null, null, "Particles");
          else add(m.cid + ":" + id, id, kindOf(host), a, d, host, tw);
        } else if (t && typeof t === "object") {
          const keys = Object.keys(tw.vars || {}).filter((k) => !/^(duration|ease|immediateRender|onUpdate|yoyo|repeat|delay)$/.test(k));
          if (keys.length === 1 && keys[0] === "_clock") continue;
          const o = objHit(m.cid, t);
          if (o) { add(m.cid + ":@" + o.id, "@" + o.id, "3d", a, d, null, tw, o.label); map.get(m.cid + ":@" + o.id).obj = o.ref; continue; }
          add(m.cid + ":script", "script", "fx", a, d, null, null, "Scripted values (3D, counters)");
          const L = map.get(m.cid + ":script"), vk = (L.vk ||= new Map()), set = vk.get(t) || new Set(); vk.set(t, set);
          keys.filter((k) => !/^(startAt|parent|lazy|overwrite|data|runBackwards|stagger|id|paused|callbackScope|inherit|keyframes|repeatDelay|on[A-Z]\w*)$/.test(k)).forEach((k) => set.add(k));
        }
      }
    }
    objLayers(m, map, add);
    // clips with no animation of their own (a video shot, a still, a caption that just appears) are layers too, for their window
    (m.timed || []).forEach((c, i) => {
      const key = m.cid + ":" + (c.el.id || "clip-" + i); if (map.has(key)) return;
      add(key, c.el.id || "(unnamed)", kindOf(c.el), c.at, Math.max(0.03, Math.min(isFinite(c.dur) ? c.dur : Infinity, m.dur - c.at)), c.el, null);
    });
    const layers = [...map.values()].sort((x, y) => (x.tws[0] ? S.orig.get(x.tws[0]) : x.segs[0][0] - m.start) - (y.tws[0] ? S.orig.get(y.tws[0]) : y.segs[0][0] - m.start));
    for (const L of layers) { L.a = Math.min(...L.segs.map((s) => s[0])); L.b = Math.max(...L.segs.map((s) => s[0] + s[1])); }
    return { m, layers };
  }
  // ---- three.js objects a scene lists in window.__scrublineObjects[cid] (docs/studio-editor/04-3d-models.md): each is a layer
  // "scene:@id" with Position / Rotation / Scale (and a camera's field of view) in Effect Controls; static offsets in transform.
  const OBJ_SUB = { position: "pos3", rotation: "rot3", scale: "scale3" };
  /** The registered object a tween target belongs to (the object, or its position / rotation / scale), with the property it animates. */
  function objHit(cid, t) {
    const R = window.ScrublineRuntime.objReg(cid); if (!R || !R.objects) return null;
    for (const [id, o] of Object.entries(R.objects)) { const g = o && o.target; if (!g || typeof g !== "object") continue;
      const sub = t === g ? "" : Object.keys(OBJ_SUB).find((k) => g[k] === t); if (sub == null) continue;
      return { id, label: o.label || id, kind: o.kind || "mesh", sub, ref: window.ScrublineRuntime.objRef(cid, id) }; }
    return null;
  }
  /** Listed objects with no tween are layers too (their whole scene); the scripted row says how many values aren't listed. */
  function objLayers(m, map, add) {
    const R = window.ScrublineRuntime.objReg(m.cid);
    for (const [id, o] of Object.entries((R && R.objects) || {})) { if (!o || !o.target) continue; const k = m.cid + ":@" + id;
      if (!map.has(k)) { add(k, "@" + id, "3d", 0, m.dur > 0 ? m.dur : 1, null, null, o.label || id); map.get(k).obj = window.ScrublineRuntime.objRef(m.cid, id); }
      const L = map.get(k); L.okind = o.kind || "mesh"; L.ro = typeof R.render !== "function"; }
    const sc = map.get(m.cid + ":script");
    if (sc && R) { const n = [...(sc.vk || new Map()).values()].reduce((a, x) => a + x.size, 0); sc.name = `Scripted: ${plural(n, "value")} not registered`; }
  }
  /** A static offset's summary: moved, turned (degrees), scaled. */
  const o3Summary = (t) => [["x", "y", "z"].some((k) => +t[k]) ? `moved ${["x", "y", "z"].map((k) => fmtN(+t[k] || 0, 2)).join(", ")}` : "", ["rx", "ry", "rz"].some((k) => +t[k]) ? `turned ${["rx", "ry", "rz"].map((k) => fmtN((+t[k] || 0) * 180 / Math.PI, 1)).join("°, ")}°` : "", ["sx", "sy", "sz"].some((k) => t[k] != null && +t[k] !== 1) ? `scaled ${["sx", "sy", "sz"].map((k) => Math.round((t[k] != null ? +t[k] : 1) * 100)).join("%, ")}%` : ""].filter(Boolean).join(", ") || "unchanged";
  const allLayers = () => S.layers.flatMap((g) => g.layers);
  const layerById = (id) => allLayers().find((l) => l.id === id);
  const nameOf = (id) => { const l = layerById(id); if (l) return l.name; const el = id && stage.querySelector("#" + CSS.escape(id)); return el ? humanName(el) : id; };

  // ------------------------------------------------------------ overrides (text / per-element colour / brand tokens / timing / length / audio)
  // Studio styles: element id -> { color, fontFamily, fontSize, fontWeight, fontStyle, letterSpacing, lineHeight, textAlign, textTransform }
  // (all strings, CSS values), inline and !important. Layout edits (move, resize, rotate, hide) are per format: see the canvas section.
  const STYLE_CSS = { color: "color", fontFamily: "font-family", fontSize: "font-size", fontWeight: "font-weight", fontStyle: "font-style", letterSpacing: "letter-spacing", lineHeight: "line-height", textAlign: "text-align", textTransform: "text-transform", mixBlendMode: "mix-blend-mode" };
  const BLENDS = [["normal", "Normal"], ["multiply", "Multiply"], ["screen", "Screen"], ["overlay", "Overlay"], ["darken", "Darken"], ["lighten", "Lighten"], ["color-dodge", "Colour dodge"], ["soft-light", "Soft light"], ["difference", "Difference"]];
  const styleOrig = new WeakMap(), textCur = new WeakMap(), textOrig = new WeakMap();
  function unstyle(el) {
    const o = styleOrig.get(el); if (!o) return;
    for (const [p, [v, pr]] of Object.entries(o)) if (v) el.style.setProperty(p, v, pr); else el.style.removeProperty(p);
    styleOrig.delete(el); delete el.dataset.scrublineStyled;
  }
  function styleEl(el, st) {
    let o = styleOrig.get(el); if (!o) styleOrig.set(el, (o = {}));
    const set = (p, v) => { if (!(p in o)) o[p] = [el.style.getPropertyValue(p), el.style.getPropertyPriority(p)]; el.style.setProperty(p, v, "important"); };
    for (const [k, p] of Object.entries(STYLE_CSS)) if (typeof st[k] === "string" && st[k]) set(p, st[k]);
    el.dataset.scrublineStyled = "1";
  }
  /** An element's own text: its leading text and <br>s (a line break is a <br>), or else its first run of text. */
  function textRun(el) {
    const run = [];
    for (const n of el.childNodes) { if (n.nodeType === 3 || n.nodeName === "BR") run.push(n); else if (n.nodeType !== 8) break; }
    if (run.some((n) => n.nodeType === 3 && n.data.trim())) return run;
    const t = firstText(el); return t ? [t] : [];
  }
  const runText = (nodes) => nodes.map((n) => (n.nodeName === "BR" ? "\n" : n.data.replace(/\s+/g, " "))).join("").split("\n").map((l) => l.trim()).join("\n");
  const ownText = (el) => { const r = textCur.get(el) || textRun(el); return r.length ? runText(r) : null; };
  function swapRun(el, nodes) {
    const cur = textCur.get(el) || textRun(el), at = cur[0] || el.firstChild;
    for (const n of nodes) el.insertBefore(n, at || null);
    for (const n of cur) n.remove();
  }
  function setText(el, txt) {
    if (!textCur.has(el)) { const r = textRun(el); textOrig.set(el, r.map((n) => n.cloneNode())); el.dataset.scrublineOrig = runText(r); }
    const nodes = []; String(txt).split("\n").forEach((line, i) => { if (i) nodes.push(document.createElement("br")); nodes.push(document.createTextNode(line)); });
    swapRun(el, nodes); textCur.set(el, nodes);
  }
  function unsetText(el) {
    if (textCur.has(el)) { swapRun(el, textOrig.get(el) || []); textCur.delete(el); textOrig.delete(el); }
    delete el.dataset.scrublineOrig;
  }
  function applyOverrides() {
    const o = S.overrides;
    stage.querySelectorAll("[data-scrubline-orig]").forEach((el) => { if (!(el.id in (o.text || {}))) unsetText(el); });
    for (const [id, txt] of Object.entries(o.text || {})) {
      const el = stage.querySelector("#" + CSS.escape(id)); if (!el) continue;
      if (ownText(el) !== txt) setText(el, txt);
    }
    for (const el of S.boxed || []) window.ScrublineRuntime.box(el, null);   // text boxes sit on top of style edits: off first, back on after
    stage.querySelectorAll("[data-scrubline-styled]").forEach(unstyle);
    for (const [id, st] of Object.entries(o.styles || {})) {
      const el = stage.querySelector("#" + CSS.escape(id)); if (!el || !st || typeof st !== "object") continue;
      styleEl(el, st);
    }
    const RT = window.ScrublineRuntime, T = fov("transform"), B = fov("box");
    S.boxed = [];
    for (const [k, b] of Object.entries(B)) { const el = elOfKey(k); if (el) { RT.box(el, b); S.boxed.push(el); } }
    stage.querySelectorAll("[data-scrubline-wrap]").forEach((w) => { const el = w.firstElementChild; if (el && !(kOf(el) in T)) RT.transform(el, null); });
    for (const [k, t] of Object.entries(T)) { const el = elOfKey(k); if (el) RT.transform(el, t); }
    const H = fov("hidden").map(elOfKey).filter(Boolean);
    RT.hide(document, H.map((el) => el.id), "studio"); S.hiddenEls = H;
    for (const p of [...stage.style]) if (p.startsWith("--")) stage.style.removeProperty(p);
    for (const [k, v] of Object.entries(o.tokens || {})) stage.style.setProperty(k, v);
    applyBeats(); applyGain(); syncInserts();
    const oo = JSON.stringify(Object.entries(fov("transform")).filter(([k]) => idOfKey(k)[0] === "@"));
    if (oo !== S.objOffs && S.layers && S.layers.length) { S.objOffs = oo; applyKeyframes(); }
  }
  function textOf(el) { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), out = []; for (let n; (n = w.nextNode());) if (n.data.trim()) out.push(n.data.trim()); return out.join(" ").replace(/\s+/g, " "); }
  const beatLen = () => (S.beats.length > 1 ? (S.beats[S.beats.length - 1] - S.beats[0]) / (S.beats.length - 1) : 0.5);
  const isRetimable = (ly) => !!(ly && ly.el && ly.tws && ly.tws.length);
  const musicOv = () => (S.lanes[0] && S.lanes[0].root ? (S.overrides.audio || {})[S.lanes[0].key] || {} : {});
  function applyBeats() {      // the beat map is in the file's seconds: each music clip carries its own stretch of it to where it plays
    const l0 = S.lanes[0] && S.lanes[0].root ? S.lanes[0] : null, cs = l0 && Array.isArray(musicOv().clips) ? laneClips(l0) : null, off = +musicOv().offset || 0;
    S.beats = (cs ? cs.flatMap((c) => (S.beats0 || []).filter((b) => b >= c.from - 1e-6 && b <= c.from + c.dur + 1e-6).map((b) => c.at + b - c.from)).sort((a, b) => a - b) : (S.beats0 || []).map((b) => b + off))
      .filter((b) => b >= 0 && b <= (S.fmt ? S.fmt.duration : 1e9));
  }
  const span0 = (ly) => ({ a0: Math.min(...ly.tws.map((tw) => S.orig.get(tw))), b0: Math.max(...ly.tws.map((tw) => S.orig.get(tw) + tw.duration() / (S.origDur.get(tw) || 1))) });
  /** Timing (shift) and length (stretch / trim) for every retimed layer: its tweens keep their order and scale to the new length. */
  function applyTiming() {
    if (!S.layers.length) return;
    const tm = S.overrides.timing || {}, du = S.overrides.duration || {};
    for (const g of S.layers) for (const ly of g.layers) {
      if (!ly.tws || !ly.tws.length) continue;
      const { a0, b0 } = span0(ly), len0 = b0 - a0, want = +du[ly.key] || 0, k = want > 0 && len0 > 0 ? want / len0 : 1, sh = +tm[ly.key] || 0;
      for (const tw of ly.tws) { tw.timeScale((S.origDur.get(tw) || 1) / k); tw.startTime(a0 + sh + (S.orig.get(tw) - a0) * k); }
    }
    for (const m of S.allMounts || S.mounts) {                       // a scene's exit, kept at its new end (holdExit)
      const ex = sceneExit(m); if (!ex) continue;
      const e = fov("scenes")[m.cid] || {}, shift = e.holdExit && e.duration != null && !m.removed ? m.dur - ex.e : 0;
      for (const it of ex.items) it.c.startTime((S.orig.has(it.c) ? it.c.startTime() : it.s) + shift);
    }
    const TR = fov("trim"), RT = window.ScrublineRuntime, now = new Set();       // on-screen time: entrance to `in`, exit to `out`
    for (const [k, t] of Object.entries(TR)) {
      const m = S.mounts.find((x) => x.cid === sceneOfKey(k)), el = elOfKey(k), tl = m && window.__timelines[m.cid];
      if (el && tl) { RT.trim(tl, el, t, S.fmt.width, S.fmt.height, window.gsap); now.add(el); }
    }
    for (const el of S.trimmed || []) if (!now.has(el)) { const m = S.mounts.find((x) => x.el.contains(el)), tl = m && window.__timelines[m.cid]; if (tl) RT.trim(tl, el, null, S.fmt.width, S.fmt.height); }
    S.trimmed = [...now];
    S.layers = S.mounts.map(buildLayers);
    applyKeyframes();                                                // last: its drivers go first and last among each scene's tweens
  }
  function origSpan(ly) {     // the layer's span in the film before any studio retiming
    const off = S.mounts.find((m) => m.cid === ly.scene)?.start || 0, { a0, b0 } = span0(ly);
    return { a: off + a0, b: off + b0 };
  }
  function firstText(el) { for (const n of el.childNodes) if (n.nodeType === 3 && n.data.trim()) return n; return null; }
  let saveT = null;
  function saveOverrides({ record: rec = true, group = null } = {}) {
    if (rec) record(group); else hist.top = JSON.stringify(S.overrides);
    clearTimeout(saveT); S.saveState = "saving"; renderSave();
    saveT = setTimeout(async () => {
      try { await api("overrides", { method: "PUT", body: JSON.stringify(S.overrides) }); S.saveState = "saved"; S.saveErr = null; }
      catch (e) { S.saveState = "error"; S.saveErr = e.message; }
      renderSave(); renderTimeline();
    }, 250);
    applyOverrides();
  }

  // ------------------------------------------------------------ audio: the music is the clock; every sound is a list of clips (overrides.audio[lane].clips,
  // else the file's own timing); the studio plays each lane through Web Audio: element → clip gain (level, fades) → lane gain (M / S) → lane meter →
  // studio volume (master) → meter → speakers. Elements stay at volume 1, so a +3 dB boost or a fade is heard as the render plays it.
  let ac = null, master = null, meters = null;
  const dbLin = (db) => Math.pow(10, (+db || 0) / 20);
  function ensureAudioGraph() {
    if (ac || !window.AudioContext) return;
    try {
      ac = new AudioContext(); master = ac.createGain(); master.connect(ac.destination);
      const sp = ac.createChannelSplitter(2); master.connect(sp); meters = [0, 1].map((i) => { const an = ac.createAnalyser(); an.fftSize = 1024; sp.connect(an, i); return an; });
    } catch { ac = null; master = null; return; }
    applyGain();
  }
  /** A lane's chain, made once per element (a MediaElementSource can't be made twice; a swapped scene brings new elements). */
  function laneNode(l) {
    if (!ac || !l.el) return null;
    if (l.el.__slNode) return l.el.__slNode;
    try {
      const src = ac.createMediaElementSource(l.el), clip = ac.createGain(), lane = ac.createGain(), an = ac.createAnalyser(); an.fftSize = 512;
      src.connect(clip).connect(lane).connect(an).connect(master); l.el.volume = 1;
      return (l.el.__slNode = { clip, lane, an });
    } catch { return null; }
  }
  const audioOv = (l) => (S.overrides.audio || {})[l.key] || {};
  const laneBase = (l) => (l.root ? 0 : l.media.m.start);                  // clip times are film seconds for the music, scene seconds for a scene's sound
  const laneLim = (l) => (l.root ? S.fmt.duration : l.media.m.dur);         // where the lane ends: the film's end (the music is cut there) or the scene's
  /** A lane's clips in its own time: overrides.audio[lane].clips when a clip was moved or trimmed, else one clip with the file's own timing (and the old offset and fades). */
  function laneClips(l) {
    const ov = audioOv(l), s0 = l.src0 || { at: 0, from: 0, dur: Infinity, fadeIn: 0, fadeOut: 0 };
    if (Array.isArray(ov.clips) && ov.clips.length) return ov.clips.map((c) => ({ at: Math.max(0, +c.at || 0), from: Math.max(0, +c.from || 0), dur: Math.max(0.05, +c.dur || 0), fadeIn: Math.max(0, +c.fadeIn || 0), fadeOut: Math.max(0, +c.fadeOut || 0) }));
    const at = s0.at + (+ov.offset || 0), dur = Number.isFinite(s0.dur) ? s0.dur : l.seconds ? Math.max(0.05, l.seconds - s0.from) : Math.max(0.05, laneLim(l) - at);
    return [{ at, from: s0.from, dur, fadeIn: ov.fadeIn != null ? +ov.fadeIn : s0.fadeIn, fadeOut: ov.fadeOut != null ? +ov.fadeOut : s0.fadeOut }];
  }
  /** The clips in film time, cut at the file's end and the lane's end: { a, b } plus the clip's own fields and its index i. */
  function filmClips(l) {
    const b0 = laneBase(l), lim = laneLim(l), src = l.seconds || Infinity;
    return laneClips(l).map((c, i) => ({ ...c, i, a: b0 + c.at, b: b0 + Math.min(c.at + Math.min(c.dur, src - c.from), lim) })).filter((c) => c.b > c.a + 1e-4);
  }
  /** Write a lane's clips (rounded to the ms): from now on they replace its offset and fades. save: false while dragging (no undo step, no write). */
  function setClips(l, cs, { save = true } = {}) {
    const a = (S.overrides.audio ||= {}), v = { ...(a[l.key] || {}) }, r = (n) => +(+n).toFixed(3);
    delete v.offset; delete v.fadeIn; delete v.fadeOut;
    v.clips = cs.map((c) => ({ at: r(c.at), from: r(c.from), dur: r(c.dur), fadeIn: r(c.fadeIn || 0), fadeOut: r(c.fadeOut || 0) }));
    a[l.key] = v;
    if (save) saveOverrides(); else { applyBeats(); applyGain(); }
    renderTimeline();
  }
  const clipAt = (cs, t) => { let r = null; for (const c of cs) if (t >= c.a - 1e-6 && t < c.b) r = c; return r; };
  const fadeAt = (c, t) => { let f = 1; if (c.fadeIn && t < c.a + c.fadeIn) f = clamp((t - c.a) / c.fadeIn, 0, 1); if (c.fadeOut && t > c.b - c.fadeOut) f = Math.min(f, clamp((c.b - t) / c.fadeOut, 0, 1)); return f; };
  /** The film's level of a lane at t (0 outside its clips): the tag's data-volume × gainDb × the clip's fades, as tools/overrides.py bakes it. */
  const laneLevel = (l, t, cs = filmClips(l)) => { const ov = audioOv(l), c = clipAt(cs, t); return ov.muted || !c ? 0 : ((l.src0 && l.src0.vol) ?? 1) * dbLin(ov.gainDb) * fadeAt(c, t); };
  /** Play, pause and place every lane's element for the playhead: inside a clip it plays the clip's stretch of the file. The music is the clock, so
   *  while playing it's only placed when it starts or enters another clip; a scene's sound is corrected when it drifts. */
  function syncAudio() {
    for (const l of S.lanes) {
      const el = l.el; if (!el || (l.root && !audio.src)) continue;
      const c = clipAt(filmClips(l), S.cur);
      if (!c || (!l.root && (l.media.m.el.hidden || (S.hiddenEls || []).concat(S.peekEls || []).some((h) => h.contains(el))))) { if (!el.paused) el.pause(); l.clip = null; continue; }
      const want = c.from + (S.cur - c.a);
      if (S.playing && S.rate > 0) {                                        // backwards (J) the sound waits; the speed menu keeps the pitch
        if (el.playbackRate !== S.rate) { el.playbackRate = S.rate; el.preservesPitch = true; }
        if (l.root ? l.clip !== c.i || (el.paused && !el.ended) : Math.abs(el.currentTime - want) > 0.25) { try { el.currentTime = want; } catch {} }
        if (el.paused && !(el.ended && l.clip === c.i)) el.play().catch(() => {});
      } else { if (!el.paused) el.pause(); if (Math.abs(el.currentTime - want) > 0.02) try { el.currentTime = want; } catch {} }
      l.clip = c.i;
    }
  }
  // ---- the eye on a layer: hide it in this studio only, to see what's behind it (like M and S on a sound: never saved, never rendered)
  function applyPeek() {
    let st = document.getElementById("scrubline-peek");
    if (!st) { st = document.createElement("style"); st.id = "scrubline-peek"; document.head.appendChild(st); }
    const elOf = (k) => { const i = k.indexOf(":"), m = S.mounts.find((x) => x.cid === k.slice(0, i)); return m && m.el ? m.el.querySelector("#" + CSS.escape(k.slice(i + 1))) : null; };
    const keys = [...(S.peek || [])], so = FRAME_MODE ? [] : S.solo || [], se = so.map(elOf).filter(Boolean), scs = new Set(so.map((k) => k.slice(0, k.indexOf(":"))));
    if (se.length) for (const l of allLayers()) if (l.el && scs.has(l.scene) && !so.includes(l.key) && !se.some((e) => e.contains(l.el) || l.el.contains(e))) keys.push(l.key);   // solo: the rest of its scene hides
    const els = FRAME_MODE ? [] : keys.map(elOf).filter(Boolean);
    // never in a recorded draft (the studio is .is-recording then): the eye is for looking, not for the film
    st.textContent = els.length ? els.map((el) => ".sl-studio:not(.is-recording) #" + CSS.escape(el.id)).join(",") + "{visibility:hidden!important}" : "";
    S.peekEls = els;
  }
  const isLocked = (k) => (S.locks || []).includes(k);
  /** Solo (S) and lock: studio only, kept for the tab (sessionStorage), per format. */
  function toggleSwitch(kind, key) {
    const l = new Set(S[kind] || []); if (l.has(key)) l.delete(key); else l.add(key);
    S[kind] = [...l]; ss.set(`scrubline.${kind}.${S.fmt.id}`, JSON.stringify(S[kind]));
    if (kind === "locks" && l.has(key) && (S.sel === key || (S.multi || []).includes(key))) { if (S.sel === key) S.sel = null; S.multi = (S.multi || []).filter((k) => k !== key); renderInspector(); }
    if (kind === "solo") { applyPeek(); const t = S.cur; S.cur = -1; seek(t); }
    renderTimeline(); drawSel();
  }
  function togglePeek(key) {
    const l = new Set(S.peek || []); if (l.has(key)) l.delete(key); else l.add(key);
    S.peek = [...l]; try { sessionStorage.setItem("scrubline.peek." + S.fmt.id, JSON.stringify(S.peek)); } catch {}
    applyPeek(); renderTimeline(); if (typeof drawSel === "function") drawSel();
    const t = S.cur; S.cur = -1; seek(t);
  }
  const laneMuted = (key) => { const solo = Object.entries(S.mute || {}).filter(([, v]) => v === "s").map(([k]) => k); return solo.length ? !solo.includes(key) : (S.mute || {})[key] === "m"; };
  /** Set a gain: at once when paused; while playing, a ramp to where it will be in 0.1 s (the next frame sets it again), so fades are smooth. */
  function setParam(p, v, v2) {
    try { p.cancelScheduledValues(0); if (S.playing && v2 != null) { const n = ac.currentTime; p.setValueAtTime(v, n); p.linearRampToValueAtTime(v2, n + 0.1); } else p.value = v; } catch { p.value = v; }
  }
  function applyGain() {
    if (!S.fmt) return;
    const studio = S.muted ? 0 : S.vol, t = S.cur;
    if (master) setParam(master.gain, studio);
    for (const l of S.lanes) {
      if (!l.el) continue;
      const cs = filmClips(l), g = laneLevel(l, t, cs), on = laneMuted(l.key) ? 0 : 1, n = laneNode(l);
      if (n) { l.el.volume = 1; setParam(n.clip.gain, g, laneLevel(l, t + 0.1, cs)); setParam(n.lane.gain, on); }
      else l.el.volume = clamp(g * on * studio, 0, 1);                         // no Web Audio: the element's volume, clamped to 0–1
    }
  }
  /** Peak meters: the master's two channels in the transport (a red light latches at 0 dBFS until clicked), a thin one per lane while playing. */
  const meterBuf = new Float32Array(1024);
  const peakOf = (an) => { const n = Math.min(an.fftSize, meterBuf.length), b = meterBuf.subarray(0, n); an.getFloatTimeDomainData(b); let mx = 0; for (let i = 0; i < n; i++) { const v = Math.abs(b[i]); if (v > mx) mx = v; } return mx; };
  const meterPct = (p) => (p > 0 ? clamp((20 * Math.log10(p) + 48) / 48, 0, 1) * 100 : 0).toFixed(1) + "%";
  function drawMeters() {
    const box = $("scrubline-meter"); if (!box || FRAME_MODE) return;
    const on = S.playing && !!meters, ps = on ? meters.map(peakOf) : [0, 0];
    box.querySelectorAll("i").forEach((e, i) => { e.style.width = meterPct(ps[i] || 0); });
    if (ps.some((p) => p >= 0.999)) box.classList.add("is-clip");
    document.querySelectorAll("[data-lmeter]").forEach((e) => { const l = S.lanes.find((y) => y.key === e.dataset.lmeter), n = on && l && l.el && l.el.__slNode; e.style.width = n ? meterPct(peakOf(n.an)) : "0%"; });
  }
  /** Waveform peaks: decode the file once and reduce it to bars (cached for this tab). */
  async function loadPeaks(l) {
    const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!AC) { l.err = "No waveform in this browser"; renderTimeline(); return; }
    l.loading = true; renderTimeline();
    try {
      const key = "scrubline.peaks." + l.path, cached = ss.get(key);
      if (cached) { const c = JSON.parse(cached); l.peaks = c.p; l.seconds = c.s; l.bytes = c.b; }
      else {
        const r = await fetch(res(l.path)); if (!r.ok) throw new Error(String(r.status));
        const buf = await r.arrayBuffer(); l.bytes = buf.byteLength;
        const dec = await new AC(1, 2, 44100).decodeAudioData(buf);
        const ch = dec.getChannelData(0), N = 600, step = Math.max(1, Math.floor(ch.length / N)), out = [];
        for (let i = 0; i < N; i++) { let mx = 0; for (let j = i * step, e = Math.min(ch.length, j + step); j < e; j++) { const v = Math.abs(ch[j]); if (v > mx) mx = v; } out.push(mx); }
        const top = Math.max(...out) || 1; l.peaks = out.map((v) => Math.round((v / top) * 100)); l.seconds = dec.duration;
        ss.set(key, JSON.stringify({ p: l.peaks, s: l.seconds, b: l.bytes }));
      }
      l.err = null;
    } catch { l.err = "Couldn’t load " + l.file; }
    l.loading = false; renderTimeline(); if (S.selLane === l.key) renderInspector();
  }

  // ------------------------------------------------------------ playback
  function beatAt(t) { let lo = 0, hi = S.beats.length - 1, a = 0; while (lo <= hi) { const md = (lo + hi) >> 1; if (S.beats[md] <= t + 1e-4) { a = md; lo = md + 1; } else hi = md - 1; } return a; }
  /** The scene playing at t: scenes may overlap (captions over the whole film, a title over its first seconds), so the
   *  most specific one wins (the latest to start, then the shortest); past the end, the last. */
  const sceneOn = (m, t) => t >= m.start && (t < m.start + m.dur || (t >= S.fmt.duration - 1e-6 && t <= m.start + m.dur + 1e-6));
  function sceneAt(t) {
    const sc = S.mounts.filter((m) => !m.root), on = sc.filter((m) => sceneOn(m, t));
    if (on.length) return on.reduce((a, b) => (b.start > a.start + 1e-6 || (Math.abs(b.start - a.start) <= 1e-6 && b.dur < a.dur) ? b : a));
    const last = sc.length ? sc.reduce((a, b) => (b.start >= a.start ? b : a)) : null;   // after the last scene starts, it stays current
    return (last && t >= last.start ? last : null) || S.mounts.find((m) => m.root);
  }
  function seek(t) {
    S.cur = clamp(t, 0, S.fmt.duration);
    const now = sceneAt(S.cur);
    for (const m of S.allMounts || S.mounts) if (m.removed) m.el.hidden = true;
    for (const m of S.mounts) {
      const on = m === now || !!m.root || sceneOn(m, S.cur); m.el.hidden = !on;      // every scene on screen at t (overlays too)
      if (on) { const tl = window.__timelines[m.cid]; if (tl) tl.seek(Math.min(S.cur - m.start, m.dur - 1e-3), false); }
      if (on) for (const c of m.timed || []) {
        const local = S.cur - m.start, off = c.el.hasAttribute("data-hidden") || local < c.at - 1e-6 || local >= c.at + c.dur - 1e-6;
        if (off !== c.el.hasAttribute("data-scrubline-off")) c.el.toggleAttribute("data-scrubline-off", off);
      }
    }
    const fwd = S.playing && S.rate > 0;                                     // backwards (J) the picture scrubs and the sound waits
    for (const xm of S.videos) {
      const local = S.cur - xm.m.start - xm.at;
      if (local < 0 || local > xm.dur || xm.m.el.hidden || (S.hiddenEls || []).concat(S.peekEls || []).some((h) => h.contains(xm.v))) { if (!xm.v.paused) xm.v.pause(); continue; }
      const want = xm.from + local;
      if (fwd) { if (xm.v.playbackRate !== S.rate) xm.v.playbackRate = S.rate; if (xm.v.paused) xm.v.play().catch(() => {}); if (Math.abs(xm.v.currentTime - want) > 0.25) xm.v.currentTime = want; }
      else { if (!xm.v.paused) xm.v.pause(); if (Math.abs(xm.v.currentTime - want) > 0.02) xm.v.currentTime = want; }
    }
    syncAudio(); applyGain();
    if (S.cmp && S.cmp.win) try { S.cmp.win.scrubline.seek(S.cur); } catch {}
    if (S.cmp) { const tc = $("scrubline-cmp-tc"); if (tc) tc.textContent = fmtTC(S.cur); }
    if (FRAME_MODE) return;
    ecTick();
    ss.set("scrubline.t", S.cur.toFixed(3));
    $("scrubline-tc").textContent = fmtTC(S.cur);
    $("scrubline-beat").textContent = (S.beats.length ? "Beat " + beatAt(S.cur) + " · " : "") + (now ? sceneName(now.cid) : "");
    if (S.playing && (S.cur > S.v1 + 1e-6 || S.cur < S.v0 - 1e-6) && S.v1 - S.v0 < S.fmt.duration - 1e-6) {   // the view follows the playhead: a page at a time
      const sp = S.v1 - S.v0, a = clamp(S.rate < 0 ? S.cur - sp : S.cur, 0, S.fmt.duration - sp); S.v0 = a; S.v1 = a + sp; renderTimeline();
    }
    $("scrubline-head").style.left = x(S.cur) + "px";
    if (!S.focus || S.focus !== (now && now.cid)) { if (!S.pinnedFocus) { S.focus = now && now.cid; renderTimeline(); renderLeft(); } }
    document.querySelectorAll(".sl-scene[data-cid]").forEach((e) => e.classList.toggle("is-current", e.dataset.cid === (now && now.cid)));
    renderPins(); drawSel(); if (S.full) renderFull(true);
  }
  function loop() {
    if (!S.playing) return;
    const l0 = S.lanes.find((l) => l.root), c = l0 && l0.clip != null ? laneClips(l0)[l0.clip] : null;   // the music's clip: its element's time is the film's
    const fromAudio = S.rate > 0 && !!c && !audio.paused && audio.readyState >= 2 && !audio.ended;
    const t = fromAudio ? laneBase(l0) + c.at + audio.currentTime - c.from : (performance.now() - S.clock0) / 1000 * S.rate;
    if (fromAudio) S.clock0 = performance.now() - t * 1000 / S.rate;
    const L = loopOn();                                                      // a loop range wraps, either way
    if (L && !S.drafting && (S.rate > 0 ? t >= L.b : t <= L.a)) { jumpTo(S.rate > 0 ? L.a : L.b); return requestAnimationFrame(loop); }
    if (t >= S.fmt.duration) { seek(S.fmt.duration); pause(); if (S.drafting) draftEnded(); return; }
    if (t <= 0 && S.rate < 0) { seek(0); pause(); return; }
    seek(t); drawMeters(); requestAnimationFrame(loop);
  }
  /** Carry on playing from t (a loop wrapping): the clock and the music jump there. */
  function jumpTo(t) {
    S.clock0 = performance.now() - t * 1000 / S.rate; for (const l of S.lanes) l.clip = null;   // syncAudio puts every sound at t
    seek(t);
  }
  function play() {
    ensureAudioGraph(); if (ac && ac.state === "suspended") ac.resume().catch(() => {});
    const L = S.drafting ? null : loopOn();
    if (S.rate > 0 && (L ? S.cur < L.a - 1e-3 || S.cur >= L.b - 0.02 : S.cur >= S.fmt.duration - 0.02)) seek(L ? L.a : 0);
    if (S.rate < 0 && (L ? S.cur > L.b + 1e-3 || S.cur <= L.a + 0.02 : S.cur <= 0.02)) seek(L ? L.b : S.fmt.duration);
    S.playing = true; playBtn(true); S.clock0 = performance.now() - S.cur * 1000 / S.rate;
    audio.playbackRate = Math.abs(S.rate); audio.preservesPitch = true;     // the speed menu and J/L keep the pitch
    for (const l of S.lanes) l.clip = null;                                   // every lane starts at the playhead
    seek(S.cur); requestAnimationFrame(loop);
  }
  function pause() { S.playing = false; S.rate = S.speed; audio.pause(); playBtn(false); seek(S.cur); renderTransport(); drawMeters(); }
  /** Play at this rate (negative: backwards) from where the playhead is. */
  function setRate(r) {
    S.rate = r; audio.playbackRate = Math.abs(r); audio.preservesPitch = true;
    if (!S.playing) return renderTransport();
    S.clock0 = performance.now() - S.cur * 1000 / r; for (const l of S.lanes) l.clip = null; seek(S.cur); renderTransport();
  }
  /** J / L: play backwards / forwards at the chosen speed; pressed again the same way: 2×, then 4× (K stops). */
  function shuttle(d) {
    const r = S.playing && Math.sign(S.rate) === d ? d * Math.min(Math.abs(S.rate) * 2, 4 * S.speed) : d * S.speed;
    if (S.playing) setRate(r); else { S.rate = r; play(); renderTransport(); }
  }
  const stepFrame = (d) => seek((Math.round(S.cur * FPS + 1e-6) + d) / FPS);   // one frame of this format, on the frame grid
  const loopOn = () => (S.loop && S.loop.on && S.loop.b > S.loop.a + 1e-3 ? S.loop : null);
  /** The loop range (I / O, the ruler's top strip, ⟲): { a, b } or null to clear (⌥X). Studio only, never saved. */
  function setLoop(v) { S.loop = v && v.b > v.a + 1e-3 ? { a: clamp(v.a, 0, S.fmt.duration), b: clamp(v.b, 0, S.fmt.duration), on: v.on !== false } : null; renderTimeline(); renderTransport(); }
  const loopIn = (t) => setLoop({ a: t, b: S.loop && S.loop.b > t + 1e-3 ? S.loop.b : S.fmt.duration }), loopOut = (t) => setLoop({ a: S.loop && S.loop.a < t - 1e-3 ? S.loop.a : 0, b: t });
  /** ⟲: loop the range set, or with none the scene under the playhead. */
  function toggleLoop() { if (S.loop) { S.loop.on = !S.loop.on; renderTimeline(); return renderTransport(); } const m = sceneAt(S.cur); setLoop(m && !m.root ? { a: m.start, b: m.start + m.dur } : { a: 0, b: S.fmt.duration }); }
  function renderTransport() {
    if (FRAME_MODE || !S.fmt) return;
    const L = S.loop, lb = $("scrubline-loop"), tcb = $("scrubline-tcmode"), rt = $("scrubline-rate");
    if (tcb) tcb.title = `Timecode in ${S.tc === "beats" && !S.beats.length ? "frames" : S.tc}, ${Math.round(FPS * 100) / 100} fps · click for ${S.tc === "frames" ? "seconds" : S.tc === "seconds" && S.beats.length ? "beats" : "frames"}`;
    $("scrubline-tc").textContent = fmtTC(S.cur); $("scrubline-dur").textContent = "/ " + fmtTC(S.fmt.duration);
    if (lb) { lb.setAttribute("aria-pressed", !!loopOn()); lb.title = L ? `Loop ${fmtTC(L.a)}–${fmtTC(L.b)} ${L.on ? "on" : "off"} (I / O to change, ⌥X to clear)` : "Loop the scene (or set a range: I / O, or drag on the ruler's top edge)"; $("scrubline-loop-range").textContent = L ? fmtTC(L.a) + "–" + fmtTC(L.b) : ""; $("scrubline-loop-x").hidden = !L; lb.parentElement.classList.toggle("has-range", !!L); }
    if (rt) { rt.value = String(S.speed); const sh = S.playing && S.rate !== S.speed; rt.title = sh ? `Playing at ${S.rate < 0 ? "−" : ""}${Math.abs(S.rate)}× (J / K / L)` : "Playback speed (studio only; the pitch stays)"; rt.classList.toggle("is-shuttle", sh); }
  }
  function stepBeat(dir) { if (!S.beats.length) return seek(S.cur + dir * 0.5); const i = beatAt(S.cur), on = Math.abs(S.beats[i] - S.cur) < 0.02; seek(S.beats[clamp(dir > 0 ? (S.cur < S.beats[0] - 1e-3 ? 0 : i + 1) : on ? i - 1 : i, 0, S.beats.length - 1)]); }

  // ------------------------------------------------------------ timeline
  const trackW = () => tracks.clientWidth || 1;
  const x = (t) => ((t - S.v0) / (S.v1 - S.v0)) * trackW();
  const tAt = (px) => S.v0 + (px / trackW()) * (S.v1 - S.v0);
  const pos = (a, b) => `left:${x(a).toFixed(1)}px;width:${Math.max(4, x(b) - x(a)).toFixed(1)}px`;
  const zoomLabel = () => { const z = S.fmt.duration / (S.v1 - S.v0); return z < 1.02 ? "Fit" : Math.round(z * 100) + "%"; };
  const MIN_SPAN = 0.25;                                                     // the closest zoom: a few frames across the track
  function setZoom(v0, v1) { S.v0 = clamp(v0, 0, S.fmt.duration); S.v1 = clamp(v1, S.v0 + Math.min(MIN_SPAN, S.fmt.duration), S.fmt.duration); saveView(); renderTimeline(); }
  /** Zoom by f about time c, which stays under the same pixel (the playhead for = and −, the pointer for ⌘/Ctrl+wheel and pinch). */
  function zoomAt(f, c = clamp(S.cur, S.v0, S.v1)) { const span = clamp((S.v1 - S.v0) / f, Math.min(MIN_SPAN, S.fmt.duration), S.fmt.duration); let a = c - (c - S.v0) * span / (S.v1 - S.v0); a = clamp(a, 0, S.fmt.duration - span); setZoom(a, a + span); }
  const zoomBy = (f) => zoomAt(f);
  /** Pan the view to start at v0, keeping its span (Shift+wheel, a horizontal swipe, middle-drag, Space+drag). */
  function panTo(v0) { const sp = S.v1 - S.v0, a = clamp(v0, 0, Math.max(0, S.fmt.duration - sp)); if (Math.abs(a - S.v0) > 1e-9) setZoom(a, a + sp); }
  function fitAll() { S.v0 = 0; S.v1 = S.fmt.duration; S.pinnedFocus = false; saveView(); renderTimeline(); }
  const viewKey = () => "view." + S.project.name + "." + S.fmt.id;
  let viewT = 0;
  const saveView = () => { clearTimeout(viewT); viewT = setTimeout(() => store.set(viewKey(), S.v1 - S.v0 >= S.fmt.duration - 1e-6 ? null : { v0: +S.v0.toFixed(3), v1: +S.v1.toFixed(3) }), 300); };
  /** The zoom slider (log scale, 0 = the whole film, 1000 = the closest zoom), both ways. */
  const zoomPos = () => { const lo = Math.min(MIN_SPAN, S.fmt.duration) / S.fmt.duration; return lo >= 1 ? 0 : Math.round(Math.log((S.v1 - S.v0) / S.fmt.duration) / Math.log(lo) * 1000); };
  const spanAt = (v) => S.fmt.duration * Math.pow(Math.min(MIN_SPAN, S.fmt.duration) / S.fmt.duration, v / 1000);
  /** The ruler's ticks and labels, down to single frames, in the timecode mode chosen (beats: on the beat map's beats and bars). */
  function rulerTicks() {
    const span = S.v1 - S.v0, pps = trackW() / span; let rh = "";
    if (S.tc === "beats" && S.beats.length > 1) {
      const bl = beatLen() * pps, k = [1, 2, 4, 8, 16, 32, 64].find((n) => n * bl >= 64) || 64;
      S.beats.forEach((b, i) => { if (b < S.v0 - 1e-6 || b > S.v1 + 1e-6) return;
        if (i % k === 0) rh += `<span style="left:${x(b)}px">${k >= 4 ? "Bar " + (Math.floor(i / 4) + 1) : Math.floor(i / 4) + 1 + "." + (i % 4 + 1)}</span>`; else if (bl >= 7) rh += `<i class="scrubline-tick" style="left:${x(b)}px"></i>`; });
      return rh;
    }
    const C = [1, 2, 5, 10].map((n) => n / FPS).concat([0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800]).sort((a, b) => a - b), mult = (a, b) => Math.abs(a / b - Math.round(a / b)) < 1e-6;
    const step = C.find((c) => c * pps >= 7) || C.at(-1), maj = C.find((c) => c * pps >= 64 && mult(c, step)) || step * Math.ceil(64 / (step * pps));
    const lbl = (t) => S.tc === "seconds" ? +t.toFixed(2) + "s" : maj >= 1 - 1e-6 ? fmtTC(t, "frames").slice(0, -3) : fmtTC(t, "frames");
    for (let i = Math.ceil(S.v0 / step - 1e-6); i * step <= S.v1 + 1e-6; i++) { const t = i * step; rh += mult(t, maj) ? `<span style="left:${x(t)}px">${lbl(t)}</span>` : `<i class="scrubline-tick" style="left:${x(t)}px"></i>`; }
    return rh;
  }
  // ---- markers on the ruler (M; docs/studio-editor/02 §5.1): comments.json entries with kind "marker", never review comments
  const fmtMarkers = () => S.markers.filter((m) => m.format === S.fmt.id);
  async function addMarker() {
    if (!S.canComment) return toast({ icon: "i-lock", title: "You can watch, but not add markers yet", text: S.cantWhy || "Sign in to add markers." });
    const t = Math.round(S.cur * FPS) / FPS;
    if (fmtMarkers().some((m) => Math.abs(m.t - t) < 0.5 / FPS)) return;
    try { await api("comments", { method: "POST", body: JSON.stringify({ kind: "marker", t, format: S.fmt.id }) }); S.comments = await api("comments"); renderTimeline(); }
    catch (e) { toast({ icon: "i-alert", title: "Marker not saved", text: e.message }); }
  }
  async function setMarker(id, patch) {                                     // patch: { t, label, color }, or null to remove it
    const mk = S.markers.find((m) => m.id === id); if (!mk) return;
    if (patch) Object.assign(mk, patch); else S.markers = S.markers.filter((m) => m !== mk);
    renderTimeline();
    try { await api("comments/" + id, patch ? { method: "PATCH", body: JSON.stringify(patch) } : { method: "DELETE" }); } catch (e) { toast({ icon: "i-alert", title: "Marker not saved", text: e.message }); }
    S.comments = await api("comments").catch(() => S.comments.concat(S.markers, S.sbComments || [])); renderTimeline();
  }
  /** Double-click a marker: name it, colour it, or remove it. */
  function editMarker(id) {
    const mk = S.markers.find((m) => m.id === id), b = tracks.querySelector(`[data-mid="${CSS.escape(id)}"]`); if (!mk || !b) return;
    if (!S.canComment) return;
    let box = $("scrubline-mkedit"); if (box) box.remove();
    box = document.createElement("div"); box.id = "scrubline-mkedit"; box.className = "scrubline-mkedit"; box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Marker");
    box.innerHTML = `<label class="vh" for="scrubline-mkname">Marker name</label><input id="scrubline-mkname" class="sl-input" maxlength="80" placeholder="Name this marker" value="${esc(mk.label || "")}">
      <div class="scrubline-mkcols" role="radiogroup" aria-label="Colour">${MARKER_COLORS.map((c) => `<button type="button" role="radio" class="scrubline-mkcol mk-${c}" data-mkcol="${c}" aria-checked="${(mk.color || "yellow") === c}" aria-label="${c}"></button>`).join("")}</div>
      <div class="scrubline-row"><span class="t-caption c-3">${esc(fmtTC(mk.t))}</span><button type="button" class="sl-btn sl-btn--sm sl-btn--quiet scrubline-ml" data-mkdel>Remove</button><button type="button" class="sl-btn sl-btn--sm sl-btn--primary" data-mkok>Done</button></div>`;
    root.appendChild(box);
    const r = b.getBoundingClientRect(), rr = root.getBoundingClientRect();
    box.style.left = clamp(r.left - rr.left - 20, 8, rr.width - box.offsetWidth - 8) + "px"; box.style.top = Math.max(8, r.top - rr.top - box.offsetHeight - 6) + "px";
    const inp = box.querySelector("input"), close = () => { box.remove(); document.removeEventListener("pointerdown", away, true); };
    const done = () => { const label = inp.value.trim(); close(); if (label !== (mk.label || "")) setMarker(id, { label }); };
    const away = (e) => { if (!box.contains(e.target)) done(); };
    setTimeout(() => document.addEventListener("pointerdown", away, true), 0);
    box.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") done(); if (e.key === "Escape") close(); });
    box.addEventListener("click", (e) => {
      const c = e.target.closest("[data-mkcol]"); if (c) { box.querySelectorAll("[data-mkcol]").forEach((y) => y.setAttribute("aria-checked", y === c)); return setMarker(id, { color: c.dataset.mkcol }); }
      if (e.target.closest("[data-mkdel]")) { close(); return setMarker(id, null); }
      if (e.target.closest("[data-mkok]")) done();
    });
    inp.focus(); inp.select();
  }
  // ---- ↑ / ↓: the previous / next edit point (the selected layer's keyframes, else scene cuts, clip ends, markers, the loop)
  function editPoints() {
    const ly = S.sel && allLayers().find((l) => l.key === S.sel);
    if (ly && ly.el) { const m = S.mounts.find((y) => y.cid === ly.scene), ks = Object.values(kfTracks(ly)).flatMap((tr) => tr.keys.map((k) => (m ? m.start : 0) + k.t)); if (ks.length) return ks; }
    const pts = [0, S.fmt.duration];
    for (const m of S.mounts) if (!m.root) pts.push(m.start, m.start + m.dur);
    for (const l of allLayers()) if (l.scene === S.focus) pts.push(l.a, l.b);
    for (const mk of fmtMarkers()) pts.push(mk.t);
    if (S.loop) pts.push(S.loop.a, S.loop.b);
    return pts;
  }
  function stepEdit(d) {
    const fr = 0.5 / FPS, pts = [...new Set(editPoints().map((t) => +t.toFixed(4)))].sort((a, b) => a - b);
    const t = d > 0 ? pts.find((p) => p > S.cur + fr) : [...pts].reverse().find((p) => p < S.cur - fr); if (t != null) seek(t);
  }
  const isClaude = (a) => /claude/i.test(a || "");
  const statusOf = (c) => {
    if (c.status === "resolved") return "resolved";
    if (c.status === "fixed") return "fixed";
    if (c.claim) return "working";
    const last = (c.replies || []).at(-1); if (last && isClaude(last.author)) return "asked";
    if (!S.lastReview || new Date(c.created) > new Date(S.lastReview)) return "wait";
    return "open";
  };
  const ST = { open: ["sl-status--open", "i-pin", "Open"], wait: ["sl-status--open", "i-clock", "Waiting for Claude"], working: ["sl-status--claude", "i-claude", "Claude is on it"],
    fixed: ["sl-status--claude", "i-claude", "Fixed · check it"], asked: ["sl-status--claude", "i-claude", "Claude asked"], resolved: ["sl-status--resolved", "i-check", "Resolved"] };
  const isOpen = (c) => c.status !== "fixed" && c.status !== "resolved";
  // a resolved comment's marker stays off the timeline unless the list shows resolved ones (Resolved or All) or it's selected
  const markShown = (c) => c.status !== "resolved" || S.selComment === c.id || S.filter === "resolved" || S.filter === "all";
  function nOf(c) {        // the display number: comments.json's n; one without (an older file) comes after the rest by age, as merge-core's numbered() does on the next write
    if (Number.isInteger(c.n)) return c.n;
    const max = S.comments.reduce((a, y) => Math.max(a, Number.isInteger(y.n) ? y.n : 0), 0);
    return max + S.comments.filter((y) => !Number.isInteger(y.n)).sort((a, b) => String(a.created).localeCompare(String(b.created))).indexOf(c) + 1;
  }
  const nextNum = () => S.comments.reduce((a, y) => Math.max(a, Number.isInteger(y.n) ? y.n : 0), 0) + S.comments.filter((y) => !Number.isInteger(y.n)).length + 1;
  const fmtComments = () => S.comments.filter((c) => c.format === S.fmt.id);
  const audioTarget = (c) => c && typeof c.target === "string" && c.target.startsWith("audio:") ? c.target.slice(6) : null;
  function renderTimeline() {
    if (!S.fmt || FRAME_MODE) return;
    const labels = $("scrubline-tl-labels"), rows = $("scrubline-rows"), ruler = $("scrubline-ruler");
    const zs = $("scrubline-zslider"); if (zs) { zs.value = zoomPos(); zs.setAttribute("aria-valuetext", zoomLabel()); zs.title = "Zoom · " + zoomLabel(); }
    tracks.style.setProperty("--beat", S.beats.length > 1 ? (beatLen() / (S.v1 - S.v0) * 100) + "%" : "100%");
    // ruler: ticks, the loop strip (top 6 px) and range, markers, comment pins
    let rh = rulerTicks() + `<i class="scrubline-loopstrip" title="Drag here to set the loop range (I / O)"></i>`;
    if (S.loop) rh += `<i class="scrubline-loopband${loopOn() ? " is-on" : ""}" style="${pos(S.loop.a, S.loop.b)}"></i>`;
    for (const mk of fmtMarkers().filter((m) => m.t >= S.v0 - 1e-6 && m.t <= S.v1 + 1e-6))
      rh += `<button type="button" class="scrubline-marker mk-${esc(MARKER_COLORS.includes(mk.color) ? mk.color : "yellow")}" data-mid="${esc(mk.id)}" style="left:${x(mk.t)}px" title="${esc(mk.label || "Marker")} · ${esc(fmtTC(mk.t))} · drag to move, double-click to name" aria-label="Marker${mk.label ? " " + esc(mk.label) : ""} at ${esc(fmtTC(mk.t))}">${mk.label ? `<span>${esc(mk.label)}</span>` : ""}</button>`;
    for (const c of fmtComments().filter((c) => c.t >= S.v0 && c.t <= S.v1 && !audioTarget(c) && markShown(c)))
      rh += `<button type="button" class="sl-tlmark${c.status === "resolved" ? " sl-tlmark--resolved" : ""}${S.selComment === c.id ? " is-sel" : ""}" data-cid="${esc(c.id)}" style="left:${x(c.t)}px" title="#${nOf(c)} · ${esc(c.text)}" aria-label="Comment ${nOf(c)} at ${fmtT(c.t)}">${nOf(c)}</button>`;
    ruler.innerHTML = rh;
    let lh = `<div class="sl-tl__lbl is-head">Scenes and layers</div><div class="sl-tl__lbl is-scene">${icon("i-layers")}Scenes</div>`, th = `<div class="sl-tlrow is-scene">`;
    const SE = fov("scenes");
    for (const m of S.mounts.filter((m) => !m.root || S.mounts.length === 1)) {   // the root's own layers have no scene bar
      const e = SE[m.cid] || {}, d = e.duration != null ? m.dur - m.dur0 : 0;
      th += `<span class="sl-scene${m === sceneAt(S.cur) ? " is-current" : ""}${S.selScene === m.cid ? " is-sel" : ""}${d ? " is-edited" : ""}" data-cid="${esc(m.cid)}" style="${pos(m.start, m.start + m.dur)}" title="Double-click to zoom to ${esc(sceneName(m.cid))}">${esc(sceneName(m.cid))}${d ? `<i class="scrubline-sdelta">${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} s</i>` : ""}`
        + (S.canEdit ? `${S.mounts.filter((x) => !x.root).length > 1 ? `<button type="button" class="scrubline-sdel" data-sdel="${esc(m.cid)}" title="Delete ${esc(sceneName(m.cid))}" aria-label="Delete ${esc(sceneName(m.cid))}">×</button>` : ""}<span class="scrubline-sh" data-sh="${esc(m.cid)}" title="Drag to lengthen or shorten (snaps to ¼ beat; Alt: free)"></span>` : "") + `</span>`;
    }
    for (const m of S.allMounts || []) if (m.removed) {                     // a deleted scene leaves a chip where it was, with Restore
      const next = S.allMounts.slice(S.allMounts.indexOf(m) + 1).find((x) => !x.removed), at = next ? next.start : S.fmt.duration;
      th += `<span class="scrubline-ghostscene" style="left:${clamp(x(at), 0, trackW() - 10)}px" title="${esc(sceneName(m.cid))} was here (${m.dur0.toFixed(1)} s)">${esc(sceneName(m.cid))} · deleted${S.canEdit ? ` <button type="button" data-srestore="${esc(m.cid)}">Restore</button>` : ""}</span>`;
    }
    th += "</div>";
    const RQ = pendingReqs(), rqTip = (c) => `#${nOf(c)} · ${reqName(c.request)} · ${ST[statusOf(c)][2]}`, NS = RQ.filter(([c]) => c.request.type === "new-scene");
    if (NS.length) {                                                         // requested scenes: dashed ghosts where they will land, on a row of their own
      lh += `<div class="sl-tl__lbl is-scene scrubline-reqlbl">${icon("i-claude")}Requested</div>`; th += `<div class="sl-tlrow is-scene scrubline-reqtrack">`;
      for (const [c] of NS) {
        const af = S.mounts.find((m) => m.cid === c.request.after && !m.root), a0 = af ? af.start + af.dur : S.fmt.duration, len = +c.request.length > 0 ? +c.request.length : 3;
        th += `<button type="button" class="scrubline-reqghost is-${statusOf(c)}" data-cid="${esc(c.id)}" style="left:${clamp(x(a0), 0, Math.max(0, trackW() - 60))}px;width:${Math.max(60, x(a0 + len) - x(a0))}px" title="${esc(rqTip(c) + " · " + c.text)}">${esc(rqTip(c))}</button>`;
      }
      th += "</div>";
    }
    // audio lanes, under the scenes so they stay in view
    for (const l of S.lanes) {
      const ov = (S.overrides.audio || {})[l.key] || {}, sel = S.selLane === l.key, muted = laneMuted(l.key) || !!ov.muted, mute = (S.mute || {})[l.key];
      const cs = filmClips(l), secs = (l.seconds || l.dur).toFixed(1), fo = cs.length ? cs[cs.length - 1].fadeOut : 0;
      lh += `<div role="button" tabindex="0" class="sl-tl__lbl is-audio${sel ? " is-sel" : ""}" data-lane="${esc(l.key)}" aria-label="${esc(l.name)}, ${secs} seconds${ov.gainDb ? ", volume " + (+ov.gainDb).toFixed(1) + " dB" : ""}${fo ? ", fade out " + fo.toFixed(1) + " s" : ""}"><span class="sl-i sm ${l.icon}" aria-hidden="true" style="color:var(--sl-layer-audio)"></span><span class="scrubline-alabel"><span>${esc(l.name)}</span><code>${esc(l.file)}</code></span>
        <span class="scrubline-ms"><button type="button" class="sl-ms" data-ms="m" data-lane="${esc(l.key)}" aria-pressed="${mute === "m"}" aria-label="Mute ${esc(l.name)} in the studio">M</button><button type="button" class="sl-ms" data-ms="s" data-lane="${esc(l.key)}" aria-pressed="${mute === "s"}" aria-label="Solo ${esc(l.name)} in the studio">S</button></span><span class="scrubline-lmeter" aria-hidden="true"><i data-lmeter="${esc(l.key)}"></i></span></div>`;
      // one block per clip: its stretch of the waveform, its ends (trim head / tail), the fade handles on its top corners; drag the middle to move it
      let wave = "", fades = "";
      if (l.peaks) for (const c of cs) {
        const w = Math.max(4, x(c.b) - x(c.a)), nb = clamp(Math.round(w / 6), 2, 400), src = l.peaks, per = src.length / ((l.seconds || l.dur) || 1), p0 = c.from * per, used = Math.max(1, (c.b - c.a) * per), bars = [];
        for (let i = 0; i < nb; i++) { const s0 = Math.floor(p0 + i * used / nb), s1 = Math.max(s0 + 1, Math.floor(p0 + (i + 1) * used / nb)); let mx = 0; for (let j = s0; j < s1; j++) mx = Math.max(mx, src[j] || 0); bars.push(mx); }
        const ed = S.canEdit ? `<b class="scrubline-ah scrubline-ah--l" data-ah="l" title="Trim the start (the sound starts later in the file)"></b><b class="scrubline-ah scrubline-ah--r" data-ah="r" title="Trim the end"></b>` : "";
        wave += `<span class="sl-wave${muted ? " is-muted" : ""}${sel ? " is-sel" : ""}${S.canEdit ? " is-edit" : ""}" data-lane="${esc(l.key)}" data-clip="${c.i}" style="${pos(c.a, c.b)}" title="${S.canEdit ? "Drag to move · drag an end to trim · drag a top corner to fade" : esc(l.name)}">${bars.map((v) => `<i style="height:${Math.max(4, v)}%"></i>`).join("")}${ed}</span>`;
        fades += (c.fadeIn ? `<span class="sl-fade sl-fade--in" style="${pos(c.a, c.a + c.fadeIn)}"></span>` : "") + (c.fadeOut ? `<span class="sl-fade sl-fade--out" style="${pos(c.b - c.fadeOut, c.b)}"></span>` : "");
        if (S.canEdit && sel) fades += `<span class="scrubline-afh" data-lane="${esc(l.key)}" data-clip="${c.i}" data-afh="in" style="left:${(x(c.a + c.fadeIn) - 4).toFixed(1)}px" title="Fade in ${c.fadeIn.toFixed(2)} s: drag"></span><span class="scrubline-afh" data-lane="${esc(l.key)}" data-clip="${c.i}" data-afh="out" style="left:${(x(c.b - c.fadeOut) - 4).toFixed(1)}px" title="Fade out ${c.fadeOut.toFixed(2)} s: drag"></span>`;
      }
      else wave = `<span class="scrubline-lanemsg">${l.err ? esc(l.err) + ` · <button class="sl-link" type="button" data-retry-lane="${esc(l.key)}">Retry</button>` : `Loading audio${l.bytes ? " · " + kb(l.bytes) : ""}`}</span>`;
      const gain = sel && l.peaks ? `<span class="sl-gain${S.canEdit ? " is-edit" : ""}" data-lane="${esc(l.key)}" style="top:${(50 - clamp(+ov.gainDb || 0, -24, 6) * 1.6).toFixed(0)}%" title="Volume ${(+ov.gainDb || 0).toFixed(1)} dB${S.canEdit ? ": drag up or down" : ""}"></span>` : "";
      const am = fmtComments().filter((c) => audioTarget(c) === l.key && c.t >= S.v0 && c.t <= S.v1 && markShown(c)).map((c) => `<button type="button" class="sl-tlmark${c.status === "resolved" ? " sl-tlmark--resolved" : ""}" data-cid="${esc(c.id)}" style="left:${x(c.t)}px;top:14px" aria-label="Comment ${nOf(c)} on ${esc(l.name)}">${nOf(c)}</button>`).join("");
      th += `<div class="sl-tlrow sl-tlrow--audio${sel ? " is-sel" : ""}" data-lane="${esc(l.key)}">${wave}${fades}${gain}${am}</div>`;
    }
    for (const L of S.layers.filter((g) => g.m.cid === S.focus || (g.m.root && g.m.cid !== S.focus && g.layers.length))) {
      lh += `<div class="sl-tl__lbl is-scene is-scenel">${icon("i-layers")}${esc(sceneName(L.m.cid))} · ${plural(L.layers.length, "layer")}${S.pinnedFocus ? " · zoomed" : ""}</div>`; th += `<div class="sl-tlrow scrubline-sp"></div>`;
      for (const ly of L.layers) {
        const hid = isHidden(ly.key), ck = clipOf(ly.key);
        const edited = (!!ly.obj && (ly.key in fov("keyframes") || ly.key in fov("transform"))) || (!!ly.el && Object.values(ck.edited).some(Boolean));
        const sel = S.sel === ly.key, k = KIND[ly.kind] || KIND.shape;
        const peeked = (S.peek || []).includes(ly.key);
        const solo = S.solo.includes(ly.key), lock = isLocked(ly.key), nm = esc(ly.name), ek = esc(ly.key);   // the switches: eye (saved), solo, lock, hidden in the studio
        const sw = ly.el ? `<span class="scrubline-lsw"><button type="button" class="scrubline-sw scrubline-eye" data-eye="${ek}" aria-pressed="${!hid}"${S.canEdit ? "" : " disabled"} aria-label="${hid ? "Put " + nm + " back in" : "Remove " + nm + " from"} the film" title="${hid ? "Removed from the film in this format (saved): click to put it back" : "In the film: click to remove it in this format (saved; Restore brings it back)"}">${icon(hid ? "i-eye-off" : "i-eye")}</button>`
          + `<button type="button" class="scrubline-sw scrubline-solo" data-solo="${ek}" aria-pressed="${solo}" aria-label="Solo ${nm} in the studio" title="Solo (S): show only this in its scene, in this studio (not saved)">S</button>`
          + `<button type="button" class="scrubline-sw scrubline-lock" data-lock="${ek}" aria-pressed="${lock}" aria-label="Lock ${nm}" title="${lock ? "Locked: can't be selected or dragged (this studio only). Click to unlock" : "Lock: can't be selected or dragged (this studio only)"}">${icon("i-lock")}</button>`
          + (peeked ? `<button type="button" class="scrubline-sw scrubline-peek" data-peek="${ek}" aria-label="Show ${nm} in the studio" title="Hidden in this studio only (H; not saved, still in the film): click to show">${icon("i-eye-off")}</button>` : "") + `</span>` : "";
        lh += `<div class="scrubline-lrow${peeked ? " is-peeked" : ""}${lock ? " is-locked" : ""}${solo ? " is-solo" : ""}">${sw}<button type="button" data-key="${ek}" class="sl-tl__lbl is-sub${sel ? " is-sel" : ""}" title="${nm} · ${esc(ly.id)}"><span class="sl-i sm ${k[0]}" aria-hidden="true" style="color:${k[1]}"></span><span class="scrubline-lname">${esc(ly.name)}</span>${edited ? `<span class="sl-dot sl-dot--hollow" style="color:var(--sl-status-unsaved)" title="Edited: ${esc(editedTxt(ck))} · right-click to reset"></span>` : ""}</button></div>`;
        const grab = isRetimable(ly) && S.canEdit, moved = isRetimable(ly) && S.touched.has(ly.key) && (ly.key in (S.overrides.timing || {}) || ly.key in (S.overrides.duration || {}));
        const onEnd = grab ? onScreenEnd(ly) : ly.b;                           // an item with no exit stays on screen after its animation: the bar runs on, lighter
        let bar = `<span class="sl-tbar sl-tbar--${ly.kind}${sel ? " is-sel" : ""}${moved ? " is-moved" : ""}${grab ? " is-grab" : ""}${hid ? " is-hidden" : ""}${(S.multi || []).includes(ly.key) ? " is-multi" : ""}${peeked ? " is-peeked" : ""}" data-key="${esc(ly.key)}" style="${pos(ly.a, onEnd)}"${grab ? ` tabindex="0" role="slider" aria-label="${esc(ly.name)}, ${esc(ly.id)}" aria-valuemin="0" aria-valuemax="${S.fmt.duration}" aria-valuenow="${ly.a.toFixed(2)}" aria-valuetext="starts ${ly.a.toFixed(2)} seconds, length ${(ly.b - ly.a).toFixed(2)} seconds" title="Drag to move · double-click: go to its in point · right-click: reset"` : isRetimable(ly) ? "" : ` title="Driven by script: ask Claude to change it"`}>`
          + (grab ? `<span class="sl-rbar__h sl-rbar__h--l" data-h="l" title="In: drag to trim (when it comes on screen)" aria-hidden="true"></span><span class="sl-rbar__h sl-rbar__h--r" data-h="r" title="Out: drag to trim (when it leaves) · Alt-drag: speed" aria-hidden="true"></span>` : "") + `</span>`;
        if (moved) { const o = origSpan(ly); bar = `<span class="sl-tbar is-ghost" style="${pos(o.a, o.b)}"></span>` + bar; }
        if (grab && !hid) {                                                    // the entrance and the exit a trim moves, shaded on the bar
          const ph = phasesOf(ly), w = Math.max(1e-6, onEnd - ly.a), at = (t) => clamp((L.m.start + t - ly.a) / w * 100, 0, 100);
          const shade = (p, cls) => p ? `<i class="scrubline-ph ${cls}" style="left:${at(p.s)}%;width:${Math.max(0.5, at(p.e) - at(p.s))}%"></i>` : "";
          const hold = onEnd > ly.b + 1e-3 ? `<i class="scrubline-hold" style="left:${at(ly.b - L.m.start)}%;right:0"></i>` : "";
          if (ph && ph.entrance) bar = bar.replace(/<\/span>$/, shade(ph.entrance, "is-in") + (ph.exit && ph.exit !== ph.entrance ? shade(ph.exit, "is-out") : "") + hold + "</span>");
        }
        if (sel && (ly.el || ly.obj) && !hid && S.showKf !== false) {                 // clip keyframes: the selected item's keys on its bar (the active property's, else all)
          const tr = kfTracks(ly), w = Math.max(1e-6, onEnd - ly.a); let mk = "";
          for (const [p, t] of Object.entries(tr)) if (!S.ecProp || !tr[S.ecProp] || S.ecProp === p) for (const k of t.keys) {
            const l = (L.m.start + k.t - ly.a) / w * 100; if (l < -0.5 || l > 100.5) continue;
            mk += `<i class="scrubline-kfm is-${kfKind(k.ease)} kf-${p}${t.edited ? "" : " is-src"}" style="left:${l}%" title="${esc(EC_P[p].label)} keyframe · ${k.t.toFixed(2)} s"></i>`;
          }
          if (mk) bar = bar.replace(/<\/span>$/, mk + "</span>");
        }
        const bd = grab && !hid ? [ck.edited.speed ? `<i title="Speed: its animation plays at ${Math.round(ck.speed * 100)} %">⏱ ${Math.round(ck.speed * 100)} %</i>` : "", ck.edited.trim ? `<i title="On screen ${ck.in.toFixed(2)}–${ck.out.toFixed(2)} s (trimmed)">✂</i>` : "", ck.edited.time ? `<i title="Moved ${ck.shift > 0 ? "+" : "−"}${Math.abs(ck.shift).toFixed(2)} s">↔ ${ck.shift > 0 ? "+" : "−"}${Math.abs(ck.shift).toFixed(2)} s</i>` : ""].join("") : "";
        if (bd) bar += `<span class="scrubline-cbadge" style="left:${Math.min(x(onEnd) + 6, Math.max(0, trackW() - 120))}px">${bd}</span>`;   // what's been changed, after the bar
        if (hid) bar += `<span class="scrubline-hchip" style="left:${Math.max(0, x(ly.a)) + 4}px">Hidden${S.canEdit ? ` <button type="button" data-restore-bar="${esc(ly.key)}">Restore</button>` : ""}</span>`;
        else if (!L.m.root && L.m.dur > 0 && ly.a >= L.m.start + L.m.dur - 1e-3 && ly.key in (S.overrides.timing || {}))   // moved past its scene's end: it never plays
          bar += `<span class="scrubline-hchip is-warn" style="left:${clamp(x(L.m.start + L.m.dur) - 180, 0, Math.max(0, trackW() - 180))}px" title="Its animation is moved +${(+S.overrides.timing[ly.key]).toFixed(2)} s, past the end of the scene">Starts after the scene ends${S.canEdit ? ` <button type="button" data-untime-bar="${esc(ly.key)}">Reset</button>` : ""}</span>`;
        const pch = !hid && ly.el ? pChipText((fov("keyframes")[ly.key] || {})._preset || {}) : [];   // presets on it, until their keys are edited
        if (pch.length) bar += `<button type="button" class="scrubline-pchip" data-pchip="${esc(ly.key)}" style="left:${Math.max(0, x(ly.a)) + 4}px" title="Animation preset: click for its options">${esc(pch.join(" · "))}</button>`;
        const rq = RQ.find(([, k]) => k === ly.key);                          // a request to Claude on this layer: a dashed outline, its status
        if (rq) bar = bar.replace('class="sl-tbar sl-tbar--', 'class="sl-tbar is-request sl-tbar--') + `<button type="button" class="scrubline-reqchip is-${statusOf(rq[0])}" data-cid="${esc(rq[0].id)}" style="left:${clamp(x(ly.b) + 6, 0, Math.max(0, trackW() - 160))}px" title="${esc(rq[0].text)}">${esc(rqTip(rq[0]))}</button>`;
        th += `<div class="sl-tlrow${sel ? " is-sel" : ""}" data-key="${esc(ly.key)}">${bar}</div>`;
      }
    }
    labels.innerHTML = lh; rows.innerHTML = th;
    $("scrubline-head").style.left = x(S.cur) + "px";
  }
  // ---- the clip (docs/studio-editor/01-edit-model.md): a layer's time and edits read in one place. Four handles, one store each:
  // start (timing), speed (duration: original length ÷ new length), in / out (trim, scene seconds on disk, film seconds here).
  function clipOf(key) {
    const ly = selItem(key); if (!ly) return null;
    const m = S.mounts.find((x) => x.cid === ly.scene), m0 = m ? m.start : 0, mEnd = m && m.dur > 0 ? m0 + m.dur : Infinity, rt = isRetimable(ly);
    const o = rt ? origSpan(ly) : { a: ly.a ?? m0, b: ly.b ?? m0 }, len0 = o.b - o.a, TM = S.overrides.timing || {}, DU = S.overrides.duration || {};
    const dt = +TM[key] || 0, du = +DU[key] || 0, tr = fov("trim")[key] || {}, K = fov("keyframes")[key] || {}, id = ly.el && ly.el.id, TX = S.overrides.text || {};
    const a = rt ? o.a + dt : ly.a ?? m0;
    return { key, scene: ly.scene, kind: ly.kind, ly, retimable: rt, m0, a0: o.a, b0: o.b, len0, start: a, shift: dt, len: du || len0, speed: du > 0 && len0 > 0 ? len0 / du : 1,
      in: tr.in != null ? Math.min(m0 + +tr.in, mEnd) : a, out: tr.out != null ? Math.min(m0 + +tr.out, mEnd) : rt && ly.el ? onScreenEnd(ly) : ly.b ?? a, fade: +tr.fade || 0, trim: tr,
      offsets: { ...(fov("transform")[key] || {}), ...(fov("box")[key] || {}) }, keyed: new Set(Object.keys(K)),
      edited: { time: key in TM, speed: key in DU, trim: key in fov("trim"), layout: key in fov("transform") || key in fov("box"), hidden: isHidden(key), keys: key in fov("keyframes"),
        style: !!id && id in (S.overrides.styles || {}), text: !!ly.el && [ly.el, ...ly.el.querySelectorAll("[id]")].some((c) => c.id && c.id in TX) } };
  }
  /** Change a clip: { start } (film s) → timing · { speed } or { len } (s) → duration · { in } / { out } (film s) / { fade } → trim. null resets a field.
   *  One gesture passes one field, so it writes one store; keyframes follow start and speed (kfFollow), not in / out. */
  function setClip(key, patch, { save = true, group = null } = {}) {
    const c = clipOf(key); if (!c) return;
    if ("in" in patch || "out" in patch || "fade" in patch) {
      const p = {}; for (const f of ["in", "out"]) if (f in patch) p[f] = patch[f] == null ? null : patch[f] - c.m0;
      if ("fade" in patch) p.fade = patch.fade; if (patch.out === null) p.fade = null;
      setTrim(key, p, { save, group });
    }
    if (!("start" in patch || "speed" in patch || "len" in patch) || !c.retimable) return;
    const ly = c.ly, o = { a: c.a0, b: c.b0 }, len0 = c.len0, m = S.mounts.find((x) => x.cid === ly.scene), m0 = c.m0;
    S.overrides.timing ||= {}; S.overrides.duration ||= {};
    const A0 = c.start, L0 = c.len;
    if ("start" in patch) {
      const minShift = -(o.a - m0);                                                            // never start before the scene does,
      const maxShift = m && !m.root && m.dur > 0 ? Math.max(minShift, m0 + m.dur - 0.1 - o.a) : Infinity;   // nor after it ends (it would never play)
      const shift = patch.start == null ? 0 : clamp(+(patch.start - o.a).toFixed(4), minShift, maxShift);
      if (Math.abs(shift) < 1e-4) delete S.overrides.timing[key]; else S.overrides.timing[key] = shift;
    }
    if ("speed" in patch || "len" in patch) {
      let len = "len" in patch ? patch.len : patch.speed > 0 ? len0 / patch.speed : null;
      if (len == null) delete S.overrides.duration[key];
      else { len = Math.max(0.1, +(+len).toFixed(4)); if (Math.abs(len - len0) < 1e-3) delete S.overrides.duration[key]; else S.overrides.duration[key] = len; }
    }
    kfFollow(ly, A0, L0, o.a + (+S.overrides.timing[key] || 0), +S.overrides.duration[key] || len0);   // its keyframes move with it
    S.touched.add(key);
    applyTiming(); repaint(ly.scene); renderTimeline();
    if (save) { saveOverrides({ group }); inspectorSoon(); }
  }
  const EDIT_WORDS = { time: "moved", speed: "speed", trim: "on-screen time", layout: "layout", hidden: "removed", keys: "keyframes", style: "style", text: "text" };
  const editedTxt = (c) => Object.keys(EDIT_WORDS).filter((f) => c.edited[f]).map((f) => EDIT_WORDS[f]).join(", ");
  /** Reset a layer's edits ("time", "layout", "keys", "style" or "all"): one undo step. Its keys go back with its time, as they followed it. */
  function resetLayer(key, what) {
    const c = clipOf(key); if (!c || !S.canEdit) return; const all = what === "all", el = c.ly.el;
    if ((all || what === "time") && (c.edited.time || c.edited.speed || c.edited.trim)) setClip(key, { start: null, speed: null, in: null, out: null }, { save: false });
    if (all || what === "layout") { dropEdit("transform", key); dropEdit("box", key); }
    if (all) dropEdit("hidden", key);
    if (all || what === "keys") { dropEdit("keyframes", key); S.ecSel = null; }
    if ((all || what === "style") && el) { if (el.id) delete (S.overrides.styles || {})[el.id]; for (const f of [el, ...el.querySelectorAll("[id]")]) if (f.id) delete (S.overrides.text || {})[f.id]; }
    applyTiming(); repaint(c.scene); saveOverrides(); renderTimeline(); renderInspector(); drawSel();
  }
  /** The layer menu (right-click a layer row or bar, or ⋯ in the inspector): reset its edits by kind; per-property ⟲ stays on the rows. */
  function layerMenu(key, x, y) {
    document.querySelectorAll(".scrubline-ec__menu").forEach((n) => n.remove());
    const c = clipOf(key); if (!c) return; const E = c.edited, can = S.canEdit;
    const it = (id, label, on) => `<button type="button" role="menuitem" data-lm="${id}"${can && on ? "" : " disabled"}>${esc(label)}</button>`;
    const mn = document.createElement("div"); mn.className = "scrubline-ec__menu scrubline-lmenu"; mn.setAttribute("role", "menu");
    mn.innerHTML = `<div class="scrubline-ec__mh">${esc(c.ly.name)}${editedTxt(c) ? ` · ${esc(editedTxt(c))}` : " · no edits"}</div>
      ${it("time", "Reset time", E.time || E.speed || E.trim)}${it("layout", "Reset layout", E.layout)}${it("keys", "Reset keyframes", E.keys)}${it("style", "Reset style and text", E.style || E.text)}
      <hr>${it("all", "Reset all edits", Object.values(E).some(Boolean))}<hr><button type="button" role="menuitem" data-lm="go">Go to its in point</button>`;
    root.appendChild(mn);
    const r = mn.getBoundingClientRect(); mn.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + "px"; mn.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + "px";
    const close = () => { mn.remove(); document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", esck, true); };
    const out = (e) => { if (!mn.contains(e.target)) close(); }, esck = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    setTimeout(() => { document.addEventListener("pointerdown", out, true); document.addEventListener("keydown", esck, true); });
    mn.querySelectorAll("[data-lm]").forEach((b) => b.addEventListener("click", () => { close(); if (b.dataset.lm === "go") { if (S.playing) pause(); seek(c.in); } else resetLayer(key, b.dataset.lm); }));
    const f = mn.querySelector("button:not([disabled])"); if (f) f.focus();
  }
  // tweens only render when the playhead crosses them; after retiming, rewind the scene and play forward to now
  function repaint(cid) { const tl = window.__timelines[cid]; if (tl) tl.seek(0, true); const t = S.cur; S.cur = -1; seek(t); }
  function selectLayer(key, { noSeek } = {}) {
    S.sel = key; S.selLane = null; S.selScene = null; const ly = allLayers().find((l) => l.key === key);
    if (ly && !noSeek) { if (S.cur < ly.a || S.cur > ly.b) seek(ly.a + Math.min(0.4, (ly.b - ly.a) / 2)); }
    renderTimeline(); renderInspector(); if (S.canEdit) showTab("insp"); drawSel(); renderLeft();
  }
  function selectLane(key) { S.selLane = key; S.sel = null; S.selScene = null; renderTimeline(); renderInspector(); if (S.canEdit) showTab("insp"); drawSel(); }
  // ------------------------------------------------------------ canvas: move, resize and rotate on the frame
  // Layout edits are kept per format (overrides.transform / .hidden[<format id>]["scene:id"]): a move in 16:9 never
  // moves anything in 9:16. They're fixed offsets for the element's whole life in the scene, applied by the shared
  // runtime (window.ScrublineRuntime) on a wrapper, so the element's own animation still plays inside them.
  const fov = (b) => { const v = (S.overrides[b] || {})[S.fmt.id]; return b === "hidden" ? (Array.isArray(v) ? v : []) : v && typeof v === "object" && !Array.isArray(v) ? v : {}; };
  function setFov(b, v) {
    const all = (S.overrides[b] && typeof S.overrides[b] === "object" ? S.overrides[b] : (S.overrides[b] = {}));
    if (b === "hidden" ? !v.length : !Object.keys(v).length) delete all[S.fmt.id]; else all[S.fmt.id] = v;
    if (!Object.keys(all).length) delete S.overrides[b];
  }
  const kOf = (el) => { const m = el && el.closest && el.closest(".scrubline-mount"); return m && el.id ? m.id.slice(2) + ":" + el.id : null; };
  const sceneOfKey = (k) => k.slice(0, k.indexOf(":")), idOfKey = (k) => k.slice(k.indexOf(":") + 1);
  const elOfKey = (k) => { const m = S.mounts.find((x) => x.cid === sceneOfKey(k)); return m && m.el ? m.el.querySelector("#" + CSS.escape(idOfKey(k))) : null; };
  const isHidden = (k) => fov("hidden").includes(k);
  const SAFE = { action: 0.05, title: 0.1 };                 // action-safe and title-safe margins, as a share of the frame
  const SNAP_PX = 6;                                         // snapping distance, in screen pixels
  /** The selection: a timeline layer, or any element with an id in a scene (a still image has no animation, so no layer). */
  function selItem(key = S.sel) {
    if (!key) return null;
    const ly = allLayers().find((l) => l.key === key); if (ly) return ly;
    const el = elOfKey(key); if (!el) return null;
    return { key, id: el.id, el, scene: sceneOfKey(key), kind: kindOf(el), name: humanName(el), tws: [], segs: [], still: true };
  }
  /** What a canvas edit can do to an element: "media" (images, video, SVG, shapes), "text", "group", or null with why not. */
  function editKind(el) {
    if (!el || !el.id || !(el instanceof HTMLElement || el instanceof SVGSVGElement)) return null;
    if (el.tagName === "CANVAS" || el.querySelector("canvas") || el.hasAttribute("data-composition-id") || el.classList.contains("scrubline-mount") || el.closest("svg") !== el && el instanceof SVGElement) return null;
    if (/^(IMG|VIDEO|PICTURE)$/.test(el.tagName) || el instanceof SVGSVGElement) return "media";
    if ([...el.children].some((c) => !/^(BR|SPAN|B|I|EM|STRONG|SUP|SUB|A|SMALL|MARK)$/.test(c.tagName))) return "group";
    return textOf(el) ? "text" : "media";
  }
  const CANT = "Can't edit this directly. Leave a comment for Claude.";
  /** The element's resting box (no animation, no edit) in video pixels, and the edit on top: centre, size, offset, scale, rotation. */
  function geom(el) {
    const w = window.ScrublineRuntime.wrapOf(el), it = el.style.getPropertyValue("transform"), ip = el.style.getPropertyPriority("transform"), wt = w ? w.style.transform : null;
    el.style.removeProperty("transform"); if (w) w.style.transform = "none";
    const r = el.getBoundingClientRect(), f = frame.getBoundingClientRect();
    if (it) el.style.setProperty("transform", it, ip); if (w) w.style.transform = wt;
    const t = fov("transform")[kOf(el)] || {};
    return { cx: (r.left + r.width / 2 - f.left) / S.k, cy: (r.top + r.height / 2 - f.top) / S.k, w: r.width / S.k, h: r.height / S.k,
      x: num(t.x), y: num(t.y), sx: num(t.scaleX ?? t.scale, 1), sy: num(t.scaleY ?? t.scale, 1), rot: num(t.rotate), rx: num(t.rotateX), ry: num(t.rotateY) };
  }
  const locked = (key) => { const t = fov("transform")[key] || {}; return (S.lock || {})[key] ?? !(t.scaleX != null && t.scaleX !== t.scaleY); };
  /** Set part of an element's layout edit ({ x, y, scaleX, scaleY, rotate }); identity values are dropped. */
  function setTransform(key, patch, { save = true, group = null } = {}) {
    const T = { ...fov("transform") }, t = { ...(T[key] || {}), ...patch };
    let sx = num(t.scaleX ?? t.scale, 1), sy = num(t.scaleY ?? t.scale, 1); delete t.scale; delete t.scaleX; delete t.scaleY;
    sx = +sx.toFixed(4); sy = +sy.toFixed(4);
    if (sx === sy) { if (sx !== 1) t.scale = sx; } else { t.scaleX = sx; t.scaleY = sy; }
    for (const k of ["x", "y", "rotate", "rotateX", "rotateY"]) { if (t[k] == null || !+(+t[k]).toFixed(2)) delete t[k]; else t[k] = +(+t[k]).toFixed(k.startsWith("rotate") ? 2 : 1); }
    if (Object.keys(t).length) T[key] = t; else delete T[key];
    setFov("transform", T);
    if (save) saveOverrides({ group }); else applyOverrides();
    drawSel(); inspectorSoon();
  }
  /** Set part of a text box ({ width, fontScale }); identity values are dropped. */
  function setBox(key, patch, { save = true } = {}) {
    const Bx = { ...fov("box") }, b = { ...(Bx[key] || {}), ...patch };
    if (b.width == null || !(+b.width > 0)) delete b.width; else b.width = +(+b.width).toFixed(1);
    if (b.fontScale == null || Math.abs(+b.fontScale - 1) < 1e-4) delete b.fontScale; else b.fontScale = +(+b.fontScale).toFixed(4);
    if (Object.keys(b).length) Bx[key] = b; else delete Bx[key];
    setFov("box", Bx);
    if (save) saveOverrides(); else applyOverrides();
    drawSel(); inspectorSoon();
  }
  /** Set part of an item's on-screen time ({ in, out, fade }, scene seconds); null clears a part. */
  function setTrim(key, patch, { save = true, group = null } = {}) {
    const TR = { ...fov("trim") }, t = { ...(TR[key] || {}), ...patch };
    for (const k of ["in", "out", "fade"]) { if (t[k] == null || !Number.isFinite(+t[k])) delete t[k]; else t[k] = +Math.max(0, +t[k]).toFixed(3); }
    if (!t.fade) delete t.fade;
    if (t.in == null && t.out == null) delete TR[key]; else TR[key] = t;
    setFov("trim", TR); applyTiming(); repaint(sceneOfKey(key));
    if (save) saveOverrides({ group }); else applyOverrides();
    renderTimeline(); inspectorSoon(); drawSel();
  }
  /** An item's entrance and exit, in scene time, as they are now (after its edits). */
  function phasesOf(ly) {
    const m = S.mounts.find((x) => x.cid === ly.scene), tl = m && window.__timelines[m.cid];
    return ly.el && tl ? window.ScrublineRuntime.phases(tl, ly.el, S.fmt.width, S.fmt.height) : null;
  }
  /** When an item leaves the screen (film time): the end of its exit, else its trim's Out, else its scene's end. */
  function onScreenEnd(ly) {
    const m = S.mounts.find((x) => x.cid === ly.scene); if (!m || !ly.el) return ly.b;
    const ph = phasesOf(ly), tr = fov("trim")[ly.key] || {};
    if (ph && ph.exit && ph.exit !== ph.entrance) return ly.b;
    return Math.max(ly.a + 0.05, m.start + (tr.out != null ? Math.min(+tr.out, m.dur) : m.dur));
  }
  /** The other items a tween in this item's entrance or exit also animates (moving one moves them too). */
  function alsoMoves(ly) {
    const ph = phasesOf(ly); if (!ph) return [];
    const tws = new Set([...(ph.entrance ? ph.entrance.items : []), ...(ph.exit ? ph.exit.items : [])].map((i) => i.c));
    return allLayers().filter((o) => o.key !== ly.key && o.scene === ly.scene && o.tws.some((tw) => tws.has(tw)));
  }
  /** Which CSS properties the scene's own animation tweens on an item (its tweens' to- and from-values). */
  function tweenedProps(it) {
    const out = new Set();
    for (const tw of (it && it.tws) || []) for (const v of [tw.vars || {}, (tw.vars || {}).startAt || {}]) for (const k of Object.keys(v)) out.add(k);
    return out;
  }
  const boxTweened = (it) => { const p = tweenedProps(it); return ["width", "maxWidth", "fontSize", "font-size", "max-width"].some((k) => p.has(k)); };
  /** The type size an element has without its text-box edit. */
  const baseFontSize = (el, key) => (parseFloat(getComputedStyle(el).fontSize) || 16) / num((fov("box")[key] || {}).fontScale, 1);
  function setHidden(keys, on) {
    const H = new Set(fov("hidden")); for (const k of keys) on ? H.add(k) : H.delete(k);
    setFov("hidden", [...H].sort()); saveOverrides(); renderTimeline(); drawSel(); renderInspector();
  }
  function hideSelection() {
    const many = multi().filter((k) => !isHidden(k) && editKind(elOfKey(k)));
    if (many.length > 1 && S.canEdit) { setHidden(many, true); return toast({ icon: "i-eye", title: `Hid ${many.length} items`, text: "Hidden for the whole scene, in this format.", action: "Undo", onAction: () => setHidden(many, false) }); }
    const it = selItem(); if (!it || !S.canEdit || !editKind(it.el) || isHidden(it.key)) return;
    const key = it.key; setHidden([key], true);
    toast({ icon: "i-eye", title: `Hid ${it.name}`, text: "Hidden for the whole scene, in this format.", action: "Undo", onAction: () => setHidden([key], false) });
  }
  // ------------------------------------------------------------ scenes: delete, lengthen, shorten (overrides.scenes[<format>][<scene id>])
  // Scenes sit back to back; a change ripples: later scenes move up or down, and the film's length follows. A longer
  // scene holds its last frame; with holdExit its exit (the last cluster of its timeline, when it takes things away)
  // moves to the new end. The music keeps its own timing and is cut, with its fade-out, at the film's new end.
  const MIN_SCENE = 0.5;
  /** A scene's exit at its original times, or null (cached per timeline). */
  function sceneExit(m) {
    const tl = window.__timelines[m.cid]; if (!tl || !tl.getChildren) return null;
    if (m.exitFor !== tl) {
      m.exitFor = tl;
      const x = window.ScrublineRuntime.exitOf(tl, S.fmt.width, S.fmt.height);
      m.exit = x && x.e >= (m.dur0 ?? m.dur) - 0.25 ? { s: x.s, e: x.e, items: x.items.map((it) => ({ c: it.c, s: it.s })) } : null;
    }
    return m.exit;
  }
  function applyScenes() {
    if (!S.allMounts) return;
    if (S.fmt.duration0 == null) S.fmt.duration0 = S.fmt.duration;
    const E = fov("scenes"), keep = [];
    const scenes = S.allMounts.filter((m) => !m.root), root = S.allMounts.find((m) => m.root);   // root: layers authored in the root page, the whole film
    for (const m of scenes) { m.dur0 ??= m.dur; m.start0 ??= m.start; }
    const alive = scenes.filter((m) => !(E[m.cid] || {}).removed);
    const delta = new Map();
    for (const m of scenes) {
      const e = E[m.cid] || {};
      m.removed = !!(e.removed && alive.length); m.dur = Math.max(MIN_SCENE, num(e.duration, m.dur0));
      delta.set(m, m.removed ? -m.dur0 : m.dur - m.dur0);
    }
    // A scene that overlaps no other is in the film's sequence: a longer, shorter or deleted one moves everything after it
    // (gaps kept). One that overlaps another (captions over the whole film, a title over a shot) is an overlay: its edits
    // change its own length only. tools/overrides.py (_scenes) does the same for renders.
    const seq = scenes.filter((m) => !scenes.some((o) => o !== m && o.start0 < m.start0 + m.dur0 - 1e-6 && m.start0 < o.start0 + o.dur0 - 1e-6));
    const shift = (t0) => seq.reduce((a, o) => a + (o.start0 + o.dur0 <= t0 + 1e-6 ? delta.get(o) : 0), 0);
    for (const m of scenes) {
      if (m.removed) { m.el.hidden = true; continue; }
      m.start = +(m.start0 + shift(m.start0)).toFixed(6); keep.push(m);
    }
    let t = +(S.fmt.duration0 + shift(S.fmt.duration0)).toFixed(6);
    if (root) { root.start = 0; root.dur = t; keep.unshift(root); }
    if (!keep.some((m) => !m.root)) t = S.fmt.duration0;
    S.mounts = keep; S.fmt.duration = t;
    const l0 = S.lanes.find((l) => l.root); if (l0) l0.dur = t;
    if (!FRAME_MODE) { $("scrubline-dur").textContent = "/ " + fmtTC(t); if (!S.srz && (S.v1 > t || S.v1 === S.fmt.lastDur)) S.v1 = t; S.v0 = Math.min(S.v0, Math.max(0, S.v1 - 0.4)); }
    S.fmt.lastDur = t;
    for (const xm of S.videos.concat(S.media)) if (xm.m.removed && !xm.v.paused) xm.v.pause();
  }
  /** Change scenes (a patch per scene id; null clears that scene's edit), then rebuild the clock, the layers and the timeline. */
  function setScenes(patch, { save = true } = {}) {
    const E = { ...fov("scenes") };
    for (const [cid, p] of Object.entries(patch)) {
      const m = S.allMounts.find((x) => x.cid === cid), was = E[cid] || {}, e = p === null ? {} : { ...was, ...p };
      // "Hold before the exit" (longer) and "Keep the exit" (shorter) are separate choices: crossing the original length asks again
      if (m && p && p.duration != null && p.holdExit == null && e.holdExit != null && (+p.duration < m.dur0) !== (+(was.duration ?? m.dur0) < m.dur0)) delete e.holdExit;
      if (e.duration != null && m && Math.abs(+e.duration - m.dur0) < 1e-3) delete e.duration;
      if (e.duration != null) e.duration = +(+e.duration).toFixed(3);
      if (!e.removed) delete e.removed;
      if (e.holdExit == null || e.duration == null) delete e.holdExit;
      if (Object.keys(e).length) E[cid] = e; else delete E[cid];
    }
    setFov("scenes", E);
    applyScenes(); applyTiming(); S.cur = Math.min(S.cur, S.fmt.duration); repaintAll();
    if (save) saveOverrides(); else applyOverrides();
    renderTimeline(); renderInspector(); drawSel();
  }
  function repaintAll() { for (const m of S.mounts) { const tl = window.__timelines[m.cid]; if (tl) tl.seek(0, true); } const t = S.cur; S.cur = -1; seek(t); }
  const musicSecs = () => { const l0 = S.lanes.find((l) => l.root); return l0 && l0.seconds ? Math.max(...laneClips(l0).map((c) => c.at + Math.min(c.dur, l0.seconds - c.from))) : null; };
  function musicNote() {
    const ms = musicSecs(); if (ms == null || S.fmt.duration <= ms + 0.05) return;
    toast({ icon: "i-alert", title: `The film is now longer than the music`, text: `The music ends at ${fmtT(ms)}; the film runs to ${fmtT(S.fmt.duration)}.` });
  }
  function deleteScene(cid) {
    const m = S.allMounts.find((x) => x.cid === cid); if (!m || !S.canEdit) return;
    if (S.mounts.filter((x) => !x.root).length <= 1) return toast({ icon: "i-alert", title: "The last scene can't be deleted" });
    const after = S.fmt.duration - m.dur;
    confirmBox(`Delete ${sceneName(cid)} (${m.dur.toFixed(1)} s)?`, `The film becomes ${after.toFixed(1)} s. Later scenes move up; you can restore it from the timeline.`, "Delete scene", () => {
      setScenes({ [cid]: { removed: true } });
      toast({ icon: "i-check", title: `Deleted ${sceneName(cid)}`, text: `The film is ${S.fmt.duration.toFixed(1)} s.`, action: "Restore", onAction: () => setScenes({ [cid]: { removed: false } }) });
    });
  }
  function confirmBox(head, text, ok, onOk) {
    const sc = document.createElement("div"); sc.className = "sl-scrim"; sc.id = "scrubline-confirm";
    sc.innerHTML = `<div class="sl-dialog" role="alertdialog" aria-modal="true" aria-labelledby="scrubline-confirm-h"><div class="sl-dialog__head"><h2 id="scrubline-confirm-h" class="t-title-l">${esc(head)}</h2></div>
      <div class="sl-dialog__body"><p class="t-body-s c-2">${esc(text)}</p></div><div class="sl-dialog__foot"><button class="sl-btn" type="button" data-no>Cancel</button><button class="sl-btn sl-btn--primary" type="button" data-ok>${esc(ok)}</button></div></div>`;
    document.body.appendChild(sc);
    const close = () => sc.remove();
    sc.querySelector("[data-no]").addEventListener("click", close);
    sc.querySelector("[data-ok]").addEventListener("click", () => { close(); onOk(); });
    sc.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
    sc.querySelector("[data-ok]").focus();
  }
  /** After a scene's length changes: a longer scene with an exit keeps it at the end by default; a shorter one that cuts into it asks. */
  function afterSceneResize(cid) {
    const m = S.allMounts.find((x) => x.cid === cid), ex = m && sceneExit(m), e = fov("scenes")[cid] || {};
    if (!m || !ex || e.duration == null) return musicNote();
    if (m.dur > m.dur0 && e.holdExit == null) setScenes({ [cid]: { holdExit: true } });
    else if (m.dur < ex.e - 0.01 && !e.holdExit) toast({ icon: "i-alert", title: `This cuts into ${sceneName(cid)}'s exit`, text: `Its exit ran to ${ex.e.toFixed(2)} s; the scene now ends at ${m.dur.toFixed(2)} s.`, action: "Keep the exit", onAction: () => setScenes({ [cid]: { holdExit: true } }), ms: 9000 });
    musicNote();
  }
  // ---- several items at once: Shift-click bars (or items on the frame) adds them; Delete hides them all, a drag moves them all
  const multi = () => { const l = (S.multi || []).filter((k) => allLayers().some((y) => y.key === k) || elOfKey(k)); return l.length > 1 ? l : []; };
  function toggleMulti(key) {
    const l = new Set(S.multi && S.multi.length ? S.multi : S.sel ? [S.sel] : []);
    if (l.has(key)) l.delete(key); else l.add(key);
    S.multi = [...l]; S.sel = S.multi[S.multi.length - 1] || null; S.selLane = null; S.selScene = null;
    renderTimeline(); renderInspector(); drawSel(); if (S.canEdit) showTab("insp");
  }
  const clearMulti = () => { if (S.multi && S.multi.length) { S.multi = []; return true; } return false; };
  /** Copy this format's timeline edits (on-screen time, scene lengths and deletions, hidden items) to every other format. */
  function applyToAllFormats() {
    const ids = S.project.formats.map((f) => f.id).filter((id) => id !== S.fmt.id); if (!ids.length) return;
    let n = 0;
    for (const b of ["trim", "scenes", "hidden"]) {
      const mine = fov(b); if (b === "hidden" ? !mine.length : !Object.keys(mine).length) continue;
      const all = (S.overrides[b] ||= {});
      for (const id of ids) {
        if (b === "hidden") { all[id] = [...new Set([...(Array.isArray(all[id]) ? all[id] : []), ...mine])].sort(); }
        else all[id] = { ...(all[id] && typeof all[id] === "object" ? all[id] : {}), ...JSON.parse(JSON.stringify(mine)) };
      }
      n += b === "hidden" ? mine.length : Object.keys(mine).length;
    }
    for (const [k, props] of Object.entries(fov("keyframes"))) {          // keyframes too, but not positions: pixels differ by frame size
      const unitless = Object.fromEntries(Object.entries(props || {}).filter(([p]) => p !== "position" && p !== "_preset")); if (!Object.keys(unitless).length) continue;
      const all = (S.overrides.keyframes ||= {});
      for (const id of ids) { const f = all[id] && typeof all[id] === "object" ? all[id] : (all[id] = {}); f[k] = { ...(f[k] || {}), ...JSON.parse(JSON.stringify(unitless)) }; }
      n += 1;
    }
    applyKeyframes(); saveOverrides(); renderInspector();
    toast({ icon: "i-check", title: n ? `Copied ${plural(n, "timeline edit")} to ${ids.length === 1 ? ids[0] : ids.length + " formats"}` : "No timeline edits to copy",
      text: n ? "Scene lengths, on-screen times, hidden items and keyframes (not positions). Moves and sizes stay per format." : "" });
  }
  let inspT = null; const inspectorSoon = () => { clearTimeout(inspT); inspT = setTimeout(() => { if (!document.activeElement || !$("scrubline-insp").contains(document.activeElement)) renderInspector(); }, 80); };
  const rad = (d) => d * Math.PI / 180;
  /** The selection box, its handles and the readout, drawn in the studio's overlay above the film (never inside the scene). */
  function drawSel() {
    const cv = $("scrubline-canvas"); if (!cv) return;
    // the overlay sits over the frame, outside it (the frame clips the film; handles on its edge must stay reachable)
    Object.assign(cv.style, { left: frame.offsetLeft + "px", top: frame.offsetTop + "px", width: frame.offsetWidth + "px", height: frame.offsetHeight + "px" });
    const it = !S.full && !FRAME_MODE && !S.cmp ? selItem() : null;
    if (!it || !it.el || !it.el.isConnected || it.el.closest(".scrubline-mount").hidden) { cv.innerHTML = ""; return; }
    const g = geom(it.el), kind = editKind(it.el), hid = isHidden(it.key), can = S.canEdit && !!kind && !hid && !S.commenting;
    if (!g.w && !g.h) { cv.innerHTML = ""; return; }
    const W = g.w * g.sx * S.k, H = g.h * g.sy * S.k, cx = (g.cx + g.x) * S.k, cy = (g.cy + g.y) * S.k;
    const box = (cls, w, h, x, y, r, inner = "") => `<div class="${cls}" style="left:${x - w / 2}px;top:${y - h / 2}px;width:${w}px;height:${h}px;transform:rotate(${r}deg)">${inner}</div>`;
    let hs = "";
    if (can) {
      const tb = kind === "text" && !boxTweened(it), corners = true, edges = kind === "media" ? !locked(it.key) : false;
      if (tb) for (const h of ["e", "w"]) hs += `<span class="cv-h cv-h--edge cv-h--${h}" data-h="${h}" title="Box width: the text rewraps"></span>`;
      for (const h of ["nw", "ne", "se", "sw"]) if (corners) hs += `<span class="cv-h cv-h--${h}" data-h="${h}"></span>`;
      for (const h of ["n", "e", "s", "w"]) if (edges) hs += `<span class="cv-h cv-h--edge cv-h--${h}" data-h="${h}"></span>`;
      hs += `<span class="cv-rot" data-h="rot" title="Rotate (Shift: 15° steps; double-click to reset)"></span>`;
      const ly3 = ecLy(); if (ly3 && ly3.key === it.key && ec3d(ly3, kfTracks(ly3)))          // tilt arcs through the centre, grabbed by their ends outside the box
        hs += `<i class="cv-tilt cv-tilt--y"></i><i class="cv-tilt cv-tilt--x"></i><span class="cv-tg cv-tg--y" data-h="tiltY" title="Tilt Y: drag sideways (Shift: 15° steps)"></span><span class="cv-tg cv-tg--x" data-h="tiltX" title="Tilt X: drag up or down (Shift: 15° steps)"></span>`;
    }
    const G = S.gest;
    const label = G && G.readout ? G.readout : hid ? `${it.name} · Hidden` : !kind ? `${it.name} · can't edit here` : it.name;
    let h = "";
    if (G && G.g0) h += box("cv-ghost", G.g0.w * G.g0.sx * S.k, G.g0.h * G.g0.sy * S.k, (G.g0.cx + G.g0.x) * S.k, (G.g0.cy + G.g0.y) * S.k, G.g0.rot);
    for (const l of (G && G.guides) || []) h += l.v != null ? `<i class="cv-guide cv-guide--v" style="left:${l.v * S.k}px"></i>` : `<i class="cv-guide cv-guide--h" style="top:${l.h * S.k}px"></i>`;
    for (const k2 of multi()) if (k2 !== it.key) { const e2 = elOfKey(k2); if (e2 && !e2.closest(".scrubline-mount").hidden) { const q = geom(e2); h += box("cv-box is-also", q.w * q.sx * S.k, q.h * q.sy * S.k, (q.cx + q.x) * S.k, (q.cy + q.y) * S.k, q.rot); } }
    h += box(`cv-box${can ? " is-edit" : ""}${hid ? " is-hidden" : ""}`, W, H, cx, cy, g.rot, hs);
    h += `<span class="cv-label${G && G.readout ? " is-readout" : ""}" style="left:${cx}px;top:${cy - (Math.abs(Math.cos(rad(g.rot))) * H + Math.abs(Math.sin(rad(g.rot))) * W) / 2 - (can ? 34 : 8)}px">${esc(label)}</span>`;
    cv.innerHTML = h;
    S.selGeom = g;
  }
  // ---- gestures on the frame: click to select (Alt-click: the next one under it), drag to move, handles to resize and rotate
  const seenEl = (el) => { for (let n = el; n && n !== stage; n = n.parentElement) { const cs = getComputedStyle(n); if (cs.visibility === "hidden" || cs.display === "none" || +cs.opacity < 0.05) return false; } return true; };
  /** Every element with an id under a point, topmost first, in the current scene. */
  /** Is this element see-through at the point: no fill, no text of its own, not media, and the point inside its border? (A
   *  decorative frame or an empty box over the picture: what's under it is what the person means.) */
  function hollowAt(el, cx, cy) {
    if (/^(IMG|VIDEO|CANVAS|SVG|svg|PICTURE|IFRAME)$/.test(el.tagName) || el instanceof SVGElement) return false;
    const cs = getComputedStyle(el);
    if (cs.backgroundImage !== "none" || !/rgba\(.*,\s*0\)$|transparent/.test(cs.backgroundColor)) return false;
    if ([...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) return false;
    const r = el.getBoundingClientRect(), bl = parseFloat(cs.borderLeftWidth) || 0, br = parseFloat(cs.borderRightWidth) || 0, bt = parseFloat(cs.borderTopWidth) || 0, bb = parseFloat(cs.borderBottomWidth) || 0;
    return cx > r.left + bl && cx < r.right - br && cy > r.top + bt && cy < r.bottom - bb;
  }
  function hostsAt(cx, cy, { all = false } = {}) {
    const cur = sceneAt(S.cur), out = [];
    for (const hit of document.elementsFromPoint(cx, cy)) {
      if (!stage.contains(hit) || hit === stage || hit.classList.contains("scrubline-mount") || hit.hasAttribute("data-scrubline-wrap") || !seenEl(hit)) continue;
      for (let n = hit.closest("[id]"); n && n !== stage && !n.classList.contains("scrubline-mount"); n = n.parentElement && n.parentElement.closest("[id]")) {
        if (n.hasAttribute("data-composition-id")) break;
        if (cur && !cur.el.contains(n)) break;
        if (!out.includes(n)) out.push(n);
        if (!all) break;
      }
    }
    // see-through elements go last (a border overlay covers the whole picture, but nobody means it when clicking a face)
    const solid = out.filter((n) => !hollowAt(n, cx, cy));
    return solid.length ? [...solid, ...out.filter((n) => !solid.includes(n))] : out;
  }
  /** Is a point (screen) inside the selection's rotated box? */
  function inSel(px, py) {
    const g = S.selGeom, it = selItem(); if (!g || !it || !it.el || it.el.closest(".scrubline-mount").hidden) return false;
    const f = frame.getBoundingClientRect(), x = (px - f.left) / S.k - (g.cx + g.x), y = (py - f.top) / S.k - (g.cy + g.y), c = Math.cos(rad(-g.rot)), s = Math.sin(rad(-g.rot));
    return Math.abs(x * c - y * s) <= g.w * g.sx / 2 + 2 / S.k && Math.abs(x * s + y * c) <= g.h * g.sy / 2 + 2 / S.k;
  }
  /** Lines a moving box snaps to: the frame's edges and centre, the safe margins, and the other elements' edges and centres. */
  function snapLines(skip) {
    const W = S.fmt.width, H = S.fmt.height, v = [0, W / 2, W, W * SAFE.action, W * (1 - SAFE.action), W * SAFE.title, W * (1 - SAFE.title)], h = [0, H / 2, H, H * SAFE.action, H * (1 - SAFE.action), H * SAFE.title, H * (1 - SAFE.title)];
    const cur = sceneAt(S.cur), f = frame.getBoundingClientRect();
    if (cur) for (const el of cur.el.querySelectorAll("[id]")) {
      if (el === skip || skip.contains(el) || el.contains(skip) || el.hasAttribute("data-composition-id") || !seenEl(el)) continue;
      const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
      const a = (r.left - f.left) / S.k, b = (r.right - f.left) / S.k, c = (r.top - f.top) / S.k, d = (r.bottom - f.top) / S.k;
      v.push(a, (a + b) / 2, b); h.push(c, (c + d) / 2, d);
    }
    return { v, h };
  }
  function snapAxis(edges, lines, thr) {   // edges: the box's [low, centre, high]; returns the shift that lands one on a line
    let best = null;
    for (const e of edges) for (const l of lines) { const d = l - e; if (Math.abs(d) <= thr && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, l }; }
    return best;
  }
  /** Auto-key: the property a picture gesture changes, when its stopwatch is on (it has keys): { p, v0 (its value at the playhead) }. */
  function gestKf(kind, h, tbox) {
    const ly = ecLy(), p = kind === "move" ? "position" : kind === "rot" ? "rotation" : kind === "tilt" ? h : kind === "size" && !tbox ? "scale" : null;
    const tr = ly && p && kfTracks(ly)[p]; if (!tr) return null;
    const v0 = window.ScrublineRuntime.kfAt(tr.keys, ecLocal(ly), window.gsap); return v0 == null ? null : { p, v0: Array.isArray(v0) ? v0.slice() : v0, ly };
  }
  /** Write an auto-key at the playhead (live; saved when the gesture ends). */
  function gestKey(G, v) { G.keyed = true; ecSetValue(G.kf.ly, G.kf.p, v, { save: false }); drawSel(); }
  function startGesture(e, kind, h) {
    const it = selItem(); if (!it) return;
    const g = geom(it.el); S.selGeom = g;
    const ek = editKind(it.el), tbox = ek === "text" && !boxTweened(it);
    const others = kind === "move" ? multi().filter((k2) => k2 !== it.key && editKind(elOfKey(k2))).map((k2) => [k2, { ...(fov("transform")[k2] || {}) }]) : null;
    S.gest = { kind, h, key: it.key, el: it.el, ek, tbox, others, b0: { ...(fov("box")[it.key] || {}) }, fs0: tbox ? baseFontSize(it.el, it.key) : 0,
      x0: e.clientX, y0: e.clientY, g0: g, moved: false, pid: e.pointerId, lines: kind === "move" ? snapLines(it.el) : null, kf: gestKf(kind, h, tbox) };
    if (kind !== "move") { S.gest.moved = true; frame.setPointerCapture(e.pointerId); }   // the film keeps playing (video in sync)
  }
  function moveGesture(e) {
    const G = S.gest; if (!G || e.pointerId !== G.pid) return;
    const f = frame.getBoundingClientRect(), g = G.g0;
    if (!G.moved) { if (Math.hypot(e.clientX - G.x0, e.clientY - G.y0) < 4) return; G.moved = true; frame.setPointerCapture(e.pointerId); frame.classList.add("is-moving"); }
    const free = e.metaKey || e.ctrlKey;
    if (G.kind === "move") {
      let dx = (e.clientX - G.x0) / S.k, dy = (e.clientY - G.y0) / S.k;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const c = Math.abs(Math.cos(rad(g.rot))), s = Math.abs(Math.sin(rad(g.rot))), ex = (c * g.w * g.sx + s * g.h * g.sy) / 2, ey = (s * g.w * g.sx + c * g.h * g.sy) / 2;
      const X = g.cx + g.x + dx, Y = g.cy + g.y + dy; G.guides = [];
      if (!free && !G.kf) {
        const thr = SNAP_PX / S.k, sv = !(e.shiftKey && dx === 0) && snapAxis([X - ex, X, X + ex], G.lines.v, thr), sh = !(e.shiftKey && dy === 0) && snapAxis([Y - ey, Y, Y + ey], G.lines.h, thr);
        if (sv) { dx += sv.d; G.guides.push({ v: sv.l }); } if (sh) { dy += sh.d; G.guides.push({ h: sh.l }); }
      }
      const nx = g.x + dx, ny = g.y + dy; G.readout = `X ${Math.round(nx)} · Y ${Math.round(ny)}`;
      if (G.others) for (const [k2, t0] of G.others) setTransform(k2, { x: num(t0.x) + dx, y: num(t0.y) + dy }, { save: false });
      if (G.kf) {                                                            // Position is keyed: a key at the playhead (in the element's own x/y space)
        const co = Math.cos(rad(-g.rot)), si = Math.sin(rad(-g.rot)), v = [G.kf.v0[0] + (dx * co - dy * si) / g.sx, G.kf.v0[1] + (dx * si + dy * co) / g.sy];
        G.readout = `Position key · X ${Math.round(v[0])} · Y ${Math.round(v[1])}`; gestKey(G, v);
      } else setTransform(G.key, { x: nx, y: ny }, { save: false });
    } else if (G.kind === "rot") {
      const cx = f.left + (g.cx + g.x) * S.k, cy = f.top + (g.cy + g.y) * S.k;
      const a0 = Math.atan2(G.y0 - cy, G.x0 - cx), a1 = Math.atan2(e.clientY - cy, e.clientX - cx);
      if (G.kf) { let r = G.kf.v0 + (a1 - a0) * 180 / Math.PI; if (e.shiftKey) r = Math.round(r / 15) * 15; G.readout = `Rotation key · ${fmtN(r)}°`; return gestKey(G, r); }
      let r = g.rot + (a1 - a0) * 180 / Math.PI; r = ((r + 540) % 360) - 180; if (e.shiftKey) r = Math.round(r / 15) * 15;
      G.readout = `${fmtN(r)}°`; setTransform(G.key, { rotate: r }, { save: false });
    } else if (G.kind === "tilt") {                                          // tilt arcs: up/down turns about X, sideways about Y (½° a pixel)
      const ax = G.h === "tiltX";
      let r = (G.kf ? G.kf.v0 : ax ? g.rx : g.ry) + (ax ? -(e.clientY - G.y0) : e.clientX - G.x0) * 0.5; if (e.shiftKey) r = Math.round(r / 15) * 15;
      G.readout = `${ax ? "Tilt X" : "Tilt Y"} ${G.kf ? "key · " : ""}${fmtN(r)}°`;
      if (G.kf) gestKey(G, r); else setTransform(G.key, { [ax ? "rotateX" : "rotateY"]: r }, { save: false });
    } else if (G.tbox) {                                                     // a text box: the sides set its width (the text rewraps), the corners its type size
      const h = G.h, ox = h.includes("e") ? 1 : h.includes("w") ? -1 : 0, oy = h.includes("s") ? 1 : h.includes("n") ? -1 : 0;
      const C = { x: g.cx + g.x, y: g.cy + g.y }, hw = g.w * g.sx / 2, hh = g.h * g.sy / 2, co = Math.cos(rad(g.rot)), si = Math.sin(rad(g.rot));
      const px = (e.clientX - f.left) / S.k - C.x, py = (e.clientY - f.top) / S.k - C.y, lx = px * co + py * si, ly = -px * si + py * co;
      const mid = e.altKey, A = mid ? { x: 0, y: 0 } : { x: -ox * hw, y: oy ? -oy * hh : -hh }, dir = mid ? { x: 0, y: 0 } : { x: ox, y: oy || 1 };   // sides keep the top
      if (ox && oy) {
        const k = diagK(lx - A.x, ly - A.y, ox * hw * (mid ? 1 : 2), oy * hh * (mid ? 1 : 2));
        const fs = clamp(num(G.b0.fontScale, 1) * k, 0.05, 50);
        setBox(G.key, { fontScale: fs, ...(G.b0.width ? { width: G.b0.width * k } : {}) }, { save: false });
        G.readout = `Type ${fmtN(G.fs0 * fs)} px`;
      } else if (ox) {
        const nw = Math.max(20, ox * (lx - A.x)) * (mid ? 2 : 1);
        setBox(G.key, { width: nw / g.sx }, { save: false });
        G.readout = `Box W ${Math.round(nw / g.sx)}`;
      } else return;
      const g2 = geom(G.el), lc = { x: A.x + dir.x * g2.w * g2.sx / 2, y: A.y + dir.y * g2.h * g2.sy / 2 };
      setTransform(G.key, { x: C.x + lc.x * co - lc.y * si - g2.cx, y: C.y + lc.x * si + lc.y * co - g2.cy }, { save: false });
    } else {                                                                 // resize: corners and edges, in the box's own (rotated) frame
      const h = G.h, ox = h.includes("e") ? 1 : h.includes("w") ? -1 : 0, oy = h.includes("s") ? 1 : h.includes("n") ? -1 : 0;
      const C = { x: g.cx + g.x, y: g.cy + g.y }, hw = g.w * g.sx / 2, hh = g.h * g.sy / 2, co = Math.cos(rad(g.rot)), si = Math.sin(rad(g.rot));
      const px = (e.clientX - f.left) / S.k - C.x, py = (e.clientY - f.top) / S.k - C.y, lx = px * co + py * si, ly = -px * si + py * co;   // pointer, local
      const fromCentre = e.altKey, A = fromCentre ? { x: 0, y: 0 } : { x: -ox * hw, y: -oy * hh };                                     // the fixed point
      let nw = ox ? Math.max(2, ox * (lx - A.x)) * (fromCentre ? 2 : 1) : hw * 2, nh = oy ? Math.max(2, oy * (ly - A.y)) * (fromCentre ? 2 : 1) : hh * 2;
      if (ox && oy && !e.shiftKey) { const k = diagK(lx - A.x, ly - A.y, ox * hw * (fromCentre ? 1 : 2), oy * hh * (fromCentre ? 1 : 2)); nw = hw * 2 * k; nh = hh * 2 * k; }   // corners keep the ratio; Shift frees it
      const lc = fromCentre ? { x: 0, y: 0 } : { x: A.x + ox * nw / 2, y: A.y + oy * nh / 2 };                                  // the new centre, local
      const ncx = C.x + lc.x * co - lc.y * si, ncy = C.y + lc.x * si + lc.y * co;
      const sx = g.sx * nw / (hw * 2), sy = g.sy * nh / (hh * 2);
      if (G.kf) {                                                            // Scale is keyed: a key at the playhead (about the element's own origin)
        const fx = nw / (hw * 2), fy = nh / (hh * 2), v0 = G.kf.v0, a = Array.isArray(v0) ? v0 : [v0, v0];
        const v = Array.isArray(v0) || Math.abs(fx - fy) > 1e-4 ? [a[0] * fx, a[1] * fy] : v0 * fx;
        G.readout = `Scale key · ${Array.isArray(v) ? v.map((x) => fmtN(x * 100, 1)).join(" × ") : fmtN(v * 100, 1)} %`; return gestKey(G, v);
      }
      G.readout = `W ${Math.round(g.w * sx)} × H ${Math.round(g.h * sy)}`;
      setTransform(G.key, { x: ncx - g.cx, y: ncy - g.cy, scaleX: sx, scaleY: sy }, { save: false });
    }
  }
  /** A corner drag's uniform scale: the pointer (from the fixed point) projected on the box's diagonal. */
  const diagK = (px, py, dx, dy) => Math.max(0.02, (px * dx + py * dy) / (dx * dx + dy * dy || 1));
  function endGesture() {
    const G = S.gest; if (!G) return null; S.gest = null; frame.classList.remove("is-moving");
    if (G.moved) { saveOverrides(); renderInspector(); renderTimeline(); }
    if (G.keyed && !S.kfToasted) { S.kfToasted = true; toast({ icon: "i-check", title: `Keyframe added at ${fmtTC(S.cur)} on ${EC_P[G.kf.p].label}`, text: "The stopwatch is on, so the picture sets a key at the playhead.", ms: 4000 }); }
    drawSel(); return G;
  }
  // ---- undo / redo for studio edits (Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z): snapshots of overrides.json, one step per user action.
  // A continuous gesture that saves as it goes (typing in one field, a colour picker, scrubbing a number, a held arrow key)
  // passes a `group`: saves with the same group as the step on top extend that step. Anything else starts a new step, and
  // the group ends at the next pointerdown, focus change, ungrouped save or undo/redo, so two separate edits never merge.
  const hist = { undo: [], redo: [], top: null, group: null };
  function record(group = null) {
    const now = JSON.stringify(S.overrides); if (hist.top === null) { hist.top = now; return; }
    if (now === hist.top) return;
    if (!group || group !== hist.group || !hist.undo.length) hist.undo.push(hist.top);
    hist.group = group; hist.top = now; hist.redo.length = 0; if (hist.undo.length > 200) hist.undo.shift();
  }
  const endEditGroup = () => { hist.group = null; };
  let groupSeq = 0; const newGroup = (what) => what + ":" + ++groupSeq;
  document.addEventListener("pointerdown", endEditGroup, true); document.addEventListener("focusout", endEditGroup, true);
  function stepHistory(dir) {
    const from = dir < 0 ? hist.undo : hist.redo, to = dir < 0 ? hist.redo : hist.undo; if (!from.length) return toast({ icon: "i-clock", title: dir < 0 ? "Nothing to undo" : "Nothing to redo", ms: 1800 });
    to.push(hist.top); hist.top = from.pop(); hist.group = null; S.overrides = normOv(JSON.parse(hist.top));
    applyScenes(); saveOverrides({ record: false }); applyTiming(); repaintAll(); renderTimeline(); renderInspector(); drawSel();
  }

  // ------------------------------------------------------------ edit panel
  function rgbToHex(c) { const m = c.match(/\d+(\.\d+)?/g); if (!m) return "#ffffff"; return "#" + m.slice(0, 3).map((v) => (+v | 0).toString(16).padStart(2, "0")).join(""); }
  // brand colours = every custom property the project declares on :root (#stage once scoped: scopeCss) whose value is a hex colour
  function brandTokens() {
    const out = new Set();
    for (const sh of document.styleSheets) { let rules; if (sh.ownerNode?.hasAttribute?.("data-scrubline-ui")) continue;   // skip the studio's own UI colours
      try { rules = sh.cssRules; } catch { continue; }
      for (const r of rules || []) if (r.selectorText && /(^|,)\s*(:root|#stage)\s*(,|$)/.test(r.selectorText))
        for (const p of r.style) if (p.startsWith("--") && /^#[0-9a-f]{3,8}$/i.test(r.style.getPropertyValue(p).trim())) out.add(p); }
    return [...out].slice(0, 12);
  }
  const tokenVal = (t) => (S.overrides.tokens?.[t] || getComputedStyle(stage).getPropertyValue(t) || "#000000").trim();
  /** Edits whose element isn't in this format any more (Claude renamed or removed it): shown, so they can be removed. */
  const objHas = (cid, id) => { const R = window.ScrublineRuntime.objReg(cid); return R && R.objects && R.objects[id]; };
  function staleOverrides() {
    const o = S.overrides || {}, out = [];
    const has = (id, scene) => id[0] === "@" && scene ? !!objHas(scene, id.slice(1)) : (scene ? (S.allMounts || S.mounts).filter((m) => m.cid === scene).map((m) => m.el) : [stage]).some((r) => r && r.querySelector("#" + CSS.escape(id)));   // a deleted scene's elements still count
    for (const [id, v] of Object.entries(o.text || {})) if (!has(id)) out.push({ bucket: "text", key: id, id, what: `Text → “${v}”` });
    for (const [id, v] of Object.entries(o.styles || {})) if (!has(id)) out.push({ bucket: "styles", key: id, id, what: `Colour → ${v && v.color || JSON.stringify(v)}`, color: v && v.color });
    for (const b of ["timing", "duration"]) for (const [k, v] of Object.entries(o[b] || {})) { const i = k.indexOf(":"), sc = k.slice(0, i), id = k.slice(i + 1); if (i < 1 || !id || !has(id, sc)) out.push({ bucket: b, key: k, id: id || k, what: b === "timing" ? `Timing ${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(2)} s` : `Length → ${(+v).toFixed(2)} s` }); }
    const gone = (k) => { const i = k.indexOf(":"); return i < 1 || !has(k.slice(i + 1), k.slice(0, i)); };
    for (const k of Object.keys(fov("transform"))) if (gone(k)) out.push({ bucket: "transform", key: k, id: idOfKey(k), what: "Move, size or rotation" });
    for (const k of fov("hidden")) if (gone(k)) out.push({ bucket: "hidden", key: k, id: idOfKey(k), what: "Hidden" });
    for (const k of Object.keys(fov("box"))) if (gone(k)) out.push({ bucket: "box", key: k, id: idOfKey(k), what: "Text box" });
    for (const k of Object.keys(fov("trim"))) if (gone(k)) out.push({ bucket: "trim", key: k, id: idOfKey(k), what: "On-screen time" });
    for (const k of Object.keys(fov("keyframes"))) if (gone(k)) out.push({ bucket: "keyframes", key: k, id: idOfKey(k), what: "Keyframes" });
    for (const cid of Object.keys(fov("scenes"))) if (!(S.allMounts || S.mounts).some((m) => m.cid === cid)) out.push({ bucket: "scenes", key: cid, id: cid, what: "Scene length or deletion" });
    return out;
  }
  const beatsTxt = (dt) => { const q = Math.round(dt / (beatLen() / 4)); if (!q) return "0 beats"; const n = Math.abs(q) / 4, w = Math.floor(n), f = n - w;
    const fr = f === 0.25 ? "¼" : f === 0.5 ? "½" : f === 0.75 ? "¾" : ""; return (q > 0 ? "+" : "−") + (w || !fr ? w : "") + fr + (n <= 1 ? " beat" : " beats"); };
  const audioSummary = (v) => [v.gainDb != null && +v.gainDb ? `${(+v.gainDb).toFixed(1)} dB` : "", v.fadeIn ? `fade in ${(+v.fadeIn).toFixed(2)} s` : "", v.fadeOut != null ? `fade out ${(+v.fadeOut).toFixed(2)} s` : "", v.muted ? "muted in the film" : "", v.offset ? `starts at ${(+v.offset).toFixed(2)} s` : "",
    Array.isArray(v.clips) ? (v.clips.length === 1 ? `starts at ${(+v.clips[0].at).toFixed(2)} s, from ${(+v.clips[0].from).toFixed(2)} s in the file, ${(+v.clips[0].dur).toFixed(2)} s long` : `${v.clips.length} clips`) : ""].filter(Boolean).join(", ") || "default";
  const xfSummary = (t) => [t.x || t.y ? `moved ${Math.round(num(t.x))}, ${Math.round(num(t.y))}` : "", t.scale != null ? `scaled ${Math.round(t.scale * 100)}%` : t.scaleX != null ? `scaled ${Math.round(t.scaleX * 100)}% × ${Math.round(t.scaleY * 100)}%` : "", t.rotate ? `rotated ${fmtN(t.rotate)}°` : ""].filter(Boolean).join(", ") || "unchanged";
  /** Remove one edit: a key of a bucket (per format for the layout buckets; an entry of the list for hidden). */
  function dropEdit(bk, key) {
    if (bk === "inserts") return removeInsert(key, { save: false });
    if (bk === "hidden") setFov("hidden", fov("hidden").filter((k) => k !== key));
    else if (["transform", "box", "trim", "scenes", "keyframes"].includes(bk)) { const v = { ...fov(bk) }; delete v[key]; setFov(bk, v); }
    else delete (S.overrides[bk] || {})[key];
  }
  function editsList() {
    const o = S.overrides, out = [], keyId = (k) => k.split(":").slice(1).join(":");
    for (const [id, v] of Object.entries(o.text || {})) out.push({ b: "text", k: id, html: `Text of ${esc(nameOf(id))} → “${esc(v)}” <code class="t-mono c-3">${esc(id)}</code>` });
    for (const [id, v] of Object.entries(o.styles || {})) out.push({ b: "styles", k: id, html: `${v && v.color ? `<span class="sl-swatch" style="background:${esc(v.color)}"></span>` : ""}Colour of ${esc(nameOf(id))} <code class="t-mono c-3">${esc(id)}</code>` });
    for (const [t, v] of Object.entries(o.tokens || {})) out.push({ b: "tokens", k: t, html: `<span class="sl-swatch" style="background:${esc(v)}"></span>Brand colour ${esc(title(t.replace(/^--(brand-)?/, "")))} → <span class="t-mono">${esc(v)}</span>` });
    for (const [k, v] of Object.entries(o.timing || {})) out.push({ b: "timing", k, html: `${S.touched.has(k) ? `<span class="sl-dot sl-dot--hollow" aria-hidden="true"></span>` : ""}Timing of ${esc(nameOf(keyId(k)))} <span class="t-mono c-3">${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(2)} s</span>` });
    for (const [k, v] of Object.entries(o.duration || {})) out.push({ b: "duration", k, html: `${S.touched.has(k) ? `<span class="sl-dot sl-dot--hollow" aria-hidden="true"></span>` : ""}Length of ${esc(nameOf(keyId(k)))} → ${(+v).toFixed(2)} s` });
    for (const [k, v] of Object.entries(o.audio || {})) { const l = S.lanes.find((y) => y.key === k); out.push({ b: "audio", k, html: `Sound of ${esc(l ? l.name : k)}: ${esc(audioSummary(v))}` }); }
    for (const [k, v] of Object.entries(fov("transform"))) out.push({ b: "transform", k, html: `Layout of ${esc(nameOf(idOfKey(k)))}: ${esc(idOfKey(k)[0] === "@" ? o3Summary(v) : xfSummary(v))}` });
    for (const k of fov("hidden")) out.push({ b: "hidden", k, html: `Hid ${esc(nameOf(idOfKey(k)))}` });
    for (const [k, v] of Object.entries(fov("box"))) out.push({ b: "box", k, html: `Text box of ${esc(nameOf(idOfKey(k)))}: ${esc([v.width ? `width ${Math.round(v.width)}` : "", v.fontScale ? `type ×${fmtN(v.fontScale, 2)}` : ""].filter(Boolean).join(", "))}` });
    for (const [k, v] of Object.entries(fov("trim"))) out.push({ b: "trim", k, html: `On screen: ${esc(nameOf(idOfKey(k)))} ${esc([v.in != null ? `from ${(+v.in).toFixed(2)} s` : "", v.out != null ? `until ${(+v.out).toFixed(2)} s` : "", v.fade ? "fading" : ""].filter(Boolean).join(" "))}` });
    for (const [k, v] of Object.entries(fov("keyframes"))) out.push({ b: "keyframes", k, html: `Keyframes of ${esc(nameOf(idOfKey(k)))}: ${esc(Object.entries(v || {}).filter(([p]) => p !== "_preset").map(([p, l]) => `${(EC_P[p] || { label: p }).label.toLowerCase()} (${(l || []).length})`).join(", "))}` });
    for (const [k, v] of Object.entries(fov("inserts"))) out.push({ b: "inserts", k, html: `Added ${esc(v.kind === "text" ? `text “${String(v.text || "").slice(0, 40)}”` : v.kind === "shape" ? "a shape" : `${v.kind} ${String(v.src || "").split("/").pop()}`)} to ${esc(sceneName(sceneOfKey(k)))} <code class="t-mono c-3">${esc(idOfKey(k))}</code>` });
    for (const [cid, v] of Object.entries(fov("scenes"))) out.push({ b: "scenes", k: cid, html: `Scene ${esc(sceneName(cid))}: ${esc(v.removed ? "deleted" : `${(+v.duration).toFixed(2)} s${v.holdExit ? ", exit at the end" : ""}`)}` });
    return out;
  }
  // ------------------------------------------------------------ the inspector: property groups for the selected layer (Text, Font, Transform, Timing)
  const SYSTEM_FONTS = ["Arial", "Helvetica", "Georgia", "Times New Roman", "Courier New", "Verdana", "Impact", "system-ui", "sans-serif", "serif", "monospace"];
  /** The project's fonts (its @font-face rules, not the studio's own), with the weights and styles each one has. */
  function projectFonts() {
    const out = new Map();
    const walk = (rules) => { for (const r of rules || []) {
      if (r.cssRules && !(r instanceof CSSFontFaceRule)) { try { walk(r.cssRules); } catch {} continue; }
      if (!(r instanceof CSSFontFaceRule)) continue;
      const fam = (r.style.getPropertyValue("font-family") || "").trim().replace(/^["']|["']$/g, ""); if (!fam) continue;
      const f = out.get(fam) || { weights: new Set(), italic: false }; out.set(fam, f);
      const w = (r.style.getPropertyValue("font-weight") || "400").trim().split(/\s+/).map((x) => (x === "normal" ? 400 : x === "bold" ? 700 : +x)).filter(Boolean);
      if (w.length === 2) for (let x = 100; x <= 900; x += 100) { if (x >= w[0] && x <= w[1]) f.weights.add(x); } else w.forEach((x) => f.weights.add(x));
      if (/italic|oblique/.test(r.style.getPropertyValue("font-style"))) f.italic = true;
    } };
    for (const sh of document.styleSheets) { if (sh.ownerNode?.hasAttribute?.("data-scrubline-ui")) continue; try { walk(sh.cssRules); } catch {} }
    return out;
  }
  const famOf = (v) => (v || "").split(",")[0].trim().replace(/^["']|["']$/g, "");
  const cssFam = (f) => (/^(serif|sans-serif|monospace|system-ui|cursive)$/.test(f) ? f : `"${f.replace(/"/g, "")}"`);
  const WEIGHT = { 100: "Thin", 200: "Extra light", 300: "Light", 400: "Regular", 500: "Medium", 600: "Semibold", 700: "Bold", 800: "Extra bold", 900: "Black" };
  const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
  const fmtN = (n, dp = 1) => String(+(+n).toFixed(dp));
  const grpOpen = (g, dflt = true) => (S.grp && g in S.grp ? S.grp[g] : dflt);
  /** One property: label (drag it to scrub a number), control, and a reset when it's changed. */
  const prow = (label, ctl, { prop, edited, scrub } = {}) => `<div class="scrubline-prop"><span class="scrubline-prop__l${scrub ? " is-scrub" : ""}"${scrub ? ` data-scrub="${esc(scrub)}" title="Drag to change · Shift ×10 · Alt fine"` : ""}>${esc(label)}</span><div class="scrubline-prop__c">${ctl}</div>${edited && prop ? `<button class="scrubline-prop__r" type="button" data-unset="${esc(prop)}" title="Reset ${esc(label.toLowerCase())}" aria-label="Reset ${esc(label.toLowerCase())}">${icon("i-reset")}</button>` : `<span class="scrubline-prop__r" aria-hidden="true"></span>`}</div>`;
  const numIn = (prop, val, unit, { step = 1, min, max, dp = 1, label } = {}) => `<span class="scrubline-num"><input class="sl-input scrubline-num__in" inputmode="decimal" data-num="${esc(prop)}" data-step="${step}"${min != null ? ` data-min="${min}"` : ""}${max != null ? ` data-max="${max}"` : ""} data-dp="${dp}" value="${esc(fmtN(val, dp))}" aria-label="${esc(label || prop)}"${S.canEdit ? "" : " disabled"}>${unit ? `<span class="scrubline-num__u">${esc(unit)}</span>` : ""}</span>`;
  const grp = (id, title, body, { dflt = true, edits = 0, reset } = {}) => `<details class="scrubline-grp" data-grp="${id}"${grpOpen(id, dflt) ? " open" : ""}><summary><span class="scrubline-grp__chev" aria-hidden="true"></span><span class="scrubline-grp__t">${esc(title)}</span>${edits ? `<span class="scrubline-grp__n" title="${plural(edits, "edit")}">${edits}</span>` : ""}${reset && edits && S.canEdit ? `<button class="sl-link t-caption scrubline-grp__reset" type="button" data-reset-grp="${esc(reset)}">Reset</button>` : ""}</summary><div class="scrubline-grp__b">${body}</div></details>`;
  const FONT_KEYS = ["fontFamily", "fontWeight", "fontStyle", "fontSize", "letterSpacing", "lineHeight", "textAlign", "textTransform", "color"];
  function textFields(el) {
    const fields = []; if (!el) return fields;
    if (el.id && (el.id in (S.overrides.text || {}) || (ownText(el) || "").trim())) fields.push(el);
    el.querySelectorAll("[id]").forEach((c) => { if (c.id in (S.overrides.text || {}) || (ownText(c) || "").trim()) fields.push(c); });
    return fields.slice(0, 8);
  }
  // ------------------------------------------------------------ Effect Controls: keyframes per property (docs/keyframe-editor.md)
  // Each animated property of the selected element on its own row, its keyframes on a small track beside it: the glyph's shape
  // is the interpolation out of the key, its colour the property. Keys come from the scene's own tweens (sampled, so from,
  // fromTo and relative values all read right) until someone edits a property; then that property's keys are an override
  // (overrides.keyframes[format]["scene:id"][prop]), which the shared runtime plays instead of the scene's own animation of it.
  const EC_GROUPS = [["obj", "Transform", ["pos3", "rot3", "scale3"]], ["lens", "Lens", ["fov"]], ["motion", "Motion", ["position", "scale", "rotation", "anchor"]],
    ["3d", "3D", ["tiltX", "tiltY", "depth", "persp", "skew"]],
    ["opacity", "Opacity", ["opacity"]], ["colour", "Colour", ["color", "backgroundColor"]], ["effects", "Effects", ["blur", "bright", "contrast", "sat", "hue", "grey"]]];
  const EC_P = {
    position: { label: "Position", unit: "px", step: 1, dp: 0, kind: "pos" }, scale: { label: "Scale", unit: "%", k: 100, step: 1, dp: 1, min: 0, max: 100000 },
    rotation: { label: "Rotation", unit: "°", step: 1, dp: 1, min: -36000, max: 36000 }, opacity: { label: "Opacity", unit: "%", k: 100, step: 1, dp: 0, min: 0, max: 100 },
    color: { label: "Text colour", kind: "col" }, backgroundColor: { label: "Fill", kind: "col" }, blur: { label: "Blur", unit: "px", step: 0.5, dp: 1, min: 0, max: 1000 },
    bright: { label: "Brightness", unit: "%", k: 100, step: 1, dp: 0, min: 0, max: 300, dflt: 1 }, contrast: { label: "Contrast", unit: "%", k: 100, step: 1, dp: 0, min: 0, max: 300, dflt: 1 },
    sat: { label: "Saturation", unit: "%", k: 100, step: 1, dp: 0, min: 0, max: 300, dflt: 1 }, hue: { label: "Hue", unit: "°", step: 1, dp: 0, min: -180, max: 180, dflt: 0 }, grey: { label: "Greyscale", unit: "%", k: 100, step: 1, dp: 0, min: 0, max: 100, dflt: 0 },
    anchor: { label: "Anchor", unit: "%", step: 1, dp: 0, kind: "pos", min: -500, max: 600 },
    tiltX: { label: "Tilt X", unit: "°", step: 1, dp: 1, min: -3600, max: 3600 },
    tiltY: { label: "Tilt Y", unit: "°", step: 1, dp: 1, min: -3600, max: 3600 },
    depth: { label: "Depth", unit: "px", step: 1, dp: 0, min: -20000, max: 20000 },
    persp: { label: "Perspective", unit: "px", step: 10, dp: 0, min: 0, max: 100000 },
    skew: { label: "Skew", unit: "°", step: 1, dp: 1, kind: "pos", min: -89, max: 89 },
    pos3: { label: "Position", kind: "v3", obj: 1, step: 0.01, dp: 2, rnd: 4 }, rot3: { label: "Rotation", kind: "v3", obj: 1, unit: "°", k: 180 / Math.PI, step: 1, dp: 1, rnd: 5 },
    scale3: { label: "Scale", kind: "v3", obj: 1, unit: "%", k: 100, step: 1, dp: 1, rnd: 4 }, fov: { label: "Field of view", obj: 1, cam: 1, unit: "°", step: 0.5, dp: 1, min: 1, max: 179 },
  };
  const FILTER_OF = { blur: "blur", brightness: "bright", contrast: "contrast", saturate: "sat", "hue-rotate": "hue", grayscale: "grey" };   // CSS filter function → property
  /** The adjustment properties a filter value names (a tween's filter, a computed filter). */
  const filterProps = (f) => window.ScrublineRuntime.fParse(String(f || "")).map(([n]) => FILTER_OF[n]).filter(Boolean);
  /** Axes of a vector property (Position: 2; the 3D ones: 3); 0 for a number or a colour. */
  const vecN = (d) => (d.kind === "pos" ? 2 : d.kind === "v3" ? 3 : 0);
  const KF_VAR = { x: "position", y: "position", xPercent: "position", yPercent: "position", scale: "scale", scaleX: "scale", scaleY: "scale", rotation: "rotation", rotate: "rotation", rotationZ: "rotation",
    opacity: "opacity", autoAlpha: "opacity", color: "color", backgroundColor: "backgroundColor", filter: "blur",
    transformOrigin: "anchor", rotationX: "tiltX", rotateX: "tiltX", rotationY: "tiltY", rotateY: "tiltY", z: "depth", transformPerspective: "persp", skewX: "skew", skewY: "skew" };
  const KF_3D = ["tiltX", "tiltY", "depth", "persp"];
  /** Is the 3D group shown: a 3D tween or key on the element, a perspective or preserve-3d on it or up to its scene, or "Add 3D". */
  function ec3d(ly, tracks) {
    if ((S.ec3d || {})[ly.key] || KF_3D.some((p) => tracks[p]) || tracks.skew) return true;
    for (let n = ly.el; n && n.nodeType === 1; n = n.parentElement) { const cs = getComputedStyle(n); if (cs.perspective !== "none" || cs.transformStyle === "preserve-3d") return true; if (n.hasAttribute("data-composition-id")) break; }
    return false;
  }
  /** The CSS perspective the element is seen through (its parent's, skipping our wrapper), in px, or 0. */
  const parentPersp = (el) => { let p = el.parentElement; if (p && p.hasAttribute("data-scrubline-wrap")) p = p.parentElement; const v = p ? getComputedStyle(p).perspective : "none"; return v === "none" ? 0 : parseFloat(v) || 0; };
  const kfKind = (e) => (e === "hold" ? "hold" : Array.isArray(e) ? "bez" : !e || e === "linear" || e === "none" ? "lin" : /\.inOut$/.test(e) ? "io" : /\.in$/.test(e) ? "in" : /\.out$/.test(e) ? "out" : "bez");
  const KF_KIND_NAME = { lin: "linear", bez: "bezier", in: "ease in", out: "ease out", io: "ease in/out", hold: "hold" };
  const kfStrength = (e) => { const m = typeof e === "string" && e.match(/^power(\d)/); return m ? +m[1] : 2; };
  const kfRound = (p, v) => (Array.isArray(v) ? v.map((x) => +(+x).toFixed((EC_P[p] || {}).rnd || (p === "scale" ? 4 : 2))) : typeof v === "number" ? +v.toFixed(p === "opacity" ? 4 : 3) : v);
  const sameV = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const ecMount = (ly) => S.mounts.find((x) => x.cid === ly.scene);
  /** A property's live value on the element (what's drawn now). */
  function kfRead(el, p) {
    if (el && el.__slo) { const v = window.ScrublineRuntime.objGet(window.ScrublineRuntime.objTarget(el), p); return v == null ? (p === "fov" ? 40 : [0, 0, 0]) : kfRound(p, v); }
    const gs = window.gsap, gp = (k) => +gs.getProperty(el, k) || 0, RT = window.ScrublineRuntime;
    if (p === "position") return [+(gp("x") + gp("xPercent") * el.offsetWidth / 100).toFixed(2), +(gp("y") + gp("yPercent") * el.offsetHeight / 100).toFixed(2)];
    if (p === "scale") { const sx = +(+gs.getProperty(el, "scaleX")).toFixed(4), sy = +(+gs.getProperty(el, "scaleY")).toFixed(4); return sx === sy ? sx : [sx, sy]; }
    if (p === "rotation") return +gp("rotation").toFixed(3);
    if (p === "anchor") { const o = (getComputedStyle(el).transformOrigin || "").split(" ").map(parseFloat), r = el.getBoundingClientRect(), w = el.offsetWidth || r.width || 1, h = el.offsetHeight || r.height || 1; return [+((o[0] || 0) / w * 100).toFixed(2), +((o[1] || 0) / h * 100).toFixed(2)]; }
    if (p === "tiltX" || p === "tiltY") return +gp(p === "tiltX" ? "rotationX" : "rotationY").toFixed(3);
    if (p === "depth") return +gp("z").toFixed(2);
    if (p === "persp") return +gp("transformPerspective").toFixed(1);
    if (p === "skew") return [+gp("skewX").toFixed(2), +gp("skewY").toFixed(2)];
    if (p === "opacity") { const o = gs.getProperty(el, "opacity"); return +(+(o === "" || o == null ? 1 : o)).toFixed(4); }
    if (EC_P[p] && EC_P[p].dflt != null || p === "blur") {                  // an adjustment: its function in the computed filter, else its neutral value
      const f = RT.fParse(getComputedStyle(el).filter).find(([n]) => FILTER_OF[n] === p); if (!f) return EC_P[p].dflt || 0;
      const x = parseFloat(f[1]) || 0; return +(/%/.test(f[1]) ? x / 100 : /turn/.test(f[1]) ? x * 360 : /rad/.test(f[1]) ? x * 180 / Math.PI : x).toFixed(4);
    }
    const cs = getComputedStyle(el); return RT.hexOf(RT.rgba(p === "color" ? cs.color : cs.backgroundColor));
  }
  /** The scene's own keyframes for an element: two per tween (its start and its end) on each property it animates,
   *  sampled by rendering the scene's timeline at those times. Properties with a keyframes override are left out. */
  function kfDerive(ly) {
    S.kfCache ||= new Map(); if (S.kfCache.has(ly.key)) return S.kfCache.get(ly.key);
    const out = {}, m = ecMount(ly), tl = m && window.__timelines[m.cid], el = ly.el || ly.obj, RT = window.ScrublineRuntime, mine = fov("keyframes")[ly.key] || {};
    if (!tl || !el || !tl.getChildren) { S.kfCache.set(ly.key, out); return out; }
    const segs = {};
    for (const tw of tl.getChildren(true, true, false)) {
      if (RT.ours(tw)) continue; let tg = []; try { tg = tw.targets(); } catch {}
      const oh = ly.obj && tg.map((x) => objHit(m.cid, x)).find((o) => o && "@" + o.id === ly.id);
      if (ly.obj ? !oh : !tg.includes(el)) continue;
      const sp = RT.absSpan(tw, tl), v = tw.vars || {}, names = new Set([...Object.keys(v), ...Object.keys(v.startAt || {})]);
      if (Array.isArray(v.keyframes)) for (const k of v.keyframes) for (const n of Object.keys(k || {})) names.add(n);
      let ease = typeof v.ease === "string" ? v.ease : v.ease ? "power1.inOut" : "power1.out";
      if (ease === "none") ease = "linear";
      const props = oh ? new Set(oh.sub ? [OBJ_SUB[oh.sub]] : names.has("fov") ? ["fov"] : []) : new Set([...names].flatMap((n) => (n === "filter" ? filterProps(String(v.filter || "") + " " + String((v.startAt || {}).filter || "")) : [KF_VAR[n]])).filter(Boolean));
      for (const p of props) if (!mine[p]) (segs[p] ||= []).push({ s: sp.s, e: sp.e, ease });
    }
    const t0 = tl.time(), samples = new Map(), at = (t) => { t = +t.toFixed(4); if (!samples.has(t)) { tl.time(t, true); const o = {}; for (const p of Object.keys(segs)) o[p] = kfRead(el, p); samples.set(t, o); } return samples.get(t); };
    for (const [p, list] of Object.entries(segs)) {
      const keys = [];
      for (const sg of list.sort((a, b) => a.s - b.s || a.e - b.e)) {
        const k0 = keys.find((k) => Math.abs(k.t - sg.s) < 1e-3); if (k0) k0.ease = sg.ease; else keys.push({ t: sg.s, ease: sg.ease });
        if (!keys.some((k) => Math.abs(k.t - sg.e) < 1e-3)) keys.push({ t: sg.e });
      }
      keys.sort((a, b) => a.t - b.t);
      for (const k of keys) { k.t = +k.t.toFixed(4); k.v = kfRound(p, at(k.t)[p]); }
      keys.forEach((k, i) => { if (k.ease == null && keys[i + 1]) k.ease = sameV(k.v, keys[i + 1].v) ? "linear" : "hold"; });
      if ((p === "anchor" || p === "persp") && keys.every((k) => sameV(k.v, keys[0].v))) continue;   // set once (a from's transformOrigin): a value, not an animation
      out[p] = keys;
    }
    if (samples.size) tl.time(t0, true);
    S.kfCache.set(ly.key, out); return out;
  }
  /** Every property's keys for an element: { prop: { keys, edited } } (edited = an override, else the scene's own). */
  function kfTracks(ly) {
    const K = fov("keyframes")[ly.key] || {}, D = kfDerive(ly), out = {};
    for (const p of Object.keys(EC_P)) { const k = K[p]; if (Array.isArray(k) && k.length) out[p] = { keys: k.slice().sort((a, b) => a.t - b.t), edited: true }; else if (D[p] && D[p].length) out[p] = { keys: D[p], edited: false }; }
    return out;
  }
  /** Play this format's keyframes: (re)install the runtime's drivers on every scene timeline. After applyTiming (it re-sorts tweens). */
  function applyKeyframes() {
    S.kfCache = new Map();
    const RT = window.ScrublineRuntime, by = new Map();
    for (const [k, props] of Object.entries(fov("keyframes"))) {
      const el = idOfKey(k)[0] === "@" ? RT.objRef(sceneOfKey(k), idOfKey(k).slice(1)) : elOfKey(k); if (!el || !props || typeof props !== "object") continue; const o = {};
      for (const [p, keys] of Object.entries(props)) if ((RT.KF_PROPS[p] || (el.__slo && RT.OBJ_PROPS[p])) && Array.isArray(keys) && keys.length) o[p] = keys.map((x) => ({ ...x }));
      if (!Object.keys(o).length) continue; const c = sceneOfKey(k); if (!by.has(c)) by.set(c, new Map()); by.get(c).set(el, o);
    }
    for (const m of S.allMounts || S.mounts) {
      const tl = window.__timelines[m.cid]; if (!tl || !tl.getChildren) continue;
      const map = by.get(m.cid) || new Map(); RT.objOffsets(map, objOffs(m.cid), m.cid);
      if (!map.size && !(tl.__slkf && tl.__slkf.map.size)) continue;
      RT.keyframes(tl, map, window.gsap);
    }
  }
  /** This scene's object offsets (transform "scene:@id"), keyed "@id"; applyOverrides re-installs the drivers when they change. */
  const objOffs = (cid) => Object.fromEntries(Object.entries(fov("transform")).filter(([k]) => sceneOfKey(k) === cid && idOfKey(k)[0] === "@").map(([k, v]) => [idOfKey(k), v]));
  /** Write one property's keys (null: back to the scene's own animation); live, saved unless save is false (a drag in progress). */
  function kfWrite(key, p, keys, { save = true, group = null } = {}) {
    const K = { ...fov("keyframes") }, e = { ...(K[key] || {}) };
    if (keys == null) delete e[p];
    else e[p] = keys.slice().sort((a, b) => a.t - b.t).map((k) => { const o = { t: +Math.max(0, +k.t).toFixed(4), v: kfRound(p, k.v) }; if (k.ease != null && k.ease !== "linear") o.ease = k.ease; return o; });
    if (e._preset) { const h = { ...e._preset }; for (const sl of Object.keys(h)) if (!PRESET[(h[sl] || {}).id] || PRESET[h[sl].id].props.includes(p)) delete h[sl]; if (Object.keys(h).length) e._preset = h; else delete e._preset; }   // edited: no longer the preset
    if (Object.keys(e).some((x) => x !== "_preset")) K[key] = e; else delete K[key];
    setFov("keyframes", K); applyKeyframes();
    if (save) saveOverrides({ group }); else applyOverrides();
    renderEC(); renderTimelineSoon();
  }
  const ecLy = () => { const ly = selItem(); return ly && (ly.el || (ly.obj && !ly.ro)) && ly.scene && S.mounts.some((m) => m.cid === ly.scene) ? ly : null; };
  /** The element's span in scene time (a still image with no animation: its whole scene). */
  const lySpan = (ly) => { const m = ecMount(ly) || { start: 0, dur: 0 }; return ly.a != null ? { a: ly.a - m.start, b: ly.b - m.start } : { a: 0, b: m.dur > 0 ? m.dur : 1 }; };
  const ecLocal = (ly) => S.cur - ((ecMount(ly) || {}).start || 0);
  /** The keys of a property, ready to edit (the scene's own, copied, when there's no override yet). */
  const ecKeys = (ly, p) => ((kfTracks(ly)[p] || {}).keys || []).map((k) => ({ ...k, v: Array.isArray(k.v) ? k.v.slice() : k.v }));
  /** The time window the track shows (scene seconds): the layer, its keys and a margin, zoomed about the playhead. */
  function ecWindow(ly, tracks) {
    const m = ecMount(ly), dur = m && m.dur > 0 ? m.dur : Math.max(ly.b - (m ? m.start : 0), 1);
    let { a, b } = lySpan(ly);
    for (const t of Object.values(tracks)) for (const k of t.keys) { a = Math.min(a, k.t); b = Math.max(b, k.t); }
    const pad = Math.max(0.1, (b - a) * 0.08); a = Math.max(0, a - pad); b = Math.min(Math.max(dur, b), b + pad);
    const z = S.ecZoom || 1;
    if (z > 1) { const c = clamp(ecLocal(ly), a, b), w = (b - a) / z; a = Math.max(0, c - w / 2); b = a + w; }
    if (b - a < 0.05) b = a + 0.05;
    return { a, b };
  }
  const ecRows = (ly, tracks) => {
    const out = [], three = ec3d(ly, tracks);
    for (const [g, name, props] of EC_GROUPS) {
      if (g === "3d" && !three) continue;
      const ps = props.filter((p) => !!EC_P[p].obj === !!ly.obj && (!EC_P[p].cam || ly.okind === "camera")).filter((p) => tracks[p] || (p === "color" ? ly.kind === "text" || !!(ly.el && textOf(ly.el)) : p === "backgroundColor" ? !!(ly.el && RT_hasBg(ly.el)) : true));
      if (!ps.length) continue;
      out.push({ g, name, props: ps, open: (S.ecOpen || {})[g] ?? (g !== "effects" || ps.some((p) => tracks[p])) });
    }
    return out;
  };
  /** Scale as width and height apart: chosen with the link button, else when a key is already non-uniform. */
  const ecUnlinked = (ly, keys) => (S.ecUnlink || {})[ly.key] ?? (keys || []).some((k) => Array.isArray(k.v));
  const RT_hasBg = (el) => { const c = getComputedStyle(el).backgroundColor; return !!c && c !== "transparent" && !/rgba\(.*,\s*0\)$/.test(c); };
  const SVG_SW = (on) => `<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">${on ? `<circle cx="8" cy="9" r="6" fill="currentColor"/><path d="M8 9V6" stroke="var(--sl-surface-1)" stroke-width="1.6" stroke-linecap="round"/>` : `<circle cx="8" cy="9" r="5.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 9V6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>`}<path d="M6.5 1.5h3M8 3.5v-2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;
  const SVG_NAV = { prev: `<svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true"><path d="M9 3 4.5 7 9 11Z" fill="currentColor"/></svg>`, next: `<svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true"><path d="M5 3 9.5 7 5 11Z" fill="currentColor"/></svg>`,
    add: (on) => `<svg viewBox="-7 -7 14 14" width="12" height="12" aria-hidden="true"><path d="M0-4.5 4.5 0 0 4.5-4.5 0Z" fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.3"/></svg>` };
  const fmtVal = (p, v) => { const d = EC_P[p]; if (v == null) return ""; if (d.kind === "col") return String(v).toUpperCase(); if (d.kind === "v3") return v.map((x) => fmtN(x * (d.k || 1), d.dp)).join(", ") + (d.unit ? " " + d.unit : ""); if (Array.isArray(v)) return v.map((x) => fmtN(x * (d.k || 1), d.dp)).join(", ") + (d.unit && p !== "position" ? " " + d.unit : ""); return fmtN(v * (d.k || 1), d.dp) + (d.unit ? " " + d.unit : ""); };
  /** Effect Controls for the selected element, into #scrubline-ec (the inspector's group holds the box). */
  function renderEC() {
    const box = $("scrubline-ec"); if (!box) return;
    const ly = ecLy(); if (!ly || !grpOpen("kf", false)) { box.innerHTML = ""; return; }
    const tracks = kfTracks(ly), W = ecWindow(ly, tracks), rows = ecRows(ly, tracks), loc = ecLocal(ly), dis = S.canEdit ? "" : " disabled", FR = 1 / FPS, three = rows.some((r) => r.g === "3d");
    const sel = S.ecSel && S.ecSel.key === ly.key ? S.ecSel.items : [];
    const isSel = (p, i) => sel.some((s) => s.p === p && s.i === i);
    const pct = (t) => ((t - W.a) / (W.b - W.a)) * 100;
    let L = `<div class="scrubline-ec__ruler-sp"></div>`, R = "";
    const step = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30].find((s) => (W.b - W.a) / s <= 7) || 60;
    let ticks = ""; for (let t = Math.ceil(W.a / step) * step; t <= W.b + 1e-6; t += step) ticks += `<span class="scrubline-ec__tick" style="left:${pct(t)}%"><span>${fmtN(t + (S.ecFilm ? (ecMount(ly) || {}).start || 0 : 0), step < 0.1 ? 2 : step < 1 ? 2 : 1)}</span></span>`;
    for (let t = Math.ceil(W.a / (step / 2)) * (step / 2); t <= W.b + 1e-6; t += step / 2) ticks += `<i class="scrubline-ec__mtick" style="left:${pct(t)}%"></i>`;
    R += `<div class="scrubline-ec__ruler" data-ec-ruler title="Click or drag to move the playhead">${ticks}</div>`;
    const { a: sa, b: sb } = lySpan(ly);
    let nKeys = 0, nEd = 0;
    for (const row of rows) {
      const ed = row.props.filter((p) => tracks[p] && tracks[p].edited).length;
      L += `<div class="scrubline-ec__row is-grp"><button type="button" class="scrubline-ec__tw" data-ec-grp="${row.g}" aria-expanded="${row.open}">${row.open ? "▾" : "▸"} ${esc(row.name)}</button>${row.g === "motion" && !three && S.canEdit ? `<button type="button" class="sl-link t-caption scrubline-ec__add3d" data-ec-3d title="Show Tilt X, Tilt Y, Depth, Perspective and Skew">Add 3D</button>` : ""}${ed ? `<span class="scrubline-ec__fx" title="${plural(ed, "property", "properties")} with edited keyframes">fx</span>${S.canEdit ? `<button type="button" class="scrubline-ec__rs" data-ec-rgrp="${row.g}" title="Reset ${esc(row.name)} to the scene's own animation" aria-label="Reset ${esc(row.name)}">${icon("i-reset")}</button>` : ""}` : ""}</div>`;
      const sum = new Map(); for (const p of row.props) for (const k of (tracks[p] || { keys: [] }).keys) sum.set(k.t.toFixed(3), k.t);
      R += `<div class="scrubline-ec__lane is-grp">${row.open ? "" : [...sum.values()].map((t) => `<i class="scrubline-ec__sum" style="left:${pct(t)}%"></i>`).join("")}</div>`;
      if (!row.open) continue;
      for (const p of row.props) {
        const d = EC_P[p], tr = tracks[p], keys = tr ? tr.keys : [], anim = keys.length > 0, v0 = anim ? window.ScrublineRuntime.kfAt(keys, loc, window.gsap) : kfRead(ly.el || ly.obj, p), v = p === "opacity" ? clamp(v0, 0, 1) : v0;   // opacity draws clamped (an overshooting ease)
        nKeys += keys.length; if (tr && tr.edited) nEd += keys.length;
        const on = keys.findIndex((k) => Math.abs(k.t - loc) < FR / 2), prev = [...keys].reverse().find((k) => k.t < loc - FR / 2), next = keys.find((k) => k.t > loc + FR / 2);
        const label = p === "color" && ly.kind !== "text" ? "Colour" : p === "rotation" && three ? "Rotation (Z)" : d.label, gopen = S.ecGraph === p && d.kind !== "col";
        let val;
        if (d.kind === "col") { const hx = /^#[0-9a-f]{6}/i.test(v) ? String(v).slice(0, 7) : "#000000"; val = `<label class="scrubline-ec__col"><input type="color" data-ec-col="${p}" value="${esc(hx.toLowerCase())}" aria-label="${esc(label)}"${dis}><span class="t-mono">${esc(String(v).toUpperCase())}</span></label>`; }
        else if (d.kind === "pos" || (p === "scale" && ecUnlinked(ly, keys))) {        // two numbers: X Y (position, anchor, skew), W H (scale, unlinked)
          const vv = Array.isArray(v) ? v : [v, v], ax2 = p === "scale" ? ["W", "H"] : ["X", "Y"];
          val = [0, 1].map((ax) => `<input class="scrubline-ec__val" data-ec-val="${p}" data-ax="${ax}" inputmode="decimal" value="${esc(fmtN(vv[ax] * (d.k || 1), d.dp))}" aria-label="${esc(label)} ${ax2[ax]}"${dis}>`).join("") + (p !== "position" ? `<span class="scrubline-ec__u">${esc(d.unit)}</span>` : "");
        }
        else if (d.kind === "v3") val = [0, 1, 2].map((ax) => `<input class="scrubline-ec__val is-v3" data-ec-val="${p}" data-ax="${ax}" inputmode="decimal" value="${esc(fmtN(v[ax] * (d.k || 1), d.dp))}" aria-label="${esc(label)} ${"XYZ"[ax]}"${dis}>`).join("") + (d.unit ? `<span class="scrubline-ec__u">${esc(d.unit)}</span>` : "");
        else if (p === "persp" && !anim && !v) { const pp = parentPersp(ly.el); val = `<input class="scrubline-ec__val" data-ec-val="${p}" inputmode="decimal" value="" placeholder="None" aria-label="${esc(label)}: set on this element"${dis}><span class="scrubline-ec__u" title="${pp ? `From the parent: ${fmtN(pp, 0)} px (type a value to set one on this element)` : "None"}">${pp ? `↑ ${fmtN(pp, 0)}` : esc(d.unit)}</span>`; }
        else val = `<input class="scrubline-ec__val" data-ec-val="${p}" inputmode="decimal" value="${esc(fmtN((Array.isArray(v) ? v[0] : v) * (d.k || 1), d.dp))}" aria-label="${esc(label)}"${dis}><span class="scrubline-ec__u">${esc(d.unit || "")}</span>`;
        if (p === "scale") val += `<button type="button" class="scrubline-ec__link${ecUnlinked(ly, keys) ? "" : " is-on"}" data-ec-link="${esc(ly.key)}" aria-pressed="${!ecUnlinked(ly, keys)}" title="${ecUnlinked(ly, keys) ? "Width and height apart: click to link them" : "Uniform: click to set width and height apart"}"${dis}><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6.5 9.5 9.5 6.5M7 4.5l1.2-1.2a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5l-1.2 1.2a2.5 2.5 0 0 1-3.5-3.5L5.5 8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></button>`;
        L += `<div class="scrubline-ec__row${S.ecProp === p ? " is-on" : ""}" data-ec-row="${p}">
          ${d.kind !== "col" ? `<button type="button" class="scrubline-ec__tw2" data-ec-graph="${p}" aria-expanded="${gopen}" title="${gopen ? "Hide" : "Show"} the value graph">${gopen ? "▾" : "▸"}</button>` : `<span class="scrubline-ec__tw2"></span>`}
          <button type="button" class="scrubline-ec__sw${anim ? " is-on" : ""}" data-ec-sw="${p}" aria-pressed="${anim}" title="${anim ? "Animated: click to remove its keyframes" : "Click to animate " + esc(label.toLowerCase())}"${dis}>${SVG_SW(anim)}</button>
          <span class="scrubline-ec__nm${d.kind === "col" ? "" : " is-scrub"}" data-ec-scrub="${p}" title="${esc(label)}${d.kind === "col" ? "" : " · drag to change · Shift ×10 · Alt fine"}">${esc(label)}</span>
          <span class="scrubline-ec__v">${val}</span>
          <span class="scrubline-ec__nav">${anim ? `<button type="button" data-ec-prev="${p}" aria-label="Previous ${esc(label)} keyframe" title="Previous keyframe"${prev ? "" : " disabled"}>${SVG_NAV.prev}</button><button type="button" data-ec-key="${p}" class="${on >= 0 ? "is-on" : ""}" aria-label="${on >= 0 ? "Remove" : "Add"} ${esc(label)} keyframe at the playhead" title="${on >= 0 ? "Remove" : "Add"} keyframe (Alt+K)"${dis}>${SVG_NAV.add(on >= 0)}</button><button type="button" data-ec-next="${p}" aria-label="Next ${esc(label)} keyframe" title="Next keyframe"${next ? "" : " disabled"}>${SVG_NAV.next}</button>` : ""}</span>
          ${tr && tr.edited && S.canEdit ? `<span class="sl-dot sl-dot--hollow scrubline-ec__ed" title="Edited" style="color:var(--sl-status-unsaved)"></span><button type="button" class="scrubline-ec__rs" data-ec-reset="${p}" title="Back to the scene's own animation" aria-label="Reset ${esc(label)}">${icon("i-reset")}</button>` : `<span class="scrubline-ec__rs"></span>`}</div>`;
        const segs = keys.slice(0, -1).map((k, i) => { const a = pct(k.t), b = pct(keys[i + 1].t); return `<i class="scrubline-ec__seg${k.ease === "hold" ? " is-hold" : ""}" style="left:${a}%;width:${Math.max(0, b - a)}%"></i>`; }).join("");
        const glyphs = keys.map((k, i) => {
          const kk = kfKind(k.ease), col = d.kind === "col" ? ` style="--kf:${esc(String(k.v).slice(0, 7))}"` : "";
          return `<button type="button" class="scrubline-kf is-${kk}${isSel(p, i) ? " is-sel" : ""}${tr.edited ? "" : " is-src"}" data-kf="${p}" data-i="${i}" style="left:${pct(k.t)}%"${dis ? " tabindex=\"-1\"" : ""} aria-label="${esc(label)} keyframe at ${k.t.toFixed(2)} seconds, ${esc(fmtVal(p, k.v))}, ${KF_KIND_NAME[kk]}${tr.edited ? "" : " (from the scene)"}" title="${esc(label)} · ${k.t.toFixed(2)} s · ${esc(fmtVal(p, k.v))} · ${KF_KIND_NAME[kk]}"><span${col}></span></button>`;
        }).join("");
        R += `<div class="scrubline-ec__lane kf-${p}${S.ecProp === p ? " is-on" : ""}" data-ec-lane="${p}">${segs}${glyphs}</div>`;
        if (gopen) { L += `<div class="scrubline-ec__row is-graph"><span class="t-caption c-3">${esc(label)} · value</span></div>`; R += ecGraph(ly, p, keys, W, tr && tr.edited); }
      }
    }
    if (!rows.length) L += `<div class="scrubline-ec__row"><span class="t-caption c-3">Nothing on this element can be keyframed.</span></div>`;
    const ph = loc >= W.a && loc <= W.b ? `<i class="scrubline-ec__ph" style="left:${pct(loc)}%"></i>` : "";
    const span = `<i class="scrubline-ec__out" style="left:0;width:${Math.max(0, pct(sa))}%"></i><i class="scrubline-ec__out" style="left:${Math.min(100, pct(sb))}%;right:0"></i>`;
    box.innerHTML = `<p class="t-mono c-3 scrubline-ec__sub">${esc(ly.key)} · ${S.fmt.id} · ${plural(nKeys, "keyframe")}${nEd ? ` · ${nEd} edited` : ""}${S.canEdit ? "" : " · view only"}</p>
      <div class="scrubline-ec__grid" tabindex="-1"><div class="scrubline-ec__props">${L}</div><div class="scrubline-ec__track" data-ec-track>${span}${R}${ph}</div></div>
      <div class="scrubline-ec__foot"><span class="t-mono">${fmtN(loc, 2)} s</span><span class="c-3">${S.ecFilm ? "film time" : "scene time"}</span><span class="scrubline-ml"></span>
        <button type="button" class="sl-link t-caption" data-ec-film>${S.ecFilm ? "Scene time" : "Film time"}</button>
        ${S.canEdit && nEd ? `<button type="button" class="sl-btn sl-btn--sm sl-btn--quiet" data-ec-resetall>Reset all keyframes</button>` : ""}
        <button type="button" class="sl-btn sl-btn--sm sl-btn--icon" data-ec-zoom="-1" aria-label="Zoom out" title="Zoom out"${(S.ecZoom || 1) <= 1 ? " disabled" : ""}>−</button><button type="button" class="sl-btn sl-btn--sm sl-btn--icon" data-ec-zoom="1" aria-label="Zoom in" title="Zoom in">+</button></div>
      <p class="t-caption c-3 scrubline-ec__help">${S.canEdit ? "Click a property's stopwatch to animate it; change a value to set a keyframe at the playhead. Drag keyframes; right-click for interpolation. K / Shift+K: next / previous keyframe, Delete removes, ←/→ nudge a frame." : "View only."}</p>`;
    box.dataset.key = ly.key; box.dataset.wa = W.a; box.dataset.wb = W.b;
    wireEC(box, ly);
  }
  /** A property's value graph (numbers only; position draws X and Y): the curve the runtime plays, its keys, bezier handles. */
  function ecGraph(ly, p, keys, W, edited) {
    const H = 96, d = EC_P[p], pos = d.kind === "pos" || keys.some((k) => Array.isArray(k.v)), series = vecN(d) === 3 ? [0, 1, 2] : pos ? [0, 1] : [null];
    if (!keys.length) return `<div class="scrubline-ec__lane is-graph"></div>`;
    const RT = window.ScrublineRuntime, val = (v, ax) => (ax == null || !Array.isArray(v) ? +v : +v[ax]) * (d.k || 1);
    let lo = Infinity, hi = -Infinity; const N = 120, pts = series.map(() => []);
    for (let i = 0; i <= N; i++) { const t = W.a + (W.b - W.a) * i / N, v = RT.kfAt(keys, t, window.gsap); series.forEach((ax, j) => { const y = val(v, ax); pts[j].push([i / N, y]); lo = Math.min(lo, y); hi = Math.max(hi, y); }); }
    if (hi - lo < 1e-6) { lo -= 1; hi += 1; } const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
    const X = (t) => ((t - W.a) / (W.b - W.a)) * 100, Y = (y) => (1 - (y - lo) / (hi - lo)) * H;
    let svg = series.map((ax, j) => `<polyline class="scrubline-ec__curve${ax === 1 ? " is-y" : ax === 2 ? " is-z" : ""}" vector-effect="non-scaling-stroke" points="${pts[j].map(([x, y]) => `${(x * 100).toFixed(2)},${Y(y).toFixed(2)}`).join(" ")}"/>`).join("");
    let dots = "";
    keys.forEach((k, i) => series.forEach((ax) => { dots += `<i class="scrubline-ec__dot" data-gk="${i}" data-ax="${ax == null ? "" : ax}" style="left:${X(k.t)}%;top:${Y(val(k.v, ax))}px" title="${k.t.toFixed(2)} s · ${esc(fmtVal(p, k.v))}${edited || S.canEdit ? " · drag up or down to change" : ""}"></i>`; }));
    keys.slice(0, -1).forEach((k, i) => {                              // bezier handles, on segments with a cubic-bezier ease
      if (!Array.isArray(k.ease)) return; const n = keys[i + 1], [x1, y1, x2, y2] = k.ease;
      series.forEach((ax) => { const v0 = val(k.v, ax), v1 = val(n.v, ax), hx = (u) => X(k.t + (n.t - k.t) * u), hy = (u) => Y(v0 + (v1 - v0) * u);
        svg += `<line class="scrubline-ec__hl" vector-effect="non-scaling-stroke" x1="${X(k.t)}" y1="${Y(v0)}" x2="${hx(x1)}" y2="${hy(y1)}"/><line class="scrubline-ec__hl" vector-effect="non-scaling-stroke" x1="${X(n.t)}" y1="${Y(v1)}" x2="${hx(x2)}" y2="${hy(y2)}"/>`;
        dots += `<i class="scrubline-ec__hd" data-gh="${i}" data-hn="1" data-ax="${ax == null ? "" : ax}" style="left:${hx(x1)}%;top:${hy(y1)}px" title="Bezier handle: drag to shape the ease"></i><i class="scrubline-ec__hd" data-gh="${i}" data-hn="2" data-ax="${ax == null ? "" : ax}" style="left:${hx(x2)}%;top:${hy(y2)}px" title="Bezier handle: drag to shape the ease"></i>`; });
    });
    return `<div class="scrubline-ec__lane is-graph" data-ec-graphlane="${p}" data-lo="${lo}" data-hi="${hi}"><span class="scrubline-ec__gy t-mono">${esc(fmtN(hi - pad, 2))}</span><span class="scrubline-ec__gy is-lo t-mono">${esc(fmtN(lo + pad, 2))}</span><svg viewBox="0 0 100 ${H}" preserveAspectRatio="none">${svg}</svg>${dots}</div>`;
  }
  const ecSeekKey = (ly, t) => { if (S.playing) pause(); seek(((ecMount(ly) || {}).start || 0) + t); };
  /** Set the value at the playhead: with keys, a key there (added or updated); without, one key (the value holds). */
  function ecSetValue(ly, p, v, { save = true } = {}) {
    const keys = ecKeys(ly, p), loc = Math.max(0, ecLocal(ly)), i = keys.findIndex((k) => Math.abs(k.t - loc) < 0.5 / FPS);
    if (i >= 0) keys[i].v = v; else { const prev = [...keys].reverse().find((k) => k.t < loc); keys.push({ t: +loc.toFixed(4), v, ease: prev ? prev.ease : undefined }); }
    kfWrite(ly.key, p, keys, { save });
  }
  function ecToggleKey(ly, p) {
    const keys = ecKeys(ly, p), loc = Math.max(0, ecLocal(ly)), i = keys.findIndex((k) => Math.abs(k.t - loc) < 0.5 / FPS);
    if (i >= 0) { keys.splice(i, 1); S.ecSel = null; if (!keys.length) { const tr = kfTracks(ly)[p]; return kfWrite(ly.key, p, tr && !tr.edited ? [{ t: +loc.toFixed(4), v: kfRead(ly.el || ly.obj, p) }] : null); } return kfWrite(ly.key, p, keys); }
    const v = keys.length ? window.ScrublineRuntime.kfAt(keys, loc, window.gsap) : kfRead(ly.el || ly.obj, p), prev = [...keys].reverse().find((k) => k.t < loc);
    keys.push({ t: +loc.toFixed(4), v: Array.isArray(v) ? v.slice() : v, ease: prev ? prev.ease : undefined });
    kfWrite(ly.key, p, keys);
  }
  /** The stopwatch: on adds a key at the playhead; off (after a confirm) removes every key and keeps the value at the playhead. */
  function ecStopwatch(ly, p) {
    const tr = kfTracks(ly)[p];
    if (!tr) { const v = kfRead(ly.el || ly.obj, p); return kfWrite(ly.key, p, [{ t: +Math.max(0, ecLocal(ly)).toFixed(4), v }]); }
    const loc = ecLocal(ly), v = window.ScrublineRuntime.kfAt(tr.keys, loc, window.gsap), label = EC_P[p].label;
    confirmDlg({ title: `Remove all ${tr.keys.length} ${label} keyframes?`, text: `The value at the playhead (${fmtVal(p, v)}) is kept for the whole element. Undo (⌘Z) brings them back.`, ok: "Remove keyframes" },
      () => kfWrite(ly.key, p, [{ t: +Math.max(0, loc).toFixed(4), v: Array.isArray(v) ? v.slice() : v }]));
  }
  function confirmDlg({ title: tt, text, ok }, yes) {
    const d = document.createElement("div"); d.className = "scrubline-ec__dlg sl-panel"; d.setAttribute("role", "alertdialog"); d.setAttribute("aria-modal", "true");
    d.innerHTML = `<b class="t-title-m">${esc(tt)}</b><p class="t-body-s c-2">${esc(text)}</p><div class="scrubline-acts"><button type="button" class="sl-btn sl-btn--sm sl-btn--primary" data-ok>${esc(ok)}</button><button type="button" class="sl-btn sl-btn--sm" data-no>Cancel</button></div>`;
    const close = () => { d.remove(); document.removeEventListener("keydown", key, true); };
    const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); close(); } };
    d.querySelector("[data-ok]").addEventListener("click", () => { close(); yes(); });
    d.querySelector("[data-no]").addEventListener("click", close);
    document.addEventListener("keydown", key, true); root.appendChild(d); d.querySelector("[data-ok]").focus();
  }
  /** The keyframe context menu: interpolation, ease strength, go to, delete. */
  function ecMenu(ly, x, y) {
    document.querySelectorAll(".scrubline-ec__menu").forEach((n) => n.remove());
    const items = (S.ecSel && S.ecSel.items) || []; if (!items.length) return;
    const tracks = kfTracks(ly), first = items[0], k0 = tracks[first.p] && tracks[first.p].keys[first.i]; if (!k0) return;
    const kind = kfKind(k0.ease), str = kfStrength(k0.ease), G = { lin: "linear", bez: "bezier", in: "in", out: "out", io: "io", hold: "hold" };
    const opt = (id, label) => `<button type="button" role="menuitemradio" aria-checked="${G[kind] === id}" data-mi="${id}"${S.canEdit ? "" : " disabled"}><i class="scrubline-kf is-${id === "linear" ? "lin" : id === "bezier" ? "bez" : id}"><span></span></i>${esc(label)}${G[kind] === id ? `<span class="scrubline-ml">✓</span>` : ""}</button>`;
    const mn = document.createElement("div"); mn.className = "scrubline-ec__menu"; mn.setAttribute("role", "menu");
    mn.innerHTML = `<div class="scrubline-ec__mh">${items.length > 1 ? plural(items.length, "keyframe") : `${esc(EC_P[first.p].label)} · ${k0.t.toFixed(2)} s · ${esc(fmtVal(first.p, k0.v))}`}</div><div class="scrubline-ec__mh">Temporal interpolation</div>
      ${opt("linear", "Linear")}${opt("bezier", "Bezier")}${opt("in", "Ease In")}${opt("out", "Ease Out")}${opt("io", "Ease In/Out")}${opt("hold", "Hold")}
      <hr><div class="scrubline-ec__mh">Ease strength</div><div class="scrubline-ec__str">${[1, 2, 3, 4].map((n) => `<button type="button" data-ms="${n}" aria-pressed="${["in", "out", "io"].includes(kind) && str === n}"${S.canEdit && ["in", "out", "io"].includes(kind) ? "" : " disabled"}>${["Light", "Medium", "Strong", "Extreme"][n - 1]}</button>`).join("")}</div>
      <hr><button type="button" data-mg>Go to keyframe</button><button type="button" data-md${S.canEdit ? "" : " disabled"}>Delete<span class="scrubline-ml t-mono">⌫</span></button>`;
    root.appendChild(mn);
    const r = mn.getBoundingClientRect(); mn.style.left = Math.min(x, innerWidth - r.width - 8) + "px"; mn.style.top = Math.min(y, innerHeight - r.height - 8) + "px";
    const close = () => { mn.remove(); document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", esck, true); };
    const out = (e) => { if (!mn.contains(e.target)) close(); }, esck = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    setTimeout(() => { document.addEventListener("pointerdown", out, true); document.addEventListener("keydown", esck, true); });
    const easeFor = (id, s) => (id === "linear" ? "linear" : id === "hold" ? "hold" : id === "bezier" ? [0.33, 0, 0.67, 1] : `power${s}.${id === "io" ? "inOut" : id}`);
    const apply = (fn) => { const byP = {}; for (const it of items) (byP[it.p] ||= []).push(it.i); for (const [p, idx] of Object.entries(byP)) { const keys = ecKeys(ly, p); idx.forEach((i) => { if (keys[i]) keys[i].ease = fn(keys[i]); }); kfWrite(ly.key, p, keys, { save: false }); } saveOverrides(); close(); };
    mn.querySelectorAll("[data-mi]").forEach((b) => b.addEventListener("click", () => apply((k) => easeFor(b.dataset.mi, kfStrength(k.ease)))));
    mn.querySelectorAll("[data-ms]").forEach((b) => b.addEventListener("click", () => apply((k) => { const kk = kfKind(k.ease); return ["in", "out", "io"].includes(kk) ? easeFor(kk, +b.dataset.ms) : k.ease; })));
    mn.querySelector("[data-mg]").addEventListener("click", () => { close(); ecSeekKey(ly, k0.t); });
    mn.querySelector("[data-md]").addEventListener("click", () => { close(); ecDelete(ly); });
    const f = mn.querySelector("button:not([disabled])"); if (f) f.focus();
  }
  function ecDelete(ly) {
    const items = (S.ecSel && S.ecSel.key === ly.key && S.ecSel.items) || []; if (!items.length || !S.canEdit) return;
    const byP = {}; for (const it of items) (byP[it.p] ||= []).push(it.i);
    S.ecSel = null;
    for (const [p, idx] of Object.entries(byP)) { const keys = ecKeys(ly, p).filter((k, i) => !idx.includes(i)); kfWrite(ly.key, p, keys.length ? keys : [{ t: +Math.max(0, ecLocal(ly)).toFixed(4), v: window.ScrublineRuntime.kfAt(ecKeys(ly, p), ecLocal(ly), window.gsap) }], { save: false }); }
    saveOverrides();
  }
  /** Move the selected keys by dt seconds (snapping when asked), each kept between its unselected neighbours. */
  function ecMoveKeys(ly, base, dt) {
    const byP = {}, out = []; for (const b of base) (byP[b.p] ||= []).push(b);
    for (const [p, list] of Object.entries(byP)) {
      const keys = base.__orig[p].map((k) => ({ ...k })), moving = new Set(list.map((b) => b.i)), FR = 1 / FPS;
      for (const b of list) {
        let lo = 0, hi = Infinity;
        for (let j = b.i - 1; j >= 0; j--) if (!moving.has(j)) { lo = keys[j].t + FR; break; }
        for (let j = b.i + 1; j < keys.length; j++) if (!moving.has(j)) { hi = keys[j].t - FR; break; }
        keys[b.i].t = clamp(b.t + dt, lo, hi); out.push({ p, t: +Math.max(0, keys[b.i].t).toFixed(4) });
      }
      const order = keys.map((k, i) => ({ k, i })).sort((a, b) => a.k.t - b.k.t);
      kfWrite(ly.key, p, order.map((o) => o.k), { save: false });
    }
    return out;
  }
  function wireEC(box, ly) {
    const grid = box.querySelector(".scrubline-ec__grid"), track = box.querySelector("[data-ec-track]");
    // the panel re-renders on every seek, so `track` may be detached by the time a drag moves: measure the live one
    const liveTrack = () => { const t = $("scrubline-ec")?.querySelector("[data-ec-track]"); return t && t.isConnected ? t : track; };
    const W = () => ecWindow(ly, kfTracks(ly)), tOf = (cx, r = liveTrack().getBoundingClientRect(), w = W()) => w.a + (r.width > 0 ? clamp((cx - r.left) / r.width, 0, 1) : 0) * (w.b - w.a);
    box.querySelectorAll("[data-ec-grp]").forEach((b) => b.addEventListener("click", () => { const g = b.dataset.ecGrp; (S.ecOpen ||= {})[g] = b.getAttribute("aria-expanded") !== "true"; renderEC(); }));
    box.querySelectorAll("[data-ec-graph]").forEach((b) => b.addEventListener("click", () => { S.ecGraph = S.ecGraph === b.dataset.ecGraph ? null : b.dataset.ecGraph; renderEC(); }));
    box.querySelectorAll("[data-ec-row]").forEach((r) => r.addEventListener("pointerdown", () => { if (S.ecProp !== r.dataset.ecRow) { S.ecProp = r.dataset.ecRow; box.querySelectorAll("[data-ec-row],[data-ec-lane]").forEach((x) => x.classList.toggle("is-on", (x.dataset.ecRow || x.dataset.ecLane) === S.ecProp)); } }));
    box.querySelectorAll("[data-ec-prev],[data-ec-next]").forEach((b) => b.addEventListener("click", () => {
      const p = b.dataset.ecPrev || b.dataset.ecNext, keys = (kfTracks(ly)[p] || { keys: [] }).keys, loc = ecLocal(ly), FR = 0.5 / FPS;
      const k = b.dataset.ecPrev ? [...keys].reverse().find((x) => x.t < loc - FR) : keys.find((x) => x.t > loc + FR); if (k) ecSeekKey(ly, k.t);
    }));
    box.querySelector("[data-ec-film]")?.addEventListener("click", () => { S.ecFilm = !S.ecFilm; renderEC(); });
    box.querySelectorAll("[data-ec-zoom]").forEach((b) => b.addEventListener("click", () => { S.ecZoom = clamp((S.ecZoom || 1) * (+b.dataset.ecZoom > 0 ? 2 : 0.5), 1, 64); renderEC(); }));
    track.addEventListener("wheel", (e) => { if (!e.altKey) return; e.preventDefault(); S.ecZoom = clamp((S.ecZoom || 1) * (e.deltaY < 0 ? 1.25 : 0.8), 1, 64); renderEC(); }, { passive: false });
    // the playhead: click or drag on the ruler or an empty part of the track
    const scrubFrom = (e) => {
      if (e.button !== 0) return; e.preventDefault(); if (S.playing) pause();
      // the ruler's span and the time window are fixed for the whole drag (a zoomed window would otherwise follow the playhead)
      const m0 = (ecMount(ly) || {}).start || 0, r0 = track.getBoundingClientRect(), w0 = W(), go = (ev) => seek(m0 + tOf(ev.clientX, r0, w0));
      go(e); const mv = (ev) => go(ev), up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
      addEventListener("pointermove", mv); addEventListener("pointerup", up);
    };
    box.querySelector("[data-ec-ruler]").addEventListener("pointerdown", scrubFrom);
    track.addEventListener("pointerdown", (e) => { if (e.target.closest(".scrubline-kf, .scrubline-ec__dot, .scrubline-ec__hd, [data-ec-ruler]")) return; if (!e.shiftKey && S.ecSel) { S.ecSel = null; box.querySelectorAll(".scrubline-kf.is-sel").forEach((k) => k.classList.remove("is-sel")); } scrubFrom(e); });
    // keys: select, drag in time, double-click to go to, right-click for the menu
    box.querySelectorAll(".scrubline-kf[data-kf]").forEach((kb) => {
      const p = kb.dataset.kf, i = +kb.dataset.i;
      kb.addEventListener("dblclick", () => { const k = kfTracks(ly)[p].keys[i]; if (k) ecSeekKey(ly, k.t); });
      kb.addEventListener("contextmenu", (e) => { e.preventDefault(); if (!(S.ecSel && S.ecSel.key === ly.key && S.ecSel.items.some((s) => s.p === p && s.i === i))) S.ecSel = { key: ly.key, items: [{ p, i }] }; S.ecProp = p; renderEC(); ecMenu(ly, e.clientX, e.clientY); });
      kb.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); S.ecProp = p;
        const has = S.ecSel && S.ecSel.key === ly.key ? S.ecSel.items : [], on = has.some((s) => s.p === p && s.i === i);
        S.ecSel = { key: ly.key, items: e.shiftKey || e.metaKey || e.ctrlKey ? (on ? has.filter((s) => !(s.p === p && s.i === i)) : [...has, { p, i }]) : on ? has : [{ p, i }] };
        if (!S.canEdit || !S.ecSel.items.length) { renderEC(); return; }
        const tracks = kfTracks(ly), base = S.ecSel.items.map((s) => ({ ...s, t: tracks[s.p].keys[s.i].t })); base.__orig = {};
        for (const s of base) base.__orig[s.p] ||= tracks[s.p].keys.map((k) => ({ ...k }));
        const x0 = e.clientX, w = W(), r = track.getBoundingClientRect(), pxs = (w.b - w.a) / r.width;
        let moved = false, tip = null, last = null;
        const mv = (ev) => {
          if (!moved && Math.abs(ev.clientX - x0) < 3) return;
          if (!moved) { moved = true; tip = document.createElement("div"); tip.className = "scrubline-ec__tip t-mono"; root.appendChild(tip); }
          let dt = (ev.clientX - x0) * pxs; const lead = base.find((b) => b.p === p && b.i === i) || base[0];
          const snapOn = S.snap !== false ? !ev.shiftKey : ev.shiftKey;
          if (snapOn) {                                                     // the playhead, other keys, the layer's ends, whole frames
            const want = lead.t + dt, cands = [ecLocal(ly), lySpan(ly).a, lySpan(ly).b];
            for (const [pp, tr] of Object.entries(kfTracks(ly))) tr.keys.forEach((k, j) => { if (!base.some((b) => b.p === pp && b.i === j)) cands.push(k.t); });
            let best = null; for (const c of cands) if (Math.abs(c - want) <= 6 * pxs && (best == null || Math.abs(c - want) < Math.abs(best - want))) best = c;
            dt = (best != null ? best : Math.round(want * FPS) / FPS) - lead.t;
          }
          last = ecMoveKeys(ly, base, dt);
          tip.textContent = `${Math.max(0, lead.t + dt).toFixed(2)} s (${dt >= 0 ? "+" : "−"}${Math.abs(dt).toFixed(2)})`; tip.style.left = ev.clientX + 12 + "px"; tip.style.top = ev.clientY - 28 + "px";
        };
        const up = () => {
          removeEventListener("pointermove", mv); removeEventListener("pointerup", up); if (tip) tip.remove();
          if (moved) {                                                      // keys may have been re-sorted: select them where they are now
            const tr = kfTracks(ly), items = [];
            for (const n of last || []) { const j = tr[n.p].keys.findIndex((k) => Math.abs(k.t - n.t) < 1e-4); if (j >= 0) items.push({ p: n.p, i: j }); }
            S.ecSel = { key: ly.key, items: items.length ? items : S.ecSel.items }; saveOverrides();
          }
          renderEC();
        };
        addEventListener("pointermove", mv); addEventListener("pointerup", up);
        kb.focus({ preventScroll: true });
        box.querySelectorAll(".scrubline-kf").forEach((x) => x.classList.toggle("is-sel", S.ecSel.items.some((s) => s.p === x.dataset.kf && s.i === +x.dataset.i)));
      });
    });
    // the value graph: drag a key up or down to change its value, a bezier handle to shape its ease
    box.querySelectorAll("[data-ec-graphlane]").forEach((gl) => {
      const p = gl.dataset.ecGraphlane, d = EC_P[p], lo = +gl.dataset.lo, hi = +gl.dataset.hi, H = gl.clientHeight || 96;
      // measured once per drag: every edit re-renders the panel, which detaches `gl`
      const vOf = (cy, r) => (hi - (clamp(cy - r.top, 0, H) / H) * (hi - lo)) / (d.k || 1);
      gl.querySelectorAll("[data-gk]").forEach((dot) => dot.addEventListener("pointerdown", (e) => {
        if (!S.canEdit || e.button !== 0) return; e.preventDefault(); e.stopPropagation();
        const i = +dot.dataset.gk, ax = dot.dataset.ax === "" ? null : +dot.dataset.ax, r0 = gl.getBoundingClientRect();
        const mv = (ev) => { const keys = ecKeys(ly, p); if (!keys[i]) return; let v = vOf(ev.clientY, r0); if (d.min != null) v = Math.max(d.min / (d.k || 1), v); if (d.max != null) v = Math.min(d.max / (d.k || 1), v); if (ax == null) keys[i].v = v; else { if (!Array.isArray(keys[i].v)) keys[i].v = [keys[i].v, keys[i].v]; keys[i].v[ax] = v; } kfWrite(ly.key, p, keys, { save: false }); };
        const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); saveOverrides(); };
        addEventListener("pointermove", mv); addEventListener("pointerup", up);
      }));
      gl.querySelectorAll("[data-gh]").forEach((hd) => hd.addEventListener("pointerdown", (e) => {
        if (!S.canEdit || e.button !== 0) return; e.preventDefault(); e.stopPropagation();
        const i = +hd.dataset.gh, hn = +hd.dataset.hn, ax = hd.dataset.ax === "" ? null : +hd.dataset.ax, r = gl.getBoundingClientRect(), w = W();
        const mv = (ev) => {
          const keys = ecKeys(ly, p), k = keys[i], n = keys[i + 1]; if (!k || !n || !Array.isArray(k.ease)) return;
          const t = w.a + clamp((ev.clientX - r.left) / r.width, 0, 1) * (w.b - w.a), v = vOf(ev.clientY, r) * (d.k || 1);
          const at = (x) => (ax == null || !Array.isArray(x) ? +x : +x[ax]) * (d.k || 1), v0 = at(k.v), v1 = at(n.v);
          const u = clamp((t - k.t) / (n.t - k.t), 0, 1), y = Math.abs(v1 - v0) > 1e-9 ? clamp((v - v0) / (v1 - v0), -2, 3) : 0, e2 = k.ease.slice();
          if (hn === 1) { e2[0] = +u.toFixed(3); e2[1] = +y.toFixed(3); } else { e2[2] = +u.toFixed(3); e2[3] = +y.toFixed(3); }
          k.ease = e2; kfWrite(ly.key, p, keys, { save: false });
        };
        const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); saveOverrides(); };
        addEventListener("pointermove", mv); addEventListener("pointerup", up);
      }));
    });
    // keyboard, with the focus in the panel
    grid.addEventListener("keydown", (e) => {
      if (e.target.matches("input, textarea, select")) return;
      const sel = S.ecSel && S.ecSel.key === ly.key ? S.ecSel.items : [];
      if ((e.key === "Delete" || e.key === "Backspace") && sel.length) { e.preventDefault(); e.stopPropagation(); return ecDelete(ly); }
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && sel.length && S.canEdit && !e.metaKey && !e.ctrlKey) {
        e.preventDefault(); e.stopPropagation(); const tracks = kfTracks(ly), base = sel.map((s) => ({ ...s, t: tracks[s.p].keys[s.i].t })); base.__orig = {};
        for (const s of base) base.__orig[s.p] ||= tracks[s.p].keys.map((k) => ({ ...k }));
        if (!e.repeat || !ecNudgeGroup) ecNudgeGroup = newGroup("kfnudge:" + ly.key);      // a held arrow key is one undo step
        ecMoveKeys(ly, base, (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 10 : 1) / FPS); saveOverrides({ group: ecNudgeGroup }); return;
      }
      if ((e.key === "ArrowUp" || e.key === "ArrowDown") && sel.length === 1 && S.canEdit) {
        const { p, i } = sel[0], d = EC_P[p]; if (d.kind || Array.isArray((ecKeys(ly, p)[i] || {}).v)) return; e.preventDefault(); e.stopPropagation();
        const keys = ecKeys(ly, p); keys[i].v = clamp(keys[i].v + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1) * d.step / (d.k || 1), (d.min ?? -1e9) / (d.k || 1), (d.max ?? 1e9) / (d.k || 1));
        if (!e.repeat || !ecNudgeGroup) ecNudgeGroup = newGroup("kfval:" + ly.key); kfWrite(ly.key, p, keys, { group: ecNudgeGroup }); return;
      }
      if (e.key === "k" || e.key === "K") {
        e.preventDefault(); e.stopPropagation();
        if (e.altKey) { if (S.ecProp && S.canEdit) ecToggleKey(ly, S.ecProp); return; }
        const tracks = kfTracks(ly), ts = (S.ecProp && tracks[S.ecProp] ? [tracks[S.ecProp]] : Object.values(tracks)).flatMap((t) => t.keys.map((k) => k.t)).sort((a, b) => a - b), loc = ecLocal(ly), FR = 0.5 / FPS;
        const t = e.shiftKey ? [...ts].reverse().find((x) => x < loc - FR) : ts.find((x) => x > loc + FR); if (t != null) ecSeekKey(ly, t); return;
      }
      if (e.key === "Escape" && sel.length) { e.stopPropagation(); S.ecSel = null; renderEC(); }
    });
    if (!S.canEdit) return;
    box.querySelectorAll("[data-ec-sw]").forEach((b) => b.addEventListener("click", () => ecStopwatch(ly, b.dataset.ecSw)));
    box.querySelectorAll("[data-ec-key]").forEach((b) => b.addEventListener("click", () => ecToggleKey(ly, b.dataset.ecKey)));
    box.querySelectorAll("[data-ec-reset]").forEach((b) => b.addEventListener("click", () => { S.ecSel = null; kfWrite(ly.key, b.dataset.ecReset, null); }));
    box.querySelector("[data-ec-3d]")?.addEventListener("click", () => { (S.ec3d ||= {})[ly.key] = true; (S.ecOpen ||= {})["3d"] = true; renderEC(); drawSel(); });
    box.querySelector("[data-ec-link]")?.addEventListener("click", (e) => { (S.ecUnlink ||= {})[ly.key] = e.currentTarget.getAttribute("aria-pressed") === "true"; renderEC(); });
    box.querySelectorAll("[data-ec-rgrp]").forEach((b) => b.addEventListener("click", () => { const g = EC_GROUPS.find((x) => x[0] === b.dataset.ecRgrp); S.ecSel = null; for (const p of g[2]) if ((fov("keyframes")[ly.key] || {})[p]) kfWrite(ly.key, p, null, { save: false }); saveOverrides(); }));
    box.querySelector("[data-ec-resetall]")?.addEventListener("click", () => { S.ecSel = null; const K = { ...fov("keyframes") }; delete K[ly.key]; setFov("keyframes", K); applyKeyframes(); saveOverrides(); renderEC(); renderTimeline(); });
    const parse = (p, inp) => { const d = EC_P[p], v = parseFloat(inp.value); if (!Number.isFinite(v)) return null; let x = v / (d.k || 1); if (d.min != null) x = Math.max(d.min / (d.k || 1), x); if (d.max != null) x = Math.min(d.max / (d.k || 1), x); return x; };
    const valOf = (p, inp, x) => { if (inp.dataset.ax == null) return x; const cur = window.ScrublineRuntime.kfAt(ecKeys(ly, p), ecLocal(ly), window.gsap) ?? kfRead(ly.el || ly.obj, p), v = Array.isArray(cur) ? cur.slice() : [cur, cur]; v[+inp.dataset.ax] = x; return v; };
    box.querySelectorAll("[data-ec-val]").forEach((inp) => {
      const p = inp.dataset.ecVal;
      inp.addEventListener("change", () => { const x = parse(p, inp); if (x != null) ecSetValue(ly, p, valOf(p, inp, x)); });
      inp.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") inp.blur(); });
    });
    box.querySelectorAll("[data-ec-col]").forEach((inp) => {
      const p = inp.dataset.ecCol;
      inp.addEventListener("input", () => ecSetValue(ly, p, inp.value.toUpperCase(), { save: false }));
      inp.addEventListener("change", () => { saveOverrides(); renderEC(); });
    });
    // drag a property's name to change its value at the playhead (Shift ×10, Alt fine)
    box.querySelectorAll("[data-ec-scrub]").forEach((nm) => {
      const p = nm.dataset.ecScrub, d = EC_P[p]; if (d.kind === "col") return;
      nm.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return; e.preventDefault();
        const x0 = e.clientX, v0 = window.ScrublineRuntime.kfAt(ecKeys(ly, p), ecLocal(ly), window.gsap) ?? kfRead(ly.el || ly.obj, p); let moved = false;
        const mv = (ev) => {
          const dx = ev.clientX - x0; if (!moved && Math.abs(dx) < 2) return; moved = true;
          const k = (ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1) * d.step / (d.k || 1), clampV = (x) => clamp(x, (d.min ?? -1e9) / (d.k || 1), (d.max ?? 1e9) / (d.k || 1));
          ecSetValue(ly, p, vecN(d) === 3 ? v0.map((x) => x + dx * k) : !Array.isArray(v0) ? clampV(v0 + dx * k) : p === "scale" ? v0.map((x) => clampV(x + dx * k)) : [clampV(v0[0] + dx * k), v0[1]], { save: false });
        };
        const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); if (moved) saveOverrides(); };
        addEventListener("pointermove", mv); addEventListener("pointerup", up);
      });
    });
  }
  /** After a seek: move the panel's playhead and refresh its values (unless someone is typing in it). While playing, in place,
   *  every frame (a re-render per frame would be too much, and a debounced one only caught up after pause). */
  let ecNudgeGroup = null;
  function ecTick() {
    const box = $("scrubline-ec"); if (!box || !box.firstChild || FRAME_MODE) return;
    if (box.contains(document.activeElement) && document.activeElement.matches("input")) return;
    clearTimeout(S.ecT);
    if (S.playing && !document.querySelector(".scrubline-ec__menu") && ecLive(box)) return;
    S.ecT = setTimeout(() => { if (!document.querySelector(".scrubline-ec__menu")) renderEC(); }, S.playing ? 120 : 0);
  }
  /** The panel's playhead, values, key-at-playhead diamonds and time, updated in place; false when it needs a full render. */
  function ecLive(box) {
    const ly = ecLy(); if (!ly || box.dataset.key !== ly.key || (S.ecZoom || 1) > 1) return false;   // zoomed: the window follows the playhead
    const a = +box.dataset.wa, b = +box.dataset.wb, loc = ecLocal(ly), track = box.querySelector("[data-ec-track]"); if (!track || !(b > a)) return false;
    let ph = track.querySelector(".scrubline-ec__ph"); if (!ph) { ph = document.createElement("i"); ph.className = "scrubline-ec__ph"; track.appendChild(ph); }
    ph.style.left = ((loc - a) / (b - a)) * 100 + "%"; ph.hidden = loc < a || loc > b;
    const tracks = kfTracks(ly), RT = window.ScrublineRuntime, FR = 1 / FPS;
    box.querySelectorAll("[data-ec-row]").forEach((row) => {
      const p = row.dataset.ecRow, d = EC_P[p], keys = (tracks[p] || {}).keys || [], v0 = keys.length ? RT.kfAt(keys, loc, window.gsap) : kfRead(ly.el, p), v = p === "opacity" ? clamp(v0, 0, 1) : v0;
      if (v == null) return;
      if (d.kind === "col") { const s = row.querySelector(".scrubline-ec__col .t-mono"), c = row.querySelector("[data-ec-col]"); if (s) s.textContent = String(v).toUpperCase(); if (c && /^#[0-9a-f]{6}/i.test(v)) c.value = String(v).slice(0, 7).toLowerCase(); }
      else row.querySelectorAll("[data-ec-val]").forEach((inp) => { if (p === "persp" && !keys.length && !v) return; inp.value = fmtN((Array.isArray(v) ? v[+(inp.dataset.ax || 0)] : v) * (d.k || 1), d.dp); });
      const kb = row.querySelector("[data-ec-key]"); if (kb) kb.classList.toggle("is-on", keys.some((k) => Math.abs(k.t - loc) < FR / 2));
    });
    const ft = box.querySelector(".scrubline-ec__foot .t-mono"); if (ft) ft.textContent = fmtN(loc, 2) + " s";
    return true;
  }
  /** Keys follow their layer when it moves or stretches on the timeline (Start / Length): film times map old span → new span. */
  function kfFollow(ly, A0, L0, A1, L1) {
    const K = fov("keyframes")[ly.key]; if (!K || (Math.abs(A0 - A1) < 1e-6 && Math.abs(L0 - L1) < 1e-6) || !(L0 > 0)) return;
    const m0 = (ecMount(ly) || {}).start || 0, e = {};
    for (const [p, keys] of Object.entries(K)) e[p] = Array.isArray(keys) ? keys.map((k) => ({ ...k, t: +Math.max(0, A1 + (m0 + k.t - A0) * (L1 / L0) - m0).toFixed(4) })) : keys;
    setFov("keyframes", { ...fov("keyframes"), [ly.key]: e });
  }
  // ------------------------------------------------------------ animation presets (docs/studio-editor/06-effects-and-presets.md)
  // A preset is a recipe that writes ordinary keyframes: (layer, slot, options) → keys per property, relative to the element's
  // resting values (sampled from the scene at the end of an In, the start of an Out or a Loop), plus a "_preset" hint
  // ({ in | out | loop: { id, dur, … } }) for the chip on the layer bar; the runtime and the bake ignore the hint. The keys are
  // ordinary keys: editing one drops the hint (kfWrite). Deterministic: Wiggle's noise is seeded from the layer key.
  const P_SHELF = [["in", "In"], ["out", "Out"], ["loop", "Loop"]];
  const P_IN = {                                       // the start state (In) or end state (Out) from the resting values r and the amount a
    fade: { name: "Fade", d: (r) => ({ opacity: 0 }) },
    "slide-up": { name: "Slide up", amt: ["Distance", "px", 120], flip: 1, d: (r, a) => ({ position: [r.position[0], r.position[1] + a], opacity: 0 }) },
    "slide-down": { name: "Slide down", amt: ["Distance", "px", 120], flip: 1, d: (r, a) => ({ position: [r.position[0], r.position[1] - a], opacity: 0 }) },
    "slide-left": { name: "Slide left", amt: ["Distance", "px", 160], flip: 1, d: (r, a) => ({ position: [r.position[0] + a, r.position[1]], opacity: 0 }) },
    "slide-right": { name: "Slide right", amt: ["Distance", "px", 160], flip: 1, d: (r, a) => ({ position: [r.position[0] - a, r.position[1]], opacity: 0 }) },
    pop: { name: "Pop", amt: ["Start size", "%", 50], ease: { scale: "back.out(1.7)" }, d: (r, a) => ({ scale: r.scale * a / 100, opacity: 0 }) },
    "zoom-in": { name: "Zoom in", amt: ["Start size", "%", 20], ease: { scale: "power3.out" }, d: (r, a) => ({ scale: r.scale * a / 100, opacity: 0 }) },
    "tilt-in": { name: "Tilt in", amt: ["Angle", "°", 90], needs: "tiltX", d: (r, a) => ({ tiltX: r.tiltX + a, opacity: 0 }) },   // 3D: needs the tiltX property (spec 03)
    "blur-in": { name: "Blur in", amt: ["Blur", "px", 24], d: (r, a) => ({ blur: r.blur + a, opacity: 0 }) },
    rise: { name: "Rise and fade", amt: ["Distance", "px", 40], ease: { position: "power3.out" }, d: (r, a) => ({ position: [r.position[0], r.position[1] + a], opacity: 0 }) },
  };
  const P_OUTID = { fade: "fade-out", "zoom-in": "zoom-out", "tilt-in": "tilt-out", "blur-in": "blur-out", rise: "sink" }, P_OUTNAME = { fade: "Fade out", pop: "Pop out", "zoom-in": "Zoom out", "tilt-in": "Tilt out", "blur-in": "Blur out", rise: "Sink and fade" };
  const P_LOOP = {
    pulse: { name: "Pulse", amt: ["Amount", "%", 6], props: ["scale"], ease: { scale: "sine.inOut" } }, float: { name: "Float", amt: ["Distance", "px", 12], props: ["position"] },
    sway: { name: "Sway", amt: ["Angle", "°", 4], props: ["rotation"] }, spin: { name: "Spin", amt: ["Per cycle", "°", 360], props: ["rotation"] },
    wiggle: { name: "Wiggle", amt: ["Distance", "px", 10], props: ["position"] },
  };
  /** Every preset: id → { slot, name, props, src (the In it mirrors), … }. */
  const PRESET = (() => {
    const out = {}, props = (d) => Object.keys(d({ position: [0, 0], scale: 1, rotation: 0, opacity: 1, blur: 0, tiltX: 0 }, 1));
    for (const [id, p] of Object.entries(P_IN)) { out[id] = { ...p, slot: "in", props: props(p.d), src: id }; out[P_OUTID[id] || id + "-out"] = { ...p, slot: "out", name: P_OUTNAME[id] || p.name, props: props(p.d), src: id }; }
    for (const [id, p] of Object.entries(P_LOOP)) out[id] = { ...p, slot: "loop" };
    return out;
  })();
  const P_EASES = ["power1", "power2", "power3", "back", "expo", "sine", "linear"];
  const pAvail = (id) => !PRESET[id].needs || !!window.ScrublineRuntime.KF_PROPS[PRESET[id].needs];
  const pBeat = () => (S.beats.length > 1 ? beatLen() : 0);
  /** A preset's length in seconds (an In or Out; a Loop's cycle): its own option, else one beat (two for a loop) when there's a beat map, else 0.4 s (1.2 s). */
  const pDur = (slot, o = {}) => (o.beats && pBeat() ? o.beats * pBeat() : o.dur > 0 ? +o.dur : pBeat() ? pBeat() * (slot === "loop" ? 2 : 1) : slot === "loop" ? 1.2 : 0.4);
  /** The ease a preset writes on a property: the option (a family, made .out for an In, .in for an Out, .inOut for a loop), else its own, else power2. */
  function pEase(def, p, slot, ease) {
    const dir = slot === "in" ? "out" : slot === "out" ? "in" : "inOut", fam = ease || ((def.ease || {})[p] || "power2.out").replace(/\.(out|in|inOut)\b/, "");
    if (fam === "linear") return "linear";
    return fam.replace(/^([a-z]+\d?)(.*)$/, (m, f, rest) => `${f}.${dir}${rest.replace(/^\.\w+/, "")}`);
  }
  /** The scene time window a preset fills on a layer: an In from the layer's start, an Out up to when it leaves the screen, a Loop between the two. */
  function pWin(ly, slot, dur, hint = {}) {
    const m = ecMount(ly) || { start: 0 }, a = lySpan(ly).a, b = Math.max(a + 0.05, onScreenEnd(ly) - m.start);
    if (slot === "in") return { t0: a, t1: Math.min(a + dur, b) };
    if (slot === "out") return { t0: Math.max(a, b - dur), t1: b };
    const t0 = a + (hint.in ? +hint.in.dur || 0 : 0), t1 = b - (hint.out ? +hint.out.dur || 0 : 0);
    return t1 - t0 >= 0.1 ? { t0, t1 } : { t0: a, t1: b };
  }
  /** The element's values at scene time t (the scene's animation and the keys drawn there), for the properties asked. */
  function pSample(ly, t, props) {
    const m = ecMount(ly), tl = m && window.__timelines[m.cid], out = {}, el = ly.el;
    const rd = (p) => (p === "tiltX" ? +window.gsap.getProperty(el, "rotationX") || 0 : kfRead(el, p));
    if (!tl) { for (const p of props) out[p] = rd(p); return out; }
    const t0 = tl.time(); tl.time(clamp(t, 0, tl.duration()), true); for (const p of props) out[p] = rd(p); tl.time(t0, true);
    if (out.opacity != null && out.opacity < 0.05) out.opacity = 1;                       // not on screen yet: it rests visible
    if (out.scale != null && Math.abs(out.scale) < 0.05) out.scale = 1;
    return out;
  }
  /** A small deterministic noise (mulberry32) seeded from a string. */
  const pSeed = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = (h + 0x6d2b79f5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  /** The keys a preset writes: { prop: [{ t, v, ease }] } (scene time), its window and the resting values it read. */
  function presetKeys(ly, id, o = {}) {
    const def = PRESET[id], slot = def.slot, dur = pDur(slot, o), hint = (fov("keyframes")[ly.key] || {})._preset || {}, win = pWin(ly, slot, dur, hint);
    const ph = phasesOf(ly), entEnd = ph && ph.entrance ? ph.entrance.e : win.t1, exS = ph && ph.exit && ph.exit !== ph.entrance ? ph.exit.s : win.t0;
    const at = slot === "in" ? Math.max(win.t1, Math.min(entEnd, win.t1 + 2)) : slot === "out" ? Math.min(win.t0, exS) : win.t0;
    const r = pSample(ly, at, slot === "loop" ? def.props : [...new Set([...def.props, "position", "scale", "opacity"])]), keys = {};
    const a = o.amount != null && Number.isFinite(+o.amount) ? +o.amount : def.amt ? def.amt[2] : 0;
    if (slot !== "loop") {
      const to = def.d(r, slot === "out" && def.flip ? -a : a);
      for (const p of def.props) {
        const e = pEase(def, p, slot, o.ease), rest = p === "opacity" ? r.opacity : r[p];
        keys[p] = slot === "in" ? [{ t: win.t0, v: to[p], ease: e }, { t: win.t1, v: rest }] : [{ t: win.t0, v: rest, ease: e }, { t: win.t1, v: to[p] }];
      }
      return { keys, win, dur, slot };
    }
    const span = win.t1 - win.t0, n = Math.max(1, Math.min(40, Math.round(span / dur))), step = span / n, p = def.props[0], rv = r[p], l = [];
    const pos = (dx, dy) => [+(rv[0] + dx).toFixed(2), +(rv[1] + dy).toFixed(2)];
    if (id === "pulse") for (let i = 0; i <= 2 * n; i++) l.push({ t: win.t0 + i * step / 2, v: rv * (i % 2 ? 1 + a / 100 : 1), ease: pEase(def, p, slot, o.ease) });
    else if (id === "spin") for (let i = 0; i <= n; i++) l.push({ t: win.t0 + i * step, v: rv + i * a, ease: o.ease ? pEase(def, p, slot, o.ease) : "linear" });
    else if (id === "wiggle") { const rnd = pSeed(ly.key + "|wiggle"); for (let i = 0; i <= 4 * n; i++) { const edge = i === 0 || i === 4 * n; l.push({ t: win.t0 + i * step / 4, v: edge ? pos(0, 0) : pos((rnd() * 2 - 1) * a, (rnd() * 2 - 1) * a), ease: "sine.inOut" }); } }
    else for (let i = 0; i <= 4 * n; i++) {                          // a sine: quarter cycles, out of the middle, into the ends
      const w = [0, -1, 0, 1][i % 4] * a; l.push({ t: win.t0 + i * step / 4, v: p === "position" ? pos(0, w) : rv + w, ease: i % 2 ? "sine.in" : "sine.out" });
    }
    keys[p] = l; return { keys, win, dur, slot };
  }
  const pInWin = (k, w) => k.t >= w.t0 - 1e-3 && k.t <= w.t1 + 1e-3;
  const pNorm = (p, keys) => keys.slice().sort((a, b) => a.t - b.t).slice(0, 200).map((k) => { const o = { t: +Math.max(0, +k.t).toFixed(4), v: kfRound(p, k.v) }; if (k.ease != null && k.ease !== "linear") o.ease = k.ease; return o; });
  /** Which of the scene's own animations a preset would replace there: property labels. */
  function presetReplaces(ly, id, o = {}) {
    const { win } = presetKeys(ly, id, o), tr = kfTracks(ly);
    return PRESET[id].props.filter((p) => { const t = tr[p]; if (!t || t.edited) return false; const k = t.keys;
      return k.some((x) => pInWin(x, win)) || k.some((x, i) => k[i + 1] && x.t < win.t0 && k[i + 1].t > win.t0 && !sameV(x.v, k[i + 1].v)); }).map((p) => (EC_P[p] || { label: p }).label.toLowerCase());
  }
  /** Apply a preset to a layer: its keys replace the keys in its window (the scene's own keys elsewhere are kept, copied), and the hint is saved. */
  function presetApply(ly, id, o = {}) {
    const def = PRESET[id]; if (!def || !pAvail(id) || !ly || !ly.el) return;
    const { keys, win, dur, slot } = presetKeys(ly, id, o), K = { ...fov("keyframes") }, e = { ...(K[ly.key] || {}) }, hint = { ...(e._preset || {}) }, old = hint[slot];
    if (old && PRESET[old.id]) { const ow = pWin(ly, slot, +old.dur || 0.4, hint); for (const p of PRESET[old.id].props) if (!keys[p] && Array.isArray(e[p])) { const l = e[p].filter((k) => !pInWin(k, ow)); if (l.length) e[p] = l; else delete e[p]; } }
    for (const [p, l] of Object.entries(keys)) e[p] = pNorm(p, [...(Array.isArray(e[p]) ? e[p] : ecKeys(ly, p)).filter((k) => !pInWin(k, win)), ...l]);
    hint[slot] = { id, dur: +dur.toFixed(4) }; if (o.amount != null && Number.isFinite(+o.amount)) hint[slot].amount = +o.amount; if (o.ease) hint[slot].ease = o.ease; if (o.beats && pBeat()) hint[slot].beats = +o.beats;
    e._preset = hint; K[ly.key] = e; setFov("keyframes", K); applyKeyframes(); saveOverrides();
    renderEC(); renderTimeline(); if (S.leftTab === "presets") renderLeft();
  }
  /** Take a slot's preset off: its keys in its window go (a property left with none plays the scene's own animation again). */
  function presetRemove(ly, slot) {
    const K = { ...fov("keyframes") }, e = { ...(K[ly.key] || {}) }, hint = { ...(e._preset || {}) }, old = hint[slot]; if (!old) return;
    const w = pWin(ly, slot, +old.dur || 0.4, hint);
    for (const p of (PRESET[old.id] || { props: [] }).props) if (Array.isArray(e[p])) { const l = e[p].filter((k) => !pInWin(k, w)); if (l.length) e[p] = l; else delete e[p]; }
    delete hint[slot]; if (Object.keys(hint).length) e._preset = hint; else delete e._preset;
    if (Object.keys(e).length) K[ly.key] = e; else delete K[ly.key];
    setFov("keyframes", K); applyKeyframes(); saveOverrides(); renderEC(); renderTimeline(); if (S.leftTab === "presets") renderLeft();
  }
  /** A preset card: its looping demo (CSS, on a grey square) and its name. */
  const pCard = (id, on) => `<button type="button" class="scrubline-pcard${on ? " is-on" : ""}" data-preset="${id}" aria-pressed="${!!on}" title="${esc(PRESET[id].name)}${PRESET[id].slot === "loop" ? "" : " · " + PRESET[id].slot}"><span class="scrubline-pv pv-${id}" aria-hidden="true"><i></i></span><span class="scrubline-pcard__n">${esc(PRESET[id].name)}</span></button>`;
  const pShelves = (cur, only) => P_SHELF.filter(([s]) => !only || s === only).map(([s, name]) => `<div class="scrubline-pshelf"><span class="sl-eyebrow">${name}</span><div class="scrubline-pgrid">${Object.keys(PRESET).filter((id) => PRESET[id].slot === s && pAvail(id)).map((id) => pCard(id, cur && cur[s] && cur[s].id === id)).join("")}</div></div>`).join("");
  const pChipText = (h) => P_SHELF.filter(([s]) => h[s] && PRESET[h[s].id]).map(([s, n]) => `${n} · ${PRESET[h[s].id].name}`);
  /** Left panel → Presets: the shelves; a click applies one to the selected layer (default options; Animate has the options). */
  function renderPresets(box) {
    const ly = ecLy(), h = ly ? (fov("keyframes")[ly.key] || {})._preset || {} : {};
    box.innerHTML = `<div class="scrubline-presets"><p class="t-caption c-3">${ly ? `Click a preset to animate <b>${esc(ly.name)}</b>${pBeat() ? " (one beat)" : ""}. Options: <b>Animate</b> in the inspector.` : "Select a layer, then click a preset to animate it."}</p>${pShelves(h)}</div>`;
    box.querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", () => {
      const l = ecLy(); if (!l || !S.canEdit) return toast({ icon: "i-alert", title: l ? "View only" : "Select a layer first", text: l ? "" : "Click a layer in the timeline or the picture, then a preset." });
      const id = b.dataset.preset; presetApply(l, id, pBeat() ? { beats: PRESET[id].slot === "loop" ? 2 : 1 } : {});
      toast({ title: `${P_SHELF.find(([s]) => s === PRESET[id].slot)[1]} · ${PRESET[id].name}`, text: `Applied to ${l.name}. Its keys are ordinary keyframes: edit them in Effect Controls.` });
    }));
  }
  /** The Animate popover (inspector header, or a preset chip on a layer bar): the shelves and the options for the selected layer. */
  function openAnimate(anchor, key, slot) {
    document.getElementById("scrubline-anim")?.remove();
    const ly = selItem(key); if (!ly || !ly.el) return;
    const h0 = (fov("keyframes")[key] || {})._preset || {};
    slot ||= ["in", "out", "loop"].find((s) => h0[s]) || "in";
    const cur = h0[slot], A = S.anim = { key, slot, id: cur ? cur.id : null, beat: !!pBeat() && (!cur || !!cur.beats || !cur.dur), beats: cur && cur.beats || (slot === "loop" ? 2 : 1), dur: cur ? cur.dur : null, amount: cur && cur.amount, ease: cur && cur.ease || "" };
    const pop = document.createElement("div"); pop.id = "scrubline-anim"; pop.className = "scrubline-anim"; pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Animate " + ly.name);
    root.appendChild(pop);
    const opts = () => ({ ...(A.beat && pBeat() ? { beats: +A.beats || 1 } : { dur: +A.dur || pDur(A.slot) }), ...(A.amount != null && A.amount !== "" ? { amount: +A.amount } : {}), ...(A.ease ? { ease: A.ease } : {}) });
    const curve = (e) => { const f = window.ScrublineRuntime.easeOf(e, window.gsap), pts = []; for (let i = 0; i <= 24; i++) pts.push(`${(i / 24 * 40).toFixed(1)},${(26 - f(i / 24) * 22).toFixed(1)}`); return `<svg class="scrubline-anim__curve" viewBox="0 -4 40 34" width="48" height="30" aria-hidden="true"><polyline points="${pts.join(" ")}"/></svg>`; };
    const draw = () => {
      const l = selItem(key); if (!l) return close();
      const h = (fov("keyframes")[key] || {})._preset || {}, def = A.id && PRESET[A.id], dis = S.canEdit ? "" : " disabled";
      const rep = def ? presetReplaces(l, A.id, opts()) : [], dirs = def && def.src && /^slide-/.test(def.src) ? ["up", "down", "left", "right"] : null;
      const durRow = A.beat && pBeat() ? `<input class="sl-input scrubline-num__in" data-an="beats" inputmode="decimal" value="${esc(String(A.beats))}" aria-label="Beats"${dis}><span class="scrubline-num__u">${A.slot === "loop" ? "beats a cycle" : "beats"}</span>`
        : `<input class="sl-input scrubline-num__in" data-an="dur" inputmode="decimal" value="${esc(fmtN(A.dur || pDur(A.slot), 2))}" aria-label="Duration"${dis}><span class="scrubline-num__u">${A.slot === "loop" ? "s a cycle" : "s"}</span>`;
      const e0 = def ? pEase(def, def.props.find((p) => p !== "opacity") || def.props[0], A.slot, A.ease || (A.id === "spin" ? "linear" : "")) : "power2.out";
      pop.innerHTML = `<div class="scrubline-anim__h"><b class="t-title-s">Animate</b><span class="t-caption c-3">${esc(l.name)}</span><button type="button" class="sl-btn sl-btn--quiet sl-btn--icon sl-btn--sm scrubline-ml" data-an-x aria-label="Close">${icon("i-x")}</button></div>
        <div class="sl-seg scrubline-anim__slots">${P_SHELF.map(([s, n]) => `<button type="button" class="sl-seg__opt" data-an-slot="${s}" aria-pressed="${s === A.slot}">${n}${h[s] ? " ●" : ""}</button>`).join("")}</div>
        ${pShelves({ [A.slot]: A.id ? { id: A.id } : null }, A.slot)}
        ${def ? `<div class="scrubline-anim__o">
          <label class="scrubline-prop"><span class="scrubline-prop__l">${A.slot === "loop" ? "Cycle" : "Duration"}</span><span class="scrubline-prop__c"><span class="scrubline-num">${durRow}</span>${pBeat() ? `<label class="scrubline-check t-caption"><input type="checkbox" data-an-beat${A.beat ? " checked" : ""}${dis}> Match the beat</label>` : ""}</span></label>
          ${def.amt ? `<label class="scrubline-prop"><span class="scrubline-prop__l">${esc(def.amt[0])}</span><span class="scrubline-prop__c"><span class="scrubline-num"><input class="sl-input scrubline-num__in" data-an="amount" inputmode="decimal" value="${esc(String(A.amount ?? def.amt[2]))}" aria-label="${esc(def.amt[0])}"${dis}><span class="scrubline-num__u">${esc(def.amt[1])}</span></span></span></label>` : ""}
          <label class="scrubline-prop"><span class="scrubline-prop__l">Ease</span><span class="scrubline-prop__c"><select class="sl-input scrubline-sel" data-an="ease" aria-label="Ease"${dis}><option value="">Preset's own</option>${P_EASES.map((x) => `<option value="${x}"${x === A.ease ? " selected" : ""}>${x === "linear" ? "Linear" : x.replace(/^\w/, (c) => c.toUpperCase())}</option>`).join("")}</select>${curve(e0)}</span></label>
          ${dirs ? `<div class="scrubline-prop"><span class="scrubline-prop__l">Direction</span><div class="scrubline-prop__c sl-seg">${dirs.map((d) => `<button type="button" class="sl-seg__opt" data-an-dir="${d}" aria-pressed="${def.src === "slide-" + d}">${d[0].toUpperCase() + d.slice(1)}</button>`).join("")}</div></div>` : ""}
          ${rep.length ? `<p class="t-caption scrubline-anim__warn">${icon("i-alert")} Replaces the scene's own ${A.slot === "in" ? "entrance" : A.slot === "out" ? "exit" : "animation"} of ${esc(rep.join(" and "))}.</p>` : ""}
        </div>` : `<p class="t-caption c-3">Pick a preset. It writes keyframes you can edit afterwards.</p>`}
        <div class="scrubline-anim__f">${h[A.slot] && S.canEdit ? `<button type="button" class="sl-btn sl-btn--sm sl-btn--quiet" data-an-rm>Remove ${esc(P_SHELF.find(([s]) => s === A.slot)[1])}</button>` : ""}<span class="scrubline-ml"></span><button type="button" class="sl-btn sl-btn--sm sl-btn--primary" data-an-apply${def && S.canEdit ? "" : " disabled"}>Apply</button></div>`;
      pop.querySelector("[data-an-x]").addEventListener("click", close);
      pop.querySelectorAll("[data-an-slot]").forEach((b) => b.addEventListener("click", () => { A.slot = b.dataset.anSlot; const c = h[A.slot]; A.id = c ? c.id : null; A.amount = c && c.amount; A.ease = c && c.ease || ""; A.beats = c && c.beats || (A.slot === "loop" ? 2 : 1); A.dur = c ? c.dur : null; draw(); }));
      pop.querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", () => { if (A.id !== b.dataset.preset) { A.id = b.dataset.preset; A.amount = null; } draw(); }));
      pop.querySelectorAll("[data-an-dir]").forEach((b) => b.addEventListener("click", () => { A.id = A.slot === "in" ? "slide-" + b.dataset.anDir : "slide-" + b.dataset.anDir + "-out"; draw(); }));
      pop.querySelector("[data-an-beat]")?.addEventListener("change", (e) => { A.beat = e.target.checked; draw(); });
      pop.querySelectorAll("[data-an]").forEach((inp) => { inp.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") inp.blur(); }); inp.addEventListener("change", () => { const k = inp.dataset.an; A[k] = k === "ease" ? inp.value : inp.value === "" ? null : parseFloat(inp.value); draw(); }); });
      pop.querySelector("[data-an-rm]")?.addEventListener("click", () => { presetRemove(l, A.slot); draw(); });
      pop.querySelector("[data-an-apply]").addEventListener("click", () => { presetApply(l, A.id, opts()); draw(); });
      const r = anchor && anchor.isConnected ? anchor.getBoundingClientRect() : { left: innerWidth / 2, right: innerWidth / 2, bottom: 120 }, pr = pop.getBoundingClientRect();
      pop.style.left = clamp(r.right - pr.width, 8, innerWidth - pr.width - 8) + "px"; pop.style.top = clamp(r.bottom + 6, 8, innerHeight - pr.height - 8) + "px";
    };
    const close = () => { pop.remove(); S.anim = null; document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", esck, true); };
    const out = (e) => { if (!pop.contains(e.target) && !(anchor && anchor.contains(e.target))) close(); }, esck = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    setTimeout(() => { document.addEventListener("pointerdown", out, true); document.addEventListener("keydown", esck, true); });
    draw();
  }
  function renderInspector() {
    if (FRAME_MODE || !S.fmt) return;
    const box = $("scrubline-insp"); const ly = selItem();
    const ae = document.activeElement && box.contains(document.activeElement) ? document.activeElement : null, keep = ae ? { ...ae.dataset } : null, caret = ae && "selectionStart" in ae ? [ae.selectionStart, ae.selectionEnd] : null, scrollY = box.parentElement ? box.parentElement.scrollTop : 0;
    let h = "";
    const stale = staleOverrides();
    if (stale.length) h += `<div class="sl-section scrubline-stale"><div class="scrubline-stale-h">${icon("i-alert", "")}<b class="t-title-m">${stale.length === 1 ? "1 of your edits no longer applies" : stale.length + " of your edits no longer apply"}</b></div>
      <p class="t-body-s c-2">They point at elements that aren't in this cut any more (Claude renamed or removed them). Nothing is lost until you remove them.</p>
      <ul>${stale.map((s) => `<li><span class="t-body-s">${s.color ? `<span class="sl-swatch scrubline-swatch-i" style="background:${esc(s.color)}"></span> ` : ""}${esc(s.what)}</span><span class="t-caption c-3">${esc(s.id)} · not in this cut any more</span>
        <div class="scrubline-acts"><button class="sl-btn sl-btn--sm" type="button" data-drop-ovr="${esc(s.bucket)}" data-drop-key="${esc(s.key)}">Remove edit</button>${S.canComment ? `<button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" data-ask-stale="${esc(s.id)}" data-ask-what="${esc(s.what)}">Ask Claude</button>` : ""}</div></li>`).join("")}</ul></div>`;
    const lane = S.lanes.find((l) => l.key === S.selLane);
    const dis = S.canEdit ? "" : " disabled";
    const many = multi();
    if (many.length && !lane) {
      h += `<div class="scrubline-ih"><div class="scrubline-eh">${icon("i-layers", "")}<b class="t-title-m">${many.length} items selected</b></div>
        <p class="t-body-s c-2 scrubline-ih__sub">${many.map((k) => esc(nameOf(idOfKey(k)))).join(", ")}</p></div>
        <div class="sl-section"><p class="t-caption c-3">Drag one on the frame or its bar to move them all. Shift-click to add or remove one; Esc to clear.</p>
        ${S.canEdit ? `<div class="scrubline-acts"><button class="sl-btn sl-btn--sm" type="button" data-multi="hide">Hide all</button><button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" data-multi="layout">Reset layout</button><button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" data-multi="timing">Reset timing</button></div>` : ""}</div>`;
    } else
    if (lane) h += audioPanel(lane);
    else if (ly) {
      const el = ly.el, k = KIND[ly.kind] || KIND.shape, tws = ly.tws.length || ly.segs.length;
      const st = (el && el.id && (S.overrides.styles || {})[el.id]) || {}, cs = el ? getComputedStyle(el) : null;
      h += `<div class="scrubline-ih"><div class="scrubline-eh"><span class="sl-i ${k[0]}" style="color:${k[1]}" aria-hidden="true"></span><b class="t-title-m">${esc(ly.name)}</b><span class="sl-chip">${esc(ly.kind.toUpperCase())}</span>${el && ly.scene && S.mounts.some((x) => x.cid === ly.scene) && !isHidden(ly.key) && !many.length ? `<button class="sl-btn sl-btn--sm scrubline-ml" type="button" data-animate title="Animation presets: In, Out, Loop"${dis}>Animate</button>` : ""}${S.canEdit ? `<button class="sl-btn sl-btn--sm sl-btn--icon sl-btn--quiet scrubline-lmenu-b" type="button" data-lmenu title="Layer menu: reset its edits" aria-label="Layer menu" aria-haspopup="menu">⋯</button>` : ""}</div>
        <p class="t-mono c-3 scrubline-ih__sub">${esc(ly.id)} · ${esc(sceneName(ly.scene))} · ${ly.a.toFixed(2)}–${ly.b.toFixed(2)} s${isInsert(ly.key) ? " · added in the studio" : ""}</p>
        ${(isInsert(ly.key) && S.canEdit) || (S.canComment && el && editKind(el)) ? `<div class="scrubline-acts">${isInsert(ly.key) && S.canEdit ? `<button class="sl-btn sl-btn--sm" type="button" data-ins-remove="${esc(ly.key)}">${icon("i-x")}Remove</button>` : ""}${S.canComment && el && editKind(el) ? `<button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" data-ask-layer>${icon("i-claude")}Ask Claude</button>` : ""}</div>` : ""}</div>`;
      const fields = textFields(el);
      if (fields.length) {
        h += grp("text", "Text", fields.map((f) => {
          const orig = f.dataset.scrublineOrig ?? ownText(f) ?? "", val = S.overrides.text?.[f.id] ?? orig, edited = f.id in (S.overrides.text || {});
          const lab = f === el ? "Source text" : /^H\d$/.test(f.tagName) ? "Title" : f.tagName === "P" ? "Description" : humanName(f);
          const rows = Math.min(6, Math.max(1, val.split("\n").length));
          return `<div class="scrubline-txt"><div class="scrubline-txt__h"><label for="scrubline-f-${esc(f.id)}">${esc(lab)}</label><code class="t-mono c-3 scrubline-fid">${esc(f.id)}</code>${edited && S.canEdit ? `<button class="scrubline-prop__r" type="button" data-reset-text="${esc(f.id)}" title="Back to “${esc(orig.trim())}”" aria-label="Reset text">${icon("i-reset")}</button>` : ""}</div>
            <textarea id="scrubline-f-${esc(f.id)}" class="sl-input scrubline-txt__in" rows="${rows}" spellcheck="false" data-text-id="${esc(f.id)}"${dis}>${esc(val)}</textarea></div>`;
        }).join("") + `<p class="t-caption c-3">Enter for a new line.</p>`, { edits: fields.filter((f) => f.id in (S.overrides.text || {})).length });
        // Font: the project's own fonts first (they're what the render has), then system fonts
        const fonts = projectFonts(), fam = famOf(st.fontFamily || cs.fontFamily), fe = (p) => p in st;
        const famOpts = (list) => list.map((f) => `<option value="${esc(f)}"${f === fam ? " selected" : ""}>${esc(f)}</option>`).join("");
        const inProj = [...fonts.keys()].sort(), sys = SYSTEM_FONTS.filter((f) => !fonts.has(f));
        if (fam && !fonts.has(fam) && !sys.includes(fam)) inProj.unshift(fam);
        const wNow = cs.fontWeight === "normal" ? 400 : cs.fontWeight === "bold" ? 700 : +cs.fontWeight || 400;
        const ws = [...(fonts.get(fam)?.weights || [])].sort((x, y) => x - y); const wl = ws.length ? ws : [100, 200, 300, 400, 500, 600, 700, 800, 900]; if (!wl.includes(wNow)) wl.push(wNow), wl.sort((x, y) => x - y);
        const size = num(cs.fontSize, 16), track = cs.letterSpacing === "normal" ? 0 : num(cs.letterSpacing), lead = cs.lineHeight === "normal" ? null : num(cs.lineHeight);
        const align = { start: "left", end: "right", "-webkit-center": "center" }[cs.textAlign] || cs.textAlign, italic = /italic|oblique/.test(cs.fontStyle), caps = cs.textTransform === "uppercase";
        const col = st.color || rgbToHex(cs.color), TOK = brandTokens(), tok = TOK.find((t) => tokenVal(t).toLowerCase() === col.toLowerCase());
        const seg = (prop, opts, cur) => `<div class="sl-seg scrubline-segs">${opts.map(([v, lab, ic]) => `<button class="sl-seg__opt" type="button" data-seg="${prop}" data-v="${esc(v)}" aria-pressed="${v === cur}" title="${esc(lab)}" aria-label="${esc(lab)}"${dis}>${ic ? icon(ic) : esc(lab)}</button>`).join("")}</div>`;
        let fb = prow("Font", `<select class="sl-input scrubline-sel" data-font="fontFamily" aria-label="Font"${dis}>${inProj.length ? `<optgroup label="In this project">${famOpts(inProj)}</optgroup>` : ""}<optgroup label="System (may differ in the render)">${famOpts(sys)}</optgroup></select>`, { prop: "fontFamily", edited: fe("fontFamily") });
        fb += prow("Style", `<select class="sl-input scrubline-sel" data-font="fontWeight" aria-label="Weight"${dis}>${wl.map((w) => `<option value="${w}"${w === wNow ? " selected" : ""}>${esc(WEIGHT[w] || w)} ${w}</option>`).join("")}</select>
          <button class="sl-btn sl-btn--sm sl-btn--icon scrubline-tog" type="button" data-tog="fontStyle" data-on="italic" data-off="normal" aria-pressed="${italic}" title="Italic" aria-label="Italic"${dis}><i class="scrubline-ital">I</i></button>
          <button class="sl-btn sl-btn--sm sl-btn--icon scrubline-tog" type="button" data-tog="textTransform" data-on="uppercase" data-off="none" aria-pressed="${caps}" title="All caps" aria-label="All caps"${dis}><span class="scrubline-caps">TT</span></button>`, { prop: "fontWeight fontStyle textTransform", edited: fe("fontWeight") || fe("fontStyle") || fe("textTransform") });
        fb += prow("Size", numIn("fontSize", size, "px", { step: 1, min: 1, max: 2000, label: "Font size" }), { prop: "fontSize", edited: fe("fontSize"), scrub: "fontSize" });
        fb += prow("Tracking", numIn("letterSpacing", track, "px", { step: 0.5, min: -200, max: 400, label: "Letter spacing" }), { prop: "letterSpacing", edited: fe("letterSpacing"), scrub: "letterSpacing" });
        fb += prow("Leading", `<span class="scrubline-num"><input class="sl-input scrubline-num__in" inputmode="decimal" data-num="lineHeight" data-step="1" data-min="0" data-max="4000" data-dp="1" value="${lead == null ? "" : esc(fmtN(lead))}" placeholder="auto" aria-label="Line height"${dis}><span class="scrubline-num__u">px</span></span>`, { prop: "lineHeight", edited: fe("lineHeight"), scrub: "lineHeight" });
        fb += prow("Align", seg("textAlign", [["left", "Align left", "i-al-l"], ["center", "Centre", "i-al-c"], ["right", "Align right", "i-al-r"]], align), { prop: "textAlign", edited: fe("textAlign") });
        fb += prow("Fill", `<label class="scrubline-fill"><input type="color" id="scrubline-f-color" value="${esc(col)}" aria-label="Text colour"${dis}><span class="t-mono">${esc(col.toUpperCase())}</span></label>${tok ? `<span class="sl-chip" title="Brand colour">${esc(title(tok.replace(/^--(brand-)?/, "")))}</span>` : ""}`, { prop: "color", edited: fe("color") });
        if (TOK.length) fb += `<div class="scrubline-swatches" aria-label="Brand colours">${TOK.map((t) => `<button class="scrubline-sw" type="button" data-sw="${esc(tokenVal(t))}" style="background:${esc(tokenVal(t))}" title="${esc(title(t.replace(/^--(brand-)?/, "")))} ${esc(tokenVal(t).toUpperCase())}" aria-label="Fill with ${esc(title(t.replace(/^--(brand-)?/, "")))}"${dis}></button>`).join("")}</div>`;
        h += grp("font", "Font", fb, { edits: FONT_KEYS.filter(fe).length });
      }
      const ek = el && editKind(el), hid = isHidden(ly.key);
      if (hid) h += `<div class="sl-section scrubline-hiddenrow">${icon("i-eye")}<span class="t-body-s">Hidden for the whole scene, in this format.</span>${S.canEdit ? `<button class="sl-btn sl-btn--sm scrubline-ml" type="button" data-restore="${esc(ly.key)}">Restore</button>` : ""}</div>`;
      if (ek && !hid) {
        const g = geom(el), t = fov("transform")[ly.key] || {}, lk = locked(ly.key), bt = ek === "text" && boxTweened(ly), sized = ek !== "text" || bt;
        if (ek === "text") {                                                  // a text box: width (rewraps) and type size
          const b = fov("box")[ly.key] || {}, fs = baseFontSize(el, ly.key) * num(b.fontScale, 1), ds = bt ? " disabled" : dis;
          let bb = prow("Width", `<span class="scrubline-num"><input class="sl-input scrubline-num__in" inputmode="decimal" data-num="bw" data-step="1" data-min="20" data-max="20000" data-dp="0" value="${b.width ? esc(fmtN(b.width, 0)) : ""}" placeholder="auto · ${Math.round(g.w)}" aria-label="Box width"${ds}><span class="scrubline-num__u">px</span></span>`, { prop: "bw", edited: "width" in b, scrub: bt ? null : "bw" });
          bb += prow("Type size", numIn("bfs", fs, "px", { step: 1, min: 1, max: 2000, dp: 1, label: "Type size" }).replace("<input ", `<input${bt ? " disabled" : ""} `), { prop: "bfs", edited: "fontScale" in b, scrub: bt ? null : "bfs" });
          bb += `<p class="t-caption c-3">${bt ? "The scene animates this text's width or size, so these are off: use Size in Transform to scale it instead." : `Drag a side handle to rewrap, a corner to change the type size${b.fontScale ? ` (×${fmtN(b.fontScale, 2)} of ${fmtN(fs / num(b.fontScale, 1))} px)` : ""}.`}</p>`;
          h += grp("tbox", "Text box", bb, { edits: Object.keys(b).length });
        }
        let xb = prow("Position", `${numIn("tx", g.x, "X", { step: 1, dp: 0, label: "X offset" })}${numIn("ty", g.y, "Y", { step: 1, dp: 0, label: "Y offset" })}`, { prop: "tx ty", edited: "x" in t || "y" in t, scrub: "tx" });
        if (sized) xb += prow("Size", `${numIn("tw", g.w * g.sx, "W", { step: 1, min: 1, max: 20000, dp: 0, label: "Width" })}${numIn("th", g.h * g.sy, "H", { step: 1, min: 1, max: 20000, dp: 0, label: "Height" })}
          <button class="sl-btn sl-btn--sm sl-btn--icon scrubline-tog" type="button" data-lock aria-pressed="${lk}" title="${lk ? "Aspect ratio locked" : "Aspect ratio free"}" aria-label="Lock aspect ratio"${dis}>${icon(lk ? "i-lock" : "i-unlock")}</button>`, { prop: "tw th", edited: "scale" in t || "scaleX" in t, scrub: "tw" });
        xb += prow("Rotation", numIn("trot", g.rot, "°", { step: 1, min: -180, max: 180, dp: 1, label: "Rotation" }), { prop: "trot", edited: "rotate" in t, scrub: "trot" });
        xb += `<p class="t-caption c-3">Applies for the whole scene${S.project.formats.length > 1 ? ", in this format" : ""}. The element's own animation still plays. Or drag it in the picture.</p>`;
        h += grp("xf", "Transform", xb, { edits: ["x", "y", "rotate", "scale", "scaleX"].filter((k2) => k2 in t).length });
      } else if (el && !ek) h += `<div class="sl-section"><p class="t-body-s c-2">${esc(CANT)}</p>${S.canComment ? `<button class="sl-btn sl-btn--sm" type="button" data-ask-layer>${icon("i-claude")}Ask Claude</button>` : ""}</div>`;
      if (el && el.id && !hid && !many.length) {                              // blend mode: a static style (not keyframable)
        const bm = st.mixBlendMode || cs.mixBlendMode || "normal";
        h += grp("look", "Appearance", prow("Blend", `<select class="sl-input scrubline-sel" data-blend aria-label="Blend mode"${dis}>${BLENDS.map(([v, l]) => `<option value="${v}"${v === bm ? " selected" : ""}>${esc(l)}</option>`).join("")}${BLENDS.some(([v]) => v === bm) ? "" : `<option value="${esc(bm)}" selected>${esc(bm)}</option>`}</select>`, { prop: "mixBlendMode", edited: "mixBlendMode" in st }), { dflt: false, edits: "mixBlendMode" in st ? 1 : 0 });
      }
      // Time: the clip's four handles, one store each (docs/studio-editor/01-edit-model.md): Start (timing), In / Out (trim), Speed (duration)
      const ck = isRetimable(ly) && clipOf(ly.key);
      if (ck) h += grp("time", "Time", timeSection(ly), { edits: ["time", "speed", "trim"].filter((f) => ck.edited[f]).length });
      if (ly.obj || ly.id === "script") h += objPanel(ly, dis);
      const hasEC = (el || (ly.obj && !ly.ro)) && !hid && ly.scene && S.mounts.some((x) => x.cid === ly.scene) && !many.length;
      if (hasEC) h += grp("kf", "Effect Controls", `<div class="scrubline-ec" id="scrubline-ec"></div>`, { dflt: false, edits: Object.keys(fov("keyframes")[ly.key] || {}).filter((p) => p !== "_preset").length });
      if (!el && !ly.obj && ly.id !== "script") h += `<div class="sl-section"><p class="t-body-s c-2">${esc(CANT)}</p>${S.canComment ? `<button class="sl-btn sl-btn--sm" type="button" data-ask-layer>${icon("i-claude")}Ask Claude</button>` : ""}</div>`;
    } else if (S.selScene && S.allMounts && S.allMounts.find((m) => m.cid === S.selScene)) {
      const m = S.allMounts.find((x) => x.cid === S.selScene), e = fov("scenes")[m.cid] || {}, ex = sceneExit(m);
      h += `<div class="scrubline-ih"><div class="scrubline-eh">${icon("i-layers", "")}<b class="t-title-m">${esc(sceneName(m.cid))}</b><span class="sl-chip">SCENE</span></div>
        <p class="t-mono c-3 scrubline-ih__sub">${esc(m.cid)} · ${m.removed ? "deleted" : `${m.start.toFixed(2)}–${(m.start + m.dur).toFixed(2)} s`} · film ${S.fmt.duration.toFixed(2)} s</p></div>`;
      if (m.removed) h += `<div class="sl-section scrubline-hiddenrow">${icon("i-eye")}<span class="t-body-s">Deleted from the film (${m.dur0.toFixed(1)} s).</span>${S.canEdit ? `<button class="sl-btn sl-btn--sm scrubline-ml" type="button" data-srestore-i="${esc(m.cid)}">Restore</button>` : ""}</div>`;
      else {
        let sb = prow("Length", numIn("s-len", m.dur, "s", { step: 0.05, min: MIN_SCENE, max: 3600, dp: 2, label: "Scene length" }), { prop: "s-len", edited: e.duration != null, scrub: "s-len" });
        sb += ex ? `<label class="scrubline-check t-body-s"><input type="checkbox" data-hold-exit${e.holdExit ? " checked" : ""}${e.duration != null && S.canEdit ? "" : " disabled"}> ${m.dur >= m.dur0 ? "Hold before the exit" : "Keep the exit"} <span class="c-3">(${ex.s.toFixed(2)}–${ex.e.toFixed(2)} s)</span></label>`
          : `<p class="t-caption c-3">No exit animation at its end: a longer scene holds its last frame.</p>`;
        sb += `<p class="t-caption c-3">Was ${m.dur0.toFixed(2)} s. Later scenes move with it; the music is cut at the film's new end.</p>`;
        sb += `<div class="scrubline-acts">${S.canEdit && S.mounts.filter((x) => !x.root).length > 1 ? `<button class="sl-btn sl-btn--sm" type="button" data-sdel-i="${esc(m.cid)}">Delete scene</button>` : ""}${S.canComment ? `<button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" data-ask-scene="${esc(m.cid)}">${icon("i-claude")}Ask Claude for a scene after it</button>` : ""}</div>`;
        h += grp("scene", "Scene", sb, { edits: Object.keys(e).length, reset: "scene" });
      }
    } else h += `<div class="scrubline-empty"><span class="sl-i lg i-layers" aria-hidden="true"></span><p class="t-body-s c-2">Select a layer in the timeline or click it in the picture to edit its text, font, position and timing.</p><p class="t-caption c-3">Edits show at once and are saved to <code>overrides.json</code>, which Claude and the render apply.</p></div>`;
    const TOKENS = brandTokens();
    if (TOKENS.length && !lane) h += grp("brand", "Brand colours · whole film", `<div class="scrubline-toks">` + TOKENS.map((t) => {
      const v = tokenVal(t), hex = v.startsWith("#") && v.length === 7 ? v : "#000000";
      return `<label class="scrubline-tok"><input type="color" data-token="${esc(t)}" value="${esc(hex)}" aria-label="${esc(t)}"${dis}><span><span class="t-body-s">${esc(title(t.replace(/^--(brand-)?/, "")))}</span><span class="t-mono c-3">${esc(v.toUpperCase())}${S.overrides.tokens?.[t] ? " · edited" : ""}</span></span></label>`;
    }).join("") + `</div>`, { dflt: !ly, edits: Object.keys(S.overrides.tokens || {}).length });
    const ed = editsList().filter((e) => lane || e.b !== "audio");       // sound edits live in the sound's own panel
    if (S.project.formats.length > 1 && S.canEdit && ["trim", "scenes", "hidden"].some((b) => (b === "hidden" ? fov(b).length : Object.keys(fov(b)).length)))
      h += `<div class="sl-section"><button class="sl-btn sl-btn--sm" type="button" data-apply-all>Apply timeline edits to all formats</button><p class="t-caption c-3">Copies this format's scene lengths, on-screen times and hidden items to the others. Moves and sizes stay per format.</p></div>`;
    h += grp("edits", "All edits this round", ed.length ? `<ul class="scrubline-edits">${ed.map((e) => `<li class="t-body-s"><span>${e.html}</span><button class="scrubline-prop__r" type="button" data-drop-ovr="${e.b}" data-drop-key="${esc(e.k)}" title="Undo this edit" aria-label="Undo this edit">${icon("i-reset")}</button></li>`).join("")}</ul>` : `<p class="t-body-s c-3">Nothing changed yet.</p>`, { dflt: false, edits: ed.length });
    box.innerHTML = h;
    if (box.parentElement) box.parentElement.scrollTop = scrollY;
    if (keep) { const sel = Object.entries(keep).map(([k2, v]) => `[data-${k2.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}="${CSS.escape(v)}"]`).join(""); const f = sel && box.querySelector(sel); if (f && f.matches("input, textarea, select")) { f.focus(); if (caret && caret[0] != null) try { f.setSelectionRange(caret[0], caret[1]); } catch {} } }
    wireInspector(box, ly); wireObj(box, ly);
    wireAudioPanel(box, lane);
    renderEC(); ecWide();
    if (S.leftTab === "presets" && S.pKey !== S.sel) { S.pKey = S.sel; renderLeft(); }   // the Presets tab names the selected layer
  }
  /** The inspector's Time section: Start, In / Out (film seconds), Speed % with presets and the length it gives, Fade out at Out, and a caption of what's edited. */
  function timeSection(ly) {
    const c = clipOf(ly.key), dis = S.canEdit ? "" : " disabled", pc = Math.round(c.speed * 100), ph = phasesOf(ly), noExit = !(ph && ph.exit && ph.exit !== ph.entrance);
    let tb = prow("Start", numIn("c-start", c.start, "s", { step: 0.05, min: 0, dp: 2, label: "Start" }), { prop: "c-start", edited: c.edited.time, scrub: "c-start" });
    tb += prow("In / Out", `${numIn("c-in", c.in, "in", { step: 0.05, min: 0, dp: 2, label: "In" })}${numIn("c-out", c.out, "out", { step: 0.05, min: 0, dp: 2, label: "Out" })}`, { prop: "c-in c-out", edited: c.edited.trim, scrub: "c-in" });
    tb += prow("Speed", `${numIn("c-speed", pc, "%", { step: 5, min: 5, max: 1000, dp: 0, label: "Speed" })}<span class="t-mono c-3 scrubline-clen">${c.len.toFixed(2)} s</span>`, { prop: "c-speed", edited: c.edited.speed, scrub: "c-speed" })
      + `<div class="sl-seg scrubline-segs scrubline-speeds">${[50, 75, 100, 150, 200].map((v) => `<button class="sl-seg__opt" type="button" data-speed="${v}" aria-pressed="${v === pc}"${dis}>${v} %</button>`).join("")}</div>`;
    if (noExit) tb += `<div class="scrubline-fadeout"><label class="scrubline-check t-body-s"><input type="checkbox" data-trim-fade${c.fade ? " checked" : ""}${c.trim.out != null && S.canEdit ? "" : " disabled"}> Fade out at Out</label>${numIn("c-fade", c.fade || 0.2, "s", { step: 0.05, min: 0.05, max: 5, dp: 2, label: "Fade length" }).replace("<input ", `<input${c.fade ? "" : " disabled"} `)}</div>`;
    const sh = c.shift, what = [sh ? `Moved ${sh > 0 ? "+" : "−"}${Math.abs(sh).toFixed(2)} s` : "", c.edited.speed ? `plays at ${pc} %` : "", `on screen ${c.in.toFixed(2)}–${c.out.toFixed(2)} s`].filter(Boolean);
    return tb + `<p class="t-caption c-3 scrubline-clipnote">${esc(what.join(" · "))}${c.keyed.size ? ` · its keyframes follow Start and Speed` : ""}.</p>`;
  }
  /** A 3D object's static offset (transform "scene:@id": x/y/z scene units, rx/ry/rz radians shown in degrees, sx/sy/sz), added to
   *  the scene's own motion for the whole scene; or, on the scripted row, why its values can't be edited. */
  function objPanel(ly, dis) {
    if (!ly.obj) return `<div class="sl-section"><p class="t-body-s c-2">${window.ScrublineRuntime.objReg(ly.scene) ? "These values are animated by objects the scene doesn't list." : "This 3D scene doesn't list its objects."} Ask Claude to make them editable.</p></div>`;
    if (ly.ro) return `<div class="sl-section"><p class="t-body-s c-2">Needs a render function to edit: ask Claude to add one to the scene's object list.</p></div>`;
    const t = fov("transform")[ly.key] || {}, row = (lab, ks, k, unit, dp, def) => prow(lab, ks.map((q, i) => `<span class="scrubline-num"><input class="sl-input scrubline-num__in" inputmode="decimal" data-o3="${q}" data-k="${k}" value="${esc(fmtN((t[q] != null ? +t[q] : def) * k, dp))}" aria-label="${esc(lab)} ${"XYZ"[i]}"${dis}><span class="scrubline-num__u">${"XYZ"[i]}</span></span>`).join("") + (unit ? `<span class="c-3 t-caption">${unit}</span>` : ""), { prop: ks.join(" "), edited: ks.some((q) => q in t) });
    const b = row("Move", ["x", "y", "z"], 1, "", 2, 0) + row("Turn", ["rx", "ry", "rz"], 180 / Math.PI, "°", 1, 0) + row("Scale", ["sx", "sy", "sz"], 100, "%", 1, 1)
      + `<p class="t-caption c-3">Added to the scene's own motion for the whole scene${S.project.formats.length > 1 ? ", in this format" : ""}. To animate it, use Effect Controls.</p>`;
    return grp("o3", "Offset", b, { edits: Object.keys(t).length, reset: "o3" });
  }
  function wireObj(box, ly) {
    if (!ly || !ly.obj || !S.canEdit) return;
    const put = (patch) => { const T = { ...fov("transform") }, t = { ...(T[ly.key] || {}), ...patch }; for (const [q, v] of Object.entries(t)) if (v == null || v === (/^s/.test(q) ? 1 : 0)) delete t[q];
      if (Object.keys(t).length) T[ly.key] = t; else delete T[ly.key]; setFov("transform", T); saveOverrides(); renderInspector(); renderTimeline(); };
    box.querySelectorAll("[data-o3]").forEach((inp) => { inp.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") inp.blur(); });
      inp.addEventListener("change", () => { const v = parseFloat(inp.value); if (Number.isFinite(v)) put({ [inp.dataset.o3]: +(v / +inp.dataset.k).toFixed(5) }); }); });
    box.querySelectorAll('[data-unset^="x "], [data-unset^="rx "], [data-unset^="sx "]').forEach((b) => b.addEventListener("click", () => put(Object.fromEntries(b.dataset.unset.split(" ").map((q) => [q, null])))));
    box.querySelectorAll("[data-reset-grp]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); const g = b.dataset.resetGrp, B = g === "o3" ? "transform" : "keyframes", V = { ...fov(B) }; delete V[ly.key]; setFov(B, V); S.ecSel = null;
      if (B === "keyframes") applyKeyframes(); saveOverrides(); renderInspector(); renderTimeline(); }));
  }
  /** The right panel is wider while Effect Controls is open on an element (its own size, like assets browsing on the left). */
  // It follows the group being open on the Edit tab, not the selection, so the picture doesn't resize as you click around.
  function ecWide() { const on = S.canEdit && grpOpen("kf", false) && !$("scrubline-insp").hidden; if (root.classList.contains("sl-studio--kf") !== on) { root.classList.toggle("sl-studio--kf", on); panels.apply(); } }
  /** Set (or clear, with null) one style property of an element; drops the element's entry when nothing is left. */
  function setStyle(id, patch, group = null) {
    const all = (S.overrides.styles ||= {}), v = { ...(all[id] || {}) };
    for (const [k2, x] of Object.entries(patch)) if (x == null || x === "") delete v[k2]; else v[k2] = String(x);
    if (Object.keys(v).length) all[id] = v; else delete all[id];
    saveOverrides({ group }); drawSel();
  }
  const NUMSET = {
    fontSize: (v) => ({ fontSize: fmtN(v) + "px" }), letterSpacing: (v) => ({ letterSpacing: fmtN(v, 2) + "px" }), lineHeight: (v) => ({ lineHeight: v == null ? null : fmtN(v) + "px" }),
  };
  function wireInspector(box, ly) {
    box.querySelectorAll("details.scrubline-grp").forEach((d) => d.addEventListener("toggle", () => { (S.grp ||= {})[d.dataset.grp] = d.open; try { sessionStorage.setItem("scrubline.grp", JSON.stringify(S.grp)); } catch {} if (d.dataset.grp === "kf") { ecWide(); renderEC(); } }));
    box.querySelectorAll("[data-drop-ovr]").forEach((b) => b.addEventListener("click", () => { const bk = b.dataset.dropOvr, key = b.dataset.dropKey; dropEdit(bk, key); if (bk === "scenes" || bk === "trim") { applyScenes(); applyTiming(); repaintAll(); } applyOverrides(); applyTiming(); saveOverrides(); if (bk === "timing" || bk === "duration") repaint(key.split(":")[0]); renderInspector(); renderTimeline(); drawSel(); }));
    box.querySelectorAll("[data-ask-layer]").forEach((b) => b.addEventListener("click", () => askClaude(ly)));
    box.querySelectorAll("[data-ask-scene]").forEach((b) => b.addEventListener("click", () => askClaude(null, b.dataset.askScene)));
    box.querySelectorAll("[data-ins-remove]").forEach((b) => b.addEventListener("click", () => removeInsert(b.dataset.insRemove)));
    box.querySelectorAll("[data-ask-stale]").forEach((b) => b.addEventListener("click", () => openCompose(S.fmt.width / 2, S.fmt.height / 2, null, `My edit (${b.dataset.askWhat}) on ${b.dataset.askStale} no longer applies: that element isn't in the film any more. Can you carry it over to what replaced it?`)));
    box.querySelectorAll("[data-token]").forEach((inp) => inp.addEventListener("input", () => { (S.overrides.tokens ||= {})[inp.dataset.token] = inp.value; saveOverrides({ group: "token:" + inp.dataset.token }); }));
    box.querySelectorAll("[data-apply-all]").forEach((b) => b.addEventListener("click", applyToAllFormats));
    box.querySelectorAll("[data-multi]").forEach((b) => b.addEventListener("click", () => {
      const ks = multi(), what = b.dataset.multi;
      if (what === "hide") return hideSelection();
      if (what === "layout") { const T = { ...fov("transform") }, Bx = { ...fov("box") }; for (const k of ks) { delete T[k]; delete Bx[k]; } setFov("transform", T); setFov("box", Bx); }
      else { const TR = { ...fov("trim") }; for (const k of ks) { delete (S.overrides.timing || {})[k]; delete (S.overrides.duration || {})[k]; delete TR[k]; } setFov("trim", TR); applyTiming(); repaintAll(); }
      saveOverrides(); renderTimeline(); renderInspector(); drawSel();
    }));
    if (!ly && S.selScene && S.canEdit) {                                    // the scene panel
      const cid = S.selScene;
      box.querySelectorAll("[data-sdel-i]").forEach((b) => b.addEventListener("click", () => deleteScene(cid)));
      box.querySelectorAll("[data-srestore-i]").forEach((b) => b.addEventListener("click", () => setScenes({ [cid]: { removed: false } })));
      box.querySelectorAll("[data-hold-exit]").forEach((b) => b.addEventListener("change", () => setScenes({ [cid]: { holdExit: b.checked } })));
      box.querySelectorAll("[data-reset-grp=scene]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); setScenes({ [cid]: null }); }));
      box.querySelectorAll("[data-unset=s-len]").forEach((b) => b.addEventListener("click", () => setScenes({ [cid]: { duration: null } })));
      const inp = box.querySelector('[data-num="s-len"]');
      if (inp) {
        const go = (final) => { const v = parseFloat(inp.value); if (!Number.isFinite(v)) return; setScenes({ [cid]: { duration: Math.max(MIN_SCENE, v) } }, { save: final }); if (final) afterSceneResize(cid); };
        inp.addEventListener("change", () => go(true));
        inp.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") inp.blur(); });
      }
      return;
    }
    if (!ly || !S.canEdit) return;
    const id = ly.el && ly.el.id;
    box.querySelectorAll("[data-text-id]").forEach((f) => {
      const grow = () => { f.rows = Math.min(8, Math.max(1, f.value.split("\n").length)); };
      f.addEventListener("input", () => { (S.overrides.text ||= {})[f.dataset.textId] = f.value; grow(); saveOverrides({ group: "text:" + f.dataset.textId }); renderTimelineSoon(); });
      f.addEventListener("keydown", (e) => e.stopPropagation());
    });
    box.querySelectorAll("[data-reset-text]").forEach((b) => b.addEventListener("click", () => { delete S.overrides.text[b.dataset.resetText]; saveOverrides(); renderInspector(); renderTimeline(); }));
    box.querySelectorAll("[data-restore]").forEach((b) => b.addEventListener("click", () => setHidden([b.dataset.restore], false)));
    box.querySelectorAll("[data-trim-fade]").forEach((b) => b.addEventListener("change", () => { const f = box.querySelector('[data-num="c-fade"]'); setClip(ly.key, { fade: b.checked ? num(f && f.value, 0.2) || 0.2 : null }); renderInspector(); }));
    box.querySelectorAll("[data-speed]").forEach((b) => b.addEventListener("click", () => { setClip(ly.key, { speed: +b.dataset.speed / 100 }); renderInspector(); }));
    box.querySelectorAll("[data-lmenu]").forEach((b) => b.addEventListener("click", (e) => { const r = b.getBoundingClientRect(); e.stopPropagation(); layerMenu(ly.key, r.left, r.bottom + 4); }));
    box.querySelectorAll("[data-animate]").forEach((b) => b.addEventListener("click", () => openAnimate(b, ly.key)));
    box.querySelectorAll("[data-lock]").forEach((b) => b.addEventListener("click", () => { (S.lock ||= {})[ly.key] = !locked(ly.key); drawSel(); renderInspector(); }));
    if (!id) return;
    box.querySelectorAll("[data-font]").forEach((sel) => sel.addEventListener("change", () => {
      const p = sel.dataset.font; setStyle(id, { [p]: p === "fontFamily" ? cssFam(sel.value) : sel.value }); renderInspector();
    }));
    box.querySelectorAll("[data-blend]").forEach((sel) => sel.addEventListener("change", () => { setStyle(id, { mixBlendMode: sel.value === "normal" ? null : sel.value }); renderInspector(); }));
    box.querySelectorAll("[data-tog]").forEach((b) => b.addEventListener("click", () => { const on = b.getAttribute("aria-pressed") !== "true"; setStyle(id, { [b.dataset.tog]: on ? b.dataset.on : b.dataset.off }); renderInspector(); }));
    box.querySelectorAll("[data-seg]").forEach((b) => b.addEventListener("click", () => { setStyle(id, { [b.dataset.seg]: b.dataset.v }); renderInspector(); }));
    const fc = $("scrubline-f-color"); if (fc) { fc.addEventListener("input", () => { setStyle(id, { color: fc.value }, "color:" + id); fc.nextElementSibling.textContent = fc.value.toUpperCase(); }); fc.addEventListener("change", renderInspector); }
    box.querySelectorAll("[data-sw]").forEach((b) => b.addEventListener("click", () => { setStyle(id, { color: b.dataset.sw }); renderInspector(); }));
    box.querySelectorAll("[data-unset]").forEach((b) => b.addEventListener("click", () => {
      const ps = b.dataset.unset.split(" ");
      const CF = { "c-start": { start: null }, "c-in": { in: null, out: null }, "c-speed": { speed: null } };
      if (CF[ps[0]]) { setClip(ly.key, CF[ps[0]]); return renderInspector(); }
      if (ps[0] === "bw" || ps[0] === "bfs") { setBox(ly.key, ps[0] === "bw" ? { width: null } : { fontScale: null }); return renderInspector(); }
      const XF = { tx: ["x"], ty: ["y"], tw: ["scale", "scaleX", "scaleY"], th: ["scale", "scaleX", "scaleY"], trot: ["rotate"] };
      if (XF[ps[0]]) { const T = { ...fov("transform") }, t = { ...(T[ly.key] || {}) }; for (const p of ps) for (const k2 of XF[p]) delete t[k2]; if (Object.keys(t).length) T[ly.key] = t; else delete T[ly.key]; setFov("transform", T); saveOverrides(); drawSel(); return renderInspector(); }
      setStyle(id, Object.fromEntries(ps.map((p) => [p, null]))); renderInspector();
    }));
    // numbers: type, ↑/↓ (Shift ×10), or drag the property's label (scrub) like an editor's blue numbers
    const commitNum = (inp, v, final, group = null) => {
      const p = inp.dataset.num, lo = inp.dataset.min != null ? +inp.dataset.min : -Infinity, hi = inp.dataset.max != null ? +inp.dataset.max : Infinity;
      if (v != null) v = clamp(v, lo, hi);
      if (p.startsWith("c-")) {                                             // the Time section: one clip field, one store
        if (v == null) return; setClip(ly.key, { [{ "c-start": "start", "c-in": "in", "c-out": "out", "c-speed": "speed", "c-fade": "fade" }[p]]: p === "c-speed" ? v / 100 : v }, { save: !!final, group });
        if (final) renderInspector(); return;
      }
      if (p === "bw" || p === "bfs") {
        if (p === "bw") setBox(ly.key, { width: v }, { save: !!final });
        else setBox(ly.key, { fontScale: v == null ? null : v / baseFontSize(ly.el, ly.key) }, { save: !!final });
        if (final) renderInspector(); return;
      }
      if (p[0] === "t") {
        const g = geom(ly.el), lk = locked(ly.key);
        if (p === "tx") setTransform(ly.key, { x: v }, { save: !!final }); else if (p === "ty") setTransform(ly.key, { y: v }, { save: !!final });
        else if (p === "trot") setTransform(ly.key, { rotate: v }, { save: !!final });
        else if (p === "tw" && g.w) { const sx = v / g.w; setTransform(ly.key, { scaleX: sx, scaleY: lk ? sx : g.sy }, { save: !!final }); }
        else if (p === "th" && g.h) { const sy = v / g.h; setTransform(ly.key, { scaleY: sy, scaleX: lk ? sy : g.sx }, { save: !!final }); }
        if (final) renderInspector();
        return;
      }
      setStyle(id, NUMSET[p](v), group);
      if (final) renderInspector();
    };
    box.querySelectorAll("[data-num]").forEach((inp) => {
      const read = () => { const t = inp.value.trim(); if (t === "" && (inp.dataset.num === "lineHeight" || inp.dataset.num === "bw")) return null; const v = parseFloat(t); return Number.isFinite(v) ? v : undefined; };
      inp.addEventListener("change", () => { const v = read(); if (v !== undefined) commitNum(inp, v, true); });
      inp.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") { inp.blur(); return; }
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault(); const st = +inp.dataset.step * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1) * (e.key === "ArrowUp" ? 1 : -1), v = (read() ?? 0) + st;
        inp.value = fmtN(v, +inp.dataset.dp); if (!e.repeat || !inp.dataset.group) inp.dataset.group = newGroup("num:" + inp.dataset.num); commitNum(inp, v, false, inp.dataset.group);
      });
      inp.addEventListener("blur", () => { if (inp.dataset.dirty) { delete inp.dataset.dirty; renderInspector(); } });
      inp.addEventListener("keyup", (e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") inp.dataset.dirty = "1"; });
    });
    box.querySelectorAll("[data-scrub]").forEach((lab) => lab.addEventListener("pointerdown", (e) => {
      const row = lab.closest(".scrubline-prop"), inp = row.querySelector(`[data-num="${CSS.escape(lab.dataset.scrub)}"]`); if (!inp) return;
      e.preventDefault(); lab.setPointerCapture(e.pointerId); document.body.classList.add("is-scrubbing");
      const x0 = e.clientX, v0 = parseFloat(inp.value) || parseFloat((inp.placeholder.match(/[\d.]+/) || [])[0]) || 0, step = +inp.dataset.step, group = newGroup("scrub:" + inp.dataset.num); let moved = false;
      const mv = (ev) => { const dx = ev.clientX - x0; if (!moved && Math.abs(dx) < 2) return; moved = true; const v = v0 + Math.round(dx / 2) * step * (ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1); inp.value = fmtN(v, +inp.dataset.dp); commitNum(inp, v, false, group); };
      const up = () => { lab.removeEventListener("pointermove", mv); lab.removeEventListener("pointerup", up); lab.removeEventListener("pointercancel", up); document.body.classList.remove("is-scrubbing"); if (moved) { if (/^(t|b|c-)/.test(inp.dataset.num)) saveOverrides(); renderInspector(); } else inp.focus(); };
      lab.addEventListener("pointermove", mv); lab.addEventListener("pointerup", up); lab.addEventListener("pointercancel", up);
    }));
  }
  let rtSoon = null; const renderTimelineSoon = () => { clearTimeout(rtSoon); rtSoon = setTimeout(() => { renderTimeline(); drawSel(); }, 120); };
  function audioPanel(l) {
    const ov = (S.overrides.audio || {})[l.key] || {}, secs = l.seconds || l.dur, cs = laneClips(l), ci = clamp(S.selClip || 0, 0, cs.length - 1), c = cs[ci];
    const fo = c.fadeOut, fi = c.fadeIn;
    const asset = S.assets.find((a) => a.path === l.path), size = asset ? asset.size : l.bytes;
    const others = S.lanes.filter((y) => y !== l), dis = S.canEdit ? "" : " disabled";
    return `<div class="sl-section"><div class="scrubline-eh">${icon(l.icon, "")}<b class="t-title-m">${esc(l.name)}</b><span class="sl-chip">AUDIO</span></div>
        <p class="t-mono c-3">${esc(l.path)}${size ? " · " + kb(size) : ""} · ${secs.toFixed(2)} s · ${l.root ? "whole film" : esc(sceneName(l.media && l.media.m.cid)) + " " + l.start.toFixed(2) + "–" + (l.start + l.dur).toFixed(2) + " s"}</p>
        ${l.root ? (S.beats.length ? `<div class="scrubline-row"><span class="sl-status sl-status--resolved">${icon("i-check")}Beat map${S.beatMap && S.beatMap.bpm ? " · " + Math.round(S.beatMap.bpm) + " BPM" : ""}</span><span class="t-caption c-3">${S.beats.length} beats · drives snapping and ⇧← →</span></div>`
          : `<div class="scrubline-row"><span class="sl-status sl-status--unsaved">${icon("i-clock")}No beat map</span><span class="t-caption c-3">snapping and stepping fall back to 0.5 s</span></div>`) : ""}</div>
      <div class="sl-section"><span class="sl-eyebrow">Level</span>
        <div class="sl-field"><label for="scrubline-au-vol">Volume in the film · <span class="t-mono">${(+ov.gainDb || 0) >= 0 ? "+" : "−"}${Math.abs(+ov.gainDb || 0).toFixed(1)} dB</span></label><input id="scrubline-au-vol" class="sl-range" type="range" min="-24" max="6" step="0.5" value="${+ov.gainDb || 0}"${dis}></div>
        <div class="scrubline-toks"><div class="sl-field"><label for="scrubline-au-fi">Fade in (s)</label><input id="scrubline-au-fi" class="sl-input" inputmode="decimal" value="${fi ? fi.toFixed(2) : "0"}"${dis}></div>
          <div class="sl-field"><label for="scrubline-au-fo">Fade out (s)</label><input id="scrubline-au-fo" class="sl-input" inputmode="decimal" value="${fo ? fo.toFixed(2) : "0"}"${dis}></div></div>
        <label class="scrubline-check t-body-s"><input type="checkbox" id="scrubline-au-mute"${ov.muted ? " checked" : ""}${dis}> Mute in the film (not just in this studio)</label>
        <p class="t-caption c-3">Level and fades are saved as edits, like text and colour, and applied on render. The M and S buttons on the lane only affect what you hear here.</p></div>
      <div class="sl-section"><span class="sl-eyebrow">Clip${cs.length > 1 ? ` ${ci + 1} of ${cs.length}` : ""}</span>
        <div class="scrubline-toks"><div class="sl-field"><label for="scrubline-au-at">Start (s)</label><input id="scrubline-au-at" class="sl-input" inputmode="decimal" value="${c.at.toFixed(2)}"${dis}></div>
          <div class="sl-field"><label for="scrubline-au-from">Source in (s)</label><input id="scrubline-au-from" class="sl-input" inputmode="decimal" value="${c.from.toFixed(2)}"${dis}></div>
          <div class="sl-field"><label for="scrubline-au-dur">Length (s)</label><input id="scrubline-au-dur" class="sl-input" inputmode="decimal" value="${c.dur.toFixed(2)}"${dis}></div></div>
        <p class="t-caption c-3">In ${l.root ? "film" : "scene"} seconds. On the timeline: drag the clip to move it, an end to trim it, a top corner to fade.</p></div>
      ${l.root ? `<div class="sl-section"><span class="sl-eyebrow">Timing</span><div class="scrubline-timing">${S.canEdit ? `<div class="sl-seg"><button class="sl-seg__opt" type="button" data-au-off="-1">−1 beat</button><button class="sl-seg__opt" type="button" data-au-off="1">+1 beat</button></div>` : ""}<span class="t-body-s c-2">Starts at ${fmtT(cs[0].at)}</span></div>
        <p class="t-caption c-3">The music is the clock: moving it moves the beat grid with it. Claude sees the change with the round's edits.</p></div>` : ""}
      <div class="sl-section"><span class="sl-eyebrow">Other audio in this film</span>${others.length ? `<ul class="scrubline-otheraudio">${others.map((o) => `<li class="t-body-s">${icon(o.icon)}${esc(o.name)} · ${esc(o.file)}<span class="t-mono c-3">${o.root ? "whole film" : o.start.toFixed(1) + "–" + (o.start + o.dur).toFixed(1) + " s"}</span></li>`).join("")}</ul>` : `<p class="t-body-s c-3">None. Sound inside a scene (an &lt;audio&gt; with data-start) gets its own lane.</p>`}</div>`;
  }
  function wireAudioPanel(box, l) {
    if (!l) return;
    const set = (patch) => {
      const a = (S.overrides.audio ||= {}), v = { ...(a[l.key] || {}), ...patch };
      for (const k of Object.keys(v)) if (v[k] == null || (k === "gainDb" && !+v[k]) || (k === "offset" && !+v[k]) || (k === "fadeIn" && !+v[k] && !(l.root && S.fadeIn)) || (k === "fadeOut" && +v[k] === (l.root ? S.fade || 0 : 0)) || (k === "muted" && !v[k])) delete v[k];
      if (Object.keys(v).length) a[l.key] = v; else delete a[l.key]; saveOverrides(); renderTimeline();
    };
    const vol = $("scrubline-au-vol"); if (vol) { vol.addEventListener("input", () => { set({ gainDb: +vol.value }); vol.previousElementSibling.querySelector(".t-mono").textContent = `${+vol.value >= 0 ? "+" : "−"}${Math.abs(+vol.value).toFixed(1)} dB`; }); vol.addEventListener("change", renderInspector); }
    const clipped = Array.isArray(((S.overrides.audio || {})[l.key] || {}).clips), ci = () => clamp(S.selClip || 0, 0, laneClips(l).length - 1);
    const setClip = (k, v) => {                                             // one field of the selected clip, kept inside the file and the lane
      const cs = laneClips(l), c = cs[ci()], src = l.seconds || Infinity;
      if (k === "at") c.at = clamp(v, 0, Math.max(0, laneLim(l) - 0.05));
      else if (k === "from") { c.from = clamp(v, 0, Math.max(0, src - 0.1)); c.dur = Math.min(c.dur, src - c.from); }
      else if (k === "dur") c.dur = clamp(v, 0.1, src - c.from);
      else c[k] = clamp(v, 0, c.dur);
      c.fadeIn = Math.min(c.fadeIn, c.dur); c.fadeOut = Math.min(c.fadeOut, c.dur - c.fadeIn);
      setClips(l, cs);
    };
    const num = (el, k) => el && el.addEventListener("change", () => { const v = parseFloat(el.value); if (isNaN(v)) return; if (clipped || !/^fade/.test(k)) setClip(k, v); else set({ [k]: +clamp(v, 0, l.seconds || l.dur).toFixed(3) }); renderInspector(); });
    num($("scrubline-au-fi"), "fadeIn"); num($("scrubline-au-fo"), "fadeOut"); num($("scrubline-au-at"), "at"); num($("scrubline-au-from"), "from"); num($("scrubline-au-dur"), "dur");
    const mu = $("scrubline-au-mute"); if (mu) mu.addEventListener("change", () => { set({ muted: mu.checked }); renderInspector(); });
    box.querySelectorAll("[data-au-off]").forEach((b) => b.addEventListener("click", () => {
      if (clipped) { const d = +b.dataset.auOff * beatLen(), cs = laneClips(l), k = Math.max(d, -Math.min(...cs.map((c) => c.at))); setClips(l, cs.map((c) => ({ ...c, at: c.at + k }))); renderInspector(); return; }   // every clip by a beat
      const cur = +((S.overrides.audio || {})[l.key] || {}).offset || 0; set({ offset: Math.max(0, +(cur + +b.dataset.auOff * beatLen()).toFixed(3)) }); applyBeats(); renderInspector(); renderTimeline(); }));
  }

  // ------------------------------------------------------------ comments (pinned to a time and a point in the frame, or to a sound)
  function openCompose(px, py, target, text, request = null) {
    if (!S.canComment) return toast({ icon: "i-lock", title: "You can watch, but not comment yet", text: S.cantWhy || "Sign in to comment." });
    if (S.playing) pause();
    if (S.full) exitFull();
    S.draft = { t: +S.cur.toFixed(3), format: S.fmt.id, scene: (sceneAt(S.cur) || {}).cid, x: px == null ? null : Math.round(px), y: py == null ? null : Math.round(py), target: target || null,
      ...(px != null && target && (S.draftUnder || []).length ? { under: S.draftUnder } : {}) };
    S.draftUnder = null;
    const nextN = nextNum(), lk = audioTarget({ target }), lane = lk && S.lanes.find((l) => l.key === lk);
    const tName = lane ? `the sound · ${lane.name}` : target ? `on ${nameOf(target)}` : "";
    $("scrubline-compose-where").innerHTML = `<span class="sl-pinbadge">${nextN}</span>${esc(fmtT(S.draft.t))} · ${esc(sceneName(S.draft.scene))}${tName ? " · " + esc(tName) : ""}${target && !lane ? ` <code class="c-3">${esc(target)}</code>` : ""}`;
    $("scrubline-compose-note").textContent = lane ? "Pinned to this time on the sound" : request && px == null ? "A request to Claude, at this time" : "Pinned to this frame and spot";
    const box = $("scrubline-compose"); box.hidden = false;
    S.draftReqBase = request && request.layer ? { layer: request.layer } : null; renderReq(request);   // a typed request to Claude, its fields filled
    const ta = $("scrubline-compose-text"); ta.value = text || (request ? reqName(request) + ": " : ""); $("scrubline-compose-send").disabled = !ta.value.trim(); ta.focus();
    // place it beside the pin, inside the picture area
    const vr = view.getBoundingClientRect(), fr = frame.getBoundingClientRect();
    const ax = px == null ? fr.left + fr.width / 2 - 180 : fr.left + px * S.k + 24, ay = py == null ? fr.top + fr.height / 2 - 60 : fr.top + py * S.k - 8;
    box.style.left = clamp(ax - vr.left, 12, Math.max(12, vr.width - box.offsetWidth - 12)) + "px"; box.style.top = clamp(ay - vr.top, 12, Math.max(12, vr.height - box.offsetHeight - 12)) + "px";
    renderPins();
  }
  function closeCompose() { $("scrubline-compose").hidden = true; S.draft = null; renderPins(); }
  async function sendComment() {
    const text = $("scrubline-compose-text").value.trim(); if (!text || !S.draft) return;
    const btn = $("scrubline-compose-send"); btn.disabled = true;
    let c;
    const request = readReq();
    try { c = await api("comments", { method: "POST", body: JSON.stringify({ ...S.draft, text, ...(request ? { request } : {}) }) }); }
    catch (e) { $("scrubline-compose-note").textContent = "Not saved: " + e.message; btn.disabled = false; return; }
    closeCompose(); setCommenting(false);
    S.comments = await api("comments"); S.selComment = c && c.id; if (S.filter !== "all") S.filter = "open"; renderComments(); renderTimeline(); renderPins(); showTab("com");
    const n = c && c.n != null ? c.n : "";
    toast({ icon: "i-check", color: "var(--sl-status-resolved)", title: `Comment${n ? " #" + n : ""} posted`, text: HOSTED() ? "Saved to the branch, together with any edits that were waiting. Claude sees it at its next review." : "Saved in the project. Claude sees it at its next review." });
  }
  function setCommenting(on) {
    if (on && !S.canComment) { openCompose(); return; }
    if (on && S.textTool) setTextTool(false);
    S.commenting = on; frame.classList.toggle("is-commenting", on); $("scrubline-comment-mode").setAttribute("aria-pressed", on);
    // the hint sits under the view bar, outside the picture, so it's whole in any aspect ratio (Preview has its own pin button)
    let hint = $("scrubline-cmhint");
    if (!hint) { hint = document.createElement("p"); hint.id = "scrubline-cmhint"; hint.className = "scrubline-cmhint"; hint.setAttribute("role", "status"); hint.hidden = true; $("scrubline-view").querySelector(".sl-viewbar").after(hint); }
    hint.innerHTML = on ? `${icon("i-pin")}<span>Click where something should change · <span class="sl-kbd">Esc</span> to stop</span>` : "";
    hint.hidden = !on || !!S.full;
    if (S.full) renderFull();
  }
  function renderPins() {
    const box = $("scrubline-pins"); if (!box || !S.fmt || FRAME_MODE) return;
    const near = Math.max(0.35, beatLen());
    let h = fmtComments().filter((c) => c.x != null && Math.abs(c.t - S.cur) <= near && (statusOf(c) !== "resolved" || S.selComment === c.id)).map((c) => {
      const s = statusOf(c), cls = (s === "resolved" ? " sl-pin--resolved" : s === "fixed" || s === "asked" ? " sl-pin--claude" : "") + (S.selComment === c.id ? " sl-pin--selected" : "");
      return `<button type="button" class="sl-pin${cls}" data-cid="${esc(c.id)}" style="left:${c.x * S.k}px;top:${c.y * S.k}px" aria-label="Comment ${nOf(c)}, ${esc(ST[s][2].toLowerCase())}, ${fmtT(c.t)}" title="${esc(c.text)}">${nOf(c)}</button>`;
    }).join("");
    if (S.draft && S.draft.x != null) h += `<span class="sl-pin sl-pin--draft sl-pin--selected" style="left:${S.draft.x * S.k}px;top:${S.draft.y * S.k}px" aria-label="New comment"></span>`;
    if (S.full && S.draftPin) h += `<span class="sl-pin sl-pin--draft sl-pin--selected" style="left:${S.draftPin.x * S.k}px;top:${S.draftPin.y * S.k}px" aria-label="New note"></span>`;
    box.innerHTML = h;
  }
  const initials = (a) => { const s = String(a || "?").replace(/^@/, ""); if (/^you$/i.test(s)) return "You"; const p = s.split(/[\s._-]+/).filter(Boolean); return (p.length > 1 ? p[0][0] + p[1][0] : s.slice(0, 2)).toUpperCase(); };
  const avCls = (a) => "sl-av--" + "abcd"[[...String(a || "")].reduce((h, ch) => h + ch.charCodeAt(0), 0) % 4];
  const who = (a) => (a === "you" ? "You" : a);
  const where = (c) => { const lk = audioTarget(c), lane = lk && S.lanes.find((l) => l.key === lk); return `${fmtT(c.t)} · ${sceneName(c.scene)}${lane ? " · sound · " + lane.name : c.target ? " · " + nameOf(c.target) : ""}`; };
  function visibleComments() {
    const me = S.me || (HOSTED() ? null : "you");
    return fmtComments().filter((c) => (S.filter === "all" || (S.filter === "open" ? isOpen(c) : c.status === S.filter))
      && (!S.mine || (me && String(c.author).toLowerCase() === String(me).toLowerCase())) && (!S.sceneFilter || c.scene === S.sceneFilter)).sort((a, b) => a.t - b.t);
  }
  function renderComments() {
    if (FRAME_MODE || !S.fmt) return;
    const mine = fmtComments();
    const claude = S.comments.flatMap((c) => [c.claim ? c.claim.at : null, ...(c.replies || []).filter((r) => isClaude(r.author)).map((r) => r.at)]).filter(Boolean).sort();
    S.lastReview = [claude.at(-1), S.lastClaude].filter(Boolean).sort().at(-1) || null;
    const count = (f) => mine.filter((c) => (f === "open" ? isOpen(c) : c.status === f)).length;
    const open = count("open");
    $("scrubline-open-n").textContent = open || ""; $("scrubline-rail-open-n").textContent = open || "";
    const filters = [["open", "Open " + open], ["fixed", "Fixed " + count("fixed")], ["resolved", "Resolved " + count("resolved")], ["all", "All" + (S.filter === "all" ? " " + mine.length : "")]];
    const scenes = [...new Set(mine.map((c) => c.scene).filter(Boolean))];
    let h = `<div class="scrubline-cfilters"><div class="sl-seg" role="group" aria-label="Show">${filters.map(([k, l]) => `<button class="sl-seg__opt" type="button" data-filter="${k}" aria-pressed="${S.filter === k}">${esc(l)}</button>`).join("")}</div>
      <div class="scrubline-cfilters2"><button class="sl-btn sl-btn--sm" type="button" id="scrubline-mine" aria-pressed="${S.mine}">${icon("i-user")}Mine</button>
      <label class="vh" for="scrubline-scenef">Scene</label><select class="sl-btn sl-btn--sm" id="scrubline-scenef"><option value="">All scenes</option>${scenes.map((s) => `<option value="${esc(s)}"${S.sceneFilter === s ? " selected" : ""}>${esc(sceneName(s))}</option>`).join("")}</select>
      <span class="t-caption c-3">By time in film</span></div></div>`;
    // Claude is working: the comments it claimed (scrubline_comments) and how many it fixed since
    const claimed = S.comments.filter((c) => c.claim && isOpen(c)), since = claimed.map((c) => c.claim.at).sort()[0];
    if (claimed.length && !(S.work && (S.work.units || []).length)) {
      const done = S.comments.filter((c) => c.status === "fixed" && (c.replies || []).some((r) => isClaude(r.author) && since && r.at >= since));
      const all = done.concat(claimed.sort((a, b) => a.t - b.t));
      h += `<div class="sl-section scrubline-work" role="status"><div class="scrubline-work-h"><span class="sl-av sl-av--claude sl-av--sm"></span><b class="t-title-m">Claude is working on ${plural(all.length, "comment")}</b><span class="t-caption c-2 scrubline-nowrap">${done.length} of ${all.length} done</span></div>
        <div class="sl-progress">${all.map((c, i) => `<i class="${i < done.length ? "" : "todo"}" style="flex:1"></i>`).join("")}</div>
        <div class="sl-steps">${all.map((c, i) => { const d = i < done.length, rep = d && (c.replies || []).filter((r) => isClaude(r.author)).at(-1); return `<div class="sl-step${d ? " is-done" : ""}">${icon(d ? "i-check" : "i-clock", "")}<span>${esc(d && rep ? rep.text.split(/(?<=[.!?])\s/)[0] : c.text)}</span><span class="t-mono c-3">#${nOf(c)}</span></div>`; }).join("")}</div>
        <p class="t-caption c-2">Started ${esc(ago(since))}. Fixes appear in the picture as Claude saves them. You can keep watching and commenting.</p></div>`;
    } else {
      const waiting = mine.filter((c) => statusOf(c) === "wait");
      if (waiting.length) h += `<div class="sl-section scrubline-wait"><div class="scrubline-wait-h">${icon("i-clock", "c-2")}<p class="t-body-s c-2">Claude picks up new comments when the builder runs a review round (<code>/scrubline:review</code>). ${S.lastReview ? `Last review: ${esc(ago(S.lastReview))}.` : "No review yet."}</p></div>
        <div class="scrubline-wait-a"><button class="sl-btn sl-btn--sm" type="button" id="scrubline-copylink">${icon("i-link")}Copy link to this studio</button></div></div>`;
    }
    const list = visibleComments();
    h += `<ol>` + list.map((c) => {
      const s = statusOf(c), st = ST[s], sel = S.selComment === c.id;
      // Undo on the newest agent replies of a Fixed comment: the newest takes back its change, the one before goes back 2
      const undoable = s === "fixed" && S.canEdit && !HOSTED() ? ((S.undo || {})[c.id] || []) : [];
      const agentIx = (c.replies || []).map((r, i) => (isClaude(r.author) ? i : -1)).filter((i) => i >= 0).reverse();
      const replies = (c.replies || []).map((r, ri) => { const cl = isClaude(r.author), step = agentIx.indexOf(ri) + 1;
        const ub = step > 0 && step <= undoable.length ? `<div class="sl-msg__undo"><button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" data-undo="${esc(c.id)}" data-steps="${step}" title="${esc("Takes back: " + undoable.slice(0, step).map((u) => u.label).join("; "))}">${icon("i-reset")}${step === 1 ? "Undo this change" : `Undo last ${step} changes`}</button></div>` : "";
        return `<div class="sl-msg${cl ? " sl-msg--claude" : ""}"><span class="sl-av ${cl ? "sl-av--claude" : avCls(r.author)}">${cl ? "" : esc(initials(r.author))}</span><div class="sl-msg__meta"><b>${esc(cl ? (/codex/i.test(r.author) ? "Codex" : "Claude") : who(r.author))}</b> <time datetime="${esc(r.at)}">${esc(ago(r.at))}</time></div><p class="sl-msg__body">${esc(r.text)}</p>
          ${Array.isArray(r.change) && r.change.length ? `<div class="sl-msg__change"><span class="sl-eyebrow">What changed</span>${r.change.map((y) => `<span>${esc(y)}</span>`).join("")}</div>` : ""}${ub}</div>`; }).join("");
      const acts = (sel || s === "fixed" || s === "asked" || s === "resolved") && S.canComment;
      const canCmp = (s === "fixed" || s === "resolved") && compareAvailable() && !!beforeFor(c);
      return `<li class="sl-thread${s === "resolved" ? " is-resolved" : ""}${sel ? " is-selected" : ""}" data-thread="${esc(c.id)}">
        <div class="sl-thread__head"><span class="sl-pinbadge${s === "resolved" ? " sl-pinbadge--resolved" : ""}">${nOf(c)}</span><button class="sl-thread__where" type="button" data-goto="${esc(c.id)}" title="${esc(c.target || "")}">${esc(where(c))}</button><span class="sl-status ${st[0]}">${icon(st[1])}${esc(st[2])}</span></div>
        <div class="sl-msg"><span class="sl-av ${isClaude(c.author) ? "sl-av--claude" : avCls(c.author)}">${isClaude(c.author) ? "" : esc(initials(c.author))}</span><div class="sl-msg__meta">${esc(who(c.author))} <time datetime="${esc(c.created)}">${esc(ago(c.created))}</time></div><p class="sl-msg__body">${esc(c.text)}</p></div>
        ${c.request && REQ[c.request.type] ? `<p class="scrubline-reqline t-caption"><span class="sl-chip">${icon("i-claude")}${esc(reqName(c.request))}</span> ${esc(Object.entries(c.request).filter(([k]) => k !== "type").map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`).join(" · "))}</p>` : ""}
        ${replies}
        ${acts ? `<div class="sl-thread__actions">${canCmp ? `<button class="sl-btn sl-btn--sm" type="button" data-compare="${esc(c.id)}">${icon("i-split")}Before / after</button>` : ""}
          <button class="sl-btn sl-btn--sm${s === "fixed" ? " sl-btn--primary" : ""}" type="button" data-${s === "resolved" ? "reopen" : "resolve"}="${esc(c.id)}">${icon(s === "resolved" ? "i-refresh" : "i-check")}${s === "resolved" ? "Reopen" : "Resolve"}</button>
          <button class="sl-btn sl-btn--sm${s === "asked" ? "" : " sl-btn--quiet"}" type="button" data-reply="${esc(c.id)}">Reply</button></div>` : ""}
        ${S.replying === c.id ? `<div class="scrubline-replybox"><label class="vh" for="scrubline-reply-text">Reply</label><textarea class="sl-input sl-textarea" id="scrubline-reply-text" rows="2" placeholder="Reply to #${nOf(c)}"></textarea><div class="scrubline-row"><button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" data-reply-cancel>Cancel</button><button class="sl-btn sl-btn--sm sl-btn--primary" type="button" data-reply-send="${esc(c.id)}">Reply</button></div></div>` : ""}
      </li>`;
    }).join("") + `</ol>`;
    if (!list.length) h += `<p class="scrubline-sub">${mine.length ? "Nothing here with these filters." : `No comments yet. Press <b>Comment</b> (or C), click the frame where something should change, and describe it. Claude reads them when the builder runs a review, and replies here.`}</p>`;
    const others = S.comments.length - mine.length;
    if (others) h += `<p class="t-caption c-3 scrubline-more">${others} more on other formats.</p>`;
    const box = $("scrubline-com"); box.innerHTML = h;
    box.querySelectorAll("[data-filter]").forEach((b) => b.addEventListener("click", () => { S.filter = b.dataset.filter; store.set("filter." + S.project.name, S.filter); renderComments(); renderTimeline(); }));
    $("scrubline-mine").addEventListener("click", () => { S.mine = !S.mine; renderComments(); });
    $("scrubline-scenef").addEventListener("change", (e) => { S.sceneFilter = e.target.value; renderComments(); });
    const cl = $("scrubline-copylink"); if (cl) cl.addEventListener("click", copyLink);
    box.querySelectorAll("[data-thread]").forEach((li) => li.addEventListener("click", (e) => { if (e.target.closest("button, textarea, a, select")) return; const c = S.comments.find((y) => y.id === li.dataset.thread); if (c) openThread(c); }));
    box.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => { const c = S.comments.find((y) => y.id === b.dataset.goto); if (c) openThread(c); }));
    box.querySelectorAll("[data-resolve],[data-reopen]").forEach((b) => b.addEventListener("click", () => setStatus(b.dataset.resolve || b.dataset.reopen, b.dataset.resolve ? "resolved" : "open")));
    box.querySelectorAll("[data-reply]").forEach((b) => b.addEventListener("click", () => { S.replying = b.dataset.reply; renderComments(); $("scrubline-reply-text")?.focus(); }));
    box.querySelectorAll("[data-reply-cancel]").forEach((b) => b.addEventListener("click", () => { S.replying = null; renderComments(); }));
    box.querySelectorAll("[data-reply-send]").forEach((b) => b.addEventListener("click", () => sendReply(b.dataset.replySend)));
    box.querySelectorAll("[data-undo]").forEach((b) => b.addEventListener("click", () => undoFix(b.dataset.undo, +b.dataset.steps)));
    const rt = $("scrubline-reply-text"); if (rt) rt.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) sendReply(S.replying); if (e.key === "Escape") { S.replying = null; renderComments(); } });
    box.querySelectorAll("[data-compare]").forEach((b) => b.addEventListener("click", () => { const c = S.comments.find((y) => y.id === b.dataset.compare), bf = beforeFor(c); if (c && bf) { openThread(c);
      const rep = (c.replies || []).filter((r) => isClaude(r.author)).at(-1), ch = rep && Array.isArray(rep.change) ? rep.change.filter((x) => typeof x === "string") : [];
      startCompare(bf.ref, bf.label, { context: `${isClaude(c.author) ? "Claude" : c.author || "A"}’s comment #${nOf(c)} was on this`, change: ch.join("; ") }); } }));
    if (S.full) renderFull();
  }
  /** What Claude changed per comment that the studio can take back (local studio: /api/undo, src/undo.mjs). */
  async function loadUndo() {
    if (STATIC || HOSTED() || FRAME_MODE) return;
    try { S.undo = await api("undo"); } catch { S.undo = {}; }
    renderComments();
  }
  async function undoFix(id, steps) {
    const c = S.comments.find((y) => y.id === id), list = ((S.undo || {})[id] || []).slice(0, steps); if (!c || !list.length) return;
    if (!confirm(`Undo ${steps === 1 ? "Claude’s last change" : `Claude’s last ${steps} changes`} on #${nOf(c)}?\n\n${list.map((u) => "· " + u.label).join("\n")}\n\nThe files go back to how they were before, and the comment reopens.`)) return;
    let r;
    try { r = await api("comments/" + id + "/undo", { method: "POST", body: JSON.stringify({ steps }) }); }
    catch (e) { return toast({ icon: "i-alert", title: "Couldn’t undo", text: String(e.message || e), ms: 12000 }); }
    S.comments = await api("comments"); await loadUndo(); renderTimeline(); renderPins();
    toast({ icon: "i-reset", title: `Undid ${plural(r.undone.length, "change")} on #${nOf(c)}`, text: "The comment is open again" + (r.commit ? `, and the undo is saved as a version (${r.commit}).` : ".") });
  }
  async function sendReply(id) {
    const t = $("scrubline-reply-text"), text = t && t.value.trim(); if (!text) return;
    try { await api("comments/" + id, { method: "PATCH", body: JSON.stringify({ reply: text, author: "you" }) }); } catch (e) { toast({ icon: "i-alert", title: "Reply not saved", text: e.message }); return; }
    S.replying = null; S.comments = await api("comments"); renderComments();
  }
  async function setStatus(id, status, { quiet } = {}) {
    const c = S.comments.find((y) => y.id === id), prev = c && c.status;
    try { await api("comments/" + id, { method: "PATCH", body: JSON.stringify({ status }) }); } catch (e) { toast({ icon: "i-alert", title: "Not saved", text: e.message }); return; }
    if (status === "resolved" && S.selComment === id) S.selComment = null;  // done with it: its pin leaves the frame (click it in the list to see it again)
    S.comments = await api("comments"); renderComments(); renderTimeline(); renderPins();
    if (!quiet && c && status === "resolved") toast({ icon: "i-check", color: "var(--sl-status-resolved)", title: `Marked #${nOf(c)} resolved`, text: "It moves to Resolved. Reopen any time.", action: "Undo", ms: 10000, onAction: () => setStatus(id, prev === "resolved" ? "open" : prev, { quiet: true }) });
  }
  function openThread(c) {
    S.selComment = c.id;
    if (c.format !== S.fmt.id) return;
    if (!visibleComments().includes(c)) { S.filter = "all"; S.sceneFilter = ""; S.mine = false; }
    seek(c.t); showTab("com"); renderComments(); renderTimeline(); renderPins();
    // only the time and the thread: opening a comment never selects its element, so no selection frame is drawn over the picture
    const lk = audioTarget(c); if (lk) { S.selLane = lk; renderTimeline(); }
    $("scrubline-com").querySelector(`[data-thread="${CSS.escape(c.id)}"]`)?.scrollIntoView({ block: "nearest" });
  }
  function stepComment(dir) {
    const list = visibleComments(); if (!list.length) return;
    const i = list.findIndex((c) => c.id === S.selComment);
    const next = i < 0 ? (dir > 0 ? list.find((c) => c.t > S.cur + 1e-3) || list[0] : [...list].reverse().find((c) => c.t < S.cur - 1e-3) || list.at(-1)) : list[clamp(i + dir, 0, list.length - 1)];
    openThread(next);
  }
  function showTab(which) {
    if (which === "insp" && !S.canEdit) which = "com";
    for (const [k, pane] of [["insp", "scrubline-insp"], ["com", "scrubline-com"]]) { $(pane).hidden = which !== k; $("scrubline-tab-" + k).setAttribute("aria-selected", which === k); }
    if (typeof ecWide === "function" && S.fmt) ecWide();
  }
  // toasts: one line of what happened, with an optional action
  function toast({ icon: ic = "i-check", color = "", title: tt, text = "", action, onAction, ms = 6000 }) {
    if (FRAME_MODE) return;
    const box = $("scrubline-toasts"), el = document.createElement("div"); el.className = "sl-toast"; el.setAttribute("role", "status");
    el.innerHTML = `<span class="sl-i ${ic}"${color ? ` style="color:${color}"` : ""} aria-hidden="true"></span><div class="scrubline-toast-b"><b>${esc(tt)}</b>${text ? `<span class="c-2">${esc(text)}</span>` : ""}</div>${action ? `<button class="sl-btn sl-btn--sm" type="button">${esc(action)}</button>` : ""}`;
    if (action) el.querySelector("button").addEventListener("click", () => { el.remove(); onAction && onAction(); });
    box.appendChild(el); while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => el.remove(), ms);
    return el;
  }
  async function copyLink() {
    if (window.scrublineHosted && window.scrublineHosted.share) return window.scrublineHosted.share();
    const link = location.href.split("#")[0];
    try { await navigator.clipboard.writeText(link); toast({ title: "Link copied", text: "This studio is private to this computer: the link opens it here only." }); } catch { toast({ icon: "i-alert", title: "Couldn't copy the link", text: link }); }
  }

  // ------------------------------------------------------------ rounds and versions, from the branch's real history
  // Git has no "round 3": each checkpoint (a commit Claude makes with scrubline_checkpoint, i.e. not one of the studio's
  // own "Scrubline: …" data commits) closes a review round. What came after the last checkpoint is the round in progress.
  const DATA_RE = /^Scrubline( studio)?: /;
  const UNIT_RE = /^Scrubline: (.+) \((fixes comments? ([^)]+)|unit [^)]+)\)$/;      // one work unit's commit (scrubline_unit_done)
  const isCheckpoint = (c) => !DATA_RE.test(c.subject || "");
  const byClaude = (c) => isCheckpoint(c) || UNIT_RE.test(c.subject || "") || /^Scrubline: (Claude is reviewing|Claude is working on |plan \d+ unit|couldn't finish |reply to comment \S+ \()/.test(c.subject || "");
  function humanCommit(c) {
    const s = c.subject || ""; let r;
    if ((r = s.match(/^Scrubline studio: (\d+) edits? \((.*)\)$/))) return { icon: "i-text", text: `${plural(+r[1], "studio edit")}: ${r[2]}` };
    if ((r = s.match(/^Scrubline: comment at ([\d.]+)s/))) return { icon: "i-pin", text: `Comment at ${fmtT(+r[1])}` };
    const ref = (id) => { const cm = S.comments.find((y) => y.id === id); return cm ? "#" + nOf(cm) : "a comment"; };
    if ((r = s.match(/^Scrubline: reply to comment (\S+)(?: \((\w+)\))?/))) return { icon: "i-claude", text: `Reply on ${ref(r[1])}${r[2] === "fixed" ? " · fixed" : r[2] === "open" ? " · a question" : r[2] === "resolved" ? " · resolved" : ""}` };
    if ((r = s.match(/^Scrubline: (resolve|reopen|mark fixed) comment (\S+)/))) return { icon: r[1] === "resolve" ? "i-check" : "i-refresh", text: `${{ resolve: "Resolved", reopen: "Reopened", "mark fixed": "Marked fixed" }[r[1]]} ${ref(r[2])}` };
    if ((r = s.match(/^Scrubline: restore (.+) \(([0-9a-f]{7,40})\)$/))) return { icon: "i-reset", text: `Restored ${r[1]} (${r[2].slice(0, 7)})` };
    if (/^Scrubline: Claude is reviewing/.test(s)) return { icon: "i-claude", text: s.replace(/^Scrubline: /, "") };
    if ((r = s.match(UNIT_RE))) { const ids = r[3] ? r[3].split(/,\s*/).map(ref).join(", ") : ""; return { icon: "i-check", text: `${r[1]}${ids ? " · fixes " + ids : ""}` }; }
    if ((r = s.match(/^Scrubline: Claude is working on (.+)$/))) return { icon: "i-claude", text: `Claude started: ${r[1]}` };
    if ((r = s.match(/^Scrubline: plan (\d+) units?$/))) return { icon: "i-claude", text: `Claude planned ${plural(+r[1], "fix", "fixes")}` };
    if ((r = s.match(/^Scrubline: couldn't finish (.+)$/))) return { icon: "i-alert", text: `Claude couldn’t finish: ${r[1]}` };
    return { icon: "i-check", text: s };
  }
  function rounds(g) {
    if (!g) return [];
    const commits = (g.commits || []).slice().reverse();                   // oldest first
    const out = []; let cur = [];
    for (const c of commits) { cur.push(c); if (isCheckpoint(c)) { out.push({ commits: cur, cp: c }); cur = []; } }
    const list = out.map((r, i) => ({ n: i + 1, name: `Round ${i + 1}`, ...r, at: r.cp.date, sha: r.cp.sha }));
    if (cur.length || !list.length) list.push({ n: list.length + 1, name: `Round ${list.length + 1}`, commits: cur, cp: null, at: cur.at(-1)?.date || null, sha: cur.at(-1)?.sha || null, open: true });
    for (const r of list) {
      const counts = { comments: 0, edits: 0, replies: 0, fixes: 0 };
      for (const c of r.commits) { if (UNIT_RE.test(c.subject)) counts.fixes++; else if (/^Scrubline: comment at/.test(c.subject)) counts.comments++; else if (/^Scrubline studio:/.test(c.subject)) counts.edits += +((c.subject.match(/(\d+) edit/) || [0, 1])[1]); else if (/^Scrubline: reply to/.test(c.subject)) counts.replies++; }
      const people = [...new Set(r.commits.filter((c) => !byClaude(c)).map((c) => c.author).filter(Boolean))];
      const parts = [counts.fixes ? plural(counts.fixes, "fix", "fixes") + " by Claude" : "", counts.edits ? plural(counts.edits, "edit") : "", counts.comments ? plural(counts.comments, "comment") : "", counts.replies ? plural(counts.replies, "reply", "replies") : ""].filter(Boolean);
      r.who = r.cp ? "claude" : people[0] || null;
      r.what = r.cp ? `${r.cp.subject}${parts.length ? " · " + parts.join(", ") : ""}` : r.commits.length ? `${people.length ? people.join(", ") + ": " : ""}${parts.join(", ") || plural(r.commits.length, "change")} so far` : (g.changes || []).length ? "Changes not committed yet" : "Nothing yet";
    }
    return list;
  }
  const currentRound = () => rounds(S.git).at(-1);
  /** The version before a comment's fix: the last checkpoint before Claude's first reply on it (else the base branch). */
  function beforeFor(c) {
    if (!S.git || !c) return null;
    const rep = (c.replies || []).find((r) => isClaude(r.author)), at = rep ? rep.at : c.created;
    const rs = rounds(S.git).filter((r) => r.cp && r.at && r.at < at);
    if (rs.length) return { ref: rs.at(-1).sha, label: rs.at(-1).name };
    return S.git.base && !HOSTED() ? { ref: S.git.base, label: "Main version" } : null;
  }

  // ------------------------------------------------------------ bar (local; hosted, the broker draws it): project, round, live, save
  function setLive(state) {
    const el = $("scrubline-live"), txt = el.lastElementChild, dot = el.firstElementChild;
    const on = state === "on", claude = on && S.lastClaude && Date.now() - new Date(S.lastClaude) < 120000;
    el.className = "sl-status " + (on ? "sl-status--live" : "sl-status--paused"); dot.className = "sl-dot" + (on ? "" : " sl-dot--hollow");
    const t = state === "demo" ? "Demo · edits stay in this browser" : on ? (claude ? `Live · updated by Claude ${agoS(S.lastClaude)}` : "Live") : "Offline";
    if (txt.textContent !== t) txt.textContent = t;
    S.liveState = state;
  }
  function renderSave() {
    const el = $("scrubline-save"); if (!el) return;
    const st = S.saveState;
    const [ic, txt] = st === "saving" ? ["i-clock", "Saving…"] : st === "error" ? ["i-offline", "Couldn’t save"] : ["i-check", STATIC ? "Saved in this browser" : "All changes saved"];
    el.className = "sl-bar__save" + (st === "saving" ? " is-unsaved" : ""); el.style.color = st === "error" ? "var(--sl-status-conflict)" : "";
    el.innerHTML = `${icon(ic, "")}<span>${esc(txt)}</span>${st === "error" ? `<button class="sl-btn sl-btn--sm" type="button" id="scrubline-retry">Retry</button>` : ""}`;
    el.title = st === "error" ? S.saveErr || "" : "Edits are written to overrides.json in the project at once; Claude commits them with its next checkpoint.";
    const r = $("scrubline-retry"); if (r) r.addEventListener("click", () => saveOverrides());
  }
  function renderBar() {
    const rs = rounds(S.git), cur = rs.at(-1);
    const btn = $("scrubline-round"); btn.hidden = !S.git; $("scrubline-round-sep").hidden = !S.git;
    $("scrubline-details-btn").hidden = !S.git; $("scrubline-tab-versions").hidden = !S.git && !S.versionsOff;
    if (!S.git) return;
    btn.innerHTML = `Review round ${cur ? cur.n : 1}${icon("i-down")}`;
    $("scrubline-round-menu").innerHTML = rs.slice().reverse().map((r) => `<button type="button" role="menuitem" data-round="${r.n}"${r === cur ? ' aria-current="true"' : ""}><span>${esc(r.name)}${r === cur ? " · now" : ""}</span><span class="t-caption">${esc(r.at ? ago(r.at) : "")}</span><span class="t-caption">${esc(r.what)}</span></button>`).join("")
      + `<button type="button" role="menuitem" data-round="0"><span>Main version</span><span class="t-caption"></span><span class="t-caption">Where round 1 started${S.git.base ? " · " + esc(S.git.base) : ""}</span></button>`;
  }

  // ------------------------------------------------------------ left: assets and versions
  const TYPES = [["all", "All", "i-layers"], ["video", "Video", "i-video"], ["image", "Image", "i-image"], ["audio", "Audio", "i-audio"], ["font", "Fonts", "i-font"], ["3d", "3D", "i-cube"]];
  const typeOf = (p) => { const e = p.split(".").pop().toLowerCase(); return /^(jpg|jpeg|png|webp|gif|svg|avif)$/.test(e) ? "image" : /^(mp4|webm|mov|m4v)$/.test(e) ? "video" : /^(mp3|wav|m4a|ogg|aac)$/.test(e) ? "audio" : /^(woff2?|ttf|otf)$/.test(e) ? "font" : /^(glb|gltf|obj|fbx)$/.test(e) ? "3d" : "other"; };
  const TYPE_ICON = { image: "i-image", video: "i-video", audio: "i-audio", font: "i-font", "3d": "i-cube", other: "i-doc" };
  const TYPE_WORD = { all: "files", video: "videos", image: "images", audio: "sound files", font: "fonts", "3d": "3D models", other: "other files" };
  const usedIn = (a) => a.all ? "All scenes" : (a.scenes || []).length ? a.scenes.map(sceneName).join(", ") : "Not used";
  async function loadAssets(onlyRender) {
    if (!onlyRender) { try { S.assets = await api("assets"); } catch { S.assets = []; } }
    for (const a of S.assets) a.type ||= typeOf(a.path);
    $("scrubline-asset-n").textContent = S.assets.length || "";
    renderLeft();
  }
  function renderLeft() {
    if (FRAME_MODE || !S.fmt) return;
    root.classList.toggle("sl-studio--assets", S.leftTab === "assets" && !!(!!S.aSel || S.aview === "list" || S.atype !== "all" || !!S.aquery || S.aBrowse));   // wider while browsing
    panels.apply();
    $("scrubline-tab-assets").setAttribute("aria-selected", S.leftTab === "assets"); $("scrubline-tab-versions").setAttribute("aria-selected", S.leftTab === "versions"); $("scrubline-tab-presets").setAttribute("aria-selected", S.leftTab === "presets");
    const box = $("scrubline-left");
    if (S.leftTab === "versions") return renderVersions(box);
    if (S.leftTab === "presets") return renderPresets(box);
    const cid = (sceneAt(S.cur) || {}).cid, base = (a) => a.path.split("/").pop();
    let list = S.assets.filter((a) => (S.atype === "all" || a.type === S.atype) && (!S.aused || a.all || (a.scenes || []).includes(cid)) && (!S.aquery || a.path.toLowerCase().includes(S.aquery.toLowerCase())));
    list = list.sort(S.asort === "size" ? (a, b) => b.size - a.size : S.asort === "type" ? (a, b) => a.type.localeCompare(b.type) || base(a).localeCompare(base(b)) : (a, b) => base(a).localeCompare(base(b)));
    const thumb = (a, big) => a.type === "image" ? `<img src="${esc(a.path)}" alt="" loading="lazy">` : a.type === "video" ? `<video src="${esc(a.path)}" muted preload="metadata"></video>` : icon(TYPE_ICON[a.type] || "i-doc", big ? "lg" : "");
    const dark = (a) => (a.type === "image" || a.type === "video" ? " scrubline-thumb-dark" : "");
    const drag = (a) => (S.canEdit && (a.type === "image" || a.type === "video") && !a.sequence ? ' draggable="true"' : "");   // drag onto the picture or the timeline: an insert
    const ext = (a) => { const e = (a.path.split(".").pop() || "").toUpperCase(); return /^(WOFF2?|TTF|OTF)$/.test(e) ? "FONT" : e; };
    let h = `<div class="scrubline-afilters"><label class="sl-search">${icon("i-search", "")}<span class="vh">Search assets</span><input class="sl-input" type="search" id="scrubline-aq" placeholder="Search files" value="${esc(S.aquery)}"></label>
      <div class="scrubline-types" role="group" aria-label="Type">${TYPES.map(([k, l, ic]) => `<button class="sl-seg__opt" type="button" data-atype="${k}" aria-pressed="${S.atype === k}">${icon(ic)}${l}</button>`).join("")}</div>
      <div class="scrubline-arow2"><button class="sl-btn sl-btn--sm" type="button" id="scrubline-aused" aria-pressed="${S.aused}">${icon("i-check")}Used in ${esc(sceneName(cid))}</button>
        <button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" id="scrubline-asort" title="Sort by name, size or type">${S.asort === "size" ? "Size" : S.asort === "type" ? "Type" : "Name"}${icon("i-down")}</button>
        <div class="sl-seg" role="group" aria-label="View"><button class="sl-seg__opt" type="button" data-aview="grid" aria-current="${S.aview === "grid"}" aria-label="Grid">${icon("i-grid")}</button><button class="sl-seg__opt" type="button" data-aview="list" aria-current="${S.aview === "list"}" aria-label="List">${icon("i-list")}</button></div></div></div>`;
    if (!list.length) {
      const inScene = S.assets.filter((a) => a.all || (a.scenes || []).includes(cid));
      const ONE = { video: "video", image: "image", audio: "sound file", font: "font", "3d": "3D model", other: "other file" };
      const kinds = [...new Set(inScene.map((a) => a.type))].map((t) => { const n = inScene.filter((a) => a.type === t).length; return n === 1 ? "one " + ONE[t] : n + " " + (TYPE_WORD[t] || t); });
      h += `<div class="sl-empty"><svg class="sl-ruler-art" viewBox="0 0 160 28" aria-hidden="true"><path d="M1 14v13M17 20v7M33 20v7M49 20v7M65 14v13M81 20v7M97 20v7M113 20v7M129 14v13M145 20v7" stroke="currentColor"/><path d="M88 2v26" stroke="#D8AE2C" stroke-width="1.5"/></svg>
        <p class="t-title-m">${S.aquery ? `Nothing matches “${esc(S.aquery)}”` : S.assets.length ? `No ${esc(TYPE_WORD[S.atype])} ${S.aused ? "in " + esc(sceneName(cid)) : "in the project"}` : "No files in assets/"}</p>
        <p class="t-body-s c-2">${S.aused ? `${esc(sceneName(cid))} uses ${plural(inScene.length, "file")}${kinds.length ? ": " + esc(kinds.join(", ")) : ""}. ` : ""}${S.assets.length ? `Clear the filters to see all ${plural(S.assets.length, "file")} in the project.` : "Files the project keeps in assets/ show up here."}</p>
        ${S.assets.length ? `<button class="sl-btn sl-btn--sm" type="button" id="scrubline-aclear">Clear filters</button>` : ""}</div>`;
    } else if (S.aview === "list") {
      h += `<div class="scrubline-alisthead"><span></span><span class="sl-eyebrow">Name · used in</span><span class="sl-eyebrow">Size${S.asort === "size" ? " ↓" : ""}</span></div>` + list.map((a) => `<button type="button" class="sl-arow${S.aSel === a.path ? " is-sel" : ""}" data-asset="${esc(a.path)}"${drag(a)}><span class="sl-arow__icon${dark(a)}">${thumb(a)}</span><span class="scrubline-min0"><span class="t-body-s scrubline-aname">${esc(base(a))}</span><span class="t-caption c-3">${esc(a.path.split("/").slice(-2, -1)[0] || "")} · ${esc(usedIn(a))}</span></span><span class="t-mono c-2 scrubline-asize">${kb(a.size)}</span></button>`).join("");
    } else {
      h += `<div class="sl-assets">` + list.map((a) => `<button type="button" class="sl-asset${S.aSel === a.path ? " is-sel" : ""}" data-asset="${esc(a.path)}"${drag(a)} title="${esc(a.path)}"><span class="sl-asset__thumb${dark(a)}">${thumb(a, true)}<span class="sl-chip">${esc(ext(a))}</span></span><span class="sl-asset__name">${esc(a.sequence ? a.path.split("/").slice(-2, -1)[0] + "/ · " + a.sequence + " frames" : base(a))}</span><span class="sl-asset__meta">${kb(a.size)} · ${esc(usedIn(a))}</span></button>`).join("") + `</div>`;
    }
    const sel = S.assets.find((a) => a.path === S.aSel);
    if (sel) {
      const nm = base(sel);
      const ly = allLayers().filter((l) => l.el && ([...l.el.querySelectorAll("[src]")].some((e) => (e.getAttribute("src") || "").endsWith(nm)) || (l.el.getAttribute("src") || "").endsWith(nm)));
      const on = ly.length ? `${fmtT(Math.min(...ly.map((l) => l.a)))} – ${fmtT(Math.max(...ly.map((l) => l.b)))}` : sel.all ? "Whole film" : (sel.scenes || []).map((s) => { const m = S.mounts.find((y) => y.cid === s); return m ? `${fmtT(m.start)} – ${fmtT(m.start + m.dur)}` : ""; }).filter(Boolean).join(", ") || "Not on screen";
      h += `<div class="sl-section scrubline-apreview"><div class="scrubline-apreview-h"><span class="sl-asset__thumb${dark(sel)}">${thumb(sel)}</span><div class="scrubline-min0"><p class="t-body-s-strong">${esc(nm)}</p><p class="t-caption c-3">${esc(sel.path.split("/").slice(0, -1).join("/"))} · ${kb(sel.size)} · ${esc(ext(sel))}</p></div></div>
        <dl class="sl-kv"><dt>Used in</dt><dd>${esc(ly.length ? [...new Set(ly.map((l) => sceneName(l.scene) + " · " + l.name))].join(", ") : usedIn(sel))}</dd><dt>On screen</dt><dd>${esc(on)}</dd></dl>
        <div class="scrubline-acts">${ly.length ? `<button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" id="scrubline-ashow" data-key="${esc(ly[0].key)}">Show in timeline</button>` : ""}<a class="sl-btn sl-btn--sm sl-btn--quiet" href="${esc(sel.path)}" target="_blank" rel="noopener">${icon("i-external")}Open the file</a></div></div>`;
    }
    const had = document.activeElement && document.activeElement.id === "scrubline-aq", pos0 = had ? document.activeElement.selectionStart : 0;
    box.innerHTML = h;
    const q = $("scrubline-aq"); if (had) { q.focus(); q.setSelectionRange(pos0, pos0); }
    q.addEventListener("input", () => { S.aquery = q.value; renderLeft(); });
    box.querySelectorAll("[data-atype]").forEach((b) => b.addEventListener("click", () => { S.atype = b.dataset.atype; renderLeft(); }));
    box.querySelectorAll("[data-aview]").forEach((b) => b.addEventListener("click", () => { S.aview = b.dataset.aview; renderLeft(); }));
    $("scrubline-aused").addEventListener("click", () => { S.aused = !S.aused; S.aBrowse = true; renderLeft(); });
    $("scrubline-asort").addEventListener("click", () => { S.aBrowse = true; S.asort = S.asort === "name" ? "size" : S.asort === "size" ? "type" : "name"; renderLeft(); });
    const cl = $("scrubline-aclear"); if (cl) cl.addEventListener("click", () => { S.atype = "all"; S.aused = false; S.aquery = ""; renderLeft(); });
    box.querySelectorAll("[data-asset]").forEach((b) => b.addEventListener("click", () => { S.aSel = S.aSel === b.dataset.asset ? null : b.dataset.asset; renderLeft(); }));
    const sh = $("scrubline-ashow"); if (sh) sh.addEventListener("click", () => selectLayer(sh.dataset.key));
  }
  function renderVersions(box) {
    if (!S.git) {                                                            // no version history: why, and the prompt that turns it on
      const empty = S.versionsOff === "no-commits", broken = S.versionsOff === "broken";
      const prompt = broken ? "" : `Turn on version history for the Scrubline project “${S.project.name}”: ${empty ? "make its first commit" : "git init and make its first commit"} on its scrubline branch.`;
      box.innerHTML = `<div class="sl-section scrubline-novers"><p class="t-title-m">No version history</p>
        <p class="t-body-s c-2">${empty ? "This project’s git repository has no commits yet." : broken ? "This project has a .git folder that git can’t read." : "This project isn’t in a git repository."} Scrubline saves each version as a commit on its own <code>scrubline/</code> branch, so until then there’s no list of versions, no before / after, and no export from the studio. Comments, studio edits and Claude’s fixes still work, and you can undo a fix from its comment.</p>
        ${prompt ? `<p class="t-body-s c-2">To turn it on, ask Claude:</p><label class="vh" for="scrubline-vprompt">Prompt for Claude</label><textarea id="scrubline-vprompt" readonly rows="5">${esc(prompt)}</textarea>
        <div class="scrubline-row"><button class="sl-btn sl-btn--sm sl-btn--primary" type="button" id="scrubline-vcopy">${icon("i-copy")}Copy</button><span class="t-caption c-2" id="scrubline-vcopied" role="status"></span></div>` : `<p class="t-body-s c-2">Fix that repository (or remove its .git folder), then ask Claude to open the studio again.</p>`}</div>`;
      $("scrubline-vcopy")?.addEventListener("click", async () => { const t = $("scrubline-vprompt"); try { await navigator.clipboard.writeText(t.value); $("scrubline-vcopied").textContent = "Copied. Paste it into Claude."; } catch { t.focus(); t.select(); $("scrubline-vcopied").textContent = "Press Ctrl+C (⌘C on a Mac) to copy it."; } });
      return;
    }
    const rs = rounds(S.git).slice().reverse(), cur = rs[0];
    if (S.openRound == null && cur) S.openRound = cur.n;
    const prevOf = (r) => rs.find((y) => y.n === r.n - 1 && y.cp);
    let h = `<div class="scrubline-vnote"><span class="t-caption c-2">Each review round keeps every version. Nothing is lost.</span></div><ol>`;
    for (const r of rs) {
      const open = S.openRound === r.n, prev = prevOf(r), claude = r.who === "claude";
      const cmpTo = prev ? prev.sha : r.n === 1 && !HOSTED() ? S.git.base : null;
      h += `<li class="sl-thread scrubline-round${open ? " is-selected" : ""}" data-round="${r.n}"><div class="scrubline-round-h"><span class="t-title-m">${esc(r.name)}</span>${r === cur ? `<span class="sl-chip sl-chip--solid">NOW</span>` : ""}<span class="t-caption c-3">${esc(r.at ? ago(r.at) : "")}</span></div>
        <div class="scrubline-round-w"><span class="sl-av sl-av--sm ${claude ? "sl-av--claude" : avCls(r.who || "?")}">${claude ? "" : esc(initials(r.who || "?"))}</span><span class="t-body-s c-2">${esc(r.what)}</span></div>
        ${open && r.commits.length ? `<ul class="scrubline-changes">${r.commits.slice().reverse().slice(0, 12).map((c) => { const hc = humanCommit(c); return `<li class="t-caption c-2">${icon(hc.icon)}${esc(hc.text)}</li>`; }).join("")}${r.commits.length > 12 ? `<li class="t-caption c-3">…and ${r.commits.length - 12} more</li>` : ""}</ul>` : ""}
        ${open ? `<div class="scrubline-acts">${cmpTo && compareAvailable() && (r.sha || r === cur) ? `<button class="sl-btn sl-btn--sm" type="button" data-cmp-round="${r.n}">${icon("i-split")}Compare with ${prev ? "round " + prev.n : "the main version"}</button>` : ""}${r.sha && !STATIC ? `<button class="sl-btn sl-btn--sm" type="button" data-export-round="${r.n}"${S.exportWhy ? ` title="${esc("Starting an export needs your OK on GitHub: " + S.exportWhy + " Past exports can still be downloaded.")}"` : ""}>${icon("i-download")}${S.exportWhy ? "Exports" : "Export MP4"}</button>` : ""}${r !== cur && r.sha && canRestore() ? `<button class="sl-btn sl-btn--sm" type="button" data-restore-round="${r.n}" title="Make this the latest version again. Nothing is lost: every version after it stays here.">${icon("i-reset")}Restore this version</button>` : ""}<button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" data-open-details>Details</button></div>` : ""}</li>`;
    }
    h += `<li class="sl-thread scrubline-round" data-round="0"><div class="scrubline-round-h"><span class="t-title-m">Main version</span></div><div class="scrubline-round-w"><span class="t-body-s c-2">Where round 1 started${S.git && S.git.base ? " · " + esc(S.git.base) : ""}</span></div></li></ol>`;
    box.innerHTML = h;
    box.querySelectorAll("[data-round]").forEach((li) => li.addEventListener("click", (e) => { if (e.target.closest("button")) return; S.openRound = S.openRound === +li.dataset.round ? -1 : +li.dataset.round; renderLeft(); }));
    box.querySelectorAll("[data-open-details]").forEach((b) => b.addEventListener("click", openDetails));
    box.querySelectorAll("[data-export-round]").forEach((b) => b.addEventListener("click", () => { const r = rs.find((y) => y.n === +b.dataset.exportRound); if (r) openExport({ sha: r.sha, label: r.name + (r === cur ? " (now)" : ""), subject: r.cp ? r.cp.subject : "" }); }));
    box.querySelectorAll("[data-restore-round]").forEach((b) => b.addEventListener("click", () => { const r = rs.find((y) => y.n === +b.dataset.restoreRound); if (r) restoreVersion(r); }));
    box.querySelectorAll("[data-cmp-round]").forEach((b) => b.addEventListener("click", () => { const r = rs.find((y) => y.n === +b.dataset.cmpRound), p = prevOf(r); startCompare(p ? p.sha : S.git.base, p ? p.name : "Main version"); }));
  }

  // ------------------------------------------------------------ details drawer: everything git, for builders
  function renderGit(g) {
    if (!g) return;
    const prevHead = S.git && S.git.head && S.git.head.sha;
    S.git = g;
    if (!prevHead || (g.head && g.head.sha !== prevHead)) { schedulePreload(); if (prevHead) loadUndo(); }   // a new version: the recent ones shift
    const claudeC = (g.commits || []).find(byClaude); if (claudeC && (!S.lastClaude || claudeC.date > S.lastClaude)) S.lastClaude = claudeC.date;
    if (S.liveState === "on") setLive("on");
    renderBar(); renderComments(); if (S.leftTab === "versions") renderLeft(); syncCompareBtn();
    if (prevHead && g.head && g.head.sha !== prevHead && claudeC && claudeC.sha === g.head.sha && isCheckpoint(claudeC)) toast({ icon: "i-refresh", color: "var(--sl-status-claude)", title: "New version from Claude", text: g.head.subject || "", action: "Before / after", ms: 10000, onAction: () => startCompare(prevHead, "Before") });
    const dirty = g.changes.length;
    const sync = !g.github ? "Local repo (no GitHub remote)" : g.hosted ? "Read from GitHub; follows the branch" : !g.upstream ? "Not pushed yet" : g.ahead || g.behind ? `${g.ahead ? g.ahead + " to push" : ""}${g.ahead && g.behind ? " · " : ""}${g.behind ? g.behind + " behind" : ""}` : "Up to date with GitHub";
    const cr = currentRound();
    const lnk = (href, label) => href ? `<a class="sl-link" href="${esc(href)}" target="_blank" rel="noopener">${label}</a>` : label;
    let h = `<div class="sl-section"><p class="t-body-s c-2">What reviewers see as “Review round ${cr ? cr.n : 1}”, in git terms.</p>
      <dl class="sl-kv"><dt>Repository</dt><dd>${lnk(g.github && g.github.url, esc(g.name))}</dd><dt>Project</dt><dd class="t-mono">${esc(g.project && g.project !== "." ? g.project + "/" : "(the repo's root)")}</dd><dt>Branch</dt><dd class="t-mono">${esc(g.branch || "detached HEAD")}</dd>
        ${g.base ? `<dt>Based on</dt><dd class="t-mono">${esc(g.base)}</dd>` : ""}${g.head ? `<dt>Head</dt><dd><span class="t-mono">${esc(g.head.short)}</span> ${esc(g.head.subject)}</dd>` : ""}<dt>Sync</dt><dd>${esc(sync)}</dd></dl>
      <div class="scrubline-wrap">${g.links && g.links.branch ? `<a class="sl-btn sl-btn--sm" href="${esc(g.links.branch)}" target="_blank" rel="noopener">${icon("i-external")}Branch on GitHub</a>` : ""}${g.links && g.links.compare ? `<a class="sl-btn sl-btn--sm" href="${esc(g.links.compare)}" target="_blank" rel="noopener">${icon("i-external")}Compare ${esc(g.base)}…branch</a>` : ""}</div></div>`;
    if (!g.hosted) h += `<div class="sl-section"><span class="sl-eyebrow">Uncommitted · ${dirty}</span>` + (dirty ? `<ul class="scrubline-files">${g.changes.slice(0, 60).map((c) => `<li><b class="st">${esc(c.status)}</b>${esc(c.path)}</li>`).join("")}${dirty > 60 ? `<li class="c-3">…and ${dirty - 60} more</li>` : ""}</ul>` : `<p class="t-body-s c-2">Nothing. Everything on screen is committed.</p>`) + `</div>`;
    else h += `<div class="sl-section"><span class="sl-eyebrow">Uncommitted</span><p class="t-body-s c-2">Not visible from GitHub. Claude's edits show here once they're committed and pushed (a checkpoint).</p></div>`;
    const rs = rounds(g), roundOf = new Map(); for (const r of rs) for (const c of r.commits) roundOf.set(c.sha, r);
    h += `<div class="sl-section"><span class="sl-eyebrow">Commits${g.base ? " since " + esc(g.base) : ""} · ${g.commits.length}</span>` + (g.commits.length ? `<ul class="scrubline-commits">${g.commits.map((c) => { const r = roundOf.get(c.sha);
        return `<li>${lnk(c.url, `<code class="t-mono${byClaude(c) ? " is-claude" : ""}">${esc(c.short)}</code>`)}<span class="t-body-s">${esc(c.subject)}</span><span class="t-caption c-3">${esc(c.author)} · ${esc(ago(c.date))}${r ? " · round " + r.n + (r.cp === c ? " · checkpoint" : "") : ""}</span></li>`; }).join("")}</ul>`
      : `<p class="t-body-s c-2">No commits yet. Claude commits each round of changes (a checkpoint), and they appear here.</p>`) + `</div>`;
    const pre = g.project && g.project !== "." ? g.project + "/" : "";
    h += `<div class="sl-section"><span class="sl-eyebrow">Files Scrubline writes</span><p class="t-mono c-2">${esc(pre)}overrides.json<br>${esc(pre)}.scrubline/comments.json</p><p class="t-caption c-3">${g.hosted ? "Unsaved studio edits live in this browser until they’re committed, at most 10 minutes after the first one." : "Studio edits are written to these files at once and committed with Claude's next checkpoint."}</p></div>`;
    $("scrubline-gitp").innerHTML = h;
  }
  // "Restore this version" (Versions): one new commit on top of the review round's branch that puts the project back as it
  // was in that round. Nothing is rewritten or deleted, so every version after it stays in the list and can be restored
  // too. Comments (.scrubline/) stay as they are now. Local: /api/restore (src/undo.mjs). Hosted: the broker's own dialog
  // (version.restore) asks and commits, on the broker origin.
  const canRestore = () => !STATIC && !!S.git && (HOSTED() ? !!S.canRestore && !!(window.scrublineHosted && window.scrublineHosted.restore) : /^scrubline\/./.test(S.git.branch || ""));
  function restoreVersion(r) {
    if (HOSTED()) return window.scrublineHosted.restore({ sha: r.sha, label: r.name }).catch((e) => toast({ icon: "i-alert", title: "Couldn’t restore", text: String(e.message || e), ms: 12000 }));
    confirmBox(`Restore ${r.name}?`, `The video goes back to how it was in ${r.name}: its scenes, files and studio edits. It's saved as a new version on top, so nothing is lost: every version after it stays in Versions, and you can restore any of them later. Comments stay as they are now.`, "Restore this version", async () => {
      let out;
      try { out = await api("restore", { method: "POST", body: JSON.stringify({ sha: r.sha, label: r.name }) }); }
      catch (e) { return toast({ icon: "i-alert", title: "Couldn’t restore", text: String(e.message || e), ms: 12000 }); }
      toast({ icon: "i-reset", title: `Restored ${r.name}`, text: `It’s the latest version now (${out.commit}). The versions in between are still in the list.` });
    });
  }
  let detailsFrom = null;
  function openDetails() { detailsFrom = document.activeElement; $("scrubline-details").hidden = false; $("scrubline-details-close").focus(); }
  function closeDetails() { $("scrubline-details").hidden = true; if (detailsFrom && detailsFrom.focus) detailsFrom.focus(); }

  // ------------------------------------------------------------ before / after (6.5): side by side, full frame each, one clock.
  // "After" is the live picture itself (pins, playback and scrubbing keep working); "Before" is the older version in
  // frame mode in an iframe of the same size, seeked with every frame of the master clock (see seek()).
  const compareAvailable = () => !STATIC && !!S.git;
  // Older versions, kept warm: each one is a whole studio in frame mode, so loading it on demand is slow. A small pool
  // of them loads in the background after the project opens (the last three versions), and Compare shows one instantly.
  // An iframe reloads if it is moved in the page, so pooled frames never move: the one in use is laid over the Before box.
  const POOL = new Map();                                                    // ref -> { ref, f, win, ready, used }
  let poolBox = null;
  function warm(ref) {
    let e = POOL.get(ref); if (e) { e.used = Date.now(); return e; }
    if (!poolBox) { poolBox = document.createElement("div"); poolBox.className = "scrubline-pool"; poolBox.setAttribute("aria-hidden", "true"); root.appendChild(poolBox); }
    const f = document.createElement("iframe"); f.tabIndex = -1; f.title = "An older version";
    const u = new URL(location.href); u.search = ""; u.hash = "";
    for (const k of ["broker"]) if (qs.get(k)) u.searchParams.set(k, qs.get(k));
    u.searchParams.set("frame", "1"); u.searchParams.set("at", ref); u.searchParams.set("format", S.fmt.id); u.searchParams.set("t", S.cur.toFixed(3));
    f.src = u.href; f.style.width = S.fmt.width + "px"; f.style.height = S.fmt.height + "px";
    e = { ref, f, win: null, used: Date.now() };
    e.ready = new Promise((ok, bad) => f.addEventListener("load", () => {
      const poll = setInterval(() => { try { if (f.contentWindow.__scrublineReady) { clearInterval(poll); clearTimeout(give); e.win = f.contentWindow; ok(e); } } catch (err) { clearInterval(poll); clearTimeout(give); bad(err); } }, 120);
      const give = setTimeout(() => { clearInterval(poll); bad(new Error("timed out")); }, 90000);
    }, { once: true }));
    e.ready.catch(() => { if (S.cmp && S.cmp.entry === e) return; POOL.delete(ref); f.remove(); });
    poolBox.appendChild(f); POOL.set(ref, e);
    for (const old of [...POOL.values()].sort((a, b) => a.used - b.used)) {   // at most 4 kept: drop the least recently used
      if (POOL.size <= 4) break; if (S.cmp && S.cmp.entry === old) continue; old.f.remove(); POOL.delete(old.ref);
    }
    return e;
  }
  /** The versions Compare offers first: the last three saved rounds before the latest, newest first. */
  const recentVersions = () => { const head = S.git && S.git.head && S.git.head.sha;
    return rounds(S.git).filter((r) => r.cp && r.sha && r.sha !== head).reverse().slice(0, 3).map((r) => r.sha); };
  let preloading = false, preloadTimer = 0;
  /** Warm the recent versions once the studio itself has loaded and the page is idle (again when a new version lands). */
  function schedulePreload() {
    if (!S.booted || !S.git || FRAME_MODE || STATIC) return;
    clearTimeout(preloadTimer);
    preloadTimer = setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(() => preloadVersions(), { timeout: 4000 }) : preloadVersions()), 1200);
  }
  async function preloadVersions() {
    if (preloading || !compareAvailable() || FRAME_MODE || STATIC || innerWidth <= 900) return;
    const c = navigator.connection; if (c && c.saveData) return;
    const n = navigator.deviceMemory && navigator.deviceMemory < 4 ? 1 : 3;   // a light device warms only the one Compare opens first
    preloading = true;
    try { for (const ref of recentVersions().slice(0, n)) { if (POOL.has(ref)) continue; await warm(ref).ready.catch(() => {}); } }
    finally { preloading = false; }
  }
  /** Lay the pooled frame in use over the Before box (called from fit()). */
  function placeBefore() {
    if (!S.cmp || !S.cmp.entry) return;
    const f = S.cmp.entry.f, bx = S.cmp.bx, r = bx.getBoundingClientRect(), o = root.getBoundingClientRect();
    f.style.left = r.left - o.left + "px"; f.style.top = r.top - o.top + "px"; f.style.transform = `scale(${S.k})`;
  }
  /** before: a commit sha (or base branch); label: its name ("Round 2"); ctx: { context, change } for the captions. */
  function startCompare(before, label, ctx = {}) {
    if (!before || !compareAvailable()) return;
    stopCompare(); closeCompose(); setCommenting(false);
    const cr = currentRound(), head = S.git && S.git.head;
    const afterName = cr ? `${cr.name} · latest` : "Latest";
    const afterWho = head ? `${byClaude(head) ? "Claude" : esc(head.author || "")}${head.date ? ", " + esc(ago(head.date)) : ""}` : "";
    const change = ctx.change || (cr && cr.what) || "";
    const box = document.createElement("div"); box.className = "scrubline-cmp2"; box.setAttribute("aria-label", "Before and after, side by side");
    box.innerHTML = `<div class="scrubline-cmp2__pair">
        <figure class="scrubline-cmp2__fig"><figcaption><span class="t-mono-label c-2">Before</span><b class="t-body-s-strong">${esc(label)}</b>${ctx.context ? `<span class="t-caption c-3">${esc(ctx.context)}</span>` : ""}</figcaption>
          <div class="sl-frame scrubline-cmp2__box is-loading" id="scrubline-cmp-before" aria-busy="true"><span class="scrubline-cmp2__note" role="status"><i class="scrubline-spin" aria-hidden="true"></i><span class="t-mono-label">Loading ${esc(label)}…</span></span></div></figure>
        <figure class="scrubline-cmp2__fig is-after"><figcaption><span class="t-mono-label scrubline-cmp2__after">After</span><b class="t-body-s-strong">${esc(afterName)}</b>${afterWho ? `<span class="t-caption c-3">${afterWho}</span>` : ""}</figcaption>
          <div class="scrubline-cmp2__slot" id="scrubline-cmp-slot"></div></figure>
      </div>
      <div class="scrubline-cmp2__bar">
        <span class="t-caption c-2 scrubline-cmp2__sync">${icon("i-link")}Both play and scrub together · <span id="scrubline-cmp-tc">${fmtTC(S.cur)}</span></span>
        ${change ? `<span class="t-caption c-2 scrubline-cmp2__what">What changed: <b class="c-1">${esc(change)}</b></span>` : ""}
        <span class="scrubline-cmp2__acts"><span class="scrubline-menuwrap"><button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" id="scrubline-cmp-with" aria-haspopup="true" aria-expanded="false">Compare with ${esc(label === "Main version" ? "the main version" : label.replace(/^Round/, "round"))}${icon("i-down")}</button>
          <div class="sl-menu scrubline-cmp2__menu" id="scrubline-cmp-menu" role="menu" hidden></div></span>
          <button class="sl-btn sl-btn--sm" type="button" id="scrubline-cmp-close">${icon("i-x")}Close compare <span class="sl-kbd">Esc</span></button></span>
      </div>`;
    view.appendChild(box);
    const bx = box.querySelector("#scrubline-cmp-before");
    box.querySelector("#scrubline-cmp-slot").appendChild(frame);              // the live picture becomes "After"
    root.classList.add("is-comparing");
    const entry = warm(before), f = entry.f; f.title = "Before: " + label;
    S.cmp = { box, bx, entry, frame: f, win: null, label, before };
    const cmp = S.cmp, note = box.querySelector(".scrubline-cmp2__note");
    const failed = () => { bx.classList.remove("is-loading"); bx.removeAttribute("aria-busy"); note.innerHTML = `<span class="t-mono-label">Couldn’t load ${esc(label)}</span>`; };
    const show = () => { if (S.cmp !== cmp) return; f.classList.add("is-shown"); note.hidden = true; bx.classList.remove("is-loading"); bx.removeAttribute("aria-busy"); };
    entry.ready.then(() => { if (S.cmp !== cmp) return; cmp.win = entry.win; try { entry.win.scrubline.seek(S.cur); } catch {}
      requestAnimationFrame(show); }, () => { if (S.cmp === cmp) failed(); });
    // "Compare with …": the other versions (checkpoints before the latest, and the main version locally)
    const menu = box.querySelector("#scrubline-cmp-menu"), withBtn = box.querySelector("#scrubline-cmp-with");
    const opts = rounds(S.git).filter((r) => r.cp && r.sha && r.sha !== (head && head.sha)).map((r) => ({ ref: r.sha, label: r.name, what: r.what }));
    if (!HOSTED() && S.git.base) opts.unshift({ ref: S.git.base, label: "Main version", what: "" });
    // the button names the alternative: the version just before the one shown as Before (else the next one)
    const at = opts.findIndex((o) => o.ref === before), alt = opts[at - 1] || opts[at + 1] || null;
    withBtn.innerHTML = alt ? `Compare with ${esc(alt.label === "Main version" ? "the main version" : alt.label.replace(/^Round/, "round"))}${icon("i-down")}` : `Other versions${icon("i-down")}`;
    menu.innerHTML = opts.length ? opts.map((o, i) => `<button type="button" role="menuitemradio" aria-checked="${o.ref === before}" data-i="${i}"><b>${esc(o.label)}</b>${o.what ? `<span class="t-caption c-3">${esc(o.what)}</span>` : ""}</button>`).join("") : `<p class="t-caption c-3">No other versions yet.</p>`;
    withBtn.addEventListener("click", (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; withBtn.setAttribute("aria-expanded", String(!menu.hidden)); });
    menu.addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (!b) return; const o = opts[+b.dataset.i]; startCompare(o.ref, o.label, o.ref === before ? ctx : {}); });
    document.addEventListener("click", S.cmp.away = (e) => { if (!e.target.closest(".scrubline-cmp2__acts")) { menu.hidden = true; withBtn.setAttribute("aria-expanded", "false"); } });
    box.querySelector("#scrubline-cmp-close").addEventListener("click", stopCompare);
    const b = $("scrubline-compare-btn"); b.hidden = false; b.setAttribute("aria-pressed", "true"); b.innerHTML = `${icon("i-split")}Comparing with ${esc(label)}`;
    fit(); setTimeout(fit, 30);
  }
  function stopCompare() {
    if (!S.cmp) return;
    document.removeEventListener("click", S.cmp.away);
    if (S.cmp.entry) S.cmp.entry.f.classList.remove("is-shown");             // back to the pool, still warm
    view.prepend(frame);                                                     // the live picture goes back to the stage
    S.cmp.box.remove(); S.cmp = null; root.classList.remove("is-comparing"); syncCompareBtn(); fit();
  }
  function syncCompareBtn() {
    const b = $("scrubline-compare-btn"); if (S.cmp) return;
    b.hidden = !(compareAvailable() && rounds(S.git).some((r) => r.cp)); b.setAttribute("aria-pressed", "false"); b.innerHTML = `${icon("i-split")}Compare`;
  }
  /** "Compare": the current version with the round before it. */
  function compareLatest() {
    const cps = rounds(S.git).filter((r) => r.cp); if (!cps.length) return;
    const head = S.git.head && S.git.head.sha, last = cps.at(-1), prev = last.sha === head && cps.length > 1 ? cps.at(-2) : last.sha === head ? null : last;
    if (prev) startCompare(prev.sha, prev.name); else if (!HOSTED() && S.git.base) startCompare(S.git.base, "Main version");
  }

  // ------------------------------------------------------------ full-screen preview (4.10): the film as large as it goes, a mini timeline and notes
  let fullIdle = null;
  function enterFull() {
    if (S.full || !S.fmt) return; S.full = true; root.classList.add("is-full"); closeCompose(); stopCompare();
    const el = document.createElement("div"); el.className = "scrubline-full"; el.id = "scrubline-full"; view.appendChild(el);
    try { const p = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen(); if (p && p.catch) p.catch(() => {}); } catch {}
    renderFull(); setTimeout(fit, 30); wake();
  }
  function exitFull() {
    if (!S.full) return; S.full = false; root.classList.remove("is-full"); const el = $("scrubline-full"); if (el) el.remove(); S.fullOpen = null; S.draftPin = null; setCommenting(false);
    try { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } catch {}
    setTimeout(fit, 50);
  }
  function wake() { const el = $("scrubline-full"); if (!el) return; el.classList.remove("is-idle"); clearTimeout(fullIdle); fullIdle = setTimeout(() => { const a = document.activeElement; if (!(a && el.contains(a) && a.matches("input"))) el.classList.add("is-idle"); }, 2000); }
  function renderFull(onlyHead) {
    const el = $("scrubline-full"); if (!el) return;
    const d = S.fmt.duration, pct = (t) => (t / d * 100).toFixed(2) + "%";
    if (onlyHead && el.firstChild) {
      el.querySelector(".scrubline-mini-done").style.width = pct(S.cur); el.querySelector(".scrubline-mini .sl-playhead").style.left = pct(S.cur); $("scrubline-full-tc").textContent = fmtTC(S.cur);
      el.querySelectorAll(".scrubline-mini-sc span").forEach((s) => s.classList.toggle("is-current", s.dataset.cid === (sceneAt(S.cur) || {}).cid));
      const inp = $("scrubline-full-note"); if (inp && !S.draftPin) inp.placeholder = `Add a note at ${fmtT(S.cur)}…`; return;
    }
    const cm = fmtComments(), o = cm.find((c) => c.id === S.fullOpen), cr = currentRound(), draftVal = ($("scrubline-full-note") || {}).value || "";
    const bubble = o ? (() => { const s = statusOf(o), rep = (o.replies || []).filter((r) => isClaude(r.author)).at(-1);
      return `<div class="sl-thread scrubline-bubble" style="margin-left:calc(${pct(o.t)} - 30px)"><div class="sl-thread__head"><span class="sl-pinbadge${s === "resolved" ? " sl-pinbadge--resolved" : ""}">${nOf(o)}</span><span class="sl-thread__where">${esc(where(o))}</span><button class="sl-btn sl-btn--quiet sl-btn--icon sl-btn--sm" type="button" aria-label="Close" id="scrubline-bubble-x">${icon("i-x")}</button></div>
        <div class="sl-msg"><span class="sl-av ${avCls(o.author)}">${esc(initials(o.author))}</span><div class="sl-msg__meta">${esc(who(o.author))}</div><p class="sl-msg__body">${esc(o.text)}</p></div>
        ${rep ? `<div class="sl-msg sl-msg--claude"><span class="sl-av sl-av--claude"></span><div class="sl-msg__meta"><b>Claude</b></div><p class="sl-msg__body">${esc(rep.text)}</p></div>` : ""}</div>`; })() : "";
    el.innerHTML = `<div class="scrubline-full-top"><b class="t-body-s-strong">${esc($("scrubline-project").textContent)}</b><span class="t-caption">${cr && S.git ? "Review round " + cr.n + " · " : ""}Preview</span><button class="sl-btn sl-btn--sm" type="button" id="scrubline-full-exit">${icon("i-x")}Exit preview <span class="sl-kbd scrubline-kbd-bare">Esc</span></button></div>
      <div class="scrubline-full-bot">${bubble}<div class="scrubline-full-panel">
        <div class="scrubline-mini" id="scrubline-mini" aria-label="Timeline"><div class="scrubline-mini-sc">${S.mounts.filter((m) => !m.root || S.mounts.length === 1).map((m) => `<span data-cid="${esc(m.cid)}" style="flex:${m.dur}"${m === sceneAt(S.cur) ? ' class="is-current"' : ""}></span>`).join("")}</div>
          <div class="scrubline-mini-done" style="width:${pct(S.cur)}"></div>${cm.filter((c) => !audioTarget(c) && markShown(c)).map((c) => `<button class="sl-tlmark${c.status === "resolved" ? " sl-tlmark--resolved" : ""}" type="button" data-fcid="${esc(c.id)}" style="left:${pct(c.t)}" aria-label="Note ${nOf(c)} at ${esc(where(c))}">${nOf(c)}</button>`).join("")}<span class="sl-playhead" style="left:${pct(S.cur)}"></span></div>
        <div class="scrubline-full-row"><button class="sl-btn sl-btn--quiet sl-btn--icon sl-btn--sm" type="button" id="scrubline-full-fb" aria-label="Back one frame">${icon("i-frame-back")}</button><button class="sl-btn sl-btn--primary sl-play" type="button" id="scrubline-full-play" aria-label="${S.playing ? "Pause" : "Play"} (Space)">${icon(S.playing ? "i-pause" : "i-play", "")}</button><button class="sl-btn sl-btn--quiet sl-btn--icon sl-btn--sm" type="button" id="scrubline-full-ff" aria-label="Forward one frame">${icon("i-frame-fwd")}</button>
          <span class="t-mono" id="scrubline-full-tc">${fmtTC(S.cur)}</span><span class="t-mono c-3">/ ${fmtTC(d)}</span>
          ${S.canComment ? `<form class="scrubline-full-form" id="scrubline-full-form"><label class="vh" for="scrubline-full-note">Add a note</label><input id="scrubline-full-note" class="sl-input" autocomplete="off" value="${esc(draftVal)}" placeholder="${S.draftPin ? "Pinned. What should change here?" : `Add a note at ${fmtT(S.cur)}…`}">
            <button class="sl-btn sl-btn--sm" type="button" id="scrubline-full-pin" aria-pressed="${S.commenting}" title="Pin to a spot (C)">${icon("i-pin")}Pin</button><button class="sl-btn sl-btn--sm sl-btn--primary" type="submit">Post</button></form>` : `<span class="scrubline-ml"></span>`}
          <span class="sl-count sl-count--open" title="Open notes">${cm.filter(isOpen).length}</span><button class="sl-btn sl-btn--quiet sl-btn--icon sl-btn--sm" type="button" id="scrubline-full-mute" aria-label="${S.muted ? "Unmute" : "Mute"}">${icon(S.muted ? "i-mute" : "i-volume")}</button></div></div>
        <p class="t-caption scrubline-full-hint">The tools fade after 2 s without movement · move the mouse or press any key to bring them back · Space play · ← → frame · C pin · Esc exit</p></div>`;
    $("scrubline-full-exit").addEventListener("click", exitFull);
    $("scrubline-full-play").addEventListener("click", () => { S.playing ? pause() : play(); renderFull(); });
    $("scrubline-full-fb").addEventListener("click", () => { if (S.playing) pause(); stepFrame(-1); });
    $("scrubline-full-ff").addEventListener("click", () => { if (S.playing) pause(); stepFrame(1); });
    $("scrubline-full-mute").addEventListener("click", () => { toggleMute(); renderFull(); });
    const bx = $("scrubline-bubble-x"); if (bx) bx.addEventListener("click", () => { S.fullOpen = null; renderFull(); });
    el.querySelectorAll("[data-fcid]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); const c = S.comments.find((y) => y.id === b.dataset.fcid); S.fullOpen = c.id; S.selComment = c.id; seek(c.t); renderFull(); }));
    const mini = $("scrubline-mini"); mini.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) return; const r = mini.getBoundingClientRect(); if (S.playing) pause(); seek((e.clientX - r.left) / r.width * d); });
    const form = $("scrubline-full-form");
    if (form) {
      $("scrubline-full-pin").addEventListener("click", () => setCommenting(!S.commenting));
      $("scrubline-full-note").addEventListener("focus", () => { if (S.playing) pause(); if (!S.draftPin && !S.commenting) setCommenting(true); });
      $("scrubline-full-note").addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") { e.target.blur(); setCommenting(false); } });
      form.addEventListener("submit", async (e) => {
        e.preventDefault(); const text = $("scrubline-full-note").value.trim(); if (!text) return;
        const p = S.draftPin || { x: S.fmt.width / 2, y: S.fmt.height / 2, target: null };
        try {
          const c = await api("comments", { method: "POST", body: JSON.stringify({ t: +S.cur.toFixed(3), format: S.fmt.id, scene: (sceneAt(S.cur) || {}).cid, x: Math.round(p.x), y: Math.round(p.y), target: p.target, text }) });
          $("scrubline-full-note").value = ""; S.draftPin = null; setCommenting(false); S.comments = await api("comments"); S.fullOpen = c && c.id; renderComments(); renderTimeline(); renderPins(); renderFull();
        } catch (x) { toast({ icon: "i-alert", title: "Not posted", text: x.message }); }
      });
    }
  }

  // ------------------------------------------------------------ live reload: Claude edits files, the studio follows
  function live() {
    const status = (on) => setLive(on ? "on" : "off");
    // window.SCRUBLINE_LIVE: the hosted studio polls GitHub instead of the server's event stream
    if (window.SCRUBLINE_LIVE) { window.SCRUBLINE_LIVE(onEvent, status); setLive("on"); }
    else {
      const es = new EventSource("/api/events");
      let gone = null, misses = 0;
      // the studio stopped or was replaced: say so for good, instead of a tab that silently stops following Claude
      const ended = (why) => {
        if (gone) return; gone = why;
        if (why !== "offline") es.close();
        const T = { replaced: ["This studio was closed", "Claude opened another project in this repository, so its files changed under this one. Ask Claude for the Scrubline link to open it again."],
          closed: ["This studio was closed", "Claude ended this Scrubline session. Ask Claude for the Scrubline link to open it again."],
          ended: ["This studio stopped", "Claude Code stopped, and its studios with it. Ask Claude for the Scrubline link next time."],
          unauthorized: ["This link isn’t valid any more", "The studio was started again with a new link. Ask Claude for the Scrubline link."],
          offline: ["This studio isn’t running", "Claude Code may have stopped. This tab picks up again if it comes back; otherwise ask Claude for the Scrubline link."] }[why] || ["This studio stopped", ""];
        status(false); setLive("off"); const t = $("scrubline-live"); if (t) t.lastElementChild.textContent = why === "offline" ? "Offline" : "Studio closed";
        S.endedToast = toast({ icon: "i-offline", color: "var(--sl-status-conflict)", title: T[0], text: T[1], ms: 864e5 });
      };
      es.onopen = () => {
        misses = 0; status(true);
        if (S.restarting) { beforeReload("reload"); location.reload(); return; }   // the same studio, started again: pick it up
        if (gone === "offline") { gone = null; S.endedToast && S.endedToast.remove(); }
      };
      es.onerror = async () => {
        status(false); if (gone && gone !== "offline") return;
        try { const r = await fetch("/api/session", { cache: "no-store" }); if (r.status === 401) ended("unauthorized"); else misses = 0; }
        catch { if (++misses >= 2 && !S.restarting) ended("offline"); }
      };
      es.onmessage = (e) => {
        const ev = JSON.parse(e.data);
        if (ev.type === "closed") { if (ev.reason === "restarted") S.restarting = true; else ended(ev.reason); return; }
        onEvent(ev);
      };
    }
    setInterval(() => { if (S.liveState === "on" && S.lastClaude) setLive("on"); }, 1000);
  }
  function beforeReload(why) { ss.set("scrubline.t", S.cur.toFixed(3)); if (S.git && S.git.head) ss.set("scrubline.prevHead", S.git.head.sha); if (why) ss.set("scrubline.reloadWhy", why); }
  function afterReload() {
    const prev = ss.get("scrubline.prevHead"); ss.del("scrubline.prevHead"); ss.del("scrubline.reloadWhy");
    if (!prev || !S.git || !S.git.head || S.git.head.sha === prev) return;
    const head = S.git.commits.find((c) => c.sha === S.git.head.sha);
    if (head && byClaude(head)) toast({ icon: "i-refresh", color: "var(--sl-status-claude)", title: "New version from Claude", text: (head.subject ? head.subject + ". " : "") + "The picture updated where you are.", action: "Before / after", ms: 10000, onAction: () => startCompare(prev, "Before") });
    else toast({ icon: "i-refresh", title: "New version", text: "The picture updated where you are." });
  }
  // ------------------------------------------------------------ Export (README "Export"): one panel (export-panel.js); the
  // local studio renders on this computer (/api/exports, progress over the event stream); the hosted one asks the broker,
  // which draws the same panel on its own origin and renders on the user's GitHub Actions
  let xpanel = null;
  const xmmss = (s) => (s < 60 ? Math.max(5, Math.round(s / 5) * 5) + " s" : Math.round(s / 60) + " min");
  function openExport(v = {}) {
    if (STATIC) return;
    if (HOSTED()) { if (window.scrublineHosted && window.scrublineHosted.exportOpen) window.scrublineHosted.exportOpen({ sha: v.sha || null, label: v.label || null }); return; }
    if (!window.ScrublineExportPanel) return toast({ icon: "i-alert", title: "Export isn’t available", text: "The export panel didn’t load. Reload the studio." });
    xpanel ||= window.ScrublineExportPanel.create(document.body, {
      engine: "local",
      async state({ sha }) {
        let r = null, err = "";
        try { r = await api("exports"); } catch (e) { err = String(e.message || e); }
        const head = r ? r.head : null, at = sha || head;
        // no saved version (no git, or no commit yet), or no export engine here: the studio can't render, so it hands over the prompt
        const why = !S.git || !head ? (S.versionsOff === "no-commits" ? "No saved versions yet: the project’s repository has no commits, and exports render a committed version." : "No saved versions yet: this project isn’t in a git repository, and exports render a committed version.")
          : !r ? `This studio can’t render here: ${err || "the export engine didn’t start"}.` : "";
        const formats = r ? r.formats : (S.project.formats || []).map((f) => ({ id: f.id, width: f.width, height: f.height, duration: f.duration }));
        if (why) return { formats, exports: r ? r.exports : [], canStart: false, why, pending: null, estimate: () => "", version: { sha: null, short: "", label: "The project as it is now" },
          chat: { first: true, prompts: (fmt) => { const t = `Export the Scrubline project “${S.project.name}” to MP4 (${fmt === "all" || !fmt ? "all formats" : "the " + fmt + " format"}) with the studio edits baked in.`;
            return [{ id: "claude", label: "Claude Code", text: t, how: "Claude runs scrubline_export: it renders the video with the studio edits baked in, and gives you the file and a download link.", setup: "Paste it into the Claude Code session that opened this studio." },
                    { id: "codex", label: "Codex", text: t, how: "Codex runs scrubline_export with the Scrubline plugin.", setup: "Paste it into the Codex session that opened this studio." }]; } } };
        const c = S.git && (S.git.commits || []).find((x) => x.sha === at);
        return { formats: r.formats, exports: r.exports, canStart: true, pending: !sha || sha === head ? { kind: "uncommitted", n: r.uncommitted } : null,
          estimate: (d, n) => `About ${xmmss(n * (d * 2.6 + 8))} on this computer.`, version: { sha: at, short: at ? at.slice(0, 7) : "working", label: v.label || (at === head ? "The latest version" : "This version"), subject: c ? c.subject : "" } };
      },
      async start({ sha, format }) { return (await api("exports", { method: "POST", body: JSON.stringify({ sha, format }) })).exports; },
      async cancel(id) { return api("exports/" + id, { method: "DELETE" }); },
      async download(j) { const a = document.createElement("a"); a.href = `/api/exports/${j.id}.mp4`; a.download = j.name || "export.mp4"; document.body.appendChild(a); a.click(); a.remove(); },
    });
    if (document.documentElement.classList.contains("sl-light") || root.classList.contains("sl-light")) document.querySelector(".xp-scrim")?.classList.add("xp-light");
    xpanel.open(v);
  }

  // ------------------------------------------------------------ storyboard (scrubline_storyboard, skills/storyboard): Claude's still,
  // thumbnail-by-thumbnail plan of a new video, in .scrubline/storyboard.json. The person comments on frames and approves it here;
  // both are comments (target "storyboard:<frame>" or "storyboard:*", request storyboard / storyboard-approve), so the hosted
  // studio writes nothing new. Once it's approved Claude builds the video, which the Studio tab shows live.
  Object.assign(S, { sb: null, sbOn: false, sbComments: [], sbCompose: null, sbBusy: false,
    sbOpen: null, sbDraw: [], sbTool: "pen", sbColor: "red", sbText: "", sbFocus: null });          // the frame open in the modal, and what's drawn on it, unsent
  // what a person draws over a frame (src/merge-core.js cleanMarks): pen and highlighter strokes and boxes, in frame fractions
  const SB_COLORS = { red: "#ff4d4f", yellow: "#ffd34d", blue: "#3fa2ff", green: "#3ecf8e" };
  const sbSize = () => { const b = S.sb || {}; return { w: (b.format && b.format.width) || (S.fmt && S.fmt.width) || 1920, h: (b.format && b.format.height) || (S.fmt && S.fmt.height) || 1080 }; };
  function marksSvg(marks, { label = null, dim = false } = {}) {
    const { w, h } = sbSize(), u = Math.max(w, h) / 1000;
    return (marks || []).map((m, i) => { const col = SB_COLORS[m.color] || SB_COLORS.red, P = (m.pts || []).map(([x, y]) => [x * w, y * h]);
      if (!P.length) return "";
      let g;
      if (m.kind === "box") { const [[x0, y0], [x1, y1]] = [P[0], P[1] || P[0]];
        g = `<rect x="${Math.min(x0, x1).toFixed(1)}" y="${Math.min(y0, y1).toFixed(1)}" width="${Math.abs(x1 - x0).toFixed(1)}" height="${Math.abs(y1 - y0).toFixed(1)}" fill="${col}" fill-opacity=".12" stroke="${col}" stroke-width="${(4 * u).toFixed(1)}" rx="${(6 * u).toFixed(1)}"/>`; }
      else { const d = P.map(([x, y], j) => (j ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1)).join("") + (P.length === 1 ? "l0.1 0" : "");
        g = m.kind === "highlight" ? `<path d="${d}" fill="none" stroke="${col}" stroke-opacity=".38" stroke-width="${(30 * u).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`
          : `<path d="${d}" fill="none" stroke="${col}" stroke-width="${(5 * u).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`; }
      const tag = label != null && i === 0 ? `<g transform="translate(${P[0][0].toFixed(1)} ${P[0][1].toFixed(1)})"><circle r="${(22 * u).toFixed(1)}" fill="${col}"/><text text-anchor="middle" dy=".35em" font-size="${(24 * u).toFixed(1)}" font-family="IBM Plex Mono, monospace" font-weight="600" fill="#111">${esc(label)}</text></g>` : "";
      return `<g${dim ? ' opacity=".35"' : ""}>${g}${tag}</g>`; }).join("");
  }
  const sbApproved = () => { const b = S.sb; if (!b) return false; if (b.status === "approved") return true;
    return S.sbComments.some((c) => c.request && c.request.type === "storyboard-approve" && c.request.version === b.version); };
  const sbImg = (f) => { if (!f.image) return ""; const p = String(f.image);
    if (window.scrublineHosted && window.scrublineHosted.url) return window.scrublineHosted.url(p);   // the file at the commit the studio shows now
    if (STATIC) return p; return "/" + p.split("/").map(encodeURIComponent).join("/") + "?v=" + (S.sb.version || 0); };
  async function loadSb(first) {
    if (AT || FRAME_MODE) return;
    let b = null; try { b = await api("storyboard"); } catch {}
    b = b && Array.isArray(b.frames) && b.frames.length ? b : null;
    const was = S.sb; S.sb = b;
    if (!b) { if (first) S.sbOn = false; }                                  // none (yet): the Storyboard tab says how to get one
    else if (first) { const pref = ss.get("scrubline.sbmode"); S.sbOn = pref === "sb" || (pref !== "studio" && !sbApproved()); }
    else if (!was) S.sbOn = true;                                          // a storyboard just arrived: show it
    else if (b.version !== was.version && !S.sbOn) toast({ icon: "i-grid", title: `Storyboard v${b.version} is ready`, text: `${plural(b.frames.length, "frame")}: check it and comment, or approve it.`, action: "Show", ms: 12000, onAction: () => setSbMode(true) });
    setSbMode(S.sbOn, true);
  }
  function setSbMode(on, quiet) {
    S.sbOn = !!on;
    if (S.sbOn && S.playing) pause();
    if (!S.sbOn && S.sbOpen) closeSbFrame(true);
    root.classList.toggle("is-storyboard", S.sbOn); $("scrubline-sb").hidden = !S.sbOn;
    if (!quiet) ss.set("scrubline.sbmode", S.sbOn ? "sb" : "studio");
    renderSb(); renderModeSeg();
    if (window.scrublineHosted && window.scrublineHosted.mode) window.scrublineHosted.mode(S.sbOn ? "sb" : "studio");   // the broker's bar shows the same
    if (!S.sbOn) requestAnimationFrame(() => { try { fit(); renderTimeline(); } catch {} });
  }
  function renderModeSeg() {
    document.querySelectorAll("[data-mode-seg]").forEach((n) => {
      n.innerHTML = !AT && !FRAME_MODE ? `<button class="sl-seg__opt" type="button" data-sb-mode="sb" aria-current="${S.sbOn}">${icon("i-grid")}Storyboard</button><button class="sl-seg__opt" type="button" data-sb-mode="studio" aria-current="${!S.sbOn}">${icon("i-play")}Studio</button>` : ""; });
  }
  const SB_ST = { open: ["Open", "is-open"], fixed: ["Revised · check it", "is-fixed"], resolved: ["Resolved", "is-resolved"] };
  function sbThread(list) {
    if (!list.length) return "";
    return `<ul class="scrubline-sb__thread">${list.map((c) => { const st = SB_ST[c.status] || SB_ST.open;
      return `<li class="scrubline-sb__c ${st[1]}${S.sbFocus === c.id ? " is-focus" : ""}" data-sb-cid="${esc(c.id)}"><div class="scrubline-sb__chead"><b>${esc(c.author || "you")}</b>${Number.isInteger(c.n) ? `<span class="t-mono c-3">#${c.n}</span>` : ""}<span class="c-3">${esc(ago(c.created))}</span>${c.marks && c.marks.length ? `<span class="scrubline-sb__drew" title="Drawn on the frame">${icon("i-pin")}${plural(c.marks.length, "mark")}</span>` : ""}<span class="scrubline-sb__st">${esc(st[0])}</span></div>
        <p>${esc(c.text)}</p>${(c.replies || []).map((r) => `<div class="scrubline-sb__reply${/claude|codex/i.test(r.author || "") ? " is-claude" : ""}"><b>${/claude/i.test(r.author || "") ? icon("i-claude") + "Claude" : esc(r.author || "")}</b> ${esc(r.text)}</div>`).join("")}
        ${c.status === "fixed" && S.canComment ? `<div class="scrubline-acts"><button class="sl-btn sl-btn--sm" type="button" data-sb-resolve="${esc(c.id)}">${icon("i-check")}Resolve</button><button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" data-sb-reopen="${esc(c.id)}">Still not right</button></div>` : ""}</li>`; }).join("")}</ul>`;
  }
  function sbCompose(id, ok) {
    if (ok || !S.canComment) return "";
    if (S.sbCompose !== id) return `<button class="sl-btn sl-btn--sm sl-btn--quiet scrubline-sb__add" type="button" data-sb-comment="${esc(id)}">${icon("i-pin")}${id === "*" ? "Comment on the whole storyboard" : "Comment"}</button>`;
    return `<form class="scrubline-sb__form" data-sb-form="${esc(id)}"><textarea class="sl-input" rows="3" maxlength="4000" placeholder="${id === "*" ? "What should change overall? (pacing, tone, story…)" : "What should change in this frame?"}" required></textarea>
      <div class="scrubline-acts"><button class="sl-btn sl-btn--sm sl-btn--primary" type="submit"${S.sbBusy ? " disabled" : ""}>Send to Claude</button><button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" data-sb-cancel>Cancel</button><span class="t-caption c-3">⌘/Ctrl + Enter</span></div></form>`;
  }
  function renderSb() {
    const el = $("scrubline-sb"); if (!el) return;
    if (!S.sbOn) { el.innerHTML = ""; return; }
    if (!S.sb) {                                                             // no storyboard yet
      const ask = "Storyboard this video in Scrubline: one still frame per scene, with a caption, for me to review before you build anything.";
      el.innerHTML = `<div class="scrubline-sb__empty"><span class="t-mono-label c-3">Storyboard</span><h2>No storyboard yet</h2>
        <p class="t-body-s c-2">A new video starts here: Claude sketches it as still frames with short captions, within a couple of minutes and before anything is animated. You comment on the frames, draw on them, and approve; then Claude builds it in the Studio.</p>
        <p class="t-body-s c-2">To storyboard this video, ask Claude:</p><code>${esc(ask)}</code>
        <div class="scrubline-acts"><button class="sl-btn sl-btn--sm" type="button" data-sb-copy="${esc(ask)}">Copy</button><button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" data-sb-mode="studio">${icon("i-play")}Back to the Studio</button></div></div>`;
      return;
    }
    const b = S.sb, ok = sbApproved(), fr = b.frames, total = fr.reduce((a, f) => a + (+f.duration || 0), 0);
    const w = (b.format && b.format.width) || (S.fmt && S.fmt.width) || 16, h = (b.format && b.format.height) || (S.fmt && S.fmt.height) || 9;
    const fb = S.sbComments.filter((c) => !(c.request && c.request.type === "storyboard-approve"));
    const open = fb.filter((c) => c.status === "open").length, fixed = fb.filter((c) => c.status === "fixed").length;
    const state = ok ? ["Approved", "is-approved", b.status === "approved" ? "Claude is building the video in the Studio, scene by scene. Switch to Studio to watch it come together." : "Approved. Tell Claude in the chat (“storyboard approved”) if it isn't building yet; the video then comes together in the Studio, scene by scene."]
      : open ? ["Changes requested", "is-changes", `${plural(open, "open comment")}: tell Claude in the chat when you're done, and it revises the storyboard here.`]
      : fixed ? ["Revised", "is-fixed", `Claude revised the storyboard for ${plural(fixed, "comment")}. Check each frame, resolve what's right, then approve.`]
      : ["Ready for review", "is-draft", "A quick, still plan of the video: no animation yet. Comment on any frame, or approve it and Claude builds the video in the Studio."];
    let t = 0;
    const cards = fr.map((f, i) => { const at = t; t += +f.duration || 0; const th = fb.filter((c) => c.target === "storyboard:" + f.id);
      const nOpen = th.filter((c) => c.status === "open").length, live = th.filter((c) => c.status !== "resolved" && c.marks && c.marks.length);
      const foot = th.length ? `${icon("i-pin")}<span>${plural(th.length, "comment")}${nOpen ? ` · <b>${nOpen} open</b>` : ""}</span>` : ok || !S.canComment ? "<span>Open</span>" : `${icon("i-pin")}<span>Comment or draw</span>`;
      return `<article class="scrubline-sb__card${nOpen ? " has-open" : ""}" data-sb-frame="${esc(f.id)}" data-sb-open="${esc(f.id)}" role="button" tabindex="0" aria-label="${esc(`Frame ${i + 1}: ${f.title || ""}. Open it to comment`)}">
        <div class="scrubline-sb__thumb" style="aspect-ratio:${w} / ${h}">${f.image ? `<img src="${esc(sbImg(f))}" alt="" loading="lazy" decoding="async">` : `<span class="c-3">No picture</span>`}
          ${live.length ? `<svg class="scrubline-sb__marks" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">${live.map((c) => marksSvg(c.marks, { label: Number.isInteger(c.n) ? String(c.n) : "" })).join("")}</svg>` : ""}
          <span class="scrubline-sb__num">${String(i + 1).padStart(2, "0")}</span>${nOpen ? `<span class="scrubline-sb__badge" title="${esc(plural(nOpen, "open comment"))}">${icon("i-pin")}${nOpen}</span>` : ""}</div>
        <div class="scrubline-sb__meta"><span class="t-mono c-3">${esc(fmtT(at))} – ${esc(fmtT(t))}</span><span class="t-mono c-3">${esc(String(+(+f.duration).toFixed(2)))} s</span></div>
        <h3 class="scrubline-sb__title">${esc(f.title || "Frame " + (i + 1))}</h3>
        <p class="scrubline-sb__cap">${esc(f.caption || "")}</p>
        <span class="scrubline-sb__foot">${foot}</span></article>`; }).join("");
    const board = fb.filter((c) => c.target === "storyboard:*");
    const lock = !S.canComment && !ok ? `<p class="t-caption c-3">${icon("i-lock")} ${esc(S.cantWhy || "Sign in to comment on the storyboard or approve it.")}</p>` : "";
    el.innerHTML = `<header class="scrubline-sb__head">
        <div class="scrubline-sb__titles"><span class="t-mono-label c-3">Storyboard · v${esc(String(b.version || 1))}</span><h2>${esc(b.title || S.project && S.project.name || "Storyboard")}</h2>
          <span class="t-caption c-2">${esc(plural(fr.length, "frame"))} · ${esc(fmtT(total))}${b.updated ? " · updated " + esc(ago(b.updated)) : ""}</span></div>
        <span class="scrubline-sb__state ${state[1]}">${ok ? icon("i-check") : ""}${esc(state[0])}</span>
        <div class="scrubline-sb__acts">${ok ? `<button class="sl-btn sl-btn--sm sl-btn--primary" type="button" data-sb-mode="studio">${icon("i-play")}Go to Studio</button>`
          : S.canComment ? `<button class="sl-btn sl-btn--sm sl-btn--primary" type="button" data-sb-approve${S.sbBusy ? " disabled" : ""}>${icon("i-check")}Approve storyboard</button>` : ""}</div>
      </header>
      <div class="scrubline-sb__lede"><p class="t-body-s c-2">${esc(state[2])}</p>${lock}
        ${sbThread(board)}${sbCompose("*", ok)}</div>
      <div class="scrubline-sb__grid">${cards}</div>`;
    renderModeSeg();
    if (S.sbCompose) { const ta = el.querySelector(`[data-sb-form="${CSS.escape(S.sbCompose)}"] textarea`); if (ta && document.activeElement !== ta) ta.focus(); }
    if (S.sbOpen) refreshSbModal();
  }
  // ---- one frame, expanded: the picture large, its caption and thread, a comment box, and tools to draw on the picture
  // (pen, highlighter, box). The shell is built once per opened frame; live updates refresh the parts around the text box.
  const sbModal = () => document.querySelector(".scrubline-sbm");
  const sbCanDraw = () => S.canComment && !sbApproved();
  function openSbFrame(id) {
    if (!S.sb || !S.sb.frames.some((f) => f.id === id)) return;
    S.sbOpen = id; S.sbDraw = []; S.sbText = ""; S.sbFocus = null;
    sbModal()?.remove();
    const { w, h } = sbSize(), m = document.createElement("div");
    m.className = "scrubline-sbm"; m.dataset.sbmBackdrop = "";
    const tool = (k, ic, label, kb) => `<button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" data-sbm-tool="${k}" title="${label} (${kb})">${icon(ic)}${label}</button>`;
    m.innerHTML = `<div class="scrubline-sbm__box" role="dialog" aria-modal="true" aria-labelledby="scrubline-sbm-title">
      <header class="scrubline-sbm__head"><div class="scrubline-sbm__titles"><span class="t-mono-label c-3" data-sbm-where></span><h3 id="scrubline-sbm-title" data-sbm-title></h3></div>
        <button class="sl-btn sl-btn--sm sl-btn--quiet sl-btn--icon" type="button" data-sbm-nav="-1" aria-label="Previous frame (←)" title="Previous frame (←)">‹</button>
        <button class="sl-btn sl-btn--sm sl-btn--quiet sl-btn--icon" type="button" data-sbm-nav="1" aria-label="Next frame (→)" title="Next frame (→)">›</button>
        <button class="sl-btn sl-btn--sm sl-btn--quiet sl-btn--icon" type="button" data-sbm-close aria-label="Close (Esc)" title="Close (Esc)">${icon("i-x")}</button></header>
      <div class="scrubline-sbm__body">
        <div class="scrubline-sbm__stage">
          <div class="scrubline-sbm__tools" data-sbm-tools>${tool("pen", "i-pen", "Pen", "D")}${tool("highlight", "i-marker", "Highlight", "H")}${tool("box", "i-box", "Box", "B")}
            <span class="scrubline-sbm__sep"></span>${Object.keys(SB_COLORS).map((c) => `<button class="scrubline-sbm__swatch" type="button" data-sbm-color="${c}" style="--c:${SB_COLORS[c]}" aria-label="${c}" title="${title(c)}"></button>`).join("")}
            <span class="scrubline-sbm__sep"></span><button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" data-sbm-undo title="Undo the last mark (⌘/Ctrl+Z)">Undo</button><button class="sl-btn sl-btn--sm sl-btn--quiet" type="button" data-sbm-clear>Clear</button></div>
          <div class="scrubline-sbm__pic" style="aspect-ratio:${w} / ${h}; width:min(100%, calc((100vh - 230px) * ${(w / h).toFixed(4)}))"><img data-sbm-img alt="">
            <svg class="scrubline-sbm__marks" data-sbm-marks viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"></svg>
            <svg class="scrubline-sbm__draw" data-sbm-draw viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-label="Draw on the frame"></svg></div>
          <p class="t-caption c-3" data-sbm-hint></p>
        </div>
        <aside class="scrubline-sbm__side">
          <p class="scrubline-sbm__cap" data-sbm-cap></p><p class="scrubline-sb__notes" data-sbm-notes></p>
          <div data-sbm-thread></div>
          <form class="scrubline-sb__form" data-sbm-form><textarea class="sl-input" rows="4" maxlength="4000" placeholder="What should change in this frame? Draw on the picture to point at it."></textarea>
            <div class="scrubline-acts"><button class="sl-btn sl-btn--sm sl-btn--primary" type="submit">Send to Claude</button><span class="t-caption c-3" data-sbm-count></span></div></form>
        </aside></div></div>`;
    root.appendChild(m);
    const ta = m.querySelector("[data-sbm-form] textarea"); ta.addEventListener("input", () => { S.sbText = ta.value; });
    sbDrawing(m.querySelector("[data-sbm-draw]"));
    refreshSbModal();
    (sbCanDraw() ? ta : m.querySelector("[data-sbm-close]")).focus({ preventScroll: true });
  }
  function closeSbFrame(force) {
    if (!force && (S.sbDraw.length || S.sbText.trim()) && !confirm("Discard your unsent comment and drawing?")) return false;
    const id = S.sbOpen; S.sbOpen = null; S.sbDraw = []; S.sbText = ""; sbModal()?.remove();
    const card = id && document.querySelector(`#scrubline-sb [data-sb-open="${CSS.escape(id)}"]`); if (card) card.focus({ preventScroll: true });
    return true;
  }
  function refreshSbModal() {
    const m = sbModal(), fr = S.sb && S.sb.frames, i = fr ? fr.findIndex((f) => f.id === S.sbOpen) : -1;
    if (!m) return; if (i < 0) { closeSbFrame(true); return; }
    const f = fr[i], at = fr.slice(0, i).reduce((a, x) => a + (+x.duration || 0), 0), can = sbCanDraw();
    const th = S.sbComments.filter((c) => c.target === "storyboard:" + f.id && !(c.request && c.request.type === "storyboard-approve"));
    m.querySelector("[data-sbm-where]").textContent = `Frame ${String(i + 1).padStart(2, "0")} of ${fr.length} · ${fmtT(at)} – ${fmtT(at + (+f.duration || 0))} · ${+(+f.duration).toFixed(2)} s`;
    m.querySelector("[data-sbm-title]").textContent = f.title || "Frame " + (i + 1);
    const img = m.querySelector("[data-sbm-img]"), src = f.image ? sbImg(f) : ""; if (img.getAttribute("src") !== src) img.setAttribute("src", src);
    m.querySelector("[data-sbm-cap]").textContent = f.caption || "";
    const nt = m.querySelector("[data-sbm-notes]"); nt.textContent = f.notes || ""; nt.hidden = !f.notes;
    m.querySelectorAll("[data-sbm-nav]").forEach((b) => { const j = i + +b.dataset.sbmNav; b.disabled = j < 0 || j >= fr.length; });
    // the comments' marks: all of them, numbered; the one hovered or picked in the thread stands out
    m.querySelector("[data-sbm-marks]").innerHTML = th.filter((c) => c.status !== "resolved" || c.id === S.sbFocus).filter((c) => c.marks && c.marks.length)
      .map((c) => marksSvg(c.marks, { label: Number.isInteger(c.n) ? String(c.n) : "", dim: !!S.sbFocus && S.sbFocus !== c.id })).join("");
    m.querySelector("[data-sbm-thread]").innerHTML = th.length ? sbThread(th) : `<p class="t-caption c-3">No comments on this frame yet.</p>`;
    m.querySelector("[data-sbm-tools]").hidden = !can; m.querySelector("[data-sbm-form]").hidden = !can;
    m.querySelector("[data-sbm-draw]").classList.toggle("is-on", can);
    m.querySelector("[data-sbm-hint]").innerHTML = can ? "Draw on the picture to point at something: it's sent with your comment, numbered like it." : esc(sbApproved() ? "This storyboard is approved." : S.cantWhy || "Sign in to comment on the storyboard.");
    m.querySelectorAll("[data-sbm-tool]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.sbmTool === S.sbTool)));
    m.querySelectorAll("[data-sbm-color]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.sbmColor === S.sbColor)));
    m.querySelector("[data-sbm-form] button[type=submit]").disabled = S.sbBusy;
    renderSbDraft();
  }
  function renderSbDraft() {
    const m = sbModal(); if (!m) return;
    m.querySelector("[data-sbm-draw]").innerHTML = marksSvg(S.sbDraw);
    m.querySelector("[data-sbm-count]").textContent = S.sbDraw.length ? plural(S.sbDraw.length, "mark") + " on the frame" : "⌘/Ctrl + Enter";
    m.querySelector("[data-sbm-undo]").disabled = m.querySelector("[data-sbm-clear]").disabled = !S.sbDraw.length;
  }
  function sbDrawing(svg) {
    let cur = null;
    const pt = (e) => { const r = svg.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)]; };
    svg.addEventListener("pointerdown", (e) => {
      if (!sbCanDraw() || e.button) return; e.preventDefault(); svg.setPointerCapture(e.pointerId);
      const p = pt(e); cur = { kind: S.sbTool, color: S.sbColor, pts: S.sbTool === "box" ? [p, p] : [p] }; S.sbDraw.push(cur); renderSbDraft();
    });
    svg.addEventListener("pointermove", (e) => {
      if (!cur) return; const p = pt(e);
      if (cur.kind === "box") cur.pts[1] = p;
      else { const l = cur.pts[cur.pts.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) < 0.003 || cur.pts.length >= 500) return; cur.pts.push(p); }
      renderSbDraft();
    });
    const end = () => { if (!cur) return;
      const [a, b] = [cur.pts[0], cur.pts[cur.pts.length - 1]];
      if (cur.kind === "box" && (Math.abs(a[0] - b[0]) < 0.008 || Math.abs(a[1] - b[1]) < 0.008)) S.sbDraw.pop();     // a click, not a box
      cur = null; renderSbDraft(); };
    svg.addEventListener("pointerup", end); svg.addEventListener("pointercancel", end);
  }
  async function sbPost(body) {
    S.sbBusy = true; renderSb();
    try { await api("comments", { method: "POST", body: JSON.stringify({ t: 0, format: S.fmt ? S.fmt.id : "", scene: null, x: null, y: null, ...body }) }); S.comments = await api("comments"); return true; }
    catch (e) { toast({ icon: "i-x", title: "Couldn't save", text: e.message }); return false; }
    finally { S.sbBusy = false; renderSb(); }
  }
  document.addEventListener("click", async (e) => {
    const m = e.target.closest("[data-sb-mode]"); if (m) { e.preventDefault(); setSbMode(m.dataset.sbMode === "sb"); return; }
    if (!e.target.closest("#scrubline-sb, .scrubline-sbm")) return;
    const cp = e.target.closest("[data-sb-copy]"); if (cp) { try { await navigator.clipboard.writeText(cp.dataset.sbCopy); toast({ title: "Copied", text: "Paste it to Claude." }); } catch { toast({ icon: "i-x", title: "Couldn't copy", text: cp.dataset.sbCopy }); } return; }
    const op = e.target.closest("[data-sb-open]"); if (op) { openSbFrame(op.dataset.sbOpen); return; }
    if (e.target.matches("[data-sbm-backdrop]") || e.target.closest("[data-sbm-close]")) { closeSbFrame(); return; }
    const nav = e.target.closest("[data-sbm-nav]"); if (nav) { sbNav(+nav.dataset.sbmNav); return; }
    const tl = e.target.closest("[data-sbm-tool]"); if (tl) { S.sbTool = tl.dataset.sbmTool; refreshSbModal(); return; }
    const co = e.target.closest("[data-sbm-color]"); if (co) { S.sbColor = co.dataset.sbmColor; refreshSbModal(); return; }
    if (e.target.closest("[data-sbm-undo]")) { S.sbDraw.pop(); renderSbDraft(); return; }
    if (e.target.closest("[data-sbm-clear]")) { S.sbDraw = []; renderSbDraft(); return; }
    const pick = e.target.closest(".scrubline-sbm [data-sb-cid]"); if (pick && !e.target.closest("button")) { S.sbFocus = S.sbFocus === pick.dataset.sbCid ? null : pick.dataset.sbCid; refreshSbModal(); return; }
    const add = e.target.closest("[data-sb-comment]"); if (add) { S.sbCompose = add.dataset.sbComment; renderSb(); return; }
    if (e.target.closest("[data-sb-cancel]")) { S.sbCompose = null; renderSb(); return; }
    const rs = e.target.closest("[data-sb-resolve], [data-sb-reopen]");
    if (rs) { const id = rs.dataset.sbResolve || rs.dataset.sbReopen;
      try { await api("comments/" + id, { method: "PATCH", body: JSON.stringify(rs.dataset.sbResolve ? { status: "resolved" } : { status: "open", reply: "Still not right.", author: S.me || "you" }) }); S.comments = await api("comments"); }
      catch (x) { toast({ icon: "i-x", title: "Couldn't save", text: x.message }); }
      renderSb(); return; }
    if (e.target.closest("[data-sb-approve]") && S.sb) {
      const open = S.sbComments.filter((c) => c.status === "open" && !(c.request && c.request.type === "storyboard-approve")).length;
      if (open && !confirm(`${plural(open, "comment")} on this storyboard ${open === 1 ? "is" : "are"} still open. Approve it anyway?`)) return;
      if (await sbPost({ target: "storyboard:*", text: `Approved storyboard v${S.sb.version}.`, request: { type: "storyboard-approve", version: S.sb.version } }))
        toast({ icon: "i-check", title: "Storyboard approved", text: "Tell Claude in the chat, and it builds the video in the Studio, scene by scene." });
    }
  });
  function sbNav(d) {
    const fr = S.sb && S.sb.frames, i = fr ? fr.findIndex((f) => f.id === S.sbOpen) : -1, j = i + d;
    if (i < 0 || j < 0 || j >= fr.length) return;
    if ((S.sbDraw.length || S.sbText.trim()) && !confirm("Discard your unsent comment and drawing?")) return;
    openSbFrame(fr[j].id);
  }
  document.addEventListener("submit", async (e) => {
    const mf = e.target.closest("[data-sbm-form]");
    if (mf) { e.preventDefault(); const id = S.sbOpen; if (!id || !S.sb || S.sbBusy) return;
      const text = S.sbText.trim() || (S.sbDraw.length ? "See my marks on the frame." : ""); if (!text) { mf.querySelector("textarea").focus(); return; }
      const i = S.sb.frames.findIndex((x) => x.id === id), at = S.sb.frames.slice(0, Math.max(0, i)).reduce((a, x) => a + (+x.duration || 0), 0);
      S.sbBusy = true; refreshSbModal();
      const sent = await sbPost({ t: +at.toFixed(3), target: "storyboard:" + id, text, request: { type: "storyboard", frame: id, version: S.sb.version }, ...(S.sbDraw.length ? { marks: S.sbDraw } : {}) });
      if (sent && S.sbOpen === id) { S.sbDraw = []; S.sbText = ""; mf.querySelector("textarea").value = ""; }
      refreshSbModal(); return; }
    const f = e.target.closest("[data-sb-form]"); if (!f) return; e.preventDefault();
    const text = f.querySelector("textarea").value.trim(), id = f.dataset.sbForm; if (!text || !S.sb) return;
    const at = id === "*" ? 0 : S.sb.frames.slice(0, Math.max(0, S.sb.frames.findIndex((x) => x.id === id))).reduce((a, x) => a + (+x.duration || 0), 0);
    if (await sbPost({ t: +at.toFixed(3), target: "storyboard:" + id, text, request: { type: "storyboard", frame: id, version: S.sb.version } })) { S.sbCompose = null; renderSb(); }
  });
  document.addEventListener("keydown", (e) => {
    if (S.sbOpen && sbModal()) {                                             // the frame modal
      const typing = e.target.matches && e.target.matches("input, textarea");
      if (e.key === "Escape") { e.preventDefault(); closeSbFrame(); return; }
      if (typing) { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); sbModal().querySelector("[data-sbm-form]").requestSubmit(); } return; }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); sbNav(e.key === "ArrowLeft" ? -1 : 1); return; }
      if ((e.metaKey || e.ctrlKey) && (e.key === "z" || e.key === "Z")) { e.preventDefault(); S.sbDraw.pop(); renderSbDraft(); return; }
      const k = { d: "pen", h: "highlight", b: "box" }[e.key.toLowerCase()]; if (k && !e.metaKey && !e.ctrlKey && !e.altKey && sbCanDraw()) { S.sbTool = k; refreshSbModal(); }
      return;
    }
    const card = e.target.closest && e.target.closest("[data-sb-open]");
    if (card && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openSbFrame(card.dataset.sbOpen); return; }
    const f = e.target.closest && e.target.closest("[data-sb-form]"); if (!f) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); f.requestSubmit(); }
    if (e.key === "Escape") { S.sbCompose = null; renderSb(); }
  });
  async function onEvent(ev) {
    if (ev.type === "export") { if (xpanel) xpanel.update(ev.job); if (ev.job && ev.job.state === "ready" && ev.job.by !== "claude" && !(xpanel && xpanel.isOpen())) toast({ icon: "i-download", title: "Export ready", text: ev.job.name, action: "Download", onAction: () => openExport({ sha: ev.job.sha }) }); return; }
    if (ev.type === "reload") { beforeReload("reload"); location.reload(); return; }
    if (ev.type === "git") return renderGit(ev.git);
    if (ev.type !== "change") return;
    const f = ev.files;
    if (f.some((p) => p === S.fmt.base + "index.html" || /^assets\/vendor\//.test(p))) { beforeReload("files"); location.reload(); return; }
    const sceneFiles = f.filter((p) => /^([^/.][^/]*\/)?compositions\/[^/]+\.html$/.test(p));
    if (sceneFiles.length) {                                                   // one scene changed (a work unit): swap it in place
      const mine = sceneFiles.filter((p) => p.startsWith(S.fmt.base + "compositions/"));
      let ok = !mine.length;
      if (mine.length) { try { ok = await reloadScenes(mine); } catch (e) { console.warn("scene swap:", e); ok = false; } }
      if (!ok) { beforeReload("files"); location.reload(); return; }
    }
    if (f.some((p) => p.endsWith(".scrubline/work.json"))) loadWork();
    if (f.some((p) => p.endsWith(".scrubline/storyboard.json"))) loadSb();
    const fresh = f.includes("overrides.json") ? normOv(await api("overrides")) : null;
    // overrides.json changed: skip our own save coming back (or one still on its way, or a picture gesture in progress), so the field being typed in stays as it is
    if (fresh && S.saveState !== "saving" && !S.gest && stable(fresh) !== stable(S.overrides)) { S.overrides = fresh; hist.top = JSON.stringify(fresh); applyScenes(); applyOverrides(); applyTiming(); renderInspector(); renderTimeline(); repaintAll(); }
    if (f.some((p) => p.endsWith(".scrubline/comments.json"))) {
      const before = new Map(S.comments.map((c) => [c.id, c]));
      S.comments = await api("comments"); renderComments(); renderTimeline(); renderPins(); loadUndo(); renderSb();
      const nowFixed = S.comments.filter((c) => c.status === "fixed" && before.get(c.id) && before.get(c.id).status !== "fixed");
      if (nowFixed.length === 1) { const c = nowFixed[0]; toast({ icon: "i-claude", color: "var(--sl-status-claude)", title: `Claude fixed #${nOf(c)}`, text: ((c.replies || []).at(-1) || {}).text || "", action: "Show", ms: 10000, onAction: () => openThread(c) }); }
      else if (nowFixed.length > 1) toast({ icon: "i-claude", color: "var(--sl-status-claude)", title: `Claude fixed ${nowFixed.length} comments`, text: "Check each one, then resolve it.", action: "Show", onAction: () => { S.filter = "fixed"; renderComments(); showTab("com"); } });
    }
    if (f.some((p) => p.startsWith("assets/"))) loadAssets();
  }
  // the hosted studio: the broker's bar sends theme, Details, Versions, Preview and what this sign-in may do (via hosted/scenes.js)
  window.scrublineHost = (m) => {
    if (!m || typeof m !== "object") return;
    if (m.event === "theme" && (m.theme === "light" || m.theme === "dark")) theme.set(m.theme);
    if (m.event === "details") { $("scrubline-details").hidden ? openDetails() : closeDetails(); }
    if (m.event === "versions") { S.leftTab = "versions"; if (Number.isInteger(m.round)) S.openRound = m.round; renderLeft(); }
    if (m.event === "preview") enterFull();
    if (m.event === "mode" && (m.mode === "sb" || m.mode === "studio")) setSbMode(m.mode === "sb");
    if (m.event === "draft" && typeof m.nonce === "string") draftStep(m);
    if (m.event === "access") { S.canComment = !!m.comment; S.canEdit = !!m.edit; S.canRestore = !!m.restore; S.cantWhy = typeof m.why === "string" ? m.why.slice(0, 200) : ""; S.me = typeof m.login === "string" ? m.login : S.me;
      S.exportWhy = m.export === false && typeof m.exportWhy === "string" ? m.exportWhy.slice(0, 300) : ""; applyAccess(); }
  };
  // "Record a draft" (hosted Export panel): the broker records this tab, cropped to the picture. Here: Preview's full-size
  // picture with every tool, pin and handle hidden, the sound on, the crop target for the frame, then one play from 0.
  let draftNonce = null, draftWas = null;
  async function draftStep(m) {
    if (m.step === "prepare") {
      if (draftNonce) draftOff();
      draftNonce = m.nonce; draftWas = { muted: S.muted };
      if (S.playing) pause(); if (S.muted) toggleMute();
      enterFull(); root.classList.add("is-recording"); seek(0);
      await new Promise((r) => setTimeout(r, 500)); fit();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      let target = null; try { target = window.CropTarget ? await window.CropTarget.fromElement(frame) : null; } catch {}
      if (draftNonce !== m.nonce) return;
      window.scrublineHosted.draftReady({ nonce: m.nonce, target, format: S.fmt.id, duration: S.fmt.duration }).catch(() => draftOff());
    } else if (m.step === "play" && m.nonce === draftNonce) { S.drafting = true; seek(0); play(); }
    else if (m.step === "stop" && m.nonce === draftNonce) draftOff();
  }
  function draftEnded() { S.drafting = false; const n = draftNonce; if (n) window.scrublineHosted.draftDone({ nonce: n }).catch(() => draftOff()); }   // the broker stops, then says "stop"
  function draftOff() {
    if (!draftNonce) return; const was = draftWas; draftNonce = null; S.drafting = false;
    if (S.playing) pause(); root.classList.remove("is-recording"); exitFull(); if (was && was.muted !== S.muted) toggleMute();
  }
  function applyAccess() {
    renderSb();
    if (S.leftTab === "versions") renderLeft();
    if (S.git) renderGit(S.git);
    const b = $("scrubline-comment-mode");
    b.disabled = !S.canComment; b.innerHTML = S.canComment ? `${icon("i-pin")}Comment <span class="sl-kbd">C</span>` : `${icon("i-lock")}Comment`;
    b.title = S.canComment ? "Click the frame to pin a comment (C)" : S.cantWhy || "Sign in to comment";
    $("scrubline-tab-insp").hidden = !S.canEdit; if (!S.canEdit) showTab("com");
    if (!S.canComment && S.commenting) setCommenting(false);
    renderComments(); renderInspector(); renderTimeline();
  }

  // ------------------------------------------------------------ input
  function toggleMute() { S.muted = !S.muted; const b = $("scrubline-mute"); b.innerHTML = icon(S.muted ? "i-mute" : "i-volume"); b.setAttribute("aria-label", (S.muted ? "Unmute" : "Mute") + " studio sound (⇧M)"); applyGain(); }
  if (!FRAME_MODE) {
    $("scrubline-play").addEventListener("click", () => (S.playing ? pause() : play()));
    $("scrubline-prev").addEventListener("click", () => { if (S.playing) pause(); stepBeat(-1); });
    $("scrubline-next").addEventListener("click", () => { if (S.playing) pause(); stepBeat(1); });
    $("scrubline-fprev").addEventListener("click", () => { if (S.playing) pause(); stepFrame(-1); });
    $("scrubline-fnext").addEventListener("click", () => { if (S.playing) pause(); stepFrame(1); });
    $("scrubline-fit").addEventListener("click", fitAll);
    $("scrubline-zin").addEventListener("click", () => zoomBy(2)); $("scrubline-zout").addEventListener("click", () => zoomBy(0.5));
    $("scrubline-zslider").addEventListener("input", (e) => zoomAt((S.v1 - S.v0) / spanAt(+e.target.value)));
    $("scrubline-tcmode").addEventListener("click", () => { const m = ["frames", "seconds", ...(S.beats.length ? ["beats"] : [])]; S.tc = m[(m.indexOf(S.tc) + 1) % m.length]; store.set("tc", S.tc); renderTransport(); renderTimeline(); });
    $("scrubline-rate").addEventListener("change", (e) => { S.speed = +e.target.value || 1; setRate(S.playing && S.rate < 0 ? -S.speed : S.speed); e.target.blur(); });
    $("scrubline-loop").addEventListener("click", toggleLoop); $("scrubline-loop-x").addEventListener("click", () => setLoop(null));
    $("scrubline-snap").addEventListener("click", () => { S.snap = !S.snap; $("scrubline-snap").setAttribute("aria-pressed", S.snap); });
    $("scrubline-mute").addEventListener("click", toggleMute);
    $("scrubline-meter").addEventListener("click", () => $("scrubline-meter").classList.remove("is-clip"));
    $("scrubline-vol").addEventListener("input", (e) => { S.vol = +e.target.value / 100; store.set("vol", S.vol); applyGain(); });
    $("scrubline-keys-btn").addEventListener("click", () => { $("scrubline-keys").hidden = false; $("scrubline-keys-close").focus(); });
    $("scrubline-keys-close").addEventListener("click", () => { $("scrubline-keys").hidden = true; $("scrubline-keys-btn").focus(); });
    $("scrubline-keys").addEventListener("click", (e) => { if (e.target.id === "scrubline-keys") $("scrubline-keys").hidden = true; });
    $("scrubline-comment-mode").addEventListener("click", () => setCommenting(!S.commenting));
    $("scrubline-text-tool").addEventListener("click", () => setTextTool(!S.textTool));
    // Assets → the picture (where) or the timeline (when): an insert (07 §2)
    const ASSET_MIME = "application/x-scrubline-asset", isAsset = (e) => S.canEdit && [...(e.dataTransfer?.types || [])].includes(ASSET_MIME);
    $("scrubline-left").addEventListener("dragstart", (e) => { const a = e.target.closest("[data-asset][draggable]"); if (!a) return; e.dataTransfer.setData(ASSET_MIME, a.dataset.asset); e.dataTransfer.setData("text/plain", a.dataset.asset); e.dataTransfer.effectAllowed = "copy"; });
    for (const [el, where] of [[frame, "picture"], [tracks, "timeline"]]) {
      el.addEventListener("dragover", (e) => { if (!isAsset(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; el.classList.add("is-dropping"); });
      el.addEventListener("dragleave", () => el.classList.remove("is-dropping"));
      el.addEventListener("drop", (e) => {
        el.classList.remove("is-dropping"); if (!isAsset(e)) return; e.preventDefault(); const src = e.dataTransfer.getData(ASSET_MIME);
        if (where === "picture") { const f = frame.getBoundingClientRect(); dropAsset(src, { px: (e.clientX - f.left) / S.k, py: (e.clientY - f.top) / S.k }); }
        else dropAsset(src, { t: tAt(e.clientX - tracks.getBoundingClientRect().left) });
      });
    }
    $("scrubline-preview-btn").addEventListener("click", enterFull);
    $("scrubline-compare-btn").addEventListener("click", () => (S.cmp ? stopCompare() : compareLatest()));
    $("scrubline-theme").addEventListener("click", theme.toggle);
    $("scrubline-details-btn").addEventListener("click", openDetails); $("scrubline-details-close").addEventListener("click", closeDetails);
    $("scrubline-export-btn").hidden = STATIC; $("scrubline-export-btn").addEventListener("click", () => openExport({}));
    $("scrubline-tab-assets").addEventListener("click", () => { S.leftTab = "assets"; renderLeft(); });
    $("scrubline-tab-versions").addEventListener("click", () => { S.leftTab = "versions"; renderLeft(); });
    $("scrubline-tab-presets").addEventListener("click", () => { S.leftTab = "presets"; renderLeft(); });
    $("scrubline-round").addEventListener("click", (e) => { e.stopPropagation(); const m = $("scrubline-round-menu"); m.hidden = !m.hidden; $("scrubline-round").setAttribute("aria-expanded", !m.hidden); });
    $("scrubline-round-menu").addEventListener("click", (e) => { const b = e.target.closest("[data-round]"); if (!b) return; $("scrubline-round-menu").hidden = true; S.leftTab = "versions"; S.openRound = +b.dataset.round; renderLeft(); });
    document.addEventListener("click", (e) => { if (!e.target.closest(".scrubline-menuwrap")) $("scrubline-round-menu").hidden = true; });
    $("scrubline-compose-cancel").addEventListener("click", closeCompose);
    $("scrubline-compose-send").addEventListener("click", sendComment);
    $("scrubline-compose-text").addEventListener("input", (e) => { $("scrubline-compose-send").disabled = !e.target.value.trim(); });
    $("scrubline-compose-text").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) sendComment(); if (e.key === "Escape") { closeCompose(); setCommenting(false); } e.stopPropagation(); });
    $("scrubline-tab-insp").addEventListener("click", () => showTab("insp"));
    $("scrubline-tab-com").addEventListener("click", () => showTab("com"));
    $("scrubline-pins").addEventListener("click", (e) => { const p = e.target.closest(".sl-pin[data-cid]"); if (!p) return; e.stopPropagation(); const c = S.comments.find((y) => y.id === p.dataset.cid); if (c) { if (S.full) { S.fullOpen = c.id; renderFull(); } else openThread(c); } });
    // the frame: in comment mode a click pins a comment; otherwise click selects (Alt-click: the next element under it),
    // dragging the selection moves it, its handles resize and rotate it (see the canvas section)
    let swallowClick = false;
    $("scrubline-canvas").addEventListener("pointerdown", (e) => {             // the handles (the overlay sits over the frame)
      const h = e.target.closest("[data-h]");
      if (e.button !== 0 || !h || !S.canEdit || S.commenting) return;
      e.preventDefault(); e.stopPropagation(); startGesture(e, h.dataset.h === "rot" ? "rot" : /^tilt/.test(h.dataset.h) ? "tilt" : "size", h.dataset.h);
    });
    $("scrubline-canvas").addEventListener("dblclick", (e) => { if (e.target.closest('[data-h="rot"]') && S.sel && S.canEdit) setTransform(S.sel, { rotate: 0 }); });
    // phones and tablets: two fingers on the selection pinch to scale it and twist to rotate it
    const touches = new Map();
    frame.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "touch" || S.commenting || !S.canEdit) return;
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const it = selItem();
      if (touches.size === 2 && it && editKind(it.el) && !isHidden(it.key)) {
        const [p, q] = [...touches.values()], g = geom(it.el), ek = editKind(it.el), tb = ek === "text" && !boxTweened(it);
        S.gest = { kind: "pinch", key: it.key, el: it.el, ek, tb, g0: g, d0: Math.hypot(q.x - p.x, q.y - p.y) || 1, a0: Math.atan2(q.y - p.y, q.x - p.x), m0: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 },
                   fs0: num((fov("box")[it.key] || {}).fontScale, 1), moved: true, pid: e.pointerId, ids: [...touches.keys()] };
        e.stopImmediatePropagation();
      }
    }, true);
    frame.addEventListener("pointermove", (e) => {
      if (!touches.has(e.pointerId)) return; touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const G = S.gest; if (!G || G.kind !== "pinch" || touches.size < 2) return;
      e.stopImmediatePropagation();
      const [p, q] = G.ids.map((i) => touches.get(i)); if (!p || !q) return;
      const k = Math.hypot(q.x - p.x, q.y - p.y) / G.d0, rot = G.g0.rot + (Math.atan2(q.y - p.y, q.x - p.x) - G.a0) * 180 / Math.PI;
      const mx = ((p.x + q.x) / 2 - G.m0.x) / S.k, my = ((p.y + q.y) / 2 - G.m0.y) / S.k;
      if (G.tb) setBox(G.key, { fontScale: clamp(G.fs0 * k, 0.05, 50) }, { save: false });
      setTransform(G.key, { x: G.g0.x + mx, y: G.g0.y + my, rotate: ((rot + 540) % 360) - 180, ...(G.tb ? {} : { scaleX: G.g0.sx * k, scaleY: G.g0.sy * k }) }, { save: false });
      G.readout = `${Math.round(k * 100)}% · ${fmtN(((rot + 540) % 360) - 180)}°`;
    }, true);
    const touchUp = (e) => { if (!touches.delete(e.pointerId)) return; if (S.gest && S.gest.kind === "pinch" && touches.size < 2) { S.gest = null; saveOverrides(); renderInspector(); drawSel(); } };
    frame.addEventListener("pointerup", touchUp, true); frame.addEventListener("pointercancel", touchUp, true);
    frame.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || S.commenting || S.textTool || S.full || S.cmp || e.target.closest(".sl-pin[data-cid], .scrubline-cmp-h, [contenteditable]")) return;
      if (e.shiftKey && S.canEdit) { const host = hostsAt(e.clientX, e.clientY)[0], key = host && kOf(host); if (key) { e.preventDefault(); toggleMulti(key); swallowClick = true; setTimeout(() => { swallowClick = false; }, 0); } return; }
      if (!S.canEdit) return;
      const it = selItem();
      if (!e.altKey && it && editKind(it.el) && !isHidden(it.key) && !isLocked(it.key) && inSel(e.clientX, e.clientY)) return startGesture(e, "move");
      const host = hostsAt(e.clientX, e.clientY).find((h) => !isLocked(kOf(h))), key = host && kOf(host);
      if (!e.altKey && key && editKind(host)) { S.sel = key; S.selLane = null; drawSel(); startGesture(e, "move"); }
    });
    frame.addEventListener("dragstart", (e) => e.preventDefault());           // an <img> would start a native drag (and cancel the pointer)
    frame.addEventListener("pointermove", moveGesture);
    const gEnd = () => { const G = endGesture(); if (G && G.moved) { swallowClick = true; setTimeout(() => { swallowClick = false; }, 0); selectLayer(G.key, { noSeek: true }); } };
    frame.addEventListener("pointerup", gEnd); frame.addEventListener("pointercancel", gEnd);
    frame.addEventListener("click", (e) => {
      if (swallowClick || e.target.closest("[data-h]")) return;
      if (e.target.closest(".sl-pin[data-cid], .scrubline-cmp-h")) return;
      const f = frame.getBoundingClientRect(), px = (e.clientX - f.left) / S.k, py = (e.clientY - f.top) / S.k;
      if (e.target.closest("[contenteditable]")) return;
      if (S.textTool) return addText(px, py);
      const hosts = hostsAt(e.clientX, e.clientY, { all: e.altKey }), host = hosts[0];
      const target = host ? (host.tagName === "CANVAS" ? "3D device" : host.id) : null;
      if (S.commenting) {
        S.draftUnder = hostsAt(e.clientX, e.clientY, { all: true }).map((n) => n.id).filter((id) => id && id !== target).slice(0, 5);   // the rest stacked there, for Claude
        if (S.full) { S.draftPin = { x: px, y: py, target }; setCommenting(false); renderPins(); renderFull(); const n = $("scrubline-full-note"); if (n) n.focus(); return; }
        setCommenting(false); return openCompose(px, py, target);
      }
      if (S.full) return;
      const free = hosts.filter((h) => !isLocked(kOf(h)));                    // a locked layer can't be selected: the click goes to what's under it
      if (e.altKey && free.length) {                                           // Alt-click: cycle through what's stacked under the cursor
        const keys = free.map(kOf).filter(Boolean), i = keys.indexOf(S.sel);
        return selectLayer(keys[(i + 1) % keys.length], { noSeek: true });
      }
      const key = free[0] && kOf(free[0]);
      if (key && !(S.multi || []).includes(key)) clearMulti();
      if (key) selectLayer(key, { noSeek: true });
      else if (S.sel) { S.sel = null; clearMulti(); renderTimeline(); renderInspector(); drawSel(); }
    });
    frame.tabIndex = 0; frame.setAttribute("aria-label", "The film. In comment mode, click (or press Enter) to pin a comment.");
    frame.addEventListener("keydown", (e) => { if (e.key === "Enter" && S.commenting) { e.preventDefault(); setCommenting(false); openCompose(S.fmt.width / 2, S.fmt.height / 2, null); } });
    let drag = false, resume = false;
    const tip = $("scrubline-tip");
    const showTip = (txt, ic, px, row) => { tip.hidden = false; tip.innerHTML = `${icon(ic)}${esc(txt)}`; tip.style.left = Math.max(0, px - 20) + "px"; tip.style.top = Math.max(0, row.offsetTop + $("scrubline-rows").offsetTop - 26) + "px"; };
    /** An item's edge: to the beat grid, the playhead, its scene's edges or the other items' edges (whichever is nearest, within 8 px); len: a moving bar's length, so either end can snap. */
    const snapEdge = (t, free, key, len = null) => {
      if (free) return Math.round(t * FPS) / FPS;
      const thr = 8 / trackW() * (S.v1 - S.v0), sc = sceneOfKey(key), m = S.mounts.find((x) => x.cid === sc), c = [S.cur];
      if (m) c.push(m.start, m.start + m.dur);
      for (const l of allLayers()) if (l.key !== key && l.scene === sc) c.push(l.a, l.b);
      for (const mk of fmtMarkers()) c.push(mk.t);
      let best = null;
      for (const p of c) for (const [o, k] of [[0, t], ...(len != null ? [[len, t + len]] : [])]) { const d = Math.abs(p - k); if (d <= thr && (!best || d < best.d)) best = { d, t: p - o }; }
      return best ? best.t : snapT(t, false);
    };
    /** A sound's edge: to the playhead, the film's ends, the scene cuts and, for a scene's sound, the beats (within 8 px); the music's own beats move with it, so not those. */
    const snapAudio = (t, free, l, len = null) => {
      if (free || !S.snap) return Math.round(t * FPS) / FPS;
      const thr = 8 / trackW() * (S.v1 - S.v0), c = [S.cur, 0, S.fmt.duration];
      for (const m of S.mounts) if (!m.root) c.push(m.start, m.start + m.dur);
      if (!l.root) c.push(...S.beats);
      let best = null;
      for (const p of c) for (const [o, k] of [[0, t], ...(len != null ? [[len, t + len]] : [])]) { const d = Math.abs(p - k); if (d <= thr && (!best || d < best.d)) best = { d, t: p - o }; }
      return best ? best.t : Math.round(t * FPS) / FPS;
    };
    const snapT = (t, free) => { if (free || !S.snap) return Math.round(t * FPS) / FPS; const q = beatLen() / 4, b0 = S.beats.length ? S.beats[0] : 0; return b0 + Math.round((t - b0) / q) * q; };
    /** A marker dragged on the ruler: it snaps like an edge (the playhead, scene cuts, the other markers, the beat grid); ⌘/Ctrl inverts snapping. */
    const snapMarker = (t, inv, id) => {
      if (!S.snap === !inv) return Math.round(t * FPS) / FPS;
      const thr = 8 / trackW() * (S.v1 - S.v0), c = [S.cur, ...S.mounts.filter((m) => !m.root).flatMap((m) => [m.start, m.start + m.dur]), ...fmtMarkers().filter((m) => m.id !== id).map((m) => m.t)];
      const best = c.reduce((b, p) => (Math.abs(p - t) <= thr && (b == null || Math.abs(p - t) < Math.abs(b - t)) ? p : b), null);
      return clamp(best != null ? best : snapT(t, false), 0, S.fmt.duration);
    };
    tracks.addEventListener("wheel", (e) => {          // ⌘/Ctrl+wheel and pinch: zoom about the pointer · Shift+wheel, a sideways swipe: pan · the wheel: rows
      const px = e.clientX - tracks.getBoundingClientRect().left;
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); return zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0025)), tAt(px)); }
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX; if (!dx || (!e.shiftKey && Math.abs(e.deltaX) < Math.abs(e.deltaY))) return;
      e.preventDefault(); panTo(S.v0 + dx * (e.deltaMode ? 16 : 1) / trackW() * (S.v1 - S.v0));
    }, { passive: false });
    tracks.addEventListener("auxclick", (e) => { if (e.button === 1) e.preventDefault(); });
    tracks.addEventListener("pointerdown", (e) => {
      if (e.button === 1 || (e.button === 0 && S.spaceHeld)) {                // middle-drag, Space+drag: pan
        e.preventDefault(); if (S.spaceHeld) S.spaceHeld.used = true; S.pan = { x0: e.clientX, v0: S.v0 }; tracks.setPointerCapture(e.pointerId); return;
      }
      const mkb = e.target.closest("[data-mid]");
      if (mkb && e.button === 0) { e.preventDefault(); const mk = S.markers.find((m) => m.id === mkb.dataset.mid); if (mk) { S.mdrag = { mk, x0: e.clientX, t0: mk.t, moved: false }; tracks.setPointerCapture(e.pointerId); } return; }
      if (e.button === 0 && e.target.closest(".scrubline-loopstrip, .scrubline-loopband")) {   // the ruler's top strip: drag a loop range
        e.preventDefault(); S.ldrag = { x0: e.clientX, t0: snapMarker(tAt(e.clientX - tracks.getBoundingClientRect().left), e.metaKey || e.ctrlKey), was: S.loop, moved: false }; tracks.setPointerCapture(e.pointerId); return;
      }
      if (e.target.closest("[data-sdel], [data-srestore], [data-restore-bar], [data-untime-bar], [data-pchip]")) return;    // buttons on the track: their click does it
      if (e.button === 2 && e.target.closest(".sl-tbar[data-key]")) return;                                   // right-click: the layer menu
      const sh = e.target.closest("[data-sh]");
      if (sh && S.canEdit) {                                                  // a scene's right edge: lengthen or shorten it
        const m = S.mounts.find((y) => y.cid === sh.dataset.sh); if (!m) return;
        if (S.playing) pause();
        S.srz = { m, x0: e.clientX, dur0: m.dur, moved: false }; S.selScene = m.cid; tracks.setPointerCapture(e.pointerId); return;
      }
      const scn = e.target.closest(".sl-scene[data-cid]"); S.sceneClick = scn ? { cid: scn.dataset.cid, x0: e.clientX } : null;
      const mk = e.target.closest(".sl-tlmark[data-cid], .scrubline-reqghost[data-cid], .scrubline-reqchip[data-cid]"); if (mk) { e.preventDefault(); const c = S.comments.find((y) => y.id === mk.dataset.cid); if (c) openThread(c); return; }
      if (e.target.closest("[data-retry-lane]")) return;
      const lane = e.target.closest(".sl-tlrow--audio[data-lane]");
      if (lane && S.commenting) { setCommenting(false); seek(tAt(e.clientX - tracks.getBoundingClientRect().left)); openCompose(null, null, "audio:" + lane.dataset.lane); return; }
      const afh = lane && e.target.closest("[data-afh]"), awv = lane && e.target.closest(".sl-wave[data-clip]"), al = lane && S.lanes.find((y) => y.key === lane.dataset.lane);
      if (al && S.canEdit && e.target.closest(".sl-gain.is-edit")) {          // the gain line: drag up or down for the lane's level in the film (2 px a dB)
        if (S.playing) pause();
        S.ad = { l: al, mode: "gain", y0: e.clientY, g0: +audioOv(al).gainDb || 0, moved: false }; tracks.setPointerCapture(e.pointerId); return;
      }
      if (al && S.canEdit && (afh || awv)) {                                  // a sound's clip: move it, trim an end, or drag a fade handle
        if (S.playing) pause();
        const ah = e.target.closest("[data-ah]"); S.selClip = +(afh || awv).dataset.clip;
        S.ad = { l: al, i: S.selClip, mode: afh ? "f" + afh.dataset.afh : ah ? ah.dataset.ah : "move", x0: e.clientX, cs0: laneClips(al), moved: false };
        selectLane(al.key); tracks.setPointerCapture(e.pointerId); return;
      }
      if (lane && e.target.closest(".sl-wave")) selectLane(lane.dataset.lane);
      const bar0 = e.target.closest(".sl-tbar[data-key]"), bar = bar0 && !isLocked(bar0.dataset.key) ? bar0 : null;   // a locked layer's bar can't be selected or dragged
      if (bar && e.shiftKey) { e.preventDefault(); return toggleMulti(bar.dataset.key); }
      if (bar && !(S.multi || []).includes(bar.dataset.key)) clearMulti();
      if (bar) {
        const ly = allLayers().find((l) => l.key === bar.dataset.key);
        if (isRetimable(ly) && S.canEdit) {
          if (S.playing) pause();
          const hnd = e.target.closest("[data-h]");
          // the middle moves it (start: timing); an end changes how long it's on screen (in / out: trim); Alt on the right end changes its speed (duration)
          const ph = phasesOf(ly), mm = S.mounts.find((x) => x.cid === ly.scene);
          const tmode = hnd && !(e.altKey && hnd.dataset.h === "r");
          S.rt = { ly, mode: hnd ? (tmode ? "t" + hnd.dataset.h : "r") : "move", x0: e.clientX, len0: ly.b - ly.a, a0: ly.a, b0: tmode && hnd.dataset.h === "r" ? onScreenEnd(ly) : ly.b, o: origSpan(ly), moved: false,
                   ph, m0: mm ? mm.start : 0, tr0: { ...(fov("trim")[ly.key] || {}) } };
          S.sel = ly.key; S.selLane = null; renderInspector(); showTab("insp"); tracks.setPointerCapture(e.pointerId); return;
        }
        selectLayer(bar.dataset.key, { noSeek: true }); return;
      }
      drag = true; resume = S.playing; if (S.playing) pause(); tracks.setPointerCapture(e.pointerId);
      seek(tAt(e.clientX - tracks.getBoundingClientRect().left));
    });
    tracks.addEventListener("pointermove", (e) => {
      if (S.pan) return panTo(S.pan.v0 - (e.clientX - S.pan.x0) / trackW() * (S.v1 - S.v0));
      if (S.mdrag) { const D = S.mdrag; if (Math.abs(e.clientX - D.x0) > 3) D.moved = true; if (!D.moved) return; D.mk.t = snapMarker(D.t0 + (e.clientX - D.x0) / trackW() * (S.v1 - S.v0), e.metaKey || e.ctrlKey, D.mk.id); return renderTimeline(); }
      if (S.ldrag) { const D = S.ldrag; if (Math.abs(e.clientX - D.x0) > 3) D.moved = true; if (!D.moved) return; const t = snapMarker(tAt(e.clientX - tracks.getBoundingClientRect().left), e.metaKey || e.ctrlKey);
        S.loop = { a: Math.min(D.t0, t), b: Math.max(D.t0, t), on: true }; renderTimeline(); return renderTransport(); }
      if (S.ad && S.ad.mode === "gain") {
        const A = S.ad, dy = e.clientY - A.y0; if (Math.abs(dy) > 2) A.moved = true; if (!A.moved) return;
        const g = clamp(Math.round((A.g0 - dy / 2) * 2) / 2, -24, 6), au = (S.overrides.audio ||= {}), v = { ...(au[A.l.key] || {}), gainDb: g };
        if (!g) delete v.gainDb; if (Object.keys(v).length) au[A.l.key] = v; else delete au[A.l.key];
        applyGain(); renderTimeline();
        const row = $("scrubline-rows").querySelector(`.sl-tlrow--audio[data-lane="${CSS.escape(A.l.key)}"]`);
        if (row) showTip(`${g >= 0 ? "+" : "−"}${Math.abs(g).toFixed(1)} dB in the film`, "i-volume", e.clientX - tracks.getBoundingClientRect().left, row);
        return;
      }
      if (S.ad) {
        const A = S.ad, dx = e.clientX - A.x0; if (Math.abs(dx) > 2) A.moved = true; if (!A.moved) return;
        const l = A.l, dt = (dx / trackW()) * (S.v1 - S.v0), free = e.altKey || e.metaKey || e.ctrlKey, b0 = laneBase(l), lim = laneLim(l), src = l.seconds || Infinity;
        const cs = A.cs0.map((c) => ({ ...c })), c = cs[A.i], c0 = A.cs0[A.i]; if (!c) return;
        if (A.mode === "move") c.at = clamp(snapAudio(b0 + c0.at + dt, free, l, c0.dur) - b0, 0, Math.max(0, lim - 0.05));
        else if (A.mode === "l") { const d = clamp(snapAudio(b0 + c0.at + dt, free, l) - b0 - c0.at, Math.max(-c0.from, -c0.at), c0.dur - 0.1); c.at = c0.at + d; c.from = c0.from + d; c.dur = c0.dur - d; }
        else if (A.mode === "r") c.dur = clamp(snapAudio(b0 + c0.at + c0.dur + dt, free, l) - b0 - c0.at, 0.1, src - c0.from);
        else if (A.mode === "fin") c.fadeIn = clamp(c0.fadeIn + dt, 0, c.dur - c.fadeOut);
        else c.fadeOut = clamp(c0.fadeOut - dt, 0, c.dur - c.fadeIn);
        c.fadeIn = Math.min(c.fadeIn, c.dur); c.fadeOut = Math.min(c.fadeOut, c.dur - c.fadeIn);
        setClips(l, cs, { save: false });
        const row = $("scrubline-rows").querySelector(`.sl-tlrow--audio[data-lane="${CSS.escape(l.key)}"]`), at = b0 + c.at;
        const txt = A.mode === "move" ? `starts ${at.toFixed(2)} s${free || !S.snap ? " · free" : ""}${l.root ? " · the beats move with it" : ""}` : A.mode === "l" ? `from ${c.from.toFixed(2)} s in the file · starts ${at.toFixed(2)} s` : A.mode === "r" ? `length ${c.dur.toFixed(2)} s · ends ${(at + c.dur).toFixed(2)} s` : A.mode === "fin" ? `fade in ${c.fadeIn.toFixed(2)} s` : `fade out ${c.fadeOut.toFixed(2)} s`;
        if (row) showTip(txt, A.mode === "move" ? "i-magnet" : "i-fit", x(A.mode === "r" ? at + c.dur : at), row);
        return;
      }
      if (S.srz) {
        const Z = S.srz, dx = e.clientX - Z.x0; if (Math.abs(dx) > 2) Z.moved = true; if (!Z.moved) return;
        const end = snapT(Z.m.start + Z.dur0 + (dx / trackW()) * (S.v1 - S.v0), e.altKey), dur = Math.max(MIN_SCENE, end - Z.m.start);
        setScenes({ [Z.m.cid]: { duration: dur } }, { save: false });
        const d = Z.m.dur - Z.m.dur0, row = $("scrubline-rows").querySelector(".sl-tlrow.is-scene");
        if (row) showTip(`${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} s · film ${S.fmt.duration.toFixed(1)} s${e.altKey || !S.snap ? " · free" : ""}`, "i-fit", x(Z.m.start + Z.m.dur), row);
        return;
      }
      if (S.rt) {
        const R = S.rt, dx = e.clientX - R.x0; if (Math.abs(dx) > 3) R.moved = true; if (!R.moved) return;
        const dt = (dx / trackW()) * (S.v1 - S.v0), free = e.altKey;
        let a = R.a0, b = R.b0;
        if (R.mode === "tl" || R.mode === "tr") {                              // trim: the entrance starts, or the exit ends, at the edge
          const left = R.mode === "tl", edge = snapEdge((left ? R.a0 : R.b0) + dt, e.metaKey || e.ctrlKey, R.ly.key);
          const tt = clamp(edge - R.m0, 0, 3600);
          setClip(R.ly.key, left ? { in: R.m0 + Math.min(tt, (R.b0 - R.m0) - 0.05) } : { out: R.m0 + Math.max(tt, (R.a0 - R.m0) + 0.05) }, { save: false });
          const ly = allLayers().find((l) => l.key === R.ly.key) || R.ly, row = $("scrubline-rows").querySelector(`.sl-tlrow[data-key="${CSS.escape(ly.key)}"]`);
          if (row) showTip(left ? `in ${tt.toFixed(2)} s · the entrance moves` : `out ${tt.toFixed(2)} s · ${R.ph && R.ph.exit ? "the exit moves" : "hidden from here"}`, "i-fit", x(left ? ly.a : onScreenEnd(ly)), row);
          return;
        }
        if (R.mode === "move") { a = snapEdge(R.a0 + dt, free, R.ly.key, R.len0); b = a + R.len0; }
        if (R.mode === "r") b = Math.max(snapT(R.b0 + dt, free), R.a0 + 0.1);
        if (R.mode === "move") for (const k2 of multi()) if (k2 !== R.ly.key) {     // the other selected bars move by as much
          const c2 = clipOf(k2); if (!c2 || !c2.retimable) continue;
          R.base ||= {}; if (!(k2 in R.base)) R.base[k2] = c2.start;
          setClip(k2, { start: R.base[k2] + (a - R.a0) }, { save: false });
        }
        setClip(R.ly.key, R.mode === "move" ? { start: a } : { len: b - a }, { save: false });   // one store per gesture: timing, or duration
        const ly = allLayers().find((l) => l.key === R.ly.key) || R.ly;
        const txt = R.mode === "move" ? `${ly.a.toFixed(2)} s${free || !S.snap ? " · free" : " · snapped"}` : `Speed ${Math.round((R.o.b - R.o.a) / (ly.b - ly.a) * 100)} % · ${(R.o.b - R.o.a).toFixed(2)} s → ${(ly.b - ly.a).toFixed(2)} s`;
        const row = $("scrubline-rows").querySelector(`.sl-tlrow[data-key="${CSS.escape(ly.key)}"]`); if (row) showTip(txt, R.mode === "move" ? "i-magnet" : "i-fit", x(R.mode === "r" ? ly.b : ly.a), row);
        return;
      }
      if (drag) seek(tAt(e.clientX - tracks.getBoundingClientRect().left));
    });
    const end = (e) => {
      if (S.pan) { S.pan = null; return; }
      if (S.mdrag) { const D = S.mdrag, now = performance.now(), dbl = !D.moved && S.mkClick && S.mkClick.id === D.mk.id && now - S.mkClick.at < 450; S.mdrag = null;   // (the pointer is captured: a double-click is counted here)
        S.mkClick = D.moved || dbl ? null : { id: D.mk.id, at: now }; if (D.moved) setMarker(D.mk.id, { t: D.mk.t }); else if (dbl) editMarker(D.mk.id); else seek(D.mk.t); return; }
      if (S.ldrag) { const D = S.ldrag; S.ldrag = null; if (D.moved) setLoop(S.loop); else { S.loop = D.was; seek(D.t0); renderTimeline(); } return; }
      if (S.ad) { const A = S.ad; S.ad = null; setTimeout(() => { tip.hidden = true; }, 900); if (A.moved) { saveOverrides(); renderInspector(); seek(S.cur); } return; }
      if (S.srz) { const Z = S.srz; S.srz = null; setTimeout(() => { tip.hidden = true; }, 900); if (Z.moved) { saveOverrides(); afterSceneResize(Z.m.cid); } renderTimeline(); renderInspector(); return; }
      if (S.sceneClick && e && Math.abs(e.clientX - S.sceneClick.x0) < 4 && !S.rt) { S.selScene = S.sceneClick.cid; S.sel = null; S.selLane = null; renderTimeline(); renderInspector(); drawSel(); if (S.canEdit) showTab("insp"); }
      S.sceneClick = null;
      if (S.rt) { const ly = S.rt.ly, moved = S.rt.moved; S.rt = null; setTimeout(() => { tip.hidden = true; }, 900);
        if (moved) { saveOverrides(); renderInspector(); return; }
        const dbl = S.barClick && S.barClick.key === ly.key && performance.now() - S.barClick.t < 400; S.barClick = dbl ? null : { key: ly.key, t: performance.now() };
        selectLayer(ly.key, { noSeek: true }); if (dbl) { const c = clipOf(ly.key); if (c) seek(c.in); } return; }   // the bar has the pointer: its double-click is two clicks here
      if (drag) { drag = false; if (resume) play(); }
    };
    tracks.addEventListener("pointerup", end); tracks.addEventListener("pointercancel", end);
    tracks.addEventListener("keydown", (e) => {          // a focused bar: ←/→ move it ¼ beat, ⇧←/→ change its length
      const bar = e.target.closest(".sl-tbar[data-key]"); if (!bar || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      e.preventDefault(); e.stopPropagation(); const ly = allLayers().find((l) => l.key === bar.dataset.key); if (!ly || !S.canEdit || !isRetimable(ly)) return;
      const q = beatLen() / 4 * (e.key === "ArrowRight" ? 1 : -1), o = origSpan(ly);
      if (e.shiftKey) setClip(ly.key, { len: Math.max(0.1, ly.b - ly.a + q) }, { save: false }); else setClip(ly.key, { start: ly.a + q }, { save: false });
      S.sel = ly.key; saveOverrides(); renderInspector(); renderTimeline();
      const nb = $("scrubline-rows").querySelector(`.sl-tbar[data-key="${CSS.escape(ly.key)}"]`);
      if (nb) { nb.focus(); const l2 = allLayers().find((l) => l.key === ly.key); showTip(e.shiftKey ? `length ${(l2.b - l2.a).toFixed(2)} s` : `${l2.a.toFixed(2)} s · ${beatsTxt(l2.a - o.a)}`, e.shiftKey ? "i-fit" : "i-magnet", x(l2.a), nb.parentElement); setTimeout(() => { tip.hidden = true; }, 900); }
    });
    tracks.addEventListener("dblclick", (e) => {
      const bar = e.target.closest(".sl-tbar[data-key]"); if (bar) { const c = clipOf(bar.dataset.key); if (c) { if (S.playing) pause(); seek(c.in); } return; }
      const sc = e.target.closest(".sl-scene"); if (!sc) return; const m = S.mounts.find((y) => y.cid === sc.dataset.cid);
      S.v0 = m.start; S.v1 = m.start + m.dur; S.focus = m.cid; S.pinnedFocus = true; renderTimeline();
    });
    $("scrubline-tl-labels").addEventListener("click", (e) => {
      const pk = e.target.closest("[data-peek]");
      if (pk) { e.stopPropagation(); return togglePeek(pk.dataset.peek); }
      const ey = e.target.closest("[data-eye]");                              // the eye: in or out of the film (saved, the hidden bucket; Delete does the same)
      if (ey) { e.stopPropagation(); if (S.canEdit) setHidden([ey.dataset.eye], !isHidden(ey.dataset.eye)); return; }
      const so = e.target.closest("[data-solo], [data-lock]");
      if (so) { e.stopPropagation(); return so.dataset.solo ? toggleSwitch("solo", so.dataset.solo) : toggleSwitch("locks", so.dataset.lock); }
      const ms = e.target.closest("[data-ms]");
      if (ms) { e.stopPropagation(); const k = ms.dataset.lane, v = ms.dataset.ms; if (S.mute[k] === v) delete S.mute[k]; else S.mute[k] = v; try { sessionStorage.setItem("scrubline.lanes", JSON.stringify(S.mute)); } catch {} applyGain(); renderTimeline(); return; }
      const ln = e.target.closest("[data-lane]"); if (ln) return selectLane(ln.dataset.lane);
      const d = e.target.closest("[data-key]"); if (d && !isLocked(d.dataset.key)) selectLayer(d.dataset.key);
    });
    const onLayerMenu = (e) => { const d = e.target.closest("[data-key]"); if (!d || !allLayers().some((l) => l.key === d.dataset.key)) return; e.preventDefault(); if (S.sel !== d.dataset.key) selectLayer(d.dataset.key, { noSeek: true }); layerMenu(d.dataset.key, e.clientX, e.clientY); };
    $("scrubline-tl-labels").addEventListener("contextmenu", onLayerMenu); $("scrubline-rows").addEventListener("contextmenu", (e) => { if (e.target.closest(".sl-tbar[data-key]")) onLayerMenu(e); });
    $("scrubline-tl-labels").addEventListener("keydown", (e) => {
      const ln = e.target.closest(".is-audio[data-lane]"); if (!ln || e.target.closest("[data-ms]")) return;
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); selectLane(ln.dataset.lane); }
    });
        $("scrubline-rows").addEventListener("click", (e) => {
      const sd = e.target.closest("[data-sdel]"); if (sd) { e.stopPropagation(); return deleteScene(sd.dataset.sdel); }
      const sr = e.target.closest("[data-srestore]"); if (sr) { e.stopPropagation(); return setScenes({ [sr.dataset.srestore]: { removed: false } }); }
      const rb = e.target.closest("[data-restore-bar]"); if (rb) { e.stopPropagation(); return setHidden([rb.dataset.restoreBar], false); }
      const pc = e.target.closest("[data-pchip]"); if (pc) { e.stopPropagation(); return openAnimate(pc, pc.dataset.pchip); }
      const ub = e.target.closest("[data-untime-bar]"); if (ub) { e.stopPropagation(); const ly = allLayers().find((l) => l.key === ub.dataset.untimeBar);
        if (ly) { setClip(ly.key, { start: null }); renderInspector(); } return; } const r = e.target.closest("[data-retry-lane]"); if (r) { const l = S.lanes.find((y) => y.key === r.dataset.retryLane); if (l) { ss.del("scrubline.peaks." + l.path); loadPeaks(l); } } });
    new ResizeObserver(() => renderTimeline()).observe(tracks);
    ["mousemove", "pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, () => { if (S.full) wake(); }, { passive: true }));
    let nudgeGroup = null;
    document.addEventListener("keydown", (e) => {
      if (e.target.matches("input, textarea, select")) return;
      if (S.sbOn) return;                                                    // the Storyboard tab is open: the studio's shortcuts are off
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === "z" || e.key === "Z") && S.canEdit && !FRAME_MODE) { e.preventDefault(); return stepHistory(e.shiftKey ? 1 : -1); }
      const it = S.sel && !S.full && !S.commenting ? selItem() : null, canv = it && S.canEdit && editKind(it.el) && !isHidden(it.key) && !isLocked(it.key);
      if (canv && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key.startsWith("Arrow") && document.activeElement === frame) {      // nudge: 1 px, Shift 10 px
          e.preventDefault(); const d = e.shiftKey ? 10 : 1, t = fov("transform")[it.key] || {};
          if (!e.repeat || !nudgeGroup) nudgeGroup = newGroup("nudge:" + it.key);           // a held arrow key is one undo step
          setTransform(it.key, { x: num(t.x) + (e.key === "ArrowLeft" ? -d : e.key === "ArrowRight" ? d : 0), y: num(t.y) + (e.key === "ArrowUp" ? -d : e.key === "ArrowDown" ? d : 0) }, { group: nudgeGroup }); return;
        }
        if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); return hideSelection(); }
        if (e.key === "r" || e.key === "R") { e.preventDefault(); const T = { ...fov("transform") }; if (!T[it.key]) return; delete T[it.key]; setFov("transform", T); saveOverrides(); drawSel(); renderInspector(); return; }
      }
      if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === "KeyX" && !FRAME_MODE) { e.preventDefault(); return setLoop(null); }   // ⌥X: clear the loop range
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;              // the shortcut map: docs/studio-editor/README.md §6
      if (e.key === " ") { if (e.target.closest("button") && e.target !== document.body) return; e.preventDefault(); if (!e.repeat) S.spaceHeld = { used: false }; }   // play / pause on release, unless Space+drag panned
      else if (e.key === "ArrowRight" || e.key === "ArrowLeft") { if (e.target.closest(".sl-tbar, .scrubline-cmp-h")) return; e.preventDefault(); if (S.playing) pause(); const d = e.key === "ArrowRight" ? 1 : -1; e.shiftKey ? stepBeat(d) : stepFrame(d); }
      else if (e.key === "ArrowUp" || e.key === "ArrowDown") { if (e.target.closest(".sl-panel__body, .scrubline-cmp-h, [role=separator]")) return; e.preventDefault(); if (S.playing) pause(); stepEdit(e.key === "ArrowDown" ? 1 : -1); }
      else if (k === "c") setCommenting(!S.commenting);
      else if (k === "t" && S.canEdit && !S.full) setTextTool(!S.textTool);
      else if (k === "n") stepComment(e.shiftKey ? -1 : 1);
      else if (k === "j") shuttle(-1);
      else if (k === "k") { if (S.playing) pause(); }
      else if (k === "l") shuttle(1);
      else if (k === "i") loopIn(S.cur);
      else if (k === "o") loopOut(S.cur);
      else if (k === "f") fitAll();
      else if (k === "m") e.shiftKey ? toggleMute() : addMarker();
      else if (k === "h") { if (S.sel && selItem()) togglePeek(S.sel); }
      else if (k === "s") { if (S.sel && selItem()) toggleSwitch("solo", S.sel); }
      else if (e.key === "=" || e.key === "+") zoomBy(2);
      else if (e.key === "-" || e.key === "_") zoomBy(0.5);
      else if (k === "p") (S.full ? exitFull() : enterFull());
      else if (e.key === "[") panels.toggle("left");
      else if (e.key === "]") panels.toggle("right");
      else if (e.code === "Backslash" || e.key === "\\" || e.key === "|") e.shiftKey ? panels.toggle("deck") : fitAll();   // \: fit the film (Premiere); ⇧\: hide / show the timeline
      else if (e.key === "?") { $("scrubline-keys").hidden = false; $("scrubline-keys-close").focus(); }
      else if (e.key === "Escape") {
        if (!$("scrubline-keys").hidden) { $("scrubline-keys").hidden = true; return; }
        if (S.commenting) return setCommenting(false);
        if (S.textTool) return setTextTool(false);
        if (!$("scrubline-compose").hidden) return closeCompose();
        if (!$("scrubline-details").hidden) return closeDetails();
        if (S.full) return exitFull();
        if (S.cmp) return stopCompare();
        if (S.sel || clearMulti()) { S.sel = null; S.multi = []; renderTimeline(); renderInspector(); drawSel(); }
      }
    });
    const altCur = (e) => root.classList.toggle("is-alt", !!e.altKey); document.addEventListener("keydown", altCur); document.addEventListener("keyup", altCur); addEventListener("blur", () => root.classList.remove("is-alt"));
    document.addEventListener("keyup", (e) => {           // Space: play / pause on release (held, it pans the timeline with a drag)
      if (e.key !== " " || !S.spaceHeld) return; const used = S.spaceHeld.used; S.spaceHeld = null;
      if (used || e.target.matches("input, textarea, select") || (e.target.closest("button") && e.target !== document.body)) return;
      S.playing ? pause() : play(); if (S.full) renderFull();
    });
    addEventListener("blur", () => { S.spaceHeld = null; });
    document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && S.full) exitFull(); else setTimeout(fit, 50); });
  }
  window.scrubline = { seek, state: S };   // used by the MCP frame grabber
  boot().catch((err) => { loading("Could not load the project", [], err.message); $("scrubline-loading").querySelector(".scrubline-loadbox").classList.add("is-error"); console.error(err); });
})();
