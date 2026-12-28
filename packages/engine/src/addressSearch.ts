/**
 * ADDRESS SEARCH — the provider-independent half of the address question's
 * lookup: what to ask an OpenStreetMap-based service, and how to read what it
 * answers. Pure, so it is tested here; the runtime's `lib/geocode.ts` does the
 * fetching and holds the configuration.
 *
 * TWO REQUEST STYLES, both OpenStreetMap data:
 *
 *   nominatim   `?q=&format=jsonv2&addressdetails=1` — the public instance,
 *               every self-hosted one and the commercial hosts that keep its
 *               shape (including their search-as-you-type endpoints).
 *   photon      `?q=&limit=` answering GeoJSON — built for search-as-you-type.
 *
 * SUGGESTIONS WHILE TYPING are a request per pause in typing. The public
 * `nominatim.openstreetmap.org` forbids that use in its policy, so against
 * that one host suggestions are off and the respondent presses Search; every
 * other host suggests. `GEOCODE_SUGGEST=on|off` overrides either way.
 */

export type AddressStyle = "nominatim" | "photon";

export interface AddressHit {
  formatted: string; lat: number; lng: number;
  line1?: string; city?: string; region?: string; country?: string; postal?: string;
  /** ISO 3166-1 alpha-2, lower case — used to keep suggestions inside the countries a question allows */
  countryCode?: string;
}

export interface AddressQuery {
  q: string;
  /** ISO 3166-1 alpha-2 codes the question restricts suggestions to; empty = anywhere */
  countries?: readonly string[];
  /** the respondent's language, two letters */
  lang?: string;
  limit?: number;
}

export const ADDRESS_MIN_CHARS = 3;
export const ADDRESS_MAX_COUNTRIES = 20;

/** "IN, us ;gb" → ["in", "us", "gb"] — two-letter codes only, no repeats, at most twenty */
export function normaliseCountries(input: unknown): string[] {
  const parts = Array.isArray(input) ? input.map(String) : typeof input === "string" ? input.split(/[\s,;|]+/) : [];
  const out: string[] = [];
  for (const p of parts) {
    const c = p.trim().toLowerCase();
    if (/^[a-z]{2}$/.test(c) && !out.includes(c)) out.push(c);
  }
  return out.slice(0, ADDRESS_MAX_COUNTRIES);
}

/**
 * Is this text a postal code on its own — "110001", "SW1A 2AA", "90210-1234",
 * "K1A 0B1", "1012 AB"? Short, no more than two words, and carrying a digit.
 * A street address also carries digits, so three words or more is not one.
 */
export function looksLikePostcode(text: string): boolean {
  const t = text.trim();
  if (t.length < 3 || t.length > 10) return false;
  if (!/\d/.test(t)) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9 -]*[A-Za-z0-9]$/.test(t)) return false;
  return t.split(/\s+/).length <= 2;
}

export function addressStyleOf(base: string, declared?: string | null): AddressStyle {
  const d = (declared ?? "").trim().toLowerCase();
  if (d === "photon" || d === "nominatim") return d;
  try {
    const u = new URL(base);
    if (/photon/i.test(u.hostname) || /\/api\/?$/.test(u.pathname)) return "photon";
  } catch { /* an unreadable URL is reported by the caller */ }
  return "nominatim";
}

/** may this service be asked on every pause in typing? */
export function suggestAllowed(base: string, declared?: string | null): boolean {
  const d = (declared ?? "").trim().toLowerCase();
  if (d === "on" || d === "1" || d === "true") return true;
  if (d === "off" || d === "0" || d === "false") return false;
  if (base.trim() === "fake:") return true;
  try { return new URL(base).hostname.toLowerCase() !== "nominatim.openstreetmap.org"; } catch { return false; }
}

/** languages the public Photon index carries names in; any other is left out so the request is not refused */
const PHOTON_LANGS = new Set(["en", "de", "fr"]);

/**
 * The request for one lookup. A postal code typed on its own, in a question
 * limited to ONE country, is asked as a postal code in that country
 * (`structured: true`) — "110001" then means the Delhi PIN, not a house number
 * somewhere. The caller falls back to the free-text request when that finds
 * nothing.
 */
export function addressRequestUrl(base: string, style: AddressStyle, query: AddressQuery, opts: { key?: string; email?: string; structured?: boolean } = {}): URL {
  const url = new URL(base);
  const q = query.q.trim().slice(0, 200);
  const countries = normaliseCountries(query.countries ?? []);
  const lang = /^[a-z]{2}$/.test(query.lang ?? "") ? query.lang! : undefined;
  const limit = Math.min(10, Math.max(1, Math.round(query.limit ?? 6)));
  if (style === "photon") {
    url.searchParams.set("q", q);
    /* Photon has no country filter every host honours, so ask for more and keep the allowed ones (`filterHits`) */
    url.searchParams.set("limit", String(countries.length ? Math.min(20, limit * 3) : limit));
    if (lang && PHOTON_LANGS.has(lang)) url.searchParams.set("lang", lang);
  } else {
    if (opts.structured && countries.length === 1 && looksLikePostcode(q)) url.searchParams.set("postalcode", q);
    else url.searchParams.set("q", q);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("limit", String(limit));
    if (countries.length) url.searchParams.set("countrycodes", countries.join(","));
    if (lang) url.searchParams.set("accept-language", lang);
    if (opts.email) url.searchParams.set("email", opts.email);
  }
  if (opts.key) url.searchParams.set("key", opts.key);
  return url;
}

const str = (v: unknown): string | undefined => { const s = typeof v === "string" || typeof v === "number" ? String(v).trim() : ""; return s ? s.slice(0, 200) : undefined; };
const okPoint = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

export function nominatimHit(row: any): AddressHit | null {
  const lat = Number(row?.lat), lng = Number(row?.lon);
  if (row?.lat == null || row?.lon == null || !okPoint(lat, lng)) return null;
  const a = row?.address ?? {};
  const road = str(a.road ?? a.pedestrian ?? a.footway ?? a.residential);
  const house = str(a.house_number);
  return {
    formatted: String(row?.display_name ?? "").slice(0, 300),
    lat, lng,
    line1: road ? (house ? `${house} ${road}` : road) : undefined,
    city: str(a.city ?? a.town ?? a.village ?? a.municipality ?? a.suburb),
    region: str(a.state ?? a.region ?? a.state_district ?? a.county),
    country: str(a.country),
    postal: str(a.postcode),
    countryCode: str(a.country_code)?.toLowerCase(),
  };
}

/** a Photon GeoJSON feature; its one-line address is assembled here, because Photon sends the parts and no line */
export function photonHit(feature: any): AddressHit | null {
  const c = feature?.geometry?.coordinates;
  if (!Array.isArray(c) || c[0] == null || c[1] == null) return null;
  const lng = Number(c[0]), lat = Number(c[1]);
  if (!okPoint(lat, lng)) return null;
  const p = feature?.properties ?? {};
  const street = str(p.street), house = str(p.housenumber), name = str(p.name);
  const line1 = street ? (house ? `${house} ${street}` : street) : undefined;
  const city = str(p.city ?? p.town ?? p.village ?? p.locality ?? p.district);
  const region = str(p.state ?? p.county), country = str(p.country), postal = str(p.postcode);
  const parts: string[] = [];
  for (const part of [name, line1, city && postal ? `${city} ${postal}` : city ?? postal, region, country]) {
    if (part && !parts.some((x) => x.toLowerCase() === part.toLowerCase())) parts.push(part);
  }
  if (!parts.length) return null;
  return { formatted: parts.join(", ").slice(0, 300), lat, lng, line1, city, region, country, postal, countryCode: str(p.countrycode)?.toLowerCase() };
}

/** read a provider's answer in either style; anything unreadable is no hits, never a throw */
export function readAddressHits(style: AddressStyle, body: unknown): AddressHit[] {
  const rows: unknown[] = style === "photon"
    ? (Array.isArray((body as any)?.features) ? (body as any).features : [])
    : (Array.isArray(body) ? body : []);
  return rows.map((r) => (style === "photon" ? photonHit(r) : nominatimHit(r))).filter((h): h is AddressHit => !!h && !!h.formatted);
}

/** keep the allowed countries, drop repeats of the same line, cut to the limit */
export function filterHits(hits: readonly AddressHit[], query: Pick<AddressQuery, "countries" | "limit">): AddressHit[] {
  const countries = normaliseCountries(query.countries ?? []);
  const seen = new Set<string>();
  const out: AddressHit[] = [];
  for (const h of hits) {
    /* a hit that does not say its country cannot be shown to be inside the allowed ones */
    if (countries.length && (!h.countryCode || !countries.includes(h.countryCode))) continue;
    const k = h.formatted.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(h);
  }
  return out.slice(0, Math.min(10, Math.max(1, Math.round(query.limit ?? 6))));
}

/** the second line of a suggestion: "SW1A 2AA · London · England · United Kingdom" — postal code first, because that is what a respondent who typed a code is checking */
export function hitDetail(h: AddressHit): string {
  return [h.postal, h.city, h.region, h.country].filter((x, i, a) => !!x && a.indexOf(x) === i).join(" · ");
}

/** the cache key for one lookup — the same text in another country or language is another answer */
export function addressCacheKey(style: AddressStyle, query: AddressQuery): string {
  return [style, query.q.trim().toLowerCase().replace(/\s+/g, " "), normaliseCountries(query.countries ?? []).join(","), query.lang ?? ""].join("|");
}
