import { assessFile, planPortfolio, type PortfolioEntry, type PortfolioPlan } from "@rescript/import";

/**
 * PORTFOLIO MIGRATION (I8), between the upload and the plan. Files are read a few at a time (the page sends them
 * in batches so one request stays short), then the entries are planned together. Nothing is stored or created
 * here: projects are made afterwards through the ordinary import, one file at a time, so each is charged and
 * recorded exactly as a single import is.
 */
export const PORTFOLIO_LIMITS = { filesPerRequest: 6, bytesPerFile: 25 * 1024 * 1024, bytesPerRequest: 60 * 1024 * 1024, entries: 80 } as const;

export async function assessUploads(files: { name: string; bytes: Uint8Array }[]): Promise<PortfolioEntry[]> {
  const out: PortfolioEntry[] = [];
  for (const f of files) out.push(await assessFile(f.bytes, f.name));
  return out;
}

const TIERS = new Set(["ready", "review", "rebuild", "unreadable"]);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** entries as the plan needs them, rebuilt field by field from what the page sends back (never trusted as given) */
export function readEntries(raw: unknown): PortfolioEntry[] | { error: string } {
  if (!Array.isArray(raw)) return { error: "entries must be a list." };
  if (raw.length > PORTFOLIO_LIMITS.entries) return { error: `At most ${PORTFOLIO_LIMITS.entries} files can be planned together.` };
  const out: PortfolioEntry[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") return { error: "entries holds something that is not an assessed file." };
    const e = r as Record<string, unknown>;
    if (!str(e.fileName, 300) || !str(e.fingerprint, 200) || !TIERS.has(String(e.tier))) return { error: "entries holds something that is not an assessed file." };
    const conf: Record<string, number> = {};
    if (e.confidence && typeof e.confidence === "object") for (const [k, v] of Object.entries(e.confidence as Record<string, unknown>).slice(0, 10)) conf[k.slice(0, 20)] = num(v);
    out.push({
      fileName: str(e.fileName, 300), sizeBytes: num(e.sizeBytes), fingerprint: str(e.fingerprint, 200), label: str(e.label, 120), platform: str(e.platform, 40), format: str(e.format, 40),
      title: str(e.title, 300) || null, tier: e.tier as PortfolioEntry["tier"], why: str(e.why, 600),
      questions: num(e.questions), logicRules: num(e.logicRules), customLogic: num(e.customLogic), quotas: num(e.quotas), loops: num(e.loops), confidence: conf,
      reviewItems: num(e.reviewItems), highRisks: num(e.highRisks), deployable: typeof e.deployable === "boolean" ? e.deployable : null, minutes: Math.min(num(e.minutes), 100_000),
      texts: Array.isArray(e.texts) ? (e.texts as unknown[]).slice(0, 400).filter((t): t is { k: string; t: string } => !!t && typeof (t as { k?: unknown }).k === "string" && typeof (t as { t?: unknown }).t === "string").map((t) => ({ k: t.k.slice(0, 16), t: t.t.slice(0, 90) })) : [],
    });
  }
  return out;
}

export const portfolioPlan = (entries: PortfolioEntry[]): PortfolioPlan => planPortfolio(entries);
