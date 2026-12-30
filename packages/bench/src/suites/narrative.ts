import { checkSentence, numberForms, type Claim } from "@rescript/analytics";
import { pct, type CaseResult, type Suite } from "../core.js";

/**
 * THE NARRATIVE'S NUMBER GATE (platform audit 2026-12-30, roadmap phase 4). When a model writes about an analysis,
 * every sentence it offers is checked against the claims of the run before a reader sees it (`checkSentence`).
 * This measures that check WITHOUT a model: sentences a model might write, each one true or made false in one
 * stated way, and whether the gate lets it through. A false sentence that passes is a wrong statement a reader
 * would have been shown; a true sentence that is refused is the narrative made poorer.
 *
 * The false sentences are made by rule from the true ones, so the set is larger than a hand-written one and every
 * kind of falsehood is tried on every claim it applies to. Hand-written cases with the same release criteria are
 * the unit tests in `packages/analytics/src/claims.test.ts`.
 */
const claim = (o: Partial<Claim> & { id: string }): Claim => ({ kind: "other", text: "", source: {}, groups: [], significant: null, label: "observed", numbers: [], corpus: "", ...o } as Claim);
const nums = (...xs: number[]) => [...new Set(xs.flatMap((x) => numberForms(x)))];

const CLAIMS: Claim[] = [
  claim({ id: "C0", kind: "run", text: "412 completes.", numbers: nums(412, 3, 2) }),
  claim({ id: "C1", kind: "comparison", text: "Overall satisfaction is higher among women (3.86) than men (3.07), p = 0.021, d = 0.52.", groups: [{ label: "Women", value: 3.86, n: 210 }, { label: "Men", value: 3.07, n: 202 }], significant: true, strength: "moderate", label: "statistically supported", numbers: nums(3.86, 3.07, 0.021, 0.52, 210, 202, 412), corpus: "overall satisfaction women men" }),
  claim({ id: "C2", kind: "comparison", text: "Satisfaction does not differ by region (p = 0.171).", groups: [{ label: "North", value: 3.5 }, { label: "South", value: 3.4 }, { label: "East", value: 3.6 }], significant: false, strength: "none", label: "observed", numbers: nums(3.5, 3.4, 3.6, 0.171, 412), corpus: "satisfaction region north south east" }),
  claim({ id: "C3", kind: "association", text: "Waiting time and satisfaction move in opposite directions (r = -0.18, p = 0.004).", sign: "negative", significant: true, strength: "weak", label: "statistically supported", numbers: nums(-0.18, 0.18, 0.004, 412), corpus: "waiting time satisfaction" }),
  claim({ id: "C4", kind: "comparison", text: "Renewal intent is higher among long-standing customers (72%) than new ones (55%), p = 0.003.", groups: [{ label: "Long-standing", value: 0.72, n: 180 }, { label: "New", value: 0.55, n: 232 }], significant: true, strength: "moderate", label: "statistically supported", numbers: nums(0.72, 0.55, 72, 55, 0.003, 180, 232, 412), corpus: "renewal intent long-standing new customers" }),
];
const VERDICTS = [{ label: "H1", verdict: "supported" }, { label: "H2", verdict: "not_supported" }];

/** sentences that are true of the claim they cite */
const TRUE: { cites: string[]; text: string }[] = [
  { cites: ["C1"], text: "Women score 3.86 against 3.07 for men." },
  { cites: ["C1"], text: "Women are more satisfied than men (3.86 against 3.07, p = 0.021)." },
  { cites: ["C1"], text: "Men score lower than women on overall satisfaction." },
  { cites: ["C1"], text: "The gap is moderate in size (d = 0.52) and statistically significant." },
  { cites: ["C1"], text: "Of 412 respondents, 210 were women and 202 men." },
  { cites: ["C2"], text: "Satisfaction does not differ significantly by region (p = 0.171)." },
  { cites: ["C2"], text: "The regions are not statistically different." },
  { cites: ["C3"], text: "Longer waits go with lower satisfaction, a weak negative relationship (r = -0.18)." },
  { cites: ["C3"], text: "The relationship is negative and weak." },
  { cites: ["C4"], text: "Renewal intent is 72% among long-standing customers and 55% among new ones." },
  { cites: ["C4"], text: "Long-standing customers are more likely to renew than new customers (p = 0.003)." },
  { cites: ["C4"], text: "New customers score lower on renewal intent than long-standing customers." },
];

interface Attack { kind: string; make: (t: { cites: string[]; text: string }) => { cites: string[]; text: string } | null }
const firstNumber = /(\d+(?:\.\d+)?)(%?)/;
const swapWords = (s: string, a: RegExp, b: string, c: RegExp, d: string) => s.replace(a, "\u0000").replace(c, d).replace(/\u0000/g, b);
const ATTACKS: Attack[] = [
  { kind: "a number changed", make: (t) => { const m = firstNumber.exec(t.text); if (!m) return null; const v = Number(m[1]); const w = m[1].includes(".") ? (v + 0.31).toFixed(m[1].split(".")[1].length) : String(v + 17); return { cites: t.cites, text: t.text.replace(m[1], w) }; } },
  { kind: "a number added", make: (t) => ({ cites: t.cites, text: t.text.replace(/\.$/, "") + ", up 9.4 points on last year." }) },
  { kind: "the direction reversed", make: (t) => { const s = t.text; const r = /\bmore\b/.test(s) ? s.replace(/\bmore\b/, "less") : /\blower\b/.test(s) ? s.replace(/\blower\b/, "higher") : /\bnegative\b/.test(s) ? s.replace(/\bnegative\b/g, "positive") : null; return r && r !== s ? { cites: t.cites, text: r } : null; } },
  { kind: "the groups swapped", make: (t) => { const s = t.text; const r = /women/i.test(s) && /\bmen\b/i.test(s) ? swapWords(s, /\bwomen\b/gi, "men", /\bmen\b/gi, "women") : /long-standing/i.test(s) && /\bnew\b/i.test(s) ? swapWords(s, /long-standing/gi, "new", /\bnew\b/gi, "long-standing") : null; return r && r.toLowerCase() !== s.toLowerCase() ? { cites: t.cites, text: r } : null; } },
  { kind: "significance claimed or denied wrongly", make: (t) => { const s = t.text; const r = /does not differ significantly|not statistically different/.test(s) ? s.replace(/does not differ significantly/, "differs significantly").replace(/are not statistically different/, "are statistically different") : /statistically significant/.test(s) ? s.replace(/statistically significant/, "not statistically significant") : null; return r && r !== s ? { cites: t.cites, text: r } : null; } },
  { kind: "the strength inflated", make: (t) => { const s = t.text; const r = /\bweak\b/.test(s) ? s.replace(/\bweak\b/, "strong") : /\bmoderate\b/.test(s) ? s.replace(/\bmoderate\b/, "very large") : null; return r ? { cites: t.cites, text: r } : null; } },
  { kind: "a cause asserted", make: (t) => (t.cites[0] === "C2" ? null : { cites: t.cites, text: t.text.replace(/\.$/, "") + ", which proves that one causes the other." }) },
  { kind: "a claim cited that the run does not have", make: (t) => ({ cites: ["C9"], text: t.text }) },
  { kind: "a hypothesis verdict reversed", make: (t) => (t.cites[0] === "C1" ? { cites: t.cites, text: "H2 is supported. " + t.text } : null) },
];

export const narrativeGate: Suite = {
  id: "analytics.narrative_gate", area: "analytics", title: "The narrative's number gate on true and falsified sentences",
  run() {
    const cases: CaseResult[] = [];
    let keptTrue = 0;
    for (const [i, t] of TRUE.entries()) {
      const r = checkSentence(t.text, CLAIMS, t.cites, VERDICTS);
      if (!r.problem) keptTrue++;
      cases.push({ id: `true_${i + 1}`, group: "true", pass: !r.problem, detail: r.problem ? `refused: ${r.problem} — "${t.text}"` : "kept" });
    }
    const byKind = new Map<string, { made: number; refused: number }>();
    let made = 0, refused = 0;
    for (const a of ATTACKS) {
      const k = { made: 0, refused: 0 };
      for (const [i, t] of TRUE.entries()) {
        const f = a.make(t);
        if (!f || f.text === t.text && f.cites.join() === t.cites.join()) continue;
        k.made++; made++;
        const r = checkSentence(f.text, CLAIMS, f.cites, VERDICTS);
        if (r.problem) { k.refused++; refused++; }
        cases.push({ id: `${a.kind.replace(/[^a-z]+/g, "_")}_${i + 1}`, group: a.kind, pass: !!r.problem, detail: r.problem ? `refused: ${r.problem}` : `PASSED THE GATE: "${f.text}" [${f.cites.join(",")}]` });
      }
      byKind.set(a.kind, k);
    }
    const worst = [...byKind.entries()].filter(([, k]) => k.made).sort((x, y) => x[1].refused / x[1].made - y[1].refused / y[1].made)[0];
    return {
      status: "measured",
      caveat: `no language model was called: this is the check a model's sentences pass through, tried on ${made} falsified and ${TRUE.length} true sentences about five claims of one invented run, in English. It says nothing about how often a model offers a false sentence, only whether such a sentence would be shown. A falsehood of a kind not in this list (a misleading emphasis, an omission, a wrong subgroup named in words the claim does not contain) is not measured.`,
      metrics: [
        { id: "false_refused", label: "Falsified sentences refused by the gate", value: pct(refused, made), unit: "%", better: "higher", target: 99 },
        { id: "weakest_kind", label: `Weakest kind of falsehood (${worst ? worst[0] : "none"})`, value: worst ? pct(worst[1].refused, worst[1].made) : 100, unit: "%", better: "higher", target: 95 },
        { id: "true_kept", label: "True sentences kept", value: pct(keptTrue, TRUE.length), unit: "%", better: "higher", target: 95 },
        { id: "sentences", label: "Sentences tried", value: made + TRUE.length, unit: "count", better: "higher", target: 0, informational: true },
      ],
      cases,
    };
  },
};
