import { PanelConfig as PanelConfigSchema, type Condition, type FlowNode, type PanelConfig, type SurveyDefinition } from "@rescript/schema";
import { panelRedirect, panelTemplateProblems } from "./panels.js";
import { declareVendorFields, readVendorUrls, vendorFields, vendorKey, vendorUrlsIn, VENDOR_OUTCOMES, VENDOR_SOURCE_PARAM, type VendorOutcome } from "./vendorSetup.js";
import { resolveExit, type ExitDecision, type ExitStatus } from "./exitRules.js";

/**
 * VENDORS, EDITED BY HAND (2026-12-27).
 *
 * A vendor is a record on `def.panels` (vendorSetup.ts): a name, an identifier that travels on the survey link as
 * `rp=<identifier>`, the parameter the respondent's id arrives in, and one end link per way of leaving. Until now a
 * vendor could be added only by pasting its four links into Intelligent mode. These are the same operations for a
 * form: add, rename, change the identifier, change the id parameter, map extra values, set or paste the links,
 * remove. Every one MUTATES `def` (it is called on the editor's draft) and touches nothing but that vendor and the
 * hidden values it captures, which is the rule the existing vendor code keeps.
 *
 * `vendorTestTable` is the test: every vendor, and "no vendor" and "an identifier nobody has", by every way of
 * leaving, resolved by `resolveExit`, the function the respondent app calls. Nothing is sent anywhere.
 */

type Def = SurveyDefinition;
export type VendorEdit = { ok: true; key: string } | { ok: false; error: string };
const KEY = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const PARAM = /^[A-Za-z_][A-Za-z0-9_]{0,59}$/;
const find = (def: Def, key: string) => (def.panels ?? []).find((p) => p.key === key);

/** Add a vendor with nothing configured yet. Its identifier is made from the name and is unique on the study. */
export function addVendor(def: Def, name: string): VendorEdit {
  const label = name.trim().slice(0, 80) || `Vendor ${(def.panels?.length ?? 0) + 1}`;
  const key = vendorKey(def, label);
  const parsed = PanelConfigSchema.safeParse({ key, preset: "custom", label, enabled: true, idParam: "pid", params: [], requireId: false, dedupe: true, redirects: {}, codes: {}, showCode: false, signing: { algorithm: "none" }, targets: ["survey"] });
  if (!parsed.success) return { ok: false, error: "That name cannot be made into a vendor identifier. Use letters or digits." };
  def.panels = [...(def.panels ?? []), parsed.data];
  declareVendorFields(def, parsed.data);
  /* the source and respondent parameters a response records: set only when the study has none of its own (as adding a vendor has always done) */
  const sample = def.deployment?.sample ?? {};
  if (!sample.sourceParam || !sample.respondentParam) def.deployment = { ...def.deployment, sample: { ...sample, sourceParam: sample.sourceParam ?? VENDOR_SOURCE_PARAM, respondentParam: sample.respondentParam ?? parsed.data.idParam } } as Def["deployment"];
  return { ok: true, key };
}

export interface VendorPatch {
  label?: string;
  /** the parameter the respondent's id arrives in on the survey link, and is sent back as {{pid}} */
  idParam?: string;
  /** other values to keep from the survey link and send back by name ({{name}}) */
  params?: string[];
  redirects?: Partial<Record<VendorOutcome, string>>;
  enabled?: boolean;
}

/** Change a vendor. A value that is not usable is refused in words and nothing is changed. */
export function updateVendor(def: Def, key: string, patch: VendorPatch): VendorEdit {
  const p = find(def, key);
  if (!p) return { ok: false, error: "That vendor is no longer on this study." };
  const next: PanelConfig = JSON.parse(JSON.stringify(p));
  if (patch.label !== undefined) { if (!patch.label.trim()) return { ok: false, error: "A vendor needs a name." }; next.label = patch.label.trim().slice(0, 80); }
  if (patch.idParam !== undefined) {
    const v = patch.idParam.trim();
    if (!PARAM.test(v)) return { ok: false, error: "The id parameter is a name as it appears on the link: letters, digits and _, starting with a letter (for example pid, rid or uid)." };
    if (v === VENDOR_SOURCE_PARAM) return { ok: false, error: `“${VENDOR_SOURCE_PARAM}” carries the vendor's identifier, so it cannot also carry the respondent's id.` };
    next.idParam = v; next.requireId = next.requireId && true;
  }
  if (patch.params !== undefined) {
    const names = [...new Set(patch.params.map((x) => x.trim()).filter(Boolean))];
    const bad = names.find((n) => !PARAM.test(n) || n === VENDOR_SOURCE_PARAM || n === next.idParam || ["pid", "code", "outcome", "vendor"].includes(n));
    if (bad) return { ok: false, error: `“${bad}” cannot be used as a value to carry: it must be a plain parameter name, and not one of rp, pid, code, outcome, vendor or the id parameter.` };
    next.params = names.map((param) => ({ param }));
  }
  if (patch.redirects) for (const o of VENDOR_OUTCOMES) if (o in patch.redirects) { const v = (patch.redirects[o] ?? "").trim(); if (v) next.redirects[o] = v; else delete next.redirects[o]; }
  if (patch.enabled !== undefined) next.enabled = patch.enabled;
  const parsed = PanelConfigSchema.safeParse(next);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "That value cannot be saved." };
  def.panels = (def.panels ?? []).map((x) => (x.key === key ? parsed.data : x));
  declareVendorFields(def, parsed.data);
  return { ok: true, key };
}

/**
 * Change a vendor's identifier (what its survey link carries as `rp=`). Redirect rules written for the old
 * identifier follow it, and so does the vendor's own capture element, so nothing that pointed at this vendor is
 * left pointing at nobody. A link already handed to the vendor carries the OLD identifier: the caller says so.
 */
export function renameVendorKey(def: Def, key: string, nextKey: string): VendorEdit {
  const p = find(def, key);
  if (!p) return { ok: false, error: "That vendor is no longer on this study." };
  const k = nextKey.trim().toLowerCase();
  if (k === key) return { ok: true, key };
  if (!KEY.test(k)) return { ok: false, error: "An identifier is up to 32 lowercase letters, digits, - or _, starting with a letter or digit (for example acme or vendor_2)." };
  if (find(def, k)) return { ok: false, error: `Another vendor on this study already has the identifier “${k}”. Each vendor needs its own.` };
  p.key = k;
  const swap = (v: unknown) => (String(v) === key ? k : v);
  const walk = (c: Condition | undefined) => {
    if (!c) return;
    if (c.type === "group") { c.children.forEach(walk); return; }
    const src = c.source as { kind?: string; ref?: string };
    if (src.kind === "embedded" && src.ref === VENDOR_SOURCE_PARAM) c.value = (Array.isArray(c.value) ? c.value.map(swap) : swap(c.value)) as never;
  };
  for (const r of def.exitRules ?? []) walk(r.when as Condition | undefined);
  const old = `ed_vendor_${key.replace(/[^a-z0-9]/g, "_")}`, fresh = `ed_vendor_${k.replace(/[^a-z0-9]/g, "_")}`;
  for (const n of def.flow as FlowNode[]) if (n.id === old && n.type === "embedded_data" && !(def.flow as FlowNode[]).some((x) => x.id === fresh)) { n.id = fresh; (n as { title?: string }).title = `Vendor ${p.label} (${k})`; }
  return { ok: true, key: k };
}

/** Take a vendor off the study. Its own capture element goes with it unless another vendor still needs one of its values; redirect rules that named it are left for the checks to point out. */
export function removeVendor(def: Def, key: string): VendorEdit {
  const p = find(def, key);
  if (!p) return { ok: false, error: "That vendor is no longer on this study." };
  def.panels = (def.panels ?? []).filter((x) => x.key !== key);
  /* capture elements of vendors that are gone keep only the values a remaining vendor still reads (the identifier
     is often declared in the first vendor's element and read by all), and go when nothing is left in them */
  const needed = new Set((def.panels ?? []).flatMap((x) => vendorFields(x)));
  const live = new Set((def.panels ?? []).map((x) => `ed_vendor_${x.key.replace(/[^a-z0-9]/g, "_")}`));
  const flow = def.flow as FlowNode[];
  for (let at = flow.length - 1; at >= 0; at--) {
    const n = flow[at];
    if (n.type !== "embedded_data" || !n.id.startsWith("ed_vendor_") || live.has(n.id)) continue;
    const node = n as { fields: { name: string }[] };
    node.fields = node.fields.filter((f) => needed.has(f.name));
    if (!node.fields.length) flow.splice(at, 1);
  }
  if (!def.panels.length) delete def.panels;
  return { ok: true, key };
}

/** The vendor's links pasted in one go (any order, with or without labels): read by the existing reader, and applied only if it could tell every one apart. */
export function pasteVendorLinks(def: Def, key: string, text: string): VendorEdit & { filled?: VendorOutcome[]; notes?: string[] } {
  const p = find(def, key);
  if (!p) return { ok: false, error: "That vendor is no longer on this study." };
  const urls = vendorUrlsIn(text);
  if (!urls.length) return { ok: false, error: "No web address was found in what was pasted." };
  const reading = readVendorUrls(urls);
  const filled = VENDOR_OUTCOMES.filter((o) => reading.redirects[o]);
  if (!filled.length) return { ok: false, error: reading.questions[0] ?? "The links could not be told apart (which is the complete link, which the screen-out…). Paste each into its own box below." };
  const r = updateVendor(def, key, { redirects: reading.redirects, ...(reading.idParam ? { idParam: reading.idParam } : {}), ...(reading.kept.length ? { params: [...new Set([...p.params.map((x) => x.param), ...reading.kept])] } : {}) });
  if (!r.ok) return r;
  return { ok: true, key, filled, notes: [...reading.questions, ...reading.notes] };
}

/* ------------------------------------------------------------ what a link becomes, and the test */

export interface VendorLinkPreview { url: string | null; problems: string[] }
/** One of a vendor's links with sample values filled in, exactly as it is filled in for a respondent (values URL-encoded). */
export function previewVendorLink(p: PanelConfig, outcome: VendorOutcome, sample: { pid?: string; captured?: Record<string, string> } = {}): VendorLinkPreview {
  const template = p.redirects[outcome]?.trim();
  if (!template) return { url: null, problems: [] };
  const problems = panelTemplateProblems(template, p);
  if (problems.length) return { url: null, problems };
  const captured = { ...Object.fromEntries(p.params.map((x) => [x.param, `${x.param.toUpperCase()}1`])), ...(sample.captured ?? {}) };
  const r = panelRedirect(p, outcome, { pid: sample.pid ?? "TEST12345", captured });
  return { url: r.url, problems: r.problems };
}

const STATUS: Record<VendorOutcome, ExitStatus> = { complete: "complete", screenout: "screened", quota_full: "quota_full", terminate: "terminated" };
export interface VendorTestRow { who: string; kind: "vendor" | "none" | "unknown"; vendor: string | null; outcome: VendorOutcome; decision: ExitDecision; ok: boolean; note: string }

/**
 * The test before fieldwork: for every vendor, for a respondent from no vendor, and for a link carrying an
 * identifier no vendor has, where each way of leaving sends them. A vendor row is "ok" when the respondent is sent
 * somewhere by that vendor's own link or by a redirect rule; anything else is said in `note`. The other two rows
 * are never an error: they show the fallback.
 */
export function vendorTestTable(def: Def, opts: { pid?: string } = {}): VendorTestRow[] {
  const pid = opts.pid ?? "TEST12345";
  const ends: Record<string, string | undefined> = {};
  const visit = (nodes: FlowNode[]) => { for (const n of nodes) { if (n.type === "end" && ends[n.status] === undefined) ends[n.status] = n.redirectUrl; const k = n as { children?: FlowNode[] }; if (k.children) visit(k.children); } };
  visit(def.flow as FlowNode[]);
  const quotaLink = (def.quotas ?? []).find((q) => q.onFull?.kind === "redirect" && q.onFull.url)?.onFull.url;
  const out: VendorTestRow[] = [];
  const run = (who: string, kind: VendorTestRow["kind"], vendor: string | null, embedded: Record<string, string>) => {
    for (const o of VENDOR_OUTCOMES) {
      const status = STATUS[o];
      const decision = resolveExit(def, { embedded, sessionId: "test", answers: {}, calculated: {}, flags: [] } as never, { status, current: status === "quota_full" ? quotaLink ?? ends[status] : ends[status], quotaFull: status === "quota_full" ? (def.quotas ?? []).slice(0, 1).map((q) => q.id) : [] });
      const ok = kind !== "vendor" || (!!decision.url && (decision.by === "vendor" || decision.by === "rule"));
      const note = decision.skipped[0]?.why ?? (kind !== "vendor" ? (decision.url ? decision.why : "no redirect: the end message is shown") : !decision.url ? `no link for this: ${decision.why}` : decision.by === "survey" ? `this vendor has no link of its own here, so ${decision.why} is used` : decision.why);
      out.push({ who, kind, vendor, outcome: o, decision, ok, note });
    }
  };
  for (const p of (def.panels ?? []).filter((x) => x.enabled !== false && x.targets.includes("survey"))) {
    run(p.label, "vendor", p.key, { [VENDOR_SOURCE_PARAM]: p.key, [p.idParam]: pid, ...Object.fromEntries(p.params.map((x) => [x.param, `${x.param.toUpperCase()}1`])) });
  }
  run("No vendor", "none", null, {});
  run("An identifier no vendor has", "unknown", null, { [VENDOR_SOURCE_PARAM]: "not-a-vendor" });
  return out;
}
