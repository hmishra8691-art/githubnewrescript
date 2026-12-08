#!/usr/bin/env node
/**
 * QSF CORPUS — census and import run over a folder of real Qualtrics exports (2026-12-08).
 *
 *   node scripts/qsf-corpus.mjs census <folder> [--out dir]   what the files contain: every element, question type and selector,
 *                                                              flow node, logic locator, quota, script, style and asset, counted
 *                                                              (occurrences and number of files)
 *   node scripts/qsf-corpus.mjs run <folder> [--out dir] [--tag name]
 *                                                              import every file with packages/import and say what happened: imported
 *                                                              or not, deployable or not, findings by severity, per-feature
 *                                                              fidelity, and every finding grouped by its wording
 *
 * The folder is read recursively and NOTHING from it is copied: the outputs hold counts, and findings with ids,
 * quoted text and numbers replaced. Files are named by their position in the sorted list, not by their file name,
 * because an export's name is usually the client's. Write the outputs outside the repository (--out; default: the
 * current directory) — they describe somebody's surveys even when anonymised.
 *
 * For the engine-level check of each import (structure against the source, runtime walks) use
 * scripts/qsf-fidelity.mjs --dir <flat folder>; it is slow on large files (several seconds each).
 */
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const [mode, root] = process.argv.slice(2);
const flag = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const OUT = flag("--out", "."); const TAG = flag("--tag", "run");
if (!["census", "run"].includes(mode) || !root) { console.error("usage: qsf-corpus.mjs census|run <folder> [--out dir] [--tag name]"); process.exit(2); }
mkdirSync(OUT, { recursive: true });
const files = []; (function walk(d) { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : /\.qsf$/i.test(n) && files.push(p); } })(root);
files.sort();

if (mode === "census") {
const C = {}; const F = {}; // counts, files-with
const bump = (k, f, n=1) => { C[k]=(C[k]??0)+n; (F[k] ??= new Set()).add(f); };
const per = [];
let bad = 0;
for (const path of files) { const f = `#${files.indexOf(path) + 1}`;
  let j; try { j = JSON.parse(readFileSync(path,"utf8").replace(/^\uFEFF/,"")); } catch (e) { bad++; console.log("BAD JSON", f, e.message); continue; }
  const els = j.SurveyElements ?? [];
  const row = { f, q: 0, blocks: 0, js: 0, quotas: 0, loops: 0, ed: 0 };
  for (const e of els) {
    bump("element:"+e.Element, f);
    const P = e.Payload;
    if (e.Element === "SQ" && P) {
      row.q++;
      bump(`qtype:${P.QuestionType}/${P.Selector}${P.SubSelector?"/"+P.SubSelector:""}`, f);
      bump("QT:"+P.QuestionType, f);
      if (P.DisplayLogic) { bump("q.DisplayLogic", f); for (const g of Object.values(P.DisplayLogic)) if (g && typeof g==="object") for (const c of Object.values(g)) if (c && typeof c==="object" && c.LogicType) { bump("logicType:"+c.LogicType, f); if (c.Operator) bump("operator:"+c.Operator, f); } if (P.DisplayLogic.inPage) bump("q.DisplayLogic.inPage", f); }
      if (P.SkipLogic && (Array.isArray(P.SkipLogic) ? P.SkipLogic.length : Object.keys(P.SkipLogic).length)) bump("q.SkipLogic", f);
      if (P.QuestionJS && String(P.QuestionJS).trim()) { bump("q.QuestionJS", f); row.js++; }
      if (P.Randomization) { bump("q.Randomization", f); bump("q.Randomization:"+(P.Randomization.Type ?? JSON.stringify(Object.keys(P.Randomization))), f); if (P.Randomization.Advanced) bump("q.Randomization.Advanced", f); }
      if (P.Validation?.Settings) { const s = P.Validation.Settings; if (s.ForceResponse==="ON") bump("val.ForceResponse", f); if (s.ForceResponse==="RequestResponse" || s.ForceResponseType==="RequestResponse") bump("val.RequestResponse", f); if (s.Type && s.Type!=="None") bump("val.Type:"+s.Type, f); if (s.CustomValidation) bump("val.CustomValidation", f); if (s.ContentType) bump("val.ContentType:"+s.ContentType, f); if (s.MinChoices||s.MaxChoices) bump("val.MinMaxChoices", f); if (s.ValidDateType||s.ValidNumber) bump("val.Number/Date", f); if (s.TotalChars||s.MinChars||s.MaxChars) bump("val.Chars", f); if (s.ChoiceTotal || s.EnforceRange) bump("val.Sum/Range", f); }
      if (P.DynamicChoices && Object.keys(P.DynamicChoices).length) { bump("q.DynamicChoices(carry-forward)", f); bump("carry:"+(P.DynamicChoices.Type ?? P.DynamicChoices.Locator?.split("/")[3] ?? "?"), f); }
      if (P.DynamicAnswers && Object.keys(P.DynamicAnswers).length) bump("q.DynamicAnswers", f);
      if (P.ChoiceDataExportTags) bump("q.ChoiceDataExportTags", f);
      if (P.RecodeValues) bump("q.RecodeValues", f);
      if (P.VariableNaming) bump("q.VariableNaming", f);
      if (P.DefaultChoices) bump("q.DefaultChoices", f);
      if (P.GradingData?.length) bump("q.GradingData(scoring)", f);
      if (P.AnalyzeChoices) bump("q.AnalyzeChoices", f);
      if (P.Language && (Array.isArray(P.Language)? P.Language.length : Object.keys(P.Language).length)) bump("q.Language(translations)", f);
      const txt = JSON.stringify(P);
      if (/\$\{q:\/\//.test(txt)) bump("piping:q://", f);
      if (/\$\{e:\/\//.test(txt)) bump("piping:e://", f);
      if (/\$\{lm:\/\//.test(txt)) bump("piping:lm://", f);
      if (/\$\{rand:\/\//.test(txt)) bump("piping:rand://", f);
      if (/\$\{gr:\/\//.test(txt)) bump("piping:gr://(scoring)", f);
      if (/\$\{date:\/\//.test(txt)) bump("piping:date://", f);
      if (/\$\{qo:\/\//.test(txt)) bump("piping:qo://(quota)", f);
      if (/\$\{rm:\/\//.test(txt)) bump("piping:rm://", f);
      if (/<img/i.test(P.QuestionText ?? "")) bump("media:img in question text", f);
      if (/<img/i.test(JSON.stringify(P.Choices ?? {}))) bump("media:img in choices", f);
      if (/<(video|iframe|audio)/i.test(txt)) bump("media:video/iframe/audio", f);
      if (/Graphics\.php|ControlPanel\/Graphic|File\.php/.test(txt)) bump("media:Qualtrics library asset", f);
      if (/<style/i.test(txt)) bump("css:inline <style> in question", f);
      for (const [cid, ch] of Object.entries(P.Choices ?? {})) { if (ch?.TextEntry) bump("choice.TextEntry(other specify)", f); if (ch?.ExclusiveAnswer) bump("choice.Exclusive", f); if (ch?.DisplayLogic) bump("choice.DisplayLogic", f); if (ch?.Image) bump("choice.Image", f); }
      for (const a of Object.values(P.Answers ?? {})) { if (a?.DisplayLogic) bump("answer.DisplayLogic", f); if (a?.ExclusiveAnswer) bump("answer.Exclusive", f); }
      for (const k of Object.keys(P.Configuration ?? {})) bump("config:"+k, f);
      for (const k of Object.keys(P)) bump("SQkey:"+k, f);
      if (P.ChoiceGroups || P.Groups) bump("q.Groups", f);
      if (P.InPageDisplayLogic) bump("q.InPageDisplayLogic", f);
      if (P.Timing || P.QuestionType==="Timing") bump("q.Timing", f);
    }
    if (e.Element === "BL") { const bs = Array.isArray(P) ? P : Object.values(P ?? {}); for (const b of bs) { if (!b) continue; row.blocks++; bump("blockType:"+b.Type, f); const o = b.Options ?? {}; if (o.Looping && o.Looping!=="None") { bump("block.Looping:"+o.Looping, f); row.loops++; const lo=o.LoopingOptions??{}; if (lo.Randomization && lo.Randomization!=="None") bump("loop.Randomization", f); if (lo.Locator) bump("loop.source:"+String(lo.Locator).split("/")[4], f); if (lo.Static) bump("loop.Static", f);} if (o.RandomizeQuestions && o.RandomizeQuestions!=="false") bump("block.RandomizeQuestions:"+o.RandomizeQuestions, f); if (o.BlockVisibility) bump("block.Visibility", f); for (const be of b.BlockElements ?? []) { bump("blockEl:"+be.Type, f); if (be.SkipLogic) bump("blockEl.SkipLogic", f); } if (o.Randomization) bump("block.Randomization(adv)", f); } }
    if (e.Element === "FL") { (function w(n, depth){ if (!n) return; if (n.Type) { bump("flow:"+n.Type, f); if (n.Type==="Branch" && n.BranchLogic) { for (const g of Object.values(n.BranchLogic)) if (g && typeof g==="object") for (const c of Object.values(g)) if (c && typeof c==="object" && c.LogicType) bump("branchLogic:"+c.LogicType, f); } if (n.Type==="EmbeddedData") { row.ed += (n.EmbeddedData??[]).length; for (const d of n.EmbeddedData??[]) { bump("ed.Type:"+d.Type, f); if (/\$\{/.test(String(d.Value??""))) bump("ed.value piped", f); if (/\$e\{/.test(String(d.Value??""))) bump("ed.value math $e{}", f); } } if (n.Type==="EndSurvey") { bump("end:"+(n.EndingType ?? "Default"), f); const o=n.Options??{}; if (o.EOSRedirectURL) bump("end.redirect", f); if (o.SurveyTermination) bump("end.term:"+o.SurveyTermination, f); if (o.ResponseFlag) bump("end.flag:"+o.ResponseFlag, f); } if (n.Type==="BlockRandomizer") { bump("randomizer.Subset:"+(Number(n.SubSet) < (n.Flow??[]).length ? "subset" : "all"), f); if (n.EvenPresentation) bump("randomizer.EvenPresentation", f); } if (n.Type==="WebService") bump("flow.WebService", f); if (n.Type==="Authenticator") bump("flow.Authenticator", f); if (n.Type==="TableOfContents") bump("flow.TOC", f); if (depth>=3 && n.Type==="Branch") bump("flow.Branch depth>=3", f); } for (const c of n.Flow ?? []) w(c, depth+1); })(P, 0); }
    if (e.Element === "QO") { row.quotas++; bump("quota", f); bump("quota.Type:"+(P.QuotaType ?? P.LogicType ?? "Simple"), f); if (P.QuotaAction) bump("quota.Action:"+P.QuotaAction, f); if (P.OverQuotaAction) bump("quota.Over:"+P.OverQuotaAction, f); if (P.Logic) for (const g of Object.values(P.Logic)) if (g && typeof g==="object") for (const c of Object.values(g)) if (c?.LogicType) bump("quotaLogic:"+c.LogicType, f); if (P.CrossLogicDef || P.QuotaRealm) bump("quota.Cross", f); if (P.QuotaSchedule) bump("quota.Schedule", f); if (P.PerformActionOnUpdatedQuota) bump("quota.PerformOnUpdate", f); }
    if (e.Element === "QG") bump("quotaGroup", f);
    if (e.Element === "SO") { const o=P??{}; for (const k of Object.keys(o)) bump("SOkey:"+k, f); if (o.Header && String(o.Header).trim()) { bump("SO.Header set", f); if (/<script/i.test(o.Header)) bump("SO.Header <script>", f); if (/<style/i.test(o.Header)) bump("SO.Header <style>", f); if (/<link|src=/i.test(o.Header)) bump("SO.Header external resource", f);} if (o.Footer && String(o.Footer).trim()) bump("SO.Footer set", f); if (o.CustomStyles) { bump("SO.CustomStyles", f); if (o.CustomStyles.customCSS && String(o.CustomStyles.customCSS).trim()) bump("SO.customCSS", f); } if (o.Skin) bump("SO.Skin:"+(typeof o.Skin==="string"?"legacy":"themeV4+"), f); if (o.BackButton==="true") bump("SO.BackButton", f); if (o.ProgressBarDisplay && o.ProgressBarDisplay!=="None") bump("SO.ProgressBar", f); if (o.BallotBoxStuffingPrevention==="true") bump("SO.BallotBoxStuffing", f); if (o.RecaptchaV3==="true") bump("SO.Recaptcha", f); if (o.RelevantID==="true") bump("SO.RelevantID", f); if (o.SurveyExpiration && o.SurveyExpiration!=="None") bump("SO.Expiration", f); if (o.PartialData) bump("SO.PartialData:"+o.PartialData, f); if (o.SaveAndContinue==="true") bump("SO.SaveAndContinue", f); if (o.EOSRedirectURL) bump("SO.EOSRedirect", f); if (o.SurveyProtection) bump("SO.Protection:"+o.SurveyProtection, f); }
    if (e.Element === "SCO" && P && (Array.isArray(P.ScoringCategories)? P.ScoringCategories.length: 0)) bump("scoring categories", f);
    if (e.Element === "PL") bump("preview link", f);
    if (e.Element === "RS") bump("response sets", f);
    if (e.Element === "STAT") bump("statistics", f);
    if (e.Element === "TR" || e.Element==="SL") bump("translations el", f);
  }
  const langs = j.SurveyEntry?.SurveyLanguage; if (langs) bump("lang:"+langs, f);
  per.push(row);
}
const out = Object.keys(C).sort().map(k => `${k}\t${C[k]}\t${F[k].size}`).join("\n");
writeFileSync(join(OUT, "census.tsv"), "key\tcount\tfiles\n"+out);
writeFileSync(join(OUT, "census-perfile.json"), JSON.stringify(per));
const s = (k) => per.map(r=>r[k]).sort((a,b)=>a-b);
const q = s("q"); console.log("files", files.length, "bad", bad, "questions total", q.reduce((a,b)=>a+b,0), "median", q[q.length>>1], "max", q[q.length-1], "min", q[0]);
console.log("files with JS", per.filter(r=>r.js).length, "JS questions", per.reduce((a,r)=>a+r.js,0), "quotas", per.reduce((a,r)=>a+r.quotas,0), "files w/ quotas", per.filter(r=>r.quotas).length, "loops", per.reduce((a,r)=>a+r.loops,0), "files w/ loops", per.filter(r=>r.loops).length, "embedded fields", per.reduce((a,r)=>a+r.ed,0));

} else {
const { analyzeImport } = await import("../packages/import/dist/index.js");
const only = process.env.ONLY ? files.filter(f => f.includes(process.env.ONLY)) : files;
const norm = (m) => m.replace(/QID\d+(_\d+)?/g,"QID#").replace(/“[^”]*”|"[^"]*"/g,"“…”").replace(/\b\d+(\.\d+)?\b/g,"#").slice(0,170);
const rows = [], pat = {};
for (const [i,f] of only.entries()) {
  const t0 = Date.now(); const row = { i: files.indexOf(f)+1 };
  try {
    const a = await analyzeImport(new Uint8Array(readFileSync(f)), `file${files.indexOf(f)+1}.qsf`, { surveyId: "corpus" });
    row.ms = Date.now()-t0; row.def = !!a.result?.def;
    row.detected = a.report?.detected; row.created = a.report?.created;
    row.validation = a.report?.validation; row.valErrors = (a.result?.quality?.errors ?? []).slice(0,5).map(e => norm(typeof e==="string"?e:(e.message??JSON.stringify(e))));
    row.risks = a.report ? Object.fromEntries(Object.entries(a.report.risks).map(([k,v]) => [k, v.length])) : null;
    row.mapping = a.report?.mapping?.summary; row.fidelity = a.report?.fidelity;
    row.compat = a.report?.compatibility ? Object.fromEntries(Object.entries(a.report.compatibility).filter(([,v]) => Array.isArray(v)).map(([k,v]) => [k, v.length])) : null;
    row.scripts = (a.report?.scripts ?? []).reduce((o,s) => { const k = s.outcome ?? s.status ?? s.kind ?? "?"; o[k]=(o[k]??0)+1; return o; }, {});
    row.requiredFiles = (a.report?.requiredFiles ?? []).length;
    const all = [...(a.result?.issues ?? a.issues ?? [])];
    for (const is of all) { const k = `${is.severity}|${is.type}|${norm(is.message)}`; (pat[k] ??= { n: 0, files: new Set(), ex: is.location }); pat[k].n++; pat[k].files.add(row.i); }
    row.issues = all.length; row.readIssues = a.issues?.length;
    if (!row.def) row.why = (a.issues ?? []).slice(0,3).map(x => norm(x.message));
  } catch (e) { row.ms = Date.now()-t0; row.threw = String(e?.stack ?? e).slice(0,600); }
  rows.push(row);
}
writeFileSync(join(OUT, `run-${TAG}.json`), JSON.stringify(rows, null, 1));
const P = Object.entries(pat).map(([k,v]) => ({ k, n: v.n, files: v.files.size, ex: v.ex })).sort((a,b) => b.files-a.files || b.n-a.n);
writeFileSync(join(OUT, `patterns-${TAG}.tsv`), P.map(p => `${p.files}\t${p.n}\t${p.k}\t${p.ex}`).join("\n"));
const ok = rows.filter(r => r.def), threw = rows.filter(r => r.threw);
console.log("files", rows.length, "imported", ok.length, "threw", threw.length, "no def", rows.length-ok.length-threw.length, "deployable", rows.filter(r => r.validation?.deployable).length, "max ms", Math.max(...rows.map(r=>r.ms)));
const sum = (f) => rows.reduce((a,r) => a + (f(r) ?? 0), 0);
console.log("high", sum(r=>r.risks?.high), "medium", sum(r=>r.risks?.medium), "low", sum(r=>r.risks?.low), "info", sum(r=>r.risks?.info), "valErrors", sum(r=>r.validation?.errors));
for (const t of threw.slice(0,8)) console.log("THREW", t.i, t.threw.split("\n").slice(0,3).join(" | "));
for (const t of rows.filter(r=>!r.def && !r.threw).slice(0,5)) console.log("NODEF", t.i, t.why);

}
