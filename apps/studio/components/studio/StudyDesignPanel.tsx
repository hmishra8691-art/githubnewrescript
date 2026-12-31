"use client";
import React from "react";
import {
  applySurveyActions, buildAnalysisFramework, coerceSurveyActions, designAdvice, parseAttributes, parseList, parsePrices, recommendMethodology,
  CATEGORY_NAMES, METHOD_FAMILIES, STUDY_METHODOLOGIES, methodFamily, methodGuide, readDesignBrief, type MethodInputs, type Methodology, type MethodologyRecommendation,
} from "@rescript/engine";
import { registerBuiltinDesignGenerators } from "@rescript/designs";
import { runSimulation } from "@rescript/templates";
import { useStudio } from "./store";
import { useCommands } from "./CommandContext";
import { takePendingMethodology } from "../../lib/intelligent/methodologyRequest";
import { inputsFromFields } from "../../lib/studyTransfer";
import { HeardNote, VoiceButton } from "../intelligent/VoiceButton";
import { MethodLibrary, type LibraryGroup } from "./MethodLibrary";
import type { HeardTranscript } from "../../lib/intelligent/voice";

registerBuiltinDesignGenerators();

/**
 * STUDY DESIGN — THE RESEARCH METHODOLOGY ENGINE (2026-11-09) — Research tools → Study design.
 *
 *   1 OBJECTIVE      the business problem in the researcher's words → the research category, the recommended method
 *                    with why, the alternatives and when each fits, what is still missing — and a warning when the
 *                    method the researcher named does not answer the objective (recommendMethodology, deterministic)
 *   2 METHOD         the library on the LEFT (five research families, searchable); the chosen method's details on the
 *                    RIGHT, changing as soon as a method is clicked (2026-11-10 — they used to sit far below the list):
 *                    its research guide (nine questions, methodGuide), what the platform does not do for it, where
 *                    its work continues (Qualitative, Data Analytics), then the set-up below
 *   3 INPUTS         the method's own parameters (product, prices, concepts, brands, items, attributes & levels …)
 *   4 DESIGN ADVICE  for conjoint / MaxDiff: the design type, tasks, concepts per task, versions and the minimum sample
 *                    from the standard rule, against the sample and time the researcher has
 *   5 PREVIEW        the study built on a copy of the survey through the same gate as every edit — the questions, the
 *                    generated design file (the real generators: feasibility, balance, efficiency), the analysis plan
 *                    the engine derives, and 100 simulated respondents through the real logic
 *   6 ADD            one undoable edit, labelled with the method — the generated design is in Design Generators to
 *                    review, modify, regenerate and export
 */
type Fields = Record<string, string>;
const inputsFrom = inputsFromFields;

export function StudyDesignPanel() {
  const s = useStudio();
  const pending = React.useMemo(() => takePendingMethodology(), []);
  const [objective, setObjective] = React.useState(pending?.objective ?? "");
  /* what was heard when it was not English: the original beside the English reading the engine uses */
  const [heard, setHeard] = React.useState<HeardTranscript | null>(null);
  const [rec, setRec] = React.useState<MethodologyRecommendation | null>(pending?.objective ? recommendMethodology(pending.objective) : null);
  /* a method picked in Design Generators → Methods arrives chosen */
  const [methodId, setMethodId] = React.useState<string>(pending?.methodId ?? rec?.recommended.id ?? "van_westendorp");
  const cmd = useCommands();
  const libraryGroups = React.useMemo<LibraryGroup[]>(() => METHOD_FAMILIES.map((f) => ({ key: f.key, label: f.label, methods: STUDY_METHODOLOGIES.filter((x) => methodFamily(x) === f.key).map((x) => ({ id: x.id, name: x.name, description: `${x.fit} ${CATEGORY_NAMES[x.category]}` })) })), []);
  const detailRef = React.useRef<HTMLDivElement>(null);
  /* 2026-12-31: a sample carried over from Design Generators arrives with its values in the boxes, and says so */
  const [fields, setFields] = React.useState<Fields>(() => ({ ...(pending?.fields ?? {}) }));
  const [fromSample, setFromSample] = React.useState<string | null>(pending?.fields && Object.keys(pending.fields).length ? pending.sample ?? "the sample" : null);
  const [sample, setSample] = React.useState("");
  const [minutes, setMinutes] = React.useState("");
  const [preview, setPreview] = React.useState<null | { ok: boolean; next: ReturnType<typeof applySurveyActions>["def"] | null; results: string[]; errors: string[]; warnings: string[]; designs: number; questions: number; tests: string[]; crosstabs: number; sim: { produced: number; ok: boolean; problems: string[]; endings: Record<string, number> } | null }>(null);
  const [added, setAdded] = React.useState<string | null>(null);
  const m = STUDY_METHODOLOGIES.find((x) => x.id === methodId) ?? STUDY_METHODOLOGIES[0];
  const guide = React.useMemo(() => methodGuide(m), [m]);
  const family = METHOD_FAMILIES.find((f) => f.key === methodFamily(m))!;
  /* a newly chosen method is read from its top: the details panel scrolls on its own, so reset it */
  React.useEffect(() => { detailRef.current?.scrollTo?.({ top: 0 }); }, [methodId]);
  /* …except when a sample was carried in: its values are in the set-up, so that is what opens */
  React.useEffect(() => { if (!pending?.fields) return; const d = detailRef.current, el = d?.querySelector<HTMLElement>("#sd-setup"); if (d && el) d.scrollTo?.({ top: el.offsetTop - 8 }); }, [pending]);
  /* the chosen method is visible in the list when the panel opens (or a recommendation chooses one): the LIST scrolls, not the page */
  const listRef = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const list = listRef.current, item = list?.querySelector<HTMLElement>(`[data-testid="method-${methodId}"]`);
    if (!list || !item || list.scrollHeight <= list.clientHeight) return;
    const top = item.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (top < 60 || top > list.clientHeight - 60) list.scrollTop += top - list.clientHeight / 3;
  }, [methodId]);
  const jump = (id: string) => { const el = detailRef.current?.querySelector<HTMLElement>(`#${id}`); if (el && detailRef.current) detailRef.current.scrollTo({ top: el.offsetTop - 8, behavior: "smooth" }); };

  /* 2026-11-10: the description is READ, not only classified — what it already says (attributes and levels, prices,
     items, the sample) fills the method's inputs, and what it does not say is asked for. Nothing is assumed. */
  const [briefText, setBriefText] = React.useState<string | null>(pending?.objective ? pending.objective : null);
  const brief = React.useMemo(() => (briefText ? readDesignBrief(briefText, { methodId }) : null), [briefText, methodId]);
  const applyBrief = (text: string, id?: string) => {
    const b = readDesignBrief(text, id ? { methodId: id } : {});
    if (!b) return;
    setFields((f) => ({ ...f, ...b.fields }));
    if (b.inputs.sample) setSample(String(b.inputs.sample));
    if (b.inputs.minutes) setMinutes(String(b.inputs.minutes));
  };
  const recommend = () => { const r = recommendMethodology(objective); setRec(r); setPreview(null); setAdded(null); setBriefText(r ? objective : null); if (r) { setMethodId(r.recommended.id); applyBrief(objective, r.recommended.id); } };
  /* another method chosen for the same description: its own inputs are read from the same words (fields already typed are kept) */
  const chooseMethod = (id: string) => {
    setMethodId(id); setPreview(null); setAdded(null);
    if (!briefText) return;
    const b = readDesignBrief(briefText, { methodId: id });
    if (b) setFields((f) => ({ ...Object.fromEntries(Object.entries(b.fields).filter(([k]) => !(f[k] ?? "").trim())), ...f }));
  };
  const focusInput = (key: string) => { const el = detailRef.current?.querySelector<HTMLElement>(`[data-testid="sd-in-${key}"]`); if (el && detailRef.current) { detailRef.current.scrollTo({ top: Math.max(0, el.offsetTop - 120), behavior: "smooth" }); el.focus({ preventScroll: true }); } };
  const inputs = inputsFrom(m, fields);
  const needsDesign = m.inputs.some((i) => i.kind === "attributes") || (m.inputs.some((i) => i.key === "items") && /maxdiff|innovation/.test(m.id));
  const advice = needsDesign ? designAdvice({ ...(inputs.attributes?.length ? { attributes: inputs.attributes } : {}), ...(inputs.items?.length && !inputs.attributes?.length ? { items: inputs.items } : {}), ...(m.id === "menu_conjoint" ? { menu: true } : {}), ...(Number(sample) > 0 ? { sample: Number(sample) } : {}), ...(Number(minutes) > 0 ? { maxMinutes: Number(minutes) } : {}), ...(m.id === "rating_conjoint" ? { specialist: true } : {}) }) : null;
  const missingRequired = m.inputs.filter((i) => i.required && !(fields[i.key] ?? "").trim()).map((i) => i.label);

  const build = () => {
    setAdded(null);
    let actions = m.build(inputs);
    /* the design advice's parameters go into the design actions (the researcher can still change them in Design Generators) */
    if (advice) actions = actions.map((a) => ((a as { op: string }).op === "create_conjoint" && advice.method === "cbc" ? { ...a, tasks: advice.tasks, alternatives: advice.alternatives } : (a as { op: string }).op === "create_maxdiff" && advice.method === "maxdiff" ? { ...a, perTask: advice.perTask, tasks: advice.tasks } : a) as typeof a);
    const c = coerceSurveyActions(actions);
    const r = c.actions.length ? applySurveyActions(s.def, c.actions) : null;
    const errors = [...c.rejected.map((x) => x.reason), ...(r?.errors ?? [])];
    if (!r || errors.length) { setPreview({ ok: false, next: null, results: [], errors, warnings: r?.warnings ?? [], designs: 0, questions: 0, tests: [], crosstabs: 0, sim: null }); return; }
    const plan = buildAnalysisFramework(r.def, { now: "" });
    let sim = null;
    try { const run = runSimulation(r.def, { count: 100, seed: 7 }); sim = { produced: run.produced, ok: run.verdict.ok, problems: run.verdict.problems.slice(0, 6), endings: run.endings }; } catch { sim = null; }
    setPreview({
      ok: true, next: r.def, results: r.results.map((x) => x.description).filter(Boolean), errors: [], warnings: r.warnings,
      designs: (r.def.designs ?? []).length - (s.def.designs ?? []).length, questions: r.def.questions.length - s.def.questions.length,
      tests: [...new Set(plan.tests.map((t) => String((t as { method?: string }).method ?? "")).filter(Boolean))], crosstabs: plan.crosstabs.length, sim,
    });
  };
  const add = () => {
    if (!preview?.next) return;
    s.labelNextEdit(`Study design: ${m.name}`);
    s.replace(preview.next);
    setAdded(`${m.name} added: ${preview.questions} question${preview.questions === 1 ? "" : "s"}${preview.designs ? ` and ${preview.designs} design file${preview.designs === 1 ? "" : "s"} (review, regenerate or export it in Design Generators)` : ""}. Undo reverses it in one step.`);
    setPreview(null);
  };

  return (
    <div className="sd" data-testid="study-design">
      <h3 className="sec">Study design</h3>
      <p className="muted" style={{ fontSize: 13 }}>Describe the business problem. The methodology engine says what kind of study it is, which method fits and why, the alternatives, what is missing — and whether a method you have in mind answers the question. Then it builds the study with the platform's own generators: questions, logic, the design file, the analysis plan, and a simulation to check it.</p>

      <section className="sd-step">
        <b>1. The objective</b>
        <textarea className="ta" rows={3} data-testid="sd-objective" value={objective} onChange={(e) => { setObjective(e.target.value); setHeard(null); }} placeholder="We are launching a premium subscription and need to know how much customers would pay and which features justify the price." />
        <HeardNote heard={heard} onUseOriginal={heard ? () => { setObjective((o) => o.replace(heard.english ?? "", heard.text)); setHeard(null); } : undefined} />
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn primary small" data-testid="sd-recommend" disabled={objective.trim().length < 8} onClick={recommend}>Recommend a methodology</button>
          {/* 2026-11-09: say it instead — the objective, context, audience, problem, hypotheses; the words land above to edit before recommending */}
          <VoiceButton surveyId={s.surveyDbId} label="Speak instead" refusedMessage="Microphone access was refused — allow it in the browser to describe your research by voice." onHeard={(h) => {
            const words = (h.english || h.text).trim();
            if (!words) return;
            setObjective((o) => `${o.trim()}${o.trim() ? "\n" : ""}${words}`);
            setHeard(h.english && h.language !== "en" ? h : null);
          }} />
        </div>
      </section>

      {objective.trim().length >= 8 && rec === null && <p className="muted" data-testid="sd-none">No methodology could be read from that — say what decision the research should inform, or pick a method below.</p>}
      {rec && (
        <section className="sd-rec" data-testid="sd-rec" data-method={rec.recommended.id} data-category={rec.category}>
          <div className="sd-rec-head"><span className="chip">{rec.categoryName}</span><b>{rec.recommended.name}</b><span className="muted">confidence {rec.confidence}</span></div>
          {rec.proposed && !rec.proposed.fits && <div className="sd-warn" data-testid="sd-misfit"><b>{rec.proposed.method.name} does not answer this objective.</b> {rec.proposed.problem}</div>}
          <ul>{rec.why.map((w) => <li key={w}>{w}</li>)}</ul>
          {rec.alternatives.length > 0 && <div className="sd-alts"><span className="muted">Alternatives:</span>{rec.alternatives.map((a) => <button key={a.method.id} type="button" className={`btn tiny ${methodId === a.method.id ? "primary" : ""}`} title={a.when} onClick={() => chooseMethod(a.method.id)} data-testid="sd-alt">{a.method.name}</button>)}</div>}
          {rec.missing.length > 0 && <div className="sd-missing" data-testid="sd-missing"><span className="muted">Still needed:</span> {rec.missing.join(" · ")}</div>}
        </section>
      )}

      {brief && (
        <section className="sd-brief" data-testid="sd-brief" data-ready={brief.ready ? "1" : "0"} data-method={brief.method.id}>
          <div className="sd-brief-cols">
            <div>
              <b>Read from your description</b>
              {brief.understood.length
                ? <ul data-testid="sd-understood">{brief.understood.map((u) => <li key={u.key}><span className="muted">{u.label}:</span> {u.value}</li>)}</ul>
                : <p className="muted">Only the objective — no attributes, prices, lists or sample were given.</p>}
              <p className="muted">These are filled in under “Set up and build”, where you can correct them.</p>
            </div>
            <div>
              <b>{brief.questions.length ? `Still needed for ${brief.method.name} (${brief.questions.length})` : "Nothing more is needed"}</b>
              {brief.questions.length > 0
                ? <ul data-testid="sd-questions">{brief.questions.map((q) => <li key={q.key}><button type="button" className="sd-q" onClick={() => focusInput(q.key)}>{q.question}</button>{q.example && <span className="muted"> For example: {q.example.split("\n")[0]}</span>}</li>)}</ul>
                : <p className="muted">Every required input was in the description. Check them, then build.</p>}
              <button type="button" className="btn small" data-testid="sd-brief-setup" onClick={() => jump("sd-setup")}>{brief.ready ? "Review and build" : "Answer in Set up"}</button>
            </div>
          </div>
          <details className="sd-brief-why" open={brief.ready}><summary>How this study is designed</summary><ul data-testid="sd-explanation">{brief.explanation.map((x) => <li key={x}>{x}</li>)}</ul></details>
        </section>
      )}

      <div className="sd-cols" data-testid="sd-cols">
        <aside className="sd-list" aria-label="Methodologies" ref={listRef}>
          <b>2. Method</b>
          <MethodLibrary compact groups={libraryGroups} selected={methodId} onSelect={chooseMethod} testId="sd-method" />
        </aside>

        <div className="sd-detail" ref={detailRef} data-testid="sd-detail" data-method={m.id}>
          <header className="sd-detail-head">
            <div className="sd-chosen" data-testid="sd-chosen"><b>{m.name}</b><span className="chip">{family.label}</span><span className="chip ghost">{CATEGORY_NAMES[m.category]}</span></div>
            <p className="muted sd-fit">Sample {m.sample.note} · {m.loi}</p>
            <nav className="sd-jump" aria-label="In this panel">
              <button type="button" className="btn tiny" onClick={() => jump("sd-guide")}>Research guide</button>
              <button type="button" className="btn tiny" onClick={() => jump("sd-setup")} data-testid="sd-jump-setup">Set up and build</button>
            </nav>
          </header>

          {m.caution && <div className="sd-caution" role="note" data-testid="sd-caution"><b>Planning guidance only.</b> {m.caution}</div>}
          {m.workflow && (
            <div className="sd-workflow" data-testid="sd-workflow">
              <span>{m.workflow.note}</span>
              <button type="button" className="btn small" data-testid="sd-workflow-open" onClick={() => cmd?.context.setTab(m.workflow!.kind === "qualitative" ? "qualitative" : "data")}>{m.workflow.label}</button>
            </div>
          )}

          {guide && (
            <section className="sd-guide" id="sd-guide" data-testid="sd-guide" aria-label={`Research guide: ${m.name}`}>
              <div className="sd-g wide" data-part="what"><h5>What it is</h5><p>{guide.what}</p></div>
              <div className="sd-g" data-part="when"><h5>When to use it</h5><p>{guide.when}</p></div>
              <div className="sd-g" data-part="solves"><h5>The problem it solves</h5><p>{guide.solves}</p></div>
              <div className="sd-g" data-part="data"><h5>Data it needs</h5><ul>{guide.data.map((x) => <li key={x}>{x}</li>)}</ul></div>
              <div className="sd-g" data-part="structure"><h5>How the study is structured</h5><ul>{guide.structure.map((x) => <li key={x}>{x}</li>)}</ul></div>
              <div className="sd-g" data-part="considerations"><h5>Design considerations</h5><ul>{guide.considerations.map((x) => <li key={x}>{x}</li>)}</ul></div>
              <div className="sd-g" data-part="analysis"><h5>Analysis techniques</h5><ul>{guide.analysis.map((x) => <li key={x}>{x}</li>)}</ul></div>
              <div className="sd-g" data-part="outputs"><h5>Outputs and insights</h5><ul>{guide.outputs.map((x) => <li key={x}>{x}</li>)}</ul></div>
              <div className="sd-g wide example" data-part="example"><h5>A practical example</h5><p>{guide.example}</p></div>
            </section>
          )}

          <div id="sd-setup" className="sd-setup">
            {fromSample && (
              <div className="auth-note info sd-from-sample" data-testid="sd-from-sample">
                <span><b>Started from {fromSample}.</b> Every value below is the sample's — replace them with your own, then build and check. Nothing has been added to the survey yet.</span>
                <button type="button" className="btn tiny" data-testid="sd-clear-sample" onClick={() => { setFields({}); setFromSample(null); setPreview(null); }}>Start empty instead</button>
              </div>
            )}
      <section className="sd-step">
            <b>3. Inputs</b>
            <div className="sd-grid">
              {m.inputs.map((i) => (
                <label key={i.key} className="f"><span>{i.label}{i.required ? " *" : ""}</span>
                  {i.kind === "attributes" || i.kind === "list"
                    ? <textarea className="ta" rows={i.kind === "attributes" ? 4 : 3} data-testid={`sd-in-${i.key}`} value={fields[i.key] ?? ""} onChange={(e) => setFields({ ...fields, [i.key]: e.target.value })} placeholder={i.kind === "attributes" ? (i.example ?? "Attribute: level, level, level") : (i.example ?? "One per line")} />
                    : <input className="input" data-testid={`sd-in-${i.key}`} value={fields[i.key] ?? ""} onChange={(e) => setFields({ ...fields, [i.key]: e.target.value })} placeholder={i.example ?? ""} />}
                </label>
              ))}
              <label className="f"><span>Completes you can afford</span><input className="input" type="number" data-testid="sd-sample" value={sample} onChange={(e) => setSample(e.target.value)} /></label>
              <label className="f"><span>Minutes available for this part</span><input className="input" type="number" value={minutes} onChange={(e) => setMinutes(e.target.value)} /></label>
            </div>
            {Number(sample) > 0 && Number(sample) < m.sample.min && <div className="sd-warn" data-testid="sd-sample-warn">{sample} completes is below what {m.name} needs ({m.sample.note}).</div>}
          </section>

          {advice && (
            <section className="sd-step sd-advice" data-testid="sd-advice" data-method={advice.method}>
              <b>4. Design advice</b>
              <p>{advice.why}</p>
              <p className="muted">{advice.tasks} tasks{advice.alternatives ? ` · ${advice.alternatives} concepts per task` : ""}{advice.perTask ? ` · ${advice.perTask} items per task` : ""} · minimum ≈ {advice.minSample} completes · ≈ {advice.minutes} min</p>
              {advice.warnings.map((w) => <div key={w} className="sd-warn">{w}</div>)}
            </section>
          )}

          <div className="row" style={{ gap: 8, margin: "8px 0" }}>
            <button type="button" className="btn primary" data-testid="sd-preview" disabled={missingRequired.length > 0} title={missingRequired.length ? `Needed: ${missingRequired.join(", ")}` : undefined} onClick={build}>Build and check the study</button>
            {missingRequired.length > 0 && <span className="muted">Needed: {missingRequired.join(", ")}</span>}
          </div>

          {preview && (
            <section className={`sd-preview ${preview.ok ? "ok" : "bad"}`} data-testid="sd-result" data-ok={preview.ok ? "1" : "0"}>
              {!preview.ok ? <><b>It could not be built:</b><ul>{preview.errors.map((e) => <li key={e}>{e}</li>)}</ul></> : <>
                <b>Ready to add: {preview.questions} question{preview.questions === 1 ? "" : "s"}{preview.designs ? `, ${preview.designs} generated design file${preview.designs === 1 ? "" : "s"}` : ""}.</b>
                <ul>{preview.results.slice(0, 12).map((x, k) => <li key={k}>{x}</li>)}</ul>
                {preview.warnings.length > 0 && <details><summary>Checks ({preview.warnings.length})</summary><ul>{preview.warnings.slice(0, 12).map((w, k) => <li key={k}>{w}</li>)}</ul></details>}
                <p data-testid="sd-analysis"><b>Analysis plan</b> the engine derives: {preview.tests.length ? preview.tests.join(", ") : "frequencies"}{preview.crosstabs ? ` · ${preview.crosstabs} crosstabs` : ""}.</p>
                {preview.sim && <p data-testid="sd-sim"><b>Simulation</b> — {preview.sim.produced} respondents through the real logic: {Object.entries(preview.sim.endings).map(([k, v]) => `${v} ${k.replace(/_/g, " ")}`).join(", ")}; {preview.sim.ok ? "no problems found." : `${preview.sim.problems.length} problem(s): ${preview.sim.problems.join("; ")}`}</p>}
                <button type="button" className="btn primary" data-testid="sd-add" onClick={add}>Add to the survey</button>
              </>}
            </section>
          )}
          </div>
        </div>
      </div>
      {added && <div className="auth-note" data-testid="sd-added">{added}</div>}
    </div>
  );
}
