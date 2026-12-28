import "server-only";
import {
  addressStyleOf, suggestAllowed, addressRequestUrl, readAddressHits, filterHits, addressCacheKey,
  type AddressHit, type AddressQuery, type AddressStyle,
} from "@rescript/engine";

/**
 * GEOCODING — address text → candidate places, for the `geo` question's
 * address renderer.
 *
 * ## Configuration (server env, never in the browser)
 *
 *   GEOCODE_API_URL   an OpenStreetMap-based search endpoint — Nominatim
 *                     style (…/search, or a host's search-as-you-type
 *                     endpoint that answers in the same shape) or Photon
 *                     style (…/api) — or the literal `fake:` for the
 *                     deterministic in-process provider
 *   GEOCODE_API_STYLE optional: `nominatim` | `photon`. Unset, it is read
 *                     from the address (a path ending /api, or a host with
 *                     "photon" in it, is Photon)
 *   GEOCODE_SUGGEST   optional: `on` | `off` — suggestions while typing.
 *                     Unset: on, except against nominatim.openstreetmap.org,
 *                     whose usage policy forbids search-as-you-type
 *   GEOCODE_API_KEY   optional; sent as `key=` (commercial Nominatim hosts)
 *   GEOCODE_EMAIL     optional; sent as `email=` — the public OSM Nominatim
 *                     asks for it, and its usage policy (1 request/second,
 *                     attribution, no bulk) means a study fielded at scale
 *                     should point GEOCODE_API_URL at a commercial host
 *
 * Unset means geocoding is OFF: `/api/geocode` answers 501 and the address
 * question keeps the typed text — the survey still asks for an address, the
 * pin is simply not placed.
 *
 * ## Why OpenStreetMap-based and nothing else
 *
 * The public OSM instance, every self-hosted Nominatim, and the commercial
 * hosts (LocationIQ, Geoapify's Nominatim endpoint, OpenCage's compatibility
 * layer) accept the same `?q=&format=jsonv2&addressdetails=1` request and
 * return the same shape; Photon is the OpenStreetMap index built for
 * search-as-you-type. The request and the reading of the answer for both are
 * in `@rescript/engine` (addressSearch.ts), where they are tested. Google was
 * considered for the December 2026 address-suggestions work and declined by
 * the product owner in favour of OpenStreetMap data.
 */

export type GeocodeHit = AddressHit;

const TIMEOUT_MS = 6_000;

export function geocodeConfigured(): boolean { return !!(process.env.GEOCODE_API_URL ?? "").trim(); }
export function geocodeProviderName(): "fake" | AddressStyle | null {
  const u = (process.env.GEOCODE_API_URL ?? "").trim();
  return !u ? null : u === "fake:" ? "fake" : addressStyleOf(u, process.env.GEOCODE_API_STYLE);
}
/** may the respondent's page ask on every pause in typing? (the public OpenStreetMap instance: no) */
export function geocodeSuggests(): boolean {
  return suggestAllowed((process.env.GEOCODE_API_URL ?? "").trim(), process.env.GEOCODE_SUGGEST);
}

/*
 * A SMALL CACHE OF RECENT LOOKUPS, per server instance. Two respondents typing
 * the same postal code, or one respondent deleting a letter and typing it
 * again, should not be two requests to the provider — nor two metered
 * lookups. Ten minutes, five hundred entries; an address does not move.
 */
const CACHE_MS = 10 * 60_000, CACHE_MAX = 500;
const cache = new Map<string, { at: number; hits: GeocodeHit[] }>();
const cacheKeyOf = (query: AddressQuery) => `${geocodeProviderName()}|${(process.env.GEOCODE_API_URL ?? "").trim()}|${addressCacheKey("nominatim", query)}`;

/** a recent answer for this lookup, or null — asked BEFORE metering, so a repeat costs nobody anything */
export function cachedGeocode(query: AddressQuery): GeocodeHit[] | null {
  const e = cache.get(cacheKeyOf(query));
  if (!e) return null;
  if (Date.now() - e.at > CACHE_MS) { cache.delete(cacheKeyOf(query)); return null; }
  return e.hits;
}
function remember(query: AddressQuery, hits: GeocodeHit[]) {
  if (cache.size >= CACHE_MAX) { const first = cache.keys().next().value; if (first !== undefined) cache.delete(first); }
  cache.set(cacheKeyOf(query), { at: Date.now(), hits });
}

async function ask(url: URL, style: AddressStyle): Promise<GeocodeHit[] | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: "no-store", headers: { "user-agent": "Rescript-Survey/1.0 (geocoding for a respondent's address question)", accept: "application/json" } });
    if (!r.ok) { console.warn("[rescript:geocode] provider error", JSON.stringify({ status: r.status })); return null; }
    return readAddressHits(style, await r.json().catch(() => null));
  } catch (e) {
    console.warn("[rescript:geocode] provider unreachable", JSON.stringify({ error: (e as Error).name }));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One lookup. `null` means the provider failed (nothing is cached, and the
 * caller says the lookup failed); `[]` means it answered and found nothing.
 */
export async function geocodeLookup(query: AddressQuery): Promise<GeocodeHit[] | null> {
  const q = query.q.trim().slice(0, 200);
  if (!q) return [];
  const provider = geocodeProviderName();
  if (!provider) return null;
  if (provider === "fake") return filterHits(fakeGeocode(q), query);
  const base = (process.env.GEOCODE_API_URL ?? "").trim();
  const opts = { key: (process.env.GEOCODE_API_KEY ?? "").trim() || undefined, email: (process.env.GEOCODE_EMAIL ?? "").trim() || undefined };
  let hits: GeocodeHit[] | null = null;
  /* a postal code in a one-country question is asked as a postal code first; free text is the fallback */
  const structured = addressRequestUrl(base, provider, query, { ...opts, structured: true });
  const free = addressRequestUrl(base, provider, query, opts);
  if (structured.toString() !== free.toString()) {
    hits = await ask(structured, provider);
    if (hits && filterHits(hits, query).length === 0) hits = null;
  }
  if (!hits) hits = await ask(free, provider);
  if (!hits) return null;
  const out = filterHits(hits, query);
  remember(query, out);
  return out;
}

/**
 * THE FAKE GEOCODER — a handful of well-known places matched by substring,
 * so the browser suite can prove search → choose → pin → export without a
 * network, and a developer can see the address question work locally.
 * Selected only by GEOCODE_API_URL=fake:, never a silent fallback.
 */
const FAKE_PLACES: GeocodeHit[] = [
  { formatted: "10 Downing Street, Westminster, London SW1A 2AA, United Kingdom", lat: 51.503396, lng: -0.127640, line1: "10 Downing Street", city: "London", region: "England", country: "United Kingdom", postal: "SW1A 2AA", countryCode: "gb" },
  { formatted: "Downing Street, Cambridge CB2 3EN, United Kingdom", lat: 52.203054, lng: 0.121394, line1: "Downing Street", city: "Cambridge", region: "England", country: "United Kingdom", postal: "CB2 3EN", countryCode: "gb" },
  { formatted: "Times Square, Manhattan, New York, NY 10036, United States", lat: 40.758, lng: -73.9855, city: "New York", region: "New York", country: "United States", postal: "10036", countryCode: "us" },
  { formatted: "Connaught Place, New Delhi, Delhi 110001, India", lat: 28.6315, lng: 77.2167, city: "New Delhi", region: "Delhi", country: "India", postal: "110001", countryCode: "in" },
  { formatted: "Marine Drive, Mumbai, Maharashtra 400020, India", lat: 18.9432, lng: 72.8236, line1: "Marine Drive", city: "Mumbai", region: "Maharashtra", country: "India", postal: "400020", countryCode: "in" },
  { formatted: "Champs-Élysées, 75008 Paris, France", lat: 48.8698, lng: 2.3078, line1: "Champs-Élysées", city: "Paris", region: "Île-de-France", country: "France", postal: "75008", countryCode: "fr" },
];
export function fakeGeocode(q: string): GeocodeHit[] {
  const t = q.toLowerCase();
  return FAKE_PLACES.filter((p) => p.formatted.toLowerCase().includes(t) || t.split(/\s+/).every((w) => w.length > 2 && p.formatted.toLowerCase().includes(w)));
}
