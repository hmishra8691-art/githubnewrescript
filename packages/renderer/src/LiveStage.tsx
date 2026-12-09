"use client";
import React from "react";
import { DEFAULT_STAGE_PREFS, nextSpeaker, readStagePrefs, stageLayout, type StagePrefs } from "./liveStageCore";

/**
 * THE VIDEO STAGE OF A LIVE SESSION (2026-12-10) — one component for the participant's page, the observer's back
 * room and the moderator's console. What goes where is `liveStageCore`; this draws it.
 *
 *   · large tiles: a gallery that fills the width, or a speaker view with one large tile and a strip
 *   · the viewer chooses: Gallery / Speaker, pin a person to the centre, minimise a tile to its name, hide their
 *     own picture, follow whoever is speaking — kept for the tab, never sent to anyone
 *   · on every tile: the name, a muted-microphone mark, a camera-off card instead of a black frame, and a ring
 *     while that person is speaking
 *   · full screen
 *
 * A tile's <video> element is never unmounted by a change of layout (the same list, restyled), so nobody's sound or
 * picture restarts when the viewer rearranges the stage; a minimised tile keeps playing its sound.
 */
export interface LiveStageTile {
  id: string;
  memberId: string;
  kind: "camera" | "screen";
  stream: MediaStream | null;
  label: string;
  role?: string;
  self?: boolean;
  /** this person's microphone is off (their own state, as the room reports it) */
  micOff?: boolean;
  /** this person's camera is off */
  camOff?: boolean;
  /** the tile's test id, when it is not the default (live-self for your own, live-tile for the others) */
  testid?: string;
}

const CSS = `
.ls-wrap{margin:8px 0}
.ls-bar{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:0 0 8px}
.ls-seg{display:inline-flex;border:1px solid #c5cad3;border-radius:9px;overflow:hidden}
.ls-seg button{border:0;background:#fff;color:#344054;padding:7px 12px;font:inherit;font-size:14px;cursor:pointer;min-height:36px}
.ls-seg button[aria-pressed="true"]{background:#1f2a44;color:#fff}
.ls-chip{border:1px solid #c5cad3;background:#fff;color:#344054;border-radius:9px;padding:7px 10px;font:inherit;font-size:13px;cursor:pointer;min-height:36px}
.ls-chip[aria-pressed="true"]{background:#eef4ff;border-color:#2f6fde;color:#1d4fb8}
.ls-why{color:#5b6475;font-size:13px}
.ls-stage{display:grid;gap:8px;background:#0b1220;border-radius:12px;padding:8px}
.ls-stage.speaker{display:flex;flex-wrap:wrap;justify-content:center}
.ls-stage.gallery .ls-tile{max-height:min(62vh,640px);width:100%}
.ls-stage:fullscreen{padding:12px;border-radius:0;align-content:center}
.ls-tile{position:relative;margin:0;background:#141c2e;border-radius:10px;overflow:hidden;aspect-ratio:16/9;min-width:0;outline:3px solid transparent;outline-offset:-3px;transition:outline-color .15s}
.ls-tile.speaking{outline-color:#22c55e}
.ls-stage.speaker .ls-tile{flex:0 0 clamp(120px,18%,220px)}
.ls-stage.speaker .ls-tile.main{flex:0 0 100%;order:-1;aspect-ratio:auto;height:min(64vh,680px)}
.ls-stage:fullscreen.speaker .ls-tile.main{height:78vh}
.ls-tile video{width:100%;height:100%;object-fit:cover;display:block;background:#0b1220}
.ls-tile.main video,.ls-tile[data-kind="screen"] video{object-fit:contain}
.ls-tile.self video{transform:scaleX(-1)}
.ls-off{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:6px;color:#cbd5e1;background:#141c2e;font:600 15px system-ui,-apple-system,Segoe UI,sans-serif}
.ls-off b{width:56px;height:56px;border-radius:50%;background:#33415a;display:flex;align-items:center;justify-content:center;font-size:20px;color:#fff}
.ls-tile.main .ls-off b{width:96px;height:96px;font-size:34px}
.ls-cap{position:absolute;left:6px;bottom:6px;right:6px;display:flex;gap:6px;align-items:center;pointer-events:none}
.ls-name{color:#fff;background:rgba(0,0,0,.6);padding:2px 9px;border-radius:999px;font:500 13px system-ui,-apple-system,Segoe UI,sans-serif;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:inline-flex;gap:5px;align-items:center}
.ls-name svg{flex:none}
.ls-name .ls-muted{color:#fca5a5}
.ls-tools{position:absolute;top:6px;right:6px;display:flex;gap:4px;opacity:0;transition:opacity .15s}
.ls-tile:hover .ls-tools,.ls-tile:focus-within .ls-tools,.ls-tile.main .ls-tools{opacity:1}
@media (hover:none){.ls-tools{opacity:1}}
.ls-tool{width:32px;height:32px;border-radius:8px;border:0;background:rgba(0,0,0,.6);color:#fff;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0}
.ls-tool[aria-pressed="true"]{background:#2f6fde}
.ls-mins{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.ls-min{border:1px solid #c5cad3;background:#fff;color:#344054;border-radius:999px;padding:5px 10px;font:inherit;font-size:13px;cursor:pointer;display:inline-flex;gap:6px;align-items:center}
.ls-hidden{position:absolute;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none}
@media (max-width:640px){.ls-stage.speaker .ls-tile{flex-basis:clamp(96px,30%,150px)}.ls-stage.speaker .ls-tile.main{height:min(48vh,420px)}.ls-seg button,.ls-chip{padding:7px 9px}}
@media (prefers-reduced-motion:reduce){.ls-tile,.ls-tools{transition:none}}
`;

const Icon = ({ d, size = 16 }: { d: React.ReactNode; size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
export const MicIcon = ({ off, size }: { off?: boolean; size?: number }) => <Icon size={size} d={<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0" /><path d="M12 18v3" />{off && <path d="M4 4l16 16" />}</>} />;
export const CamIcon = ({ off, size }: { off?: boolean; size?: number }) => <Icon size={size} d={<><rect x="3" y="7" width="12" height="10" rx="2" /><path d="M15 10.5l6-3v9l-6-3z" />{off && <path d="M3 3l18 18" />}</>} />;
const PinIcon = () => <Icon d={<><path d="M9 4h6l-1 6 3 3H7l3-3z" /><path d="M12 13v7" /></>} />;
const MinIcon = () => <Icon d={<path d="M6 18h12" />} />;
const FullIcon = () => <Icon d={<><path d="M4 9V4h5" /><path d="M20 9V4h-5" /><path d="M4 15v5h5" /><path d="M20 15v5h-5" /></>} />;

function Tile({ t, main, speaking, pinned, onPin, onMin, canArrange }: { t: LiveStageTile; main: boolean; speaking: boolean; pinned: boolean; onPin(): void; onMin(): void; canArrange: boolean }) {
  const ref = React.useRef<HTMLVideoElement | null>(null);
  React.useEffect(() => { const v = ref.current; if (v && v.srcObject !== t.stream) { v.srcObject = t.stream; void v.play().catch(() => {}); } }, [t.stream]);
  const noPicture = t.kind === "camera" && (t.camOff || !t.stream || t.stream.getVideoTracks().length === 0);
  const initials = t.label.replace(/\(.*?\)/g, "").trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
  return (
    <figure className={`ls-tile${main ? " main" : ""}${t.self ? " self" : ""}${speaking ? " speaking" : ""}`} data-testid={t.testid ?? (t.self ? "live-self" : "live-tile")} data-member={t.memberId} data-kind={t.kind} data-main={main ? "true" : "false"} data-speaking={speaking ? "true" : "false"} data-mic={t.micOff ? "off" : "on"} data-cam={noPicture ? "off" : "on"}>
      <video ref={ref} autoPlay playsInline muted={!!t.self} />
      {noPicture && <div className="ls-off" data-testid="live-cam-off"><b>{initials}</b><span>Camera off</span></div>}
      <figcaption className="ls-cap">
        <span className="ls-name">
          {t.micOff && <span className="ls-muted" data-testid="live-mic-off" title="Microphone off"><MicIcon off size={13} /></span>}
          {t.label}
        </span>
      </figcaption>
      {canArrange && (
        <div className="ls-tools">
          <button type="button" className="ls-tool" aria-pressed={pinned} aria-label={pinned ? `Unpin ${t.label}` : `Keep ${t.label} in the centre`} title={pinned ? "Unpin" : "Keep in the centre"} onClick={onPin} data-testid="live-pin"><PinIcon /></button>
          <button type="button" className="ls-tool" aria-label={`Minimise ${t.label}`} title="Minimise" onClick={onMin} data-testid="live-minimise"><MinIcon /></button>
        </div>
      )}
    </figure>
  );
}

/** each member's sound level, and who is speaking — one audio context for the whole stage */
function useSpeaking(tiles: readonly LiveStageTile[], on: boolean): string | null {
  const [speaker, setSpeaker] = React.useState<string | null>(null);
  const key = tiles.filter((t) => t.kind === "camera" && t.stream?.getAudioTracks().length).map((t) => `${t.memberId}:${t.stream!.id}`).join("|");
  const tilesRef = React.useRef(tiles); tilesRef.current = tiles;
  React.useEffect(() => {
    if (!on || !key || typeof AudioContext === "undefined") { setSpeaker(null); return; }
    let ctx: AudioContext;
    try { ctx = new AudioContext(); } catch { return; }
    void ctx.resume().catch(() => {});
    const taps: { id: string; an: AnalyserNode; buf: Uint8Array<ArrayBuffer> }[] = [];
    for (const t of tilesRef.current) {
      if (t.kind !== "camera" || !t.stream?.getAudioTracks().length) continue;
      try { const an = ctx.createAnalyser(); an.fftSize = 256; ctx.createMediaStreamSource(t.stream).connect(an); taps.push({ id: t.memberId, an, buf: new Uint8Array(new ArrayBuffer(an.fftSize)) }); } catch { /* a stream the context cannot read */ }
    }
    let cur = { id: null as string | null, at: 0 };
    const timer = setInterval(() => {
      const levels: Record<string, number> = {};
      for (const tap of taps) {
        /* a muted microphone is silence whatever the track carries */
        const tile = tilesRef.current.find((x) => x.memberId === tap.id && x.kind === "camera");
        if (tile?.micOff) { levels[tap.id] = 0; continue; }
        tap.an.getByteTimeDomainData(tap.buf);
        let peak = 0; for (const v of tap.buf) peak = Math.max(peak, Math.abs(v - 128));
        levels[tap.id] = Math.min(1, peak / 64);
      }
      const next = nextSpeaker(levels, cur, Date.now());
      if (next.id !== cur.id) setSpeaker(next.id);
      cur = next;
    }, 200);
    return () => { clearInterval(timer); void ctx.close().catch(() => {}); };
  }, [key, on]);
  return speaker;
}

export function LiveStage({ tiles, spotlight, storageKey, empty, arrange = true }: { tiles: LiveStageTile[]; /** the member the moderator put forward */ spotlight?: string | null; /** where this viewer's arrangement is kept for the tab */ storageKey?: string; empty?: React.ReactNode; /** false: no layout controls (a device check) */ arrange?: boolean }) {
  const [prefs, setPrefsState] = React.useState<StagePrefs>(DEFAULT_STAGE_PREFS);
  React.useEffect(() => { if (!storageKey) return; try { setPrefsState(readStagePrefs(JSON.parse(sessionStorage.getItem(storageKey) ?? "null"))); } catch { /* a private window */ } }, [storageKey]);
  const setPrefs = React.useCallback((f: (p: StagePrefs) => StagePrefs) => setPrefsState((p) => { const n = f(p); if (storageKey) { try { sessionStorage.setItem(storageKey, JSON.stringify(n)); } catch { /* */ } } return n; }), [storageKey]);
  const stage = React.useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = React.useState(1024);
  React.useEffect(() => {
    const el = stage.current; if (!el) return;
    const measure = () => setWidth(el.clientWidth || 1024);
    measure();
    if (typeof ResizeObserver === "undefined") { window.addEventListener("resize", measure); return () => window.removeEventListener("resize", measure); }
    const ro = new ResizeObserver(measure); ro.observe(el); return () => ro.disconnect();
  }, []);
  const speaking = useSpeaking(tiles, true);
  const layout = stageLayout(tiles, prefs, { spotlight, speaking, width });
  const visible = new Set(layout.order);
  const byId = new Map(tiles.map((t) => [t.id, t]));
  const hasSelf = tiles.some((t) => t.self && t.kind === "camera");
  const why = layout.mode === "speaker" && layout.main ? { pinned: "You pinned this person", screen: "A shared screen", spotlight: "The moderator's spotlight", speaking: "Speaking now", first: "" }[layout.mainBecause ?? "first"] : "";
  const fullscreen = () => { const el = stage.current; if (!el) return; if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); else void el.requestFullscreen?.().catch(() => {}); };

  return (
    <div className="ls-wrap" data-testid="live-video-stage" data-mode={layout.mode} data-main={layout.main ?? ""} data-because={layout.mainBecause ?? ""} data-speaking={speaking ?? ""} data-columns={layout.columns}>
      <style>{CSS}</style>
      {arrange && tiles.length > 0 && (
        <div className="ls-bar">
          <div className="ls-seg" role="group" aria-label="Video layout">
            <button type="button" aria-pressed={prefs.mode === "gallery"} onClick={() => setPrefs((p) => ({ ...p, mode: "gallery", pinned: null }))} data-testid="live-layout-gallery">Gallery</button>
            <button type="button" aria-pressed={prefs.mode === "speaker"} onClick={() => setPrefs((p) => ({ ...p, mode: "speaker" }))} data-testid="live-layout-speaker">Speaker</button>
          </div>
          {prefs.mode === "speaker" && <button type="button" className="ls-chip" aria-pressed={prefs.followSpeaker} onClick={() => setPrefs((p) => ({ ...p, followSpeaker: !p.followSpeaker }))} data-testid="live-follow-speaker" title="Show whoever is speaking in the centre">Follow the speaker</button>}
          {prefs.pinned && <button type="button" className="ls-chip" onClick={() => setPrefs((p) => ({ ...p, pinned: null }))} data-testid="live-unpin">Unpin</button>}
          {hasSelf && <button type="button" className="ls-chip" aria-pressed={prefs.hideSelf} onClick={() => setPrefs((p) => ({ ...p, hideSelf: !p.hideSelf }))} data-testid="live-hide-self" title="Others still see you">{prefs.hideSelf ? "Show my picture" : "Hide my picture"}</button>}
          <button type="button" className="ls-chip" onClick={fullscreen} data-testid="live-fullscreen" aria-label="Full screen" title="Full screen"><FullIcon /></button>
          {why && <span className="ls-why" data-testid="live-main-why">{why}</span>}
        </div>
      )}
      <div ref={stage} className={`ls-stage ${layout.mode}`} style={layout.mode === "gallery" ? { gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))` } : undefined}>
        {/* every tile stays mounted in one list, so a change of layout never restarts anyone's sound or picture */}
        {tiles.map((t) => visible.has(t.id)
          ? <Tile key={t.id} t={t} main={layout.main === t.id} speaking={speaking === t.memberId && t.kind === "camera" && !t.micOff} pinned={prefs.pinned === t.id} canArrange={arrange}
              onPin={() => setPrefs((p) => ({ ...p, pinned: p.pinned === t.id ? null : t.id, minimized: p.minimized.filter((x) => x !== t.id) }))}
              onMin={() => setPrefs((p) => ({ ...p, pinned: p.pinned === t.id ? null : p.pinned, minimized: [...new Set([...p.minimized, t.id])] }))} />
          : <HiddenAudio key={t.id} t={t} />)}
        {!layout.order.length && <div style={{ color: "#cbd5e1", padding: 24, textAlign: "center", gridColumn: "1 / -1", width: "100%" }}>{empty ?? "Nobody to show yet."}</div>}
      </div>
      {layout.minimized.length > 0 && (
        <div className="ls-mins" data-testid="live-minimised">
          {layout.minimized.map((id) => { const t = byId.get(id); return t ? <button key={id} type="button" className="ls-min" onClick={() => setPrefs((p) => ({ ...p, minimized: p.minimized.filter((x) => x !== id) }))} data-testid="live-restore" title="Show again">{t.micOff && <MicIcon off size={13} />}{t.label} · show</button> : null; })}
        </div>
      )}
    </div>
  );
}

/** a tile the viewer took off the stage: its sound still plays */
function HiddenAudio({ t }: { t: LiveStageTile }) {
  const ref = React.useRef<HTMLVideoElement | null>(null);
  React.useEffect(() => { const v = ref.current; if (v && v.srcObject !== t.stream) { v.srcObject = t.stream; void v.play().catch(() => {}); } }, [t.stream]);
  return <video ref={ref} className="ls-hidden" autoPlay playsInline muted={!!t.self} data-testid="live-hidden-tile" data-member={t.memberId} />;
}
