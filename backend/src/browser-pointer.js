// A pretend mouse pointer drawn in the page, so whoever watches the live browser sees where the AI clicks, types and
// scrolls. agent-browser runs this at the start of every page (--init-script). It moves the way Claude in Chrome's does: a
// flight timed by distance, a slight curve, a tiny overshoot that settles, a lean while moving, a ring on a press.
// Two ways it learns where to go, neither of which holds an action up:
//   - the emplio browser command calls window.__ezPointerTo(x, y, words, press) right after a step, while the page settles,
//     and window.__ezPointerSay(words) as a step that uses no spot starts ("Reading the page", "Running a script")
//   - what the page feels (a press, a wheel), for steps that don't go through it. Not focus: a page moves that itself
//     (a dialog focusing its first button), and the pointer would go where Emplio never did
(function () {
  // V3: a page an older copy of this already runs in still takes this one (it's run again by the emplio browser command)
  if (window.top !== window || window.__ezPointerV3) return;
  window.__ezPointer = window.__ezPointerV3 = true;
  document.getElementById("__ez_cursor")?.remove();
  var RGB = "20, 135, 93", SVG = "http://www.w3.org/2000/svg", d = document;
  // flight: duration from distance (Fitts), smootherstep, a curve to one side, overshoot then settle, lean with speed
  var M = { baseMs: 80, perBitMs: 70, targetPx: 24, minMs: 140, maxMs: 380, arc: 0.1, arcMaxPx: 30, elbow: { x: 0.6, y: 0.8 },
    overshoot: 0.03, overshootMaxPx: 4, mainEnds: 0.8, fixStarts: 0.66, steps: 16, leanDeg: 9, leanAtPxPerMs: 1.8 };
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  var smooth = function (t) { return t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (t * (6 * t - 15) + 10); };
  var css = function (p) { return "translate(" + p.x.toFixed(2) + "px, " + p.y.toFixed(2) + "px)"; };

  function flight(from, to) {
    var dx = to.x - from.x, dy = to.y - from.y, dist = Math.max(Math.hypot(dx, dy), 1e-6);
    var ms = clamp(M.baseMs + M.perBitMs * Math.log2(dist / M.targetPx + 1), M.minMs, M.maxMs);
    var over = Math.min(M.overshoot * dist, M.overshootMaxPx);
    var bend = (dx * M.elbow.y - dy * M.elbow.x > 0 ? -1 : 1) * Math.min(M.arc * dist, M.arcMaxPx);
    var pts = [];
    for (var i = 0; i <= M.steps; i++) {
      var t = i / M.steps;
      var along = ((dist + over) * smooth(t / M.mainEnds) - over * smooth((t - M.fixStarts) / (1 - M.fixStarts))) / dist;
      var side = (bend * Math.sin(Math.PI * clamp(along, 0, 1))) / dist;
      pts.push({ x: from.x + dx * along - dy * side, y: from.y + dy * along + dx * side });
    }
    return { ms: dist < 0.5 ? 0 : Math.round(ms), pts: pts };
  }

  function lean(f) {
    var n = f.pts.length - 1;
    return f.pts.map(function (_, i) {
      var a = f.pts[Math.max(i - 1, 0)], b = f.pts[Math.min(i + 1, n)];
      var v = i % n === 0 ? 0 : (((b.x - a.x) - (b.y - a.y)) * Math.SQRT1_2 * n) / (2 * f.ms);
      return { transform: "rotate(" + (M.leanDeg * Math.tanh(v / M.leanAtPxPerMs)).toFixed(2) + "deg)" };
    });
  }

  // its own closed corner of the page: the site's styles and scripts can't reach in
  var STYLE =
    ":host{all:initial!important}" +
    "#layer{position:fixed;top:0;left:0;direction:ltr;user-select:none;pointer-events:none;z-index:2147483646;opacity:0;transition:opacity 200ms ease-out}" +
    "#layer[data-on]{opacity:1;transition-duration:120ms}" +
    "#layer div{position:absolute;top:0;left:0;box-sizing:border-box}" +
    "#cursor{will-change:transform}" +
    "#arrow{transition:transform 200ms ease-out,fill-opacity 200ms ease-out}" +
    "#layer #arrow{top:-2.6px;left:-3.6px;transform-origin:3.6px 2.6px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.28))}" +
    // ponytail: Claude's rest is scale(.8) and 55% fill; ours stays fuller, as the live view shows the page shrunk
    "[data-rest]>#arrow{transform:scale(.9);fill-opacity:.85}" +
    "#arrow svg{display:block;transform-origin:3.6px 2.6px}" +
    "#label{height:28px;max-width:300px;padding:4px 11px;overflow:hidden;color:#fff;background:rgb(" + RGB + ");" +
    "box-shadow:0 1px 3px rgba(0,0,0,.18);font:500 14px/20px system-ui,sans-serif;white-space:nowrap;text-overflow:ellipsis;transition:opacity 200ms linear}" +
    "#label[data-spent]{opacity:0}" +
    // the words as generated content, not a text node: the page's window.find can't come across them
    "#label::before{content:attr(data-words)}" +
    "#label:not([data-words]),#label[data-words='']{display:none}" +
    "@keyframes ring{from{opacity:.95;transform:scale(.22)}to{opacity:0;transform:scale(1)}}" +
    "#layer #ring>div{top:-22px;left:-22px;width:44px;height:44px;border:3px solid rgb(" + RGB + ");border-radius:50%;" +
    "background:rgba(" + RGB + ",.3);animation:ring 650ms ease-out forwards}" +
    "@media (prefers-reduced-motion:reduce){#arrow{transition:none}}";

  var g = null, spentTimer = 0, words = "";
  var saved = function () { try { return JSON.parse(sessionStorage.getItem("__ez_pointer")) || null; } catch (e) { return null; } };
  var off = function () { return window.__ezPointerOff; };

  function build() {
    if (g && g.host.isConnected) return g;
    var host = d.createElement("div");
    host.id = "__ez_cursor";
    // on the page's top layer (a popover), with the dialogs and menus that open there: above whatever the page shows
    host.setAttribute("popover", "manual");
    host.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;" +
      "margin:0!important;padding:0!important;border:0!important;background:transparent!important;overflow:visible!important;" +
      "pointer-events:none!important;z-index:2147483647!important;display:block!important";
    var root = host.attachShadow({ mode: "closed" });
    var el = function (id, parent) { var e = d.createElement("div"); e.id = id; parent.appendChild(e); return e; };
    var style = d.createElement("style");
    style.textContent = STYLE;
    root.appendChild(style);
    var layer = el("layer", root);
    layer.setAttribute("aria-hidden", "true");
    var ring = el("ring", layer), cursor = el("cursor", layer), arrow = el("arrow", cursor);
    var svg = d.createElementNS(SVG, "svg");
    // Claude's size (22 px) and a third more: the live view shows the page shrunk
    svg.setAttribute("width", "29");
    svg.setAttribute("height", "29");
    svg.setAttribute("viewBox", "0 0 18 18");
    var path = d.createElementNS(SVG, "path");
    path.setAttribute("d", "M2.2 1.6 L15.4 7.9 L9.5 9.8 L7.2 15.8 Z");
    path.setAttribute("fill", "rgb(" + RGB + ")");
    path.setAttribute("stroke", "#fff");
    path.setAttribute("stroke-width", "1.5");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
    arrow.appendChild(svg);
    var label = el("label", cursor);
    d.documentElement.appendChild(host);
    var was = g && g.at;
    top(host);
    g = { host: host, layer: layer, ring: ring, cursor: cursor, svg: svg, label: label, at: null, anim: null, tilt: null };
    // where this tab's pointer last was (page loads keep it), else resting near the bottom-right corner
    var at = was || saved();
    place(at ? { x: at.x, y: at.y } : { x: innerWidth - 60, y: innerHeight - 100 }, !at);
    requestAnimationFrame(function () { g && (g.layer.dataset.on = ""); });
    return g;
  }

  // Back on top: what opens on the top layer later goes above it, so it's put there again (each step does this too)
  function top(host) {
    if (!host.showPopover) return;
    try { if (host.matches(":popover-open")) host.hidePopover(); host.showPopover(); } catch (e) {}
  }

  function placeLabel() {
    var p = g.at, w = innerWidth, h = innerHeight, lw = g.label.offsetWidth;
    var low = p.y + 50 > h - 8, right = p.x + (low ? 31 : 17) + lw > w - 8;
    var x = low ? (right ? -8 - lw : 31) : right ? 10 - lw : 17;
    var y = low ? Math.min(2, h - 38 - p.y) : right ? 23 : 21;
    g.label.style.transform = "translate(" + clamp(x, 8 - p.x, w - 8 - lw - p.x) + "px, " + y + "px)";
    g.label.style.borderRadius = right ? "13px 4px 13px 13px" : "4px 13px 13px 13px";
  }

  function place(p, rest) {
    g.at = p;
    g.cursor.style.transform = css(p);
    g.cursor.toggleAttribute("data-rest", !!rest);
    placeLabel();
  }

  function ringAt(p) {
    if (d.hidden) return;
    var r = d.createElement("div");
    g.ring.style.transform = css(p);
    g.ring.replaceChildren(r);
    setTimeout(function () { r.remove(); }, 650);
  }

  // the words fade a second after; held ones stay until spend()
  function say(text, held) {
    clearTimeout(spentTimer);
    words = text || words;
    g.label.dataset.words = words;
    g.label.removeAttribute("data-spent");
    if (g.at) placeLabel();
    // held ones (a page loading) still go after 15 s, so words never stay up once Emplio is done
    spentTimer = setTimeout(spend, held ? 15000 : 1000);
  }
  // faded, then taken out: a fade alone may not reach a live view that only sends a new picture when the page redraws
  function spend() {
    if (!g) return;
    g.label.setAttribute("data-spent", "");
    var l = g.label;
    setTimeout(function () { if (l.hasAttribute("data-spent")) { l.dataset.words = ""; words = ""; } }, 250);
  }

  function go(x, y, text, press) {
    if (off()) return;
    build();
    top(g.host);
    var to = { x: clamp(x, 4, innerWidth - 4), y: clamp(y, 4, innerHeight - 4) };
    try { sessionStorage.setItem("__ez_pointer", JSON.stringify(to)); } catch (e) {}
    say(text);
    // from where it is right now, mid-flight included
    var m = new DOMMatrixReadOnly(getComputedStyle(g.cursor).transform);
    var from = matchMedia("(prefers-reduced-motion: reduce)").matches ? to : { x: m.m41, y: m.m42 };
    g.anim && g.anim.cancel();
    g.tilt && g.tilt.cancel();
    place(to, false);
    var f = flight(from, to);
    if (!f.ms) { if (press) ringAt(to); return; }
    g.anim = g.cursor.animate(f.pts.map(function (p) { return { transform: css(p) }; }), f.ms);
    g.tilt = g.svg.animate(lean(f), f.ms);
    if (press) g.anim.onfinish = function () { ringAt(to); };
  }

  // the emplio browser command, after a step: x, y in the page's own pixels
  window.__ezPointerTo = function (x, y, text, press) { go(+x, +y, text, !!press); return "ok"; };
  // ...and before a step that uses no spot on the page (reading it, finding in it, a script): the words, the pointer at rest
  window.__ezPointerSay = function (text) {
    if (off()) return "off";
    build();
    top(g.host);
    say(text);
    g.cursor.toggleAttribute("data-rest", true);
    return "ok";
  };

  // what the page feels, for steps that don't come through the command. Capture, so a page that stops events doesn't
  // hide them; the person has the mouse while __ezPointerOff (Take control, Show Emplio how: hidePointer in browser-show.ts)
  addEventListener("mousedown", function (e) { if (e.isTrusted) go(e.clientX, e.clientY, "Clicking", true); }, true);
  addEventListener("wheel", function (e) { if (e.isTrusted) go(e.clientX, e.clientY, "Scrolling", false); }, { capture: true, passive: true });
  addEventListener("resize", function () { g && g.at && placeLabel(); });
  // a dialog or menu the page puts on the top layer: the pointer goes back above it
  var opened = function (e) { if (g && e.target !== g.host && e.newState !== "closed") setTimeout(function () { top(g.host); }); };
  addEventListener("toggle", opened, true);
  new MutationObserver(function (list) {
    for (var i = 0; i < list.length; i++) if (list[i].target !== (g && g.host) && list[i].target.hasAttribute("open")) return opened({ target: list[i].target });
  }).observe(d, { subtree: true, attributes: true, attributeFilter: ["open"] });
  // drawn as soon as there's a page to draw on, so the pointer is there before the first step; while the page loads, it says so
  function start() {
    build();
    if (d.readyState === "complete" || off()) return;
    say("Loading the page", true);
    g.cursor.toggleAttribute("data-rest", true);
    addEventListener("load", function () { if (words === "Loading the page") spend(); }, { once: true });
  }
  if (d.documentElement) start();
  else d.addEventListener("DOMContentLoaded", start, { once: true });
})();
