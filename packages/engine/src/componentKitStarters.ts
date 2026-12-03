import { ComponentKit, COMPONENT_KIT_FORMAT } from "@rescript/schema";

/**
 * STARTER KITS (P9): four small custom questions that work as they are and are meant to be read — one for each
 * shape of answer a kit most often stores (a number from taps, a number from a stepper, one code, a record of two
 * fields). Each passes `checkKit` with nothing to report (componentKit.test.ts), and "Save as a kit file" in the
 * Studio turns any of them into a file to start a new kit from.
 *
 * What a kit's script may do is what any Custom Component's may: work on its element `el`, create elements inside
 * it, listen for events, and ask for its answer with api.setValue. The styling is plain on purpose.
 */
const base = { format: COMPONENT_KIT_FORMAT, formatVersion: 1 as const, author: "Rescript" };

const STAR_JS = `var n = api.props.count;
var wrap = document.createElement("div");
wrap.className = "rk-stars";
wrap.setAttribute("role", "radiogroup");
var stars = [];
function paint(v) {
  for (var i = 0; i < stars.length; i++) {
    stars[i].className = typeof v === "number" && i < v ? "rk-star rk-on" : "rk-star";
    stars[i].setAttribute("aria-checked", v === i + 1 ? "true" : "false");
  }
}
function add(v) {
  var b = document.createElement("button");
  b.className = "rk-star";
  b.setAttribute("role", "radio");
  b.setAttribute("aria-label", v + " of " + n);
  b.setAttribute("data-value", String(v));
  b.textContent = "\\u2605";
  b.addEventListener("click", function () { paint(v); api.setValue(v); });
  stars.push(b);
  wrap.appendChild(b);
}
for (var i = 1; i <= n; i++) { add(i); }
el.appendChild(wrap);
paint(api.getValue());
api.onChange(paint);`;

const STEPPER_JS = `var p = api.props;
var value = null;
var wrap = document.createElement("div");
wrap.className = "rk-stepper";
function button(label, text, by) {
  var b = document.createElement("button");
  b.className = "rk-step";
  b.setAttribute("aria-label", label);
  b.setAttribute("data-step", by > 0 ? "up" : "down");
  b.textContent = text;
  b.addEventListener("click", function () { move(by); });
  return b;
}
var out = document.createElement("span");
out.className = "rk-step-value";
out.setAttribute("aria-live", "polite");
function show(v) {
  value = typeof v === "number" ? v : null;
  out.textContent = value === null ? "\\u2013" : value + (p.unit ? " " + p.unit : "");
}
function move(by) {
  var next = value === null ? p.min : Math.min(p.max, Math.max(p.min, value + by * p.step));
  show(next);
  api.setValue(next);
}
wrap.appendChild(button("Less", "\\u2212", -1));
wrap.appendChild(out);
wrap.appendChild(button("More", "+", 1));
el.appendChild(wrap);
show(api.getValue());
api.onChange(show);`;

const THUMBS_JS = `var buttons = el.querySelectorAll(".rk-thumb");
function paint(v) {
  for (var i = 0; i < buttons.length; i++) {
    var on = String(v) === buttons[i].getAttribute("data-code");
    if (on) buttons[i].classList.add("rk-on"); else buttons[i].classList.remove("rk-on");
    buttons[i].setAttribute("aria-pressed", on ? "true" : "false");
  }
}
function wire(b) {
  b.addEventListener("click", function () {
    var code = Number(b.getAttribute("data-code"));
    paint(code);
    api.setValue(code);
  });
}
for (var i = 0; i < buttons.length; i++) { wire(buttons[i]); }
paint(api.getValue());
api.onChange(paint);`;

const BEFORE_AFTER_JS = `var answer = { before: null, after: null };
var rows = {};
function paint() {
  for (var key in rows) {
    for (var i = 0; i < rows[key].length; i++) {
      rows[key][i].className = answer[key] === i + 1 ? "rk-point rk-on" : "rk-point";
      rows[key][i].setAttribute("aria-pressed", answer[key] === i + 1 ? "true" : "false");
    }
  }
}
function point(key, v) {
  var b = document.createElement("button");
  b.className = "rk-point";
  b.setAttribute("data-field", key);
  b.setAttribute("data-value", String(v));
  b.textContent = String(v);
  b.addEventListener("click", function () {
    answer[key] = v;
    paint();
    api.setValue({ before: answer.before, after: answer.after });
  });
  return b;
}
function row(key, label) {
  var line = document.createElement("div");
  line.className = "rk-row";
  var name = document.createElement("span");
  name.className = "rk-row-label";
  name.textContent = label;
  line.appendChild(name);
  rows[key] = [];
  for (var v = 1; v <= 5; v++) { var b = point(key, v); rows[key].push(b); line.appendChild(b); }
  el.appendChild(line);
}
function take(v) {
  answer = { before: v && typeof v.before === "number" ? v.before : null, after: v && typeof v.after === "number" ? v.after : null };
  paint();
}
row("before", api.props.beforeLabel);
row("after", api.props.afterLabel);
take(api.getValue());
api.onChange(take);`;

export const STARTER_KITS: ComponentKit[] = [
  {
    ...base, id: "star-rating", name: "Star rating", version: "1.0",
    description: "A row of stars to tap. Stores the number of stars as a whole number from 1 to the number of stars.",
    html: `<div class="rk-ends"><span>{{lowLabel}}</span><span>{{highLabel}}</span></div>`,
    js: STAR_JS,
    css: `.rk-stars{display:flex;gap:4px}.rk-star{font-size:30px;line-height:1;background:none;border:0;padding:2px;cursor:pointer;color:#c2c7d0}.rk-star.rk-on{color:#f5a623}.rk-ends{display:flex;justify-content:space-between;max-width:260px;font-size:12.5px;color:#5b6472}`,
    props: [
      { key: "count", label: "How many stars", type: "number", default: 5, min: 3, max: 10 },
      { key: "lowLabel", label: "Label under the first star", type: "text", default: "Poor" },
      { key: "highLabel", label: "Label under the last star", type: "text", default: "Excellent" },
    ],
    answer: { kind: "number", integer: true, min: 1, max: "prop:count" },
    samples: [1, 5],
  },
  {
    ...base, id: "stepper", name: "Stepper", version: "1.0",
    description: "A minus and a plus around a number, for small counts on a phone. Stores the number.",
    html: "",
    js: STEPPER_JS,
    css: `.rk-stepper{display:inline-flex;align-items:center;gap:12px}.rk-step{width:44px;height:44px;border-radius:22px;border:1px solid #c2c7d0;background:#fff;font-size:22px;cursor:pointer}.rk-step-value{min-width:70px;text-align:center;font-size:20px}`,
    props: [
      { key: "min", label: "Lowest value", type: "number", default: 0 },
      { key: "max", label: "Highest value", type: "number", default: 10 },
      { key: "step", label: "Step", type: "number", default: 1, min: 0.01 },
      { key: "unit", label: "Unit shown after the number", type: "text", default: "" },
    ],
    answer: { kind: "number", min: "prop:min", max: "prop:max" },
    samples: [0, 10],
  },
  {
    ...base, id: "thumbs", name: "Thumbs up or down", version: "1.0",
    description: "Two large buttons. Stores one code: 1 for up, 2 for down.",
    html: `<div class="rk-thumbs"><button type="button" class="rk-thumb" data-code="1">\u{1F44D} {{upLabel}}</button><button type="button" class="rk-thumb" data-code="2">\u{1F44E} {{downLabel}}</button></div>`,
    js: THUMBS_JS,
    css: `.rk-thumbs{display:flex;gap:12px}.rk-thumb{padding:12px 18px;border-radius:10px;border:1px solid #c2c7d0;background:#fff;font-size:16px;cursor:pointer}.rk-thumb.rk-on{border-color:#1f6feb;background:#e8f0fe}`,
    props: [
      { key: "upLabel", label: "Label for up", type: "text", default: "Yes" },
      { key: "downLabel", label: "Label for down", type: "text", default: "No" },
    ],
    answer: { kind: "choice", codes: [{ code: 1, label: "Up" }, { code: 2, label: "Down" }] },
    samples: [1, 2],
  },
  {
    ...base, id: "before-after", name: "Before and after", version: "1.0",
    description: "Two rows of 1 to 5, for the same thing at two moments. Stores a record: before and after, each 1 to 5.",
    html: "",
    js: BEFORE_AFTER_JS,
    css: `.rk-row{display:flex;align-items:center;gap:8px;margin:6px 0}.rk-row-label{width:90px;font-size:14px}.rk-point{width:40px;height:40px;border-radius:8px;border:1px solid #c2c7d0;background:#fff;cursor:pointer}.rk-point.rk-on{border-color:#1f6feb;background:#e8f0fe}`,
    props: [
      { key: "beforeLabel", label: "Label of the first row", type: "text", default: "Before" },
      { key: "afterLabel", label: "Label of the second row", type: "text", default: "After" },
    ],
    answer: { kind: "record", fields: [{ key: "before", label: "Before", kind: "number", min: 1, max: 5 }, { key: "after", label: "After", kind: "number", min: 1, max: 5 }] },
    samples: [{ before: 2, after: 4 }, { before: 3, after: null }],
  },
].map((k) => ComponentKit.parse(k));
