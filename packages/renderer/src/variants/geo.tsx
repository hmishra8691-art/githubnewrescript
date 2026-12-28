"use client";
import React from "react";
import type { GeoAnswer } from "@rescript/schema";
import {
  geoModeOf, hasCoordinates, isGeoAnswer, formatMetres, round6,
  lngToTileX, latToTileY, tileXToLng, tileYToLat,
  ADDRESS_MIN_CHARS, hitDetail, type AddressHit,
} from "@rescript/engine";
import type { QRProps } from "../QuestionRenderer";
import { registerVariantRenderer } from "./registry";

/**
 * LOCATION FAMILY — three renderers over the ONE `geo` response model.
 *
 *   geopin      click / drag a pin; optional "use my location"
 *   georadius   the pin plus a distance control, drawn as a circle
 *   geoaddress  type an address → geocoded matches → pin; or keep the text
 *
 * All three store a GeoAnswer (`{ lat, lng, accuracy?, radiusM?, address?,
 * source? }`), so validation, export, piping, quality and `distance_km()`
 * see one shape and never ask which renderer produced it.
 *
 * ## The map has no dependency
 *
 * It is a slippy map drawn from raster tiles: a grid of 256-px `<img>`
 * tiles positioned by Web Mercator arithmetic (engine geo.ts), panned by
 * pointer drag, zoomed by buttons or wheel. Roughly a hundred lines, no
 * Leaflet, no CSS import, no marker-icon path problems, and it renders in
 * headless Chromium without a network (the tiles simply do not load; the
 * arithmetic still does). The tile URL is `settings.mapTiles` or the
 * OpenStreetMap default — whose usage policy asks for a real User-Agent and
 * modest volumes: a study fielded at scale should point `mapTiles` at a
 * commercial tile provider. That is a configuration, not a code change.
 *
 * ## Geocoding goes through the runtime
 *
 * The address renderer calls `/api/geocode`, which holds the provider and
 * any key. In preview it works only against the fake provider (same gate as
 * the AI routes); a live interview authenticates by session. When no
 * provider is configured the field still stores the typed address — a survey
 * must be able to ask for an address without a geocoder.
 */

const TILE = 256;
const OSM = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

type Center = { lat: number; lng: number };

function tileUrl(tpl: string, z: number, x: number, y: number): string {
  const n = 2 ** z;
  const wx = ((x % n) + n) % n; // wrap longitude
  return tpl.replace("{z}", String(z)).replace("{x}", String(wx)).replace("{y}", String(y));
}

/* ------------------------------------------------------------- the map */

interface MapProps {
  center: Center;
  zoom: number;
  onView(center: Center, zoom: number): void;
  onClick?(pt: Center): void;
  pin?: Center | null;
  onPinDrag?(pt: Center): void;
  radiusM?: number | null;
  tiles?: string;
  height?: number;
  readOnly?: boolean;
  qid: string;
}

/** Pixel offset of a point from the map centre at this zoom. */
function project(pt: Center, center: Center, zoom: number): { dx: number; dy: number } {
  return {
    dx: (lngToTileX(pt.lng, zoom) - lngToTileX(center.lng, zoom)) * TILE,
    dy: (latToTileY(pt.lat, zoom) - latToTileY(center.lat, zoom)) * TILE,
  };
}
function unproject(dx: number, dy: number, center: Center, zoom: number): Center {
  return {
    lat: tileYToLat(latToTileY(center.lat, zoom) + dy / TILE, zoom),
    lng: tileXToLng(lngToTileX(center.lng, zoom) + dx / TILE, zoom),
  };
}
/** metres per pixel at this latitude and zoom (Web Mercator) */
function metresPerPixel(lat: number, zoom: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
}

function SlippyMap(m: MapProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ w: 600, h: m.height ?? 320 });
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth || 600, h: m.height ?? 320 });
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [m.height]);

  const drag = React.useRef<{ x: number; y: number; moved: boolean; pin: boolean } | null>(null);
  /**
   * ONE WORLD, NOT THREE.
   *
   * "The preview currently displays the world map three times. The map should
   * be displayed only once."
   *
   * It was one map drawing a repeated world. The whole globe is `256 · 2^zoom`
   * pixels wide, so at zoom 1 it is 512px — and the tile loop below ran from
   * the left edge of the viewport to the right edge with no bound on x, so a
   * 1500px-wide panel asked for six columns of a two-column world and got the
   * continents over and over. (The y loop was already clamped to `[0, n-1]`,
   * which is why it never repeated vertically.)
   *
   * Two things stop it, and both are what a map library does. The zoom can
   * never go below the point where one world fills the container, and the
   * tile range is clamped to the world that exists. Either alone would leave
   * a seam — the floor without the clamp still repeats while the container is
   * mid-resize, the clamp without the floor leaves blank gutters — so both.
   */
  const minZoom = Math.max(1, Math.ceil(Math.log2(Math.max(size.w, 1) / TILE)));
  const zoom = Math.max(minZoom, Math.min(19, Math.round(m.zoom)));

  // the tiles covering the viewport
  const cx = lngToTileX(m.center.lng, zoom), cy = latToTileY(m.center.lat, zoom);
  const tiles: { x: number; y: number; left: number; top: number }[] = [];
  const n = 2 ** zoom;
  const x0 = Math.max(0, Math.floor(cx - size.w / 2 / TILE));
  const x1 = Math.min(n - 1, Math.floor(cx + size.w / 2 / TILE));
  const y0 = Math.floor(cy - size.h / 2 / TILE), y1 = Math.floor(cy + size.h / 2 / TILE);
  for (let x = x0; x <= x1; x++) for (let y = Math.max(0, y0); y <= Math.min(n - 1, y1); y++) {
    tiles.push({ x, y, left: size.w / 2 + (x - cx) * TILE, top: size.h / 2 + (y - cy) * TILE });
  }

  const toPoint = (e: React.PointerEvent | React.MouseEvent | React.WheelEvent): Center => {
    const rect = (ref.current as HTMLDivElement).getBoundingClientRect();
    return unproject(e.clientX - rect.left - size.w / 2, e.clientY - rect.top - size.h / 2, m.center, zoom);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // the zoom buttons are controls, not map: capturing the pointer here would swallow their click
    if ((e.target as HTMLElement).closest(".rs-map-zoom")) return;
    const onPin = (e.target as HTMLElement).closest("[data-map-pin]") != null;
    drag.current = { x: e.clientX, y: e.clientY, moved: false, pin: onPin && !m.readOnly };
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    if (d.pin) {
      m.onPinDrag?.(toPoint(e));
    } else {
      d.x = e.clientX; d.y = e.clientY;
      m.onView(unproject(-dx, -dy, m.center, zoom), zoom);
    }
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved && !d.pin && !m.readOnly) m.onClick?.(toPoint(e));
  };
  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.deltaY) return;
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    // the same floor the tile loop uses: zooming out past one world would repeat it
    const nz = Math.max(minZoom, Math.min(19, zoom + dir));
    if (nz === zoom) return;
    // zoom about the cursor: keep the point under the cursor fixed
    const at = toPoint(e);
    const rect = (ref.current as HTMLDivElement).getBoundingClientRect();
    const px = e.clientX - rect.left - size.w / 2, py = e.clientY - rect.top - size.h / 2;
    const newCenter = unproject(-px, -py, at, nz);
    m.onView(newCenter, nz);
  };
  const zoomBy = (d: number) => m.onView(m.center, Math.max(minZoom, Math.min(19, zoom + d)));

  const pinPx = m.pin ? project(m.pin, m.center, zoom) : null;
  const radiusPx = m.pin && m.radiusM ? m.radiusM / metresPerPixel(m.pin.lat, zoom) : 0;

  return (
    <div className={`rs-map${m.readOnly ? " readonly" : ""}`} ref={ref} style={{ height: size.h }}
      data-testid="rs-map" data-qid-map={m.qid} data-zoom={zoom} data-center={`${round6(m.center.lat)},${round6(m.center.lng)}`}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => { drag.current = null; }}
      onWheel={onWheel} role="application" aria-label="Map">
      <div className="rs-map-tiles" aria-hidden="true">
        {tiles.map((t) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={`${zoom}/${t.x}/${t.y}`} className="rs-map-tile" alt="" draggable={false}
            src={tileUrl(m.tiles || OSM, zoom, t.x, t.y)} style={{ left: t.left, top: t.top }} loading="lazy" />
        ))}
      </div>
      {pinPx && radiusPx > 0 && (
        <div className="rs-map-radius" aria-hidden="true"
          style={{ left: size.w / 2 + pinPx.dx - radiusPx, top: size.h / 2 + pinPx.dy - radiusPx, width: radiusPx * 2, height: radiusPx * 2 }} />
      )}
      {pinPx && (
        <div className="rs-map-pin" data-map-pin data-testid="rs-map-pin" title={m.readOnly ? "" : "Drag to move"}
          style={{ left: size.w / 2 + pinPx.dx, top: size.h / 2 + pinPx.dy }} />
      )}
      <div className="rs-map-zoom">
        <button type="button" aria-label="Zoom in" data-testid="rs-map-zoom-in" onClick={() => zoomBy(1)}>+</button>
        <button type="button" aria-label="Zoom out" data-testid="rs-map-zoom-out" onClick={() => zoomBy(-1)}>−</button>
      </div>
      <div className="rs-map-attrib">{m.tiles ? "" : "© OpenStreetMap contributors"}</div>
    </div>
  );
}

/* ----------------------------------------------------------- the answer */

function useGeo(p: QRProps) {
  const value: GeoAnswer = isGeoAnswer(p.value) ? p.value : {};
  const mode = geoModeOf(p.q);
  const s = p.q.settings;
  const initial: Center = hasCoordinates(value) ? { lat: value.lat, lng: value.lng } : s.mapCenter ?? { lat: 20, lng: 0 };
  const [center, setCenter] = React.useState<Center>(initial);
  const [zoom, setZoom] = React.useState<number>(s.mapZoom ?? (hasCoordinates(value) ? 12 : 2));
  const [locating, setLocating] = React.useState<null | "busy" | "denied" | "unavailable">(null);
  const set = (patch: Partial<GeoAnswer>) => p.onChange({ ...value, ...patch });
  const place = (pt: Center, source: GeoAnswer["source"], extra: Partial<GeoAnswer> = {}) => {
    const next: GeoAnswer = { ...value, lat: round6(pt.lat), lng: round6(pt.lng), source, ...extra };
    if (source !== "device") delete next.accuracy;
    if (mode === "radius" && next.radiusM == null) next.radiusM = s.radiusDefaultM ?? s.radiusMinM ?? 1000;
    p.onChange(next);
  };
  const locate = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) { setLocating("unavailable"); return; }
    setLocating("busy");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const pt = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        place(pt, "device", { accuracy: Math.round(pos.coords.accuracy) });
        setCenter(pt); setZoom((z) => Math.max(z, 14));
        setLocating(null);
      },
      (err) => setLocating(err.code === 1 ? "denied" : "unavailable"),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    );
  };
  return { value, mode, s, center, setCenter, zoom, setZoom, set, place, locate, locating };
}

function LocateButton({ g }: { g: ReturnType<typeof useGeo> }) {
  if (!g.s.allowGeolocation) return null;
  return (
    <span className="rs-geo-locate">
      <button type="button" className="rs-btn-mini" data-testid="rs-geo-locate" onClick={g.locate} disabled={g.locating === "busy"}>
        {g.locating === "busy" ? "Locating…" : "📍 Use my location"}
      </button>
      {g.locating === "denied" && <span className="rs-geo-note" data-testid="rs-geo-locate-note">Location access was declined — place the pin by hand.</span>}
      {g.locating === "unavailable" && <span className="rs-geo-note" data-testid="rs-geo-locate-note">Location is not available on this device — place the pin by hand.</span>}
    </span>
  );
}

function Readout({ g }: { g: ReturnType<typeof useGeo> }) {
  const v = g.value;
  if (!hasCoordinates(v)) return <div className="rs-geo-readout" data-testid="rs-geo-readout">No location yet.</div>;
  return (
    <div className="rs-geo-readout" data-testid="rs-geo-readout">
      {v.address?.formatted ? <span className="rs-geo-addr">{v.address.formatted}</span> : null}
      <span className="rs-geo-coords">{round6(v.lat)}, {round6(v.lng)}</span>
      {typeof v.accuracy === "number" && <span className="rs-geo-note">± {formatMetres(v.accuracy)}</span>}
      {g.mode === "radius" && typeof v.radiusM === "number" && <span className="rs-geo-note">within {formatMetres(v.radiusM)}</span>}
      {!g.s.readOnly && (
        <button type="button" className="rs-hotspot-clear" data-testid="rs-geo-clear" onClick={() => g.set({ lat: undefined, lng: undefined, accuracy: undefined, radiusM: undefined, address: undefined, source: undefined })}>clear</button>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- pin */

export function GeoPin(p: QRProps) {
  const g = useGeo(p);
  const pin = hasCoordinates(g.value) ? { lat: g.value.lat, lng: g.value.lng } : null;
  return (
    <div className="rs-geo" data-testid="rs-geo" data-geo-mode={g.mode}>
      <SlippyMap qid={p.q.id} center={g.center} zoom={g.zoom} tiles={g.s.mapTiles} readOnly={g.s.readOnly}
        onView={(c, z) => { g.setCenter(c); g.setZoom(z); }}
        onClick={(pt) => g.place(pt, "pin")}
        pin={pin} onPinDrag={(pt) => g.place(pt, "pin")} />
      <div className="rs-geo-bar">
        <LocateButton g={g} />
        <Readout g={g} />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- radius */

export function GeoRadius(p: QRProps) {
  const g = useGeo(p);
  const pin = hasCoordinates(g.value) ? { lat: g.value.lat, lng: g.value.lng } : null;
  const min = g.s.radiusMinM ?? 100, max = g.s.radiusMaxM ?? 100_000;
  const r = g.value.radiusM ?? g.s.radiusDefaultM ?? Math.min(max, Math.max(min, 5000));
  // a log slider: 100 m and 100 km both need room
  const toSlider = (m: number) => Math.round(((Math.log(m) - Math.log(min)) / (Math.log(max) - Math.log(min))) * 1000);
  const fromSlider = (t: number) => Math.round(Math.exp(Math.log(min) + (t / 1000) * (Math.log(max) - Math.log(min))));
  return (
    <div className="rs-geo" data-testid="rs-geo" data-geo-mode="radius">
      <SlippyMap qid={p.q.id} center={g.center} zoom={g.zoom} tiles={g.s.mapTiles} readOnly={g.s.readOnly}
        onView={(c, z) => { g.setCenter(c); g.setZoom(z); }}
        onClick={(pt) => g.place(pt, "pin")}
        pin={pin} onPinDrag={(pt) => g.place(pt, "pin")} radiusM={pin ? r : null} />
      <div className="rs-geo-bar">
        <label className="rs-geo-radius">
          <span>Distance: <strong data-testid="rs-geo-radius-label">{formatMetres(r)}</strong></span>
          <input type="range" min={0} max={1000} step={1} value={toSlider(Math.min(max, Math.max(min, r)))}
            data-testid="rs-geo-radius" disabled={g.s.readOnly || !pin}
            aria-label="Distance" aria-valuetext={formatMetres(r)}
            onChange={(e) => g.set({ radiusM: fromSlider(Number(e.target.value)) })} />
        </label>
        <LocateButton g={g} />
        <Readout g={g} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- address */

type GeocodeHit = AddressHit;

/** The session id for a live interview — the same test upload.tsx uses; preview and test get none. */
function liveSessionId(p: QRProps): string | undefined {
  if (typeof window === "undefined") return undefined;
  return window.location.pathname.startsWith("/s/") ? p.state.sessionId : undefined;
}

/** how long the respondent must pause before a suggestion is asked for */
const SUGGEST_PAUSE_MS = 350;

/**
 * THE ADDRESS FIELD — type, and matching addresses appear underneath.
 *
 * Suggestions are asked for when the respondent PAUSES (350 ms), from three
 * characters, so a postal code or the start of a street is enough. Each
 * request replaces the one before it: an answer that arrives for text the
 * respondent has already changed is thrown away, so the list never shows
 * matches for something no longer in the box. What was asked once in this
 * question is remembered, so deleting a letter and typing it again asks
 * nobody.
 *
 * The typed text is ALWAYS the answer, suggestion or not — a survey must be
 * able to collect an address where no lookup is configured, the lookup is
 * down, or the address is not in the map data. Choosing a suggestion adds
 * what typing cannot: the coordinates and the parts (street, city, region,
 * postal code, country).
 *
 * The list is a combobox: ↓ ↑ move, Enter chooses, Esc closes, and the
 * choice is announced. Search (the button, or Enter with nothing
 * highlighted) asks straight away and says so when nothing matched — the
 * suggestions stay quiet about that, because "no match" after three letters
 * is not news.
 */
export function GeoAddress(p: QRProps) {
  const g = useGeo(p);
  const [query, setQuery] = React.useState<string>(g.value.address?.formatted ?? "");
  const [hits, setHits] = React.useState<GeocodeHit[] | null>(null);
  const [active, setActive] = React.useState(-1);
  const [status, setStatus] = React.useState<"idle" | "busy" | "none" | "off" | "error">("idle");
  const pin = hasCoordinates(g.value) ? { lat: g.value.lat, lng: g.value.lng } : null;
  /* false once the server has said suggestions are off (no provider, or its policy forbids asking while typing) */
  const suggestOn = React.useRef(true);
  const seq = React.useRef(0);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = React.useRef<AbortController | null>(null);
  const closing = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const known = React.useRef(new Map<string, GeocodeHit[]>());
  const listId = `rs-geo-list-${p.q.id}`;
  React.useEffect(() => () => { if (timer.current) clearTimeout(timer.current); if (closing.current) clearTimeout(closing.current); inFlight.current?.abort(); }, []);

  const lookup = async (text: string, typing: boolean) => {
    const q = text.trim();
    if (!q) return;
    const key = q.toLowerCase();
    const mine = ++seq.current;
    inFlight.current?.abort();
    const had = known.current.get(key);
    if (had) { setHits(had); setActive(-1); setStatus(had.length || typing ? "idle" : "none"); return; }
    if (!typing) setStatus("busy");
    const ctrl = new AbortController();
    inFlight.current = ctrl;
    try {
      const sid = liveSessionId(p);
      const lang = typeof document !== "undefined" ? (document.documentElement.lang || "").slice(0, 2).toLowerCase() : "";
      const r = await fetch("/api/geocode", {
        method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", signal: ctrl.signal,
        body: JSON.stringify({ sessionId: sid ?? "preview", definition: sid ? undefined : p.def, q, questionId: p.q.id, mode: typing ? "suggest" : "search", lang: lang || undefined }),
      });
      if (mine !== seq.current) return;                      // the respondent has typed on; this answer is for older text
      if (r.status === 501 || r.status === 403) { suggestOn.current = false; setHits(null); if (!typing) setStatus("off"); return; }
      if (!r.ok) { if (!typing) setStatus("error"); return; }
      const j = await r.json().catch(() => ({})) as { hits?: GeocodeHit[]; suggest?: boolean; refused?: string };
      if (mine !== seq.current) return;
      if (j.suggest === false) suggestOn.current = false;
      const list = Array.isArray(j.hits) ? j.hits : [];
      /* a refusal (wallet, ceiling) is not "this text has no matches" — it is not remembered */
      if (!j.refused && !(typing && j.suggest === false)) known.current.set(key, list);
      setHits(list);
      setActive(-1);
      setStatus(list.length || typing ? "idle" : "none");
    } catch (e) {
      if ((e as Error)?.name === "AbortError" || mine !== seq.current) return;
      if (!typing) setStatus("error");
    }
  };

  // the typed text IS the answer, geocoded or not — a survey without a provider still gets the address
  const typed = (text: string) => {
    setQuery(text);
    setActive(-1);
    setStatus("idle");
    const next: GeoAnswer = { ...g.value, address: { formatted: text }, source: "typed" };
    // a changed text no longer describes the old coordinates
    delete next.lat; delete next.lng; delete next.accuracy;
    p.onChange(text.trim() ? next : {});
    if (timer.current) clearTimeout(timer.current);
    seq.current++;                                           // whatever is in flight is now for older text
    inFlight.current?.abort();
    if (text.trim().length < ADDRESS_MIN_CHARS) { setHits(null); return; }
    if (!suggestOn.current) { setHits(null); return; }
    timer.current = setTimeout(() => void lookup(text, true), SUGGEST_PAUSE_MS);
  };

  const search = () => {
    if (timer.current) clearTimeout(timer.current);
    if (closing.current) clearTimeout(closing.current);     // pressing Search blurred the field; its results must not be closed by that

    void lookup(query, false);
  };

  const choose = (h: GeocodeHit) => {
    if (timer.current) clearTimeout(timer.current);
    seq.current++;
    inFlight.current?.abort();
    setQuery(h.formatted);
    setHits(null);
    setActive(-1);
    setStatus("idle");
    const address = { formatted: h.formatted, line1: h.line1, city: h.city, region: h.region, country: h.country, postal: h.postal };
    p.onChange({ ...g.value, lat: round6(h.lat), lng: round6(h.lng), address, source: "search" } as GeoAnswer);
    g.setCenter({ lat: h.lat, lng: h.lng });
    g.setZoom((z) => Math.max(z, 14));
  };

  const open = !!hits && hits.length > 0;
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && open) { e.preventDefault(); setActive((i) => (i + 1) % hits!.length); }
    else if (e.key === "ArrowUp" && open) { e.preventDefault(); setActive((i) => (i <= 0 ? hits!.length - 1 : i - 1)); }
    else if (e.key === "Escape" && open) { e.preventDefault(); setHits(null); setActive(-1); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (open && active >= 0) choose(hits![active]); else search();
    }
  };

  return (
    <div className="rs-geo" data-testid="rs-geo" data-geo-mode="address">
      <div className="rs-geo-search">
        <input className="rs-input" type="text" value={query} placeholder={p.q.settings.placeholder ?? "Start typing an address or postal code…"}
          data-testid="rs-geo-address" disabled={g.s.readOnly}
          /* the browser's own address autofill would sit on top of the suggestions and offer the respondent's HOME for any address asked */
          autoComplete="off" autoCorrect="off" spellCheck={false}
          role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={listId}
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
          onChange={(e) => typed(e.target.value)}
          onKeyDown={onKey}
          /* leaving the field closes the list — after a moment, so a click on a suggestion lands first */
          onBlur={() => { closing.current = setTimeout(() => { setHits(null); setActive(-1); }, 150); }} />
        <button type="button" className="rs-btn-mini" data-testid="rs-geo-search" onClick={search} disabled={g.s.readOnly || status === "busy" || !query.trim()}>
          {status === "busy" ? "Searching…" : "Search"}
        </button>
      </div>
      {open && (
        <ul className="rs-geo-hits" role="listbox" id={listId} data-testid="rs-geo-hits" aria-label="Matching addresses">
          {hits!.map((h, i) => {
            const detail = hitDetail(h);
            return (
              <li key={i} role="option" id={`${listId}-${i}`} aria-selected={i === active} className={i === active ? "is-active" : undefined}>
                {/* mousedown, not click: the choice is made before the field's blur closes the list */}
                <button type="button" data-testid="rs-geo-hit" tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()} onClick={() => choose(h)} onMouseEnter={() => setActive(i)}>
                  <span className="rs-geo-hit-main">{h.formatted}</span>
                  {detail && <span className="rs-geo-hit-detail" data-testid="rs-geo-hit-detail">{detail}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="rs-sr-only" role="status" aria-live="polite" data-testid="rs-geo-live">
        {open ? `${hits!.length} matching address${hits!.length === 1 ? "" : "es"}. Use the arrow keys to choose.` : ""}
      </div>
      {status === "none" && <div className="rs-geo-note" data-testid="rs-geo-status">No match found — your typed address will be kept as written.</div>}
      {status === "off" && <div className="rs-geo-note" data-testid="rs-geo-status">Address lookup is not available here — your typed address will be kept as written.</div>}
      {status === "error" && <div className="rs-geo-note" data-testid="rs-geo-status">Address lookup failed — your typed address will be kept as written.</div>}
      {pin && (
        <SlippyMap qid={p.q.id} center={g.center} zoom={g.zoom} tiles={g.s.mapTiles} readOnly height={220}
          onView={(c, z) => { g.setCenter(c); g.setZoom(z); }} pin={pin} />
      )}
      {pin && <Readout g={g} />}
    </div>
  );
}

registerVariantRenderer("geopin", GeoPin);
registerVariantRenderer("georadius", GeoRadius);
registerVariantRenderer("geoaddress", GeoAddress);
/** a `geo` question with no variant stored: pick the renderer from the mode */
registerVariantRenderer("base:geo", function GeoBase(p: QRProps) {
  const mode = geoModeOf(p.q);
  return mode === "address" ? <GeoAddress {...p} /> : mode === "radius" ? <GeoRadius {...p} /> : <GeoPin {...p} />;
});
