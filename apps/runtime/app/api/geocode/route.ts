import { NextRequest, NextResponse } from "next/server";
import { cachedGeocode, geocodeConfigured, geocodeLookup, geocodeProviderName, geocodeSuggests } from "@/lib/geocode";
import { ADDRESS_MIN_CHARS, normaliseCountries } from "@rescript/engine";
import { definitionForProviderCall } from "@/lib/aiSession";
import { getMeter, contextOf } from "@/lib/metering";

export const dynamic = "force-dynamic";

/**
 * GEOCODE AN ADDRESS for a `geo` question in address mode.
 *
 * Body: `{ sessionId, questionId, q, mode?, lang? }` (+ `definition` for a
 * preview). `mode: "suggest"` is a lookup made while the respondent types;
 * anything else is one they asked for. Reply:
 * `{ hits: [{ formatted, lat, lng, line1?, city?, region?, country?, postal? }], suggest }`
 * — `suggest: false` tells the page not to ask while typing (the provider's
 * policy forbids it, or the setting turned it off). Which countries the
 * suggestions stay inside is read from the QUESTION, here, never from the page.
 * The provider and its key live here (lib/geocode.ts); the browser never
 * holds them. Who may call it — a live session, or a preview against the fake
 * provider only — is the same gate the AI routes use, because this too spends
 * a paid provider's calls. Unconfigured → 501 and the renderer keeps the
 * typed address.
 */
export async function POST(req: NextRequest) {
  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "bad json" }, { status: 400 }); }
  const gate = await definitionForProviderCall(body, {
    configured: geocodeConfigured(), fake: geocodeProviderName() === "fake",
    what: "the geocoding provider", unconfigured: "geocoding is not configured on this runtime",
  });
  if ("response" in gate) return gate.response;
  const { def } = gate;
  const q = def.questions.find((x) => x.id === body?.questionId);
  if (!q || q.type !== "geo") return NextResponse.json({ error: "that question is not a location question" }, { status: 400 });
  const text = typeof body?.q === "string" ? body.q.trim().slice(0, 200) : "";
  const suggest = geocodeSuggests();
  if (!text) return NextResponse.json({ ok: true, hits: [], suggest });
  const typing = body?.mode === "suggest";
  /* a lookup made while typing is refused where typing-lookups are off, and below three characters — neither reaches the provider or the meter */
  if (typing && (!suggest || text.length < ADDRESS_MIN_CHARS)) return NextResponse.json({ ok: true, hits: [], suggest });
  const query = {
    q: text, limit: 6,
    countries: normaliseCountries(q.settings.addressCountries),
    lang: typeof body?.lang === "string" && /^[a-z]{2}$/.test(body.lang.slice(0, 2).toLowerCase()) ? body.lang.slice(0, 2).toLowerCase() : undefined,
  };
  /* a lookup answered a moment ago is answered again from memory: no provider call, nothing metered */
  const recent = cachedGeocode(query);
  if (recent) return NextResponse.json({ ok: true, hits: recent, suggest });
  /*
   * A CEILING PER SESSION, on this server instance: suggestions make a lookup
   * per pause in typing, and each one is a provider call somebody pays for.
   * 120 in ten minutes is far above an address or two typed slowly and far
   * below a script. Over it, the page keeps the typed address.
   */
  if (gate.row && overCeiling(gate.row.sessionId)) return NextResponse.json({ ok: true, hits: [], suggest, refused: "too many address lookups in this session" });
  /*
   * METERED: one GEOCODE_REQUEST per lookup that reaches the provider, on the
   * session's project — a suggestion made while typing is one, exactly as a
   * pressed Search is. A refused wallet returns no hits and the respondent
   * keeps the typed address — the same fallback as an unconfigured provider.
   */
  if (gate.billing) {
    const fake = geocodeProviderName() === "fake" && process.env.BILLING_SIMULATE_FAKE_COSTS !== "1";
    const r = await getMeter().record(contextOf(gate.billing), { eventType: "GEOCODE_REQUEST", provider: fake ? "fake" : "geocode", service: "lookup", model: null, quantity: 1, metadata: { operation: "geocode", mode: typing ? "suggest" : "search", sessionId: gate.billing.sessionId.slice(0, 8) } }).catch((e) => { console.warn("[rescript:billing] geocode not metered", (e as Error).message); return { ok: true as const, event: null }; });
    if (!r.ok) return NextResponse.json({ ok: true, hits: [], suggest, refused: r.message });
  }
  const hits = await geocodeLookup(query);
  if (!hits) return NextResponse.json({ error: "the address lookup did not answer" }, { status: 502 });
  return NextResponse.json({ ok: true, hits, suggest });
}

const CEILING = 120, WINDOW_MS = 10 * 60_000;
const counts = new Map<string, { from: number; n: number }>();
function overCeiling(sessionId: string): boolean {
  const now = Date.now();
  const e = counts.get(sessionId);
  if (!e || now - e.from > WINDOW_MS) {
    if (counts.size > 5000) counts.clear();
    counts.set(sessionId, { from: now, n: 1 });
    return false;
  }
  e.n++;
  return e.n > CEILING;
}
