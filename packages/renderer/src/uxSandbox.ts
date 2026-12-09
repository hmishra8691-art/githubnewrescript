/**
 * THE SANDBOXED FRAME'S OWN PROGRAM.
 *
 * Survey scripts run here, in an iframe with `sandbox="allow-scripts"` (an
 * opaque origin: no cookies, no storage, no page, no session) and a CSP that
 * forbids every network request. This file is what runs INSIDE it, as a
 * string, because the frame is built from `srcdoc`.
 *
 * ## One engine, what runs where (after S1b/S1c, 2026-10-30)
 *
 * No author JavaScript runs on the respondent's page itself, and none runs on
 * the server. Every kind of author code runs in a sandboxed frame:
 *
 *   · UX scripts (`def.ux.behaviors[].script`, incl. old Custom code moved
 *     there on load) and Custom Component code (`customJs`, as a runtime-only
 *     behaviour whose mirror is the component's element) — THIS program, one
 *     frame per script per page, started by the UxLayer;
 *   · Scripts-panel logic scripts (`def.scripts`) and `custom_script`
 *     validation rules — the logic frame (`logicFrame.ts`, shim
 *     `engine/logicSandbox.ts`), one per page, runs serialised.
 *
 * Both reach the survey only through REQUESTS the host decides with the
 * engine (`applyScriptWrite`: scope rule, response model, size limits;
 * `rs.goToPage` / `rs.goToSection` through the section-navigation rule).
 * The code gates (`validateUxScript`, `codeGate` logic / component) refuse
 * code before a frame gets it. The server's replay executes no author code.
 * The old main-thread runner (`engine/scripts.ts`) is reachable only through
 * the one-release rollback flag `RUNTIME_LEGACY_SCRIPTS=main` and unit tests.
 * Failures are counted per script into the session's `scriptHealth`
 * (Studio: script health chips); code changes are written to the audit log.
 *
 * ## What a script sees
 *
 *   · `rs` — the survey api (`rs.listen`, `rs.getAnswer`, `rs.addClass`, S5b's read-only `rs.getTiming()`…).
 *   · `document` — a MIRROR of the survey page, built from a sanitised
 *     snapshot the host sends. It is a real DOM, so `querySelector`,
 *     `closest`, `classList`, `dataset`, `getAttribute`, `textContent`,
 *     `value`, `MutationObserver` and `addEventListener` behave exactly as a
 *     programmer expects, and reads are synchronous.
 *
 * ## How the mirror reaches the real page
 *
 * Nothing a script does touches the survey directly. A MutationObserver on
 * the mirror turns each change into a small, typed OPERATION — add/remove a
 * class, set a style property, set an allowed attribute, create/replace/
 * remove an element the script itself made — and posts the batch to the host,
 * which checks every operation against an allow-list before applying it, to
 * the real element it corresponds to. Events go the other way: the host
 * forwards the real click / input / change / focus / keydown / mouseover to
 * the frame, which dispatches a real event on the mirror node, so a handler
 * registered with `addEventListener` runs, once, with the target it expects.
 *
 * ## What a script cannot do (and is told when it tries)
 *
 * It cannot change an answer THROUGH THE PAGE (`value`, `checked`, `.click()`
 * on an option have no effect on the survey) — it asks with `rs.setAnswer` /
 * `rs.setEmbedded` / `rs.setCalc` / `rs.flag`, requests the engine checks and
 * applies on the respondent's own path (S1a). It cannot cancel an event (`preventDefault` is a no-op —
 * the real event has already happened), replace the text of an element the
 * survey drew (React owns it; create an element of your own instead), or
 * reach the network, storage or the parent page.
 *
 * ## Lifecycle
 *
 * One frame per script per page. Leaving the page disposes the frame and the
 * host undoes whatever the script added, so a handler can never be attached
 * twice and nothing outlives the page it was written for. When the survey
 * re-renders the page the host sends a fresh snapshot and the mirror is
 * brought up to date IN PLACE — nodes keep their identity, so a listener on
 * an element survives a re-render of everything around it.
 */

/** the events the host will forward, when a script has said it listens for them */
export const UX_FORWARDED_EVENTS = ["click", "input", "change", "focusin", "focusout", "focus", "blur", "keydown", "keyup", "mouseover", "mouseout", "mouseenter", "mouseleave", "pointerdown", "pointerup", "dblclick", "submit"] as const;

/** how many iterations one entry (the script, an event, a timer) may run before it is stopped */
export const UX_LOOP_LIMIT = 100_000;

/** how many promise reactions / queued microtasks one entry may run before it is stopped (D8) */
export const UX_MICROTASK_LIMIT = 10_000;

/**
 * BOUNDED MICROTASK CHAINS (S0b, audit D8). The loop guard counts loop iterations, but
 * `function f() { Promise.resolve().then(f); } f();` never loops and never yields to a task, so it froze the
 * frame (and, when the browser runs the sandboxed frame on the page's thread, the page). Inside the frame only,
 * `Promise.prototype.then` (which `catch` and `finally` go through) and `queueMicrotask` wrap their callbacks in a
 * counter that the same `slice()` that resets the loop counter resets; past UX_MICROTASK_LIMIT the callbacks are
 * dropped until the next entry (so the chain ends — a throw would only re-enter the chain through promise
 * adoption) and the error, worded like the loop guard's, is reported once through `fail` to the inspector. `await` on a native promise does not go
 * through `then` and is not counted (an `await` inside a loop is still bounded by the loop guard).
 *
 * Kept as source text so the unit test can run exactly what the frame runs, in a vm context of its own.
 * Expects `window`, `CFG.microLimit` and (optionally) `fail(err)`; declares `microReset()`.
 */
export const UX_MICROTASK_GUARD = String.raw`
  var micro = 0, microOver = false;
  function microReset() { micro = 0; microOver = false; }
  /* false once over the limit: the callback is dropped (the chain ends), the error is reported once per entry */
  function microTick() {
    if (microOver) return false;
    if (++micro <= CFG.microLimit) return true;
    microOver = true;
    var err = new Error("a promise chain ran more than " + CFG.microLimit + " steps in one go, so the script was stopped (is it endless?)");
    if (typeof fail === "function") fail(err);
    return false;
  }
  (function () {
    var P = window.Promise, nativeThen = P.prototype.then;
    var wrap = function (fn) { return typeof fn === "function" ? function (v) { if (!microTick()) return undefined; return fn(v); } : fn; };
    Object.defineProperty(P.prototype, "then", { configurable: false, writable: false, value: function then(a, b) { return nativeThen.call(this, wrap(a), wrap(b)); } });
    var nativeQM = window.queueMicrotask;
    if (typeof nativeQM === "function") window.queueMicrotask = function (fn) { return nativeQM.call(window, function () { if (microTick()) fn(); }); };
  })();
`;

export function uxSandboxDoc(config: { aliases: Record<string, string> }): string {
  const cfg = JSON.stringify({ aliases: config.aliases, loopLimit: UX_LOOP_LIMIT, microLimit: UX_MICROTASK_LIMIT, forwarded: UX_FORWARDED_EVENTS });
  return SANDBOX_HTML.replace("__MICRO__", () => UX_MICROTASK_GUARD).replace("__CFG__", () => cfg.replace(/</g, "\\u003c"));
}

const SANDBOX_HTML = String.raw`<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'"></head><body><script>
(function () {
  var CFG = __CFG__;
  var host = window.parent;
  var handlers = [], answers = {}, byKey = {}, vars = { embedded: {}, calculated: {} }, meta = { questions: {} };
  /* S5b (TE-12): the host's timing snapshot ({ startedAt, pageEnteredAt, pageOutOfFocusMs, questions }) or null */
  var timing = null;
  /* S1a: requests the host answers (writes, validate/submit replies) — id -> resolve */
  var pending = {}, reqN = 0;
  var validating = null; /* the errors a "validate" handler raises with rs.error, while it runs */
  var loops = 0;
  var ready = false;
__MICRO__
  function slice() { loops = 0; microReset(); }
  window.__g = function () { if (++loops > CFG.loopLimit) throw new Error("a loop ran more than " + CFG.loopLimit + " times in one go, so the script was stopped (is it endless?)"); };
  function send(cmd, args, id) { host.postMessage(id ? { __rsux: 1, cmd: cmd, args: args, id: id } : { __rsux: 1, cmd: cmd, args: args }, "*"); }
  /*
   * S1a — A WRITE IS A REQUEST. The frame never changes the response: it asks, and the host decides with the
   * engine (applyScriptWrite) exactly as it does for rs.goToPage. The promise resolves to { ok, reason } — it never
   * rejects, and a host that does not answer within 5 s resolves it as refused.
   */
  function ask(cmd, args) {
    var id = ++reqN;
    return new Promise(function (resolve) {
      pending[id] = resolve;
      send(cmd, args, id);
      nativeTimeoutEarly(function () { if (pending[id]) { delete pending[id]; resolve({ ok: false, reason: "the survey did not answer" }); } }, 5000);
    });
  }
  var nativeTimeoutEarly = window.setTimeout.bind(window);
  function plain(v) { try { return v === undefined ? null : JSON.parse(JSON.stringify(v)); } catch (e) { return null; } }
  /* S2c: the line in the author's code, when the stack names one (new Function adds two lines before it) */
  function fail(e) { var line = null; try { var lm = /<anonymous>:(\d+):\d+/.exec(String(e && e.stack || "")); if (lm && Number(lm[1]) > 2) line = Number(lm[1]) - 2; } catch (x) {} send("error", [String(e && e.message || e), line]); }
  var told = {};
  function note(key, text) { if (told[key]) return; told[key] = 1; send("log", [text]); }
  function guard(fn) { return function () { slice(); try { return fn.apply(this, arguments); } catch (e) { fail(e); } }; }

  /* ---------------------------------------------------------------- rs api */
  var rs = {
    listen: function (ev, target, fn) { if (typeof target === "function") { fn = target; target = "self"; } ev = CFG.aliases[ev] || ev; handlers.push({ ev: ev, target: target, fn: fn }); send("listen", [ev, target]); },
    /* loop-aware: the answer as seen from the page's iteration; loopKey ("apple", "apple@pro") reads another one */
    getAnswer: function (code, loopKey) { if (loopKey != null && loopKey !== "") return byKey[String(code) + "@" + String(loopKey).replace(/^@/, "")]; return answers[code]; },
    getEmbedded: function (name) { var v = vars.embedded[name]; return v === undefined ? null : v; },
    getCalc: function (name) { var v = vars.calculated[name]; return v === undefined ? null : v; },
    /* S1a: writes are requests — see ask() */
    setAnswer: function (ref, value, loopKey) { return ask("setAnswer", [ref == null ? "" : String(ref), plain(value), loopKey == null ? null : String(loopKey)]); },
    setEmbedded: function (name, value) { return ask("setEmbedded", [name == null ? "" : String(name), plain(value)]); },
    setCalc: function (name, value) { return ask("setCalc", [name == null ? "" : String(name), plain(value)]); },
    flag: function (name) { return ask("flag", [name == null ? "" : String(name)]); },
    /* inside a "validate" handler: stop Next with this message (on the question named, else as a page message) */
    error: function (message, ref) { if (!validating) { note("error-outside", "rs.error only counts inside a rs.listen(\"validate\", …) handler"); return; } validating.push({ message: String(message == null ? "" : message).slice(0, 500), ref: ref == null ? null : String(ref) }); },
    getQuestion: function (code) { return meta.questions[code] || null; },
    getBlock: function () { return meta.block || null; },
    getPage: function () { return meta.page || null; },
    /*
     * S5b (TE-12): READ-ONLY timing — seconds since the survey started, on this page (out-of-focus time excluded,
     * as of the host's last update), and per question code (page entry → its last change). Null when the survey
     * does not record timing (or outside the survey). There is no write path: nothing here goes back to the host.
     */
    getTiming: function () {
      var t = timing; if (!t) return null;
      var now = Date.now(), q = t.questions || {};
      var r1 = function (ms) { return Math.max(0, Math.round(ms / 100) / 10); };
      return Object.freeze({
        elapsedSeconds: r1(now - t.startedAt),
        pageSeconds: t.pageEnteredAt == null ? null : r1(now - t.pageEnteredAt - (t.pageOutOfFocusMs || 0)),
        questionSeconds: function (code) { var v = q[String(code)]; return typeof v === "number" ? v : null; }
      });
    },
    after: function (ms, fn) { setTimeout(fn, Math.max(0, Math.min(60000, Number(ms) || 0))); },
    /* the survey's own popup (one per script; the next replaces it) — never a hand-built overlay */
    popup: function (text, opts) {
      var o = opts && typeof opts === "object" ? opts : {}, keep = {};
      ["title", "placement", "target", "dismiss", "autoMs"].forEach(function (k) { var v = o[k]; if (v != null && (typeof v === "string" || typeof v === "number")) keep[k] = v; });
      send("popup", [text == null ? "" : String(text), keep]);
    },
    closePopup: function () { send("closePopup", []); },
    /* SECTION NAVIGATION: a request the HOST checks with the engine's rule (refused jumps are logged with the reason) */
    goToPage: function (pageIdOrCode) { send("goToPage", [pageIdOrCode == null ? "" : String(pageIdOrCode)]); },
    goToSection: function (blockIdOrTitle) { send("goToSection", [blockIdOrTitle == null ? "" : String(blockIdOrTitle)]); },
    /* press the page's own Next, as the respondent would: validation and holds apply; the host refuses when Next is not available */
    next: function () { send("next", []); },
    log: function () { send("log", Array.prototype.map.call(arguments, String)); },
    /*
     * ONE FIELD, ONE HANDLE (audit 2026-11-17, P1-03): rs.field("Q3").set(rs.field("S1").value()).then(() => rs.field("Q3").lock()).
     * Every method is one of the calls above — the same rules apply (writes are requests, lock and hide are refused on
     * a required unanswered question) — gathered so generated code names a field once instead of reaching for markup.
     */
    field: function (code) {
      var c = code == null ? "" : String(code);
      return Object.freeze({
        code: c,
        value: function (loopKey) { return rs.getAnswer(c, loopKey); },
        set: function (v, loopKey) { return rs.setAnswer(c, v, loopKey); },
        show: function () { rs.show(c); }, hide: function () { rs.hide(c); },
        lock: function () { rs.lock(c); }, unlock: function () { rs.unlock(c); },
        message: function (text) { rs.showMessage(c, text); }, clearMessage: function () { rs.hideMessage(c); },
        onChange: function (fn) { rs.listen("change", c, fn); },
        info: function () { return rs.getQuestion(c); }
      });
    }
  };
  /* for a script layer only (see "FOR A SCRIPT LAYER" below); not part of the survey api an author's code may name */
  rs.__mirror = Object.freeze({
    quiet: function (fn) { quiet(fn); }, onSync: function (fn) { syncHooks.push(fn); }, onProp: function (fn) { propHook = fn; },
    hostSet: function (fn) { hostSet(fn); }, block: function (node, type) { blockOn(node, type); },
    /* CSS a kept script works out as it runs: asked of the host, which scopes it to the script's own question with the survey's CSS gate */
    css: function (text) { send("css", [String(text == null ? "" : text).slice(0, 20000)]); }
  });
  ["addClass","removeClass","toggleClass","animate","setStyle","clearStyle","show","hide","showMessage","hideMessage","scrollTo","focus","lock","unlock"].forEach(function (n) { rs[n] = function () { send(n, Array.prototype.slice.call(arguments, 0, 3)); }; });

  /* --------------------------------------------------------------- timers */
  var nativeTimeout = window.setTimeout.bind(window);
  window.setTimeout = function (fn) {
    if (typeof fn !== "function") { note("timeout-string", "setTimeout needs a function, not a string"); return 0; }
    var rest = Array.prototype.slice.call(arguments, 1);
    var ms = Math.max(0, Math.min(60000, Number(rest[0]) || 0));
    return nativeTimeout(function () { slice(); try { fn.apply(null, rest.slice(1)); } catch (e) { fail(e); } }, ms);
  };
  window.setInterval = function () { note("interval", "setInterval is not available to survey scripts — use setTimeout or rs.after"); return 0; };
  window.addEventListener("error", function (e) { fail(e.error || e.message); e.preventDefault(); });
  window.addEventListener("unhandledrejection", function (e) { fail(e.reason); e.preventDefault(); });

  /* ------------------------------------------------------- the survey mirror */
  var byId = new Map();      // host id -> mirror node (nodes that came from the survey)
  var byC = new Map();       // script-created id -> mirror node
  var nextC = 1;
  var syncing = false;       // true while the mirror is brought up to date from the host
  var known = new WeakMap(); // node -> what the host and the script last agreed the node looks like
  var owned = new WeakMap(); // node -> what the script itself changed (a re-sync leaves these alone)
  var wanted = {};           // event types a script listens for
  var observer = null;
  var FORWARD = {}; CFG.forwarded.forEach(function (t) { FORWARD[t] = 1; });

  /*
   * FOR A SCRIPT LAYER (2026-12-09) — a script kept from another platform runs inside a layer (engine
   * qualtricsCompat.ts) that makes the mirror look like the page that script was written for and turns what the
   * script does to a field into the request the survey checks. The layer is engine source, not author code; what
   * it needs from the frame is small and changes nothing for a native script:
   *
   *   quiet(fn)    change the mirror WITHOUT telling the host — names and attributes the other platform's page had.
   *                The mirror is the script's private copy; nothing here reaches the respondent's page.
   *   onSync(fn)   run after the mirror is brought up to date from the host (quietly), to name new elements.
   *   onProp(fn)   be told when the SCRIPT (not the host) sets value / checked on a field, or clicks an element.
   *                fn(node, "value" | "checked" | "click", v); returning true from a click means "handled".
   *   block(node, type)   ask the host to stop paste / copy / cut / drop / the context menu on that element.
   */
  var hostWrite = 0, propHook = null, syncHooks = [];
  var BLOCKABLE = { paste: 1, copy: 1, cut: 1, drop: 1, contextmenu: 1, selectstart: 1, dragstart: 1 };
  function quiet(fn) {
    if (observer && !syncing) { var pend = observer.takeRecords(); if (pend.length) onMutations(pend); }
    var was = syncing; syncing = true;
    try { fn(); }
    finally {
      var recs = observer ? observer.takeRecords() : [];
      recs.forEach(function (r) {
        var n = r.target; if (r.type !== "attributes" || n.__i == null) return;
        var k = kn(n), o = own(n), name = r.attributeName;
        if (name === "class") { var cur = tokens(n); cur.forEach(function (t) { if (k.host.indexOf(t) < 0) o.add[t] = 1; }); k.cur = cur; }
        else if (name === "style") { k.sty = styleMap(n); }
        else { var v = n.getAttribute(name); if (v === null) delete k.attrs[name]; else k.attrs[name] = v; o.attrs[name] = 1; }
      });
      syncing = was;
    }
  }
  function afterSync() { if (!syncHooks.length) return; quiet(function () { syncHooks.forEach(function (f) { try { f(); } catch (e) { fail(e); } }); }); }
  function hookProp(proto, name) {
    var d = Object.getOwnPropertyDescriptor(proto, name);
    if (!d || !d.set) return;
    Object.defineProperty(proto, name, { configurable: true, enumerable: d.enumerable, get: d.get, set: function (v) {
      d.set.call(this, v);
      if (!hostWrite && !syncing && propHook && (this.__i != null || this.__q)) { try { propHook(this, name, v); } catch (e) { fail(e); } }
    } });
  }
  hookProp(HTMLInputElement.prototype, "checked"); hookProp(HTMLInputElement.prototype, "value");
  hookProp(HTMLTextAreaElement.prototype, "value"); hookProp(HTMLSelectElement.prototype, "value");
  var nativeClick = HTMLElement.prototype.click;
  HTMLElement.prototype.click = function () {
    if (propHook && (this.__i != null || this.__q)) { var handled = false; try { handled = propHook(this, "click") === true; } catch (e) { fail(e); } if (handled) return; }
    return nativeClick.call(this);
  };
  function hostSet(fn) { hostWrite++; try { fn(); } finally { hostWrite--; } }
  function blockOn(node, type) { if (!BLOCKABLE[type]) return; var n = node === document || node === window || !node || node.__i == null ? document.body : node; if (n.__i != null) send("block", [type, n.__i]); }

  function own(n) { var o = owned.get(n); if (!o) { o = { attrs: {}, add: {}, rem: {}, style: {} }; owned.set(n, o); } return o; }
  function kn(n) { var k = known.get(n); if (!k) { k = { attrs: {}, host: [], cur: [], sty: {} }; known.set(n, k); } return k; }
  function tokens(n) { return (n.getAttribute("class") || "").split(/\s+/).filter(Boolean); }
  function styleMap(n) { var m = {}, s = n.style; for (var i = 0; i < s.length; i++) m[s[i]] = s.getPropertyValue(s[i]) + (s.getPropertyPriority(s[i]) ? " !important" : ""); return m; }
  function parseStyle(text) { var d = document.createElement("div"); d.setAttribute("style", text || ""); return styleMap(d); }

  function make(spec) {
    var n = spec.x != null ? document.createTextNode(spec.x) : document.createElement(spec.t);
    n.__i = spec.i; byId.set(spec.i, n); return n;
  }
  function forget(n) {
    if (n.__i != null) byId.delete(n.__i);
    for (var c = n.firstChild; c; c = c.nextSibling) forget(c);
  }
  function detach(n) { if (n.parentNode) n.parentNode.removeChild(n); forget(n); }

  function applyAttrs(n, spec) {
    var k = kn(n), o = owned.get(n), a = spec.a || {}, name;
    for (name in a) {
      if (name === "class" || name === "style") continue;
      if (o && o.attrs[name]) continue;
      if (n.getAttribute(name) !== a[name]) n.setAttribute(name, a[name]);
      k.attrs[name] = a[name];
    }
    for (name in k.attrs) if (!(name in a) && !(o && o.attrs[name])) { n.removeAttribute(name); delete k.attrs[name]; }
    // class: the host's tokens, plus what the script added, minus what it removed
    var host = (a["class"] || "").split(/\s+/).filter(Boolean), want = host.filter(function (t) { return !(o && o.rem[t]); });
    if (o) for (var t in o.add) if (want.indexOf(t) < 0) want.push(t);
    k.host = host;
    var next = want.join(" ");
    if ((n.getAttribute("class") || "") !== next) { if (next) n.setAttribute("class", next); else n.removeAttribute("class"); }
    k.cur = want.slice();
    // style: the host's inline style, then the script's own properties over it
    if (n.getAttribute("style") !== (a["style"] || "")) { if (a["style"]) n.setAttribute("style", a["style"]); else n.removeAttribute("style"); }
    if (o) for (var p in o.style) n.style.setProperty(p, o.style[p].replace(/\s*!important$/, ""), /!important$/.test(o.style[p]) ? "important" : "");
    k.sty = styleMap(n);
  }
  function applyProps(n, spec) {
    var tag = n.nodeName;
    hostSet(function () {
      /* a field the layer renamed (its value is the other platform's choice id) keeps that value; only its state follows the host */
      if (tag === "INPUT" || tag === "TEXTAREA") { if (spec.v != null && n.value !== spec.v && !n.__keepValue) n.value = spec.v; if (spec.c != null) n.checked = !!spec.c; }
      else if (tag === "SELECT" && spec.v != null && !n.__keepValue) n.value = spec.v;
    });
  }
  function reconcileKids(parent, kids) {
    var desired = [];
    kids.forEach(function (s) {
      var n = byId.get(s.i);
      if (n && ((s.x != null) !== (n.nodeType === 3) || (s.t && n.nodeName.toLowerCase() !== s.t))) { detach(n); n = null; }
      if (!n) n = make(s);
      if (s.x != null) { if (n.data !== s.x) n.data = s.x; }
      else { applyAttrs(n, s); reconcileKids(n, s.k || []); applyProps(n, s); }
      desired.push(n);
    });
    var want = new Set(desired);
    Array.prototype.slice.call(parent.childNodes).forEach(function (c) { if (c.__i != null && !want.has(c)) detach(c); });
    var cursor = parent.firstChild;
    desired.forEach(function (n) {
      while (cursor && cursor !== n && cursor.__c != null) cursor = cursor.nextSibling; // the script's own nodes stay where they are
      if (cursor === n) cursor = cursor.nextSibling; else parent.insertBefore(n, cursor);
    });
  }
  function applyTree(tree) {
    syncing = true;
    try {
      byId.set(tree.html.i, document.documentElement); document.documentElement.__i = tree.html.i;
      byId.set(tree.body.i, document.body); document.body.__i = tree.body.i;
      applyAttrs(document.documentElement, tree.html);
      applyAttrs(document.body, tree.body);
      reconcileKids(document.body, [tree.shell]);
    } finally {
      if (observer) observer.takeRecords();
      syncing = false;
    }
    afterSync();
  }

  /* ------------------------------------- mirror changes -> operations for the host */
  function createdRoot(n) { for (var c = n; c; c = c.parentNode) if (c.__c != null && c.__root) return c; return null; }
  function ser(n, root) {
    if (n.nodeType === 3) { var t = { x: n.data.slice(0, 2000) }; if (root) { n.__c = "c" + nextC++; n.__root = true; byC.set(n.__c, n); t.c = n.__c; } return t; }
    if (n.nodeType !== 1) return null;
    if (n.__c == null) { n.__c = "c" + nextC++; byC.set(n.__c, n); }
    if (root) n.__root = true;
    var a = {}, i;
    for (i = 0; i < n.attributes.length; i++) a[n.attributes[i].name] = n.attributes[i].value;
    var out = { c: n.__c, t: n.nodeName.toLowerCase(), a: a, k: [] };
    for (var ch = n.firstChild; ch; ch = ch.nextSibling) { var s = ser(ch, false); if (s) out.k.push(s); }
    return out;
  }
  function unregister(n) { if (n.__c != null) byC.delete(n.__c); for (var c = n.firstChild; c; c = c.nextSibling) unregister(c); }
  function nid(n) { return n.__i != null ? n.__i : n.__c; }

  function diffAttributes(n, ops) {
    var k = kn(n), o = own(n), i, t;
    var cur = tokens(n), add = cur.filter(function (x) { return k.cur.indexOf(x) < 0; }), rem = k.cur.filter(function (x) { return cur.indexOf(x) < 0; });
    if (add.length || rem.length) {
      ops.push({ o: "class", n: n.__i, add: add, rem: rem });
      add.forEach(function (x) { o.add[x] = 1; delete o.rem[x]; });
      rem.forEach(function (x) { if (k.host.indexOf(x) >= 0) o.rem[x] = 1; delete o.add[x]; });
      k.cur = cur;
    }
    var sty = styleMap(n), set = {}, gone = [], changed = false, p;
    for (p in sty) if (k.sty[p] !== sty[p]) { set[p] = sty[p]; o.style[p] = sty[p]; changed = true; }
    for (p in k.sty) if (!(p in sty)) { gone.push(p); delete o.style[p]; changed = true; }
    if (changed) { ops.push({ o: "style", n: n.__i, set: set, rem: gone }); k.sty = sty; }
    var seen = {};
    for (i = 0; i < n.attributes.length; i++) {
      var name = n.attributes[i].name, val = n.attributes[i].value;
      if (name === "class" || name === "style") continue;
      seen[name] = 1;
      if (k.attrs[name] !== val) { ops.push({ o: "attr", n: n.__i, name: name, value: val }); k.attrs[name] = val; o.attrs[name] = 1; }
    }
    for (t in k.attrs) if (!seen[t]) { ops.push({ o: "attr", n: n.__i, name: t, value: null }); delete k.attrs[t]; o.attrs[t] = 1; }
  }

  function onMutations(records) {
    if (syncing) return;
    slice();
    var ops = [], attrNodes = new Set(), parents = new Set(), replaced = new Set(), refused = false, removedCreated = [];
    records.forEach(function (r) {
      var t = r.target;
      if (r.type === "attributes") { attrNodes.add(t); return; }
      if (r.type === "characterData") {
        var cr = createdRoot(t);
        if (cr) replaced.add(cr); else if (t.__i != null) refused = true;
        return;
      }
      parents.add(t);
      r.removedNodes.forEach(function (x) {
        if (x.isConnected) return;
        if (x.__i != null) refused = true;
        else if (x.__c != null && x.__root) removedCreated.push(x);
      });
    });
    removedCreated.forEach(function (x) { ops.push({ o: "remove", c: x.__c }); unregister(x); });
    parents.forEach(function (p) {
      if (!p.isConnected && p !== document) return;
      var cr = createdRoot(p);
      if (cr) { replaced.add(cr); return; }
      for (var c = p.firstChild; c; c = c.nextSibling) {
        // the frame's own bootstrap <script> lives in <body>: never something a survey script added
        if (c.__i == null && c.__c == null && !c.__q && c.nodeName !== "SCRIPT") {
          var before = null; for (var s = c.nextSibling; s; s = s.nextSibling) if (s.__i != null) { before = s.__i; break; }
          var tree = ser(c, true);
          if (tree && p.__i != null) ops.push({ o: "create", c: c.__c, p: p.__i, b: before, tree: tree });
        }
      }
    });
    attrNodes.forEach(function (n) {
      var cr = createdRoot(n);
      if (cr) { replaced.add(cr); return; }
      if (n.__i != null) diffAttributes(n, ops);
    });
    replaced.forEach(function (rt) { if (!rt.isConnected) return; var tree = ser(rt, true); if (tree) ops.push({ o: "replace", c: rt.__c, tree: tree }); });
    if (ops.length) send("ops", [ops]);
    if (refused) { note("refused", "a script removed or rewrote text the survey itself drew — that is ignored (the survey owns it). Create your own element instead, or use rs.showMessage."); send("resync", []); }
  }

  /* -------------------------------------------- the standard APIs, made to say why */
  var nativeAdd = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opts) {
    if ((type === "DOMContentLoaded" || type === "load") && (this === document || this === window)) {
      if (typeof fn === "function") nativeTimeout(function () { slice(); try { fn.call(this, new Event(type)); } catch (e) { fail(e); } }, 0);
      return;
    }
    if (FORWARD[type] && !wanted[type]) { wanted[type] = 1; send("want", [type]); }
    /*
     * 2026-12-09: "no pasting into this field". A script cannot cancel an event — it hears of it after it happened —
     * but a handler whose whole point is to cancel paste / copy / cut / drop / the context menu can be asked what it
     * would do: it is called once with a stand-in event, and if it calls preventDefault the HOST is asked to stop
     * that event on that element for as long as the page is open.
     */
    if (BLOCKABLE[type] && typeof fn === "function") {
      var stopped = false, self = this;
      var probe = { type: type, target: self, currentTarget: self, bubbles: true, cancelable: true, isProbe: true, clipboardData: { getData: function () { return ""; }, setData: function () {} },
        preventDefault: function () { stopped = true; }, stopPropagation: function () {}, stopImmediatePropagation: function () {} };
      try { var r = fn.call(self, probe); if (r === false) stopped = true; } catch (e) { /* a handler that needs the real event is not one that only cancels */ }
      if (stopped) blockOn(self, type);
      return;
    }
    return nativeAdd.call(this, type, fn, opts);
  };
  /*
   * Code is not something a script may make out of text: a <script> element or an on* attribute would
   * run its text inside this frame — eval by another name, past the check that bans eval. The frame is
   * sandboxed either way; this keeps the rule one rule.
   */
  var nativeCreate = Document.prototype.createElement, nativeCreateNS = Document.prototype.createElementNS;
  document.createElement = function (tag, o) {
    if (/^(script|iframe|frame|object|embed|link|meta|base|style)$/i.test(String(tag))) { note("tag:" + tag, "a script cannot create a <" + String(tag).toLowerCase() + "> element"); return nativeCreate.call(document, "template"); }
    return nativeCreate.call(document, tag, o);
  };
  document.createElementNS = function (ns, tag, o) {
    if (/^(script|iframe|frame|object|embed|link|meta|base|style|foreignobject)$/i.test(String(tag))) { note("tag:" + tag, "a script cannot create a <" + String(tag).toLowerCase() + "> element"); return nativeCreate.call(document, "template"); }
    return nativeCreateNS.call(document, ns, tag, o);
  };
  var nativeSetAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (/^on/i.test(String(name))) { note("on:" + name, "a script cannot set an event-handler attribute (" + String(name).toLowerCase() + ") — use addEventListener"); return; }
    return nativeSetAttr.call(this, name, value);
  };
  var nativePD = Event.prototype.preventDefault;
  Event.prototype.preventDefault = function () {
    note("prevent", "preventDefault has no effect in a survey script: the click or keypress has already happened. Scripts observe the survey; to stop a page being left, use validation.");
    return nativePD.call(this);
  };
  var nativeQS = Document.prototype.querySelector, nativeQSA = Document.prototype.querySelectorAll;
  document.querySelector = function (s) { var r = nativeQS.call(document, s); if (!r) note("qs:" + s, "document.querySelector(" + JSON.stringify(String(s)) + ") matched nothing on this page"); return r; };
  document.querySelectorAll = function (s) { var r = nativeQSA.call(document, s); if (!r.length) note("qsa:" + s, "document.querySelectorAll(" + JSON.stringify(String(s)) + ") matched nothing on this page"); return r; };

  /* ---------------------------------------- real events, from the host, onto the mirror */
  function eventFor(type, d) {
    d = d || {};
    if (type === "keydown" || type === "keyup") return new KeyboardEvent(type, { key: d.key, code: d.code, bubbles: true, cancelable: true });
    if (type === "click" || type === "dblclick" || type === "mouseover" || type === "mouseout" || type === "pointerdown" || type === "pointerup") return new MouseEvent(type === "pointerdown" ? "mousedown" : type === "pointerup" ? "mouseup" : type, { bubbles: true, cancelable: true });
    if (type === "focusin" || type === "focusout") return new FocusEvent(type, { bubbles: true });
    return new Event(type, { bubbles: true, cancelable: true });
  }
  function nodeFor(id) { return id == null ? null : (typeof id === "string" ? byC.get(id) : byId.get(id)) || null; }
  function deliver(m) {
    var node = nodeFor(m.n);
    if (!node || !node.isConnected) return;
    var d = m.d || {};
    if (node.nodeType === 1) hostSet(function () { if ("value" in d && "value" in node && !node.__keepValue) node.value = d.value; if ("checked" in d && "checked" in node) node.checked = !!d.checked; });
    slice();
    node.dispatchEvent(eventFor(m.ev, d));
    // events that do not bubble, derived from the ones that do
    if (m.ev === "focusin") node.dispatchEvent(new FocusEvent("focus"));
    else if (m.ev === "focusout") node.dispatchEvent(new FocusEvent("blur"));
    else if (m.ev === "mouseover" || m.ev === "mouseout") {
      var rel = nodeFor(m.rn), enter = m.ev === "mouseover";
      for (var c = node; c && c.nodeType === 1; c = c.parentNode) {
        if (rel && c.contains(rel)) break;
        c.dispatchEvent(new MouseEvent(enter ? "mouseenter" : "mouseleave"));
      }
    }
  }

  /* ----------------------------------------------------------- the host's messages */
  window.addEventListener("message", function (e) {
    if (e.source !== host) return;
    var m = e.data; if (!m || m.__rsux !== 1) return;
    if (m.type === "init") {
      answers = m.answers || {}; byKey = m.byKey || {}; vars = m.vars || vars; meta = m.meta || meta; timing = m.timing || null;
      applyTree(m.tree);
      observer = new MutationObserver(onMutations);
      observer.observe(document, { subtree: true, attributes: true, childList: true, characterData: true });
      ready = true;
      slice();
      try { (new Function("rs", m.code))(Object.freeze(rs)); } catch (err) { fail(err); }
    }
    else if (m.type === "sync") { if (ready) applyTree(m.tree); }
    else if (m.type === "answers") { answers = m.answers || {}; byKey = m.byKey || byKey; vars = m.vars || vars; if ("timing" in m) timing = m.timing || null; }
    else if (m.type === "lifecycle") {
      /*
       * S1a: "validate" / "submit" on Next. Every handler for the event runs; a validate handler raises errors with
       * rs.error (synchronously, or later in a promise it returns). The answer goes back once all returned promises
       * settle — the HOST bounds the wait (1.5 s) and treats a frame that does not answer as "no error".
       */
      var errs = [], waits = [], lid = m.id;
      if (m.ev === "validate") validating = errs;
      handlers.forEach(function (h) {
        if (h.ev !== m.ev) return;
        slice();
        try { var r = h.fn({ event: m.ev }); if (r && typeof r.then === "function") waits.push(r); } catch (err) { fail(err); }
      });
      var finish = function () { if (validating === errs) validating = null; send("lifecycleDone", [lid, errs.slice(0, 20)]); };
      if (!waits.length) finish();
      else Promise.all(waits.map(function (w) { return Promise.resolve(w).then(null, function (e) { fail(e); }); })).then(finish, finish);
    }
    else if (m.type === "reply") { var f = pending[m.id]; if (f) { delete pending[m.id]; f(m.result || { ok: false }); } }
    else if (m.type === "ping") { send("pong", [m.n]); }   /* D8: the host's heartbeat — a frame that cannot answer is stopped */
    else if (m.type === "dom") { if (ready) deliver(m); }
    else if (m.type === "event") { handlers.forEach(function (h) { if (h.ev === m.ev && (h.target === m.target || (h.target === "self" && m.self))) { slice(); try { h.fn(m.payload); } catch (err) { fail(err); } } }); }
  });
  send("ready", []);
})();
</script></body></html>`;
