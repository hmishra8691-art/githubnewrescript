"use client";
import React from "react";
import { registerVariantSettings, type VariantSettingsProps } from "./registry";
import { MediaUrlInput } from "../MediaUrlInput";
import {
  journeyHalf, journeyNotesOf, journeySkipAllowed, lintJourneyMap,
  prototypeOf, lintPrototype, protoShortest, MAX_PROTO_SCREENS, MAX_PROTO_LINKS,
  siteUrlOf, siteAsksUrl, siteSuccessOf, lintSiteTask, resolveMediaUrl,
} from "@rescript/engine";

/**
 * Studio authoring for the P3 tasks (engine journeyMap.ts, prototypeTest.ts).
 *
 * JOURNEY MAP — the stages are the question's rows and the touchpoints its options, edited where rows and options
 * always are; this panel holds the scale, the comment rule and whether a stage may be skipped.
 */
function JourneySettings({ q, patchSettings }: VariantSettingsProps) {
  const problems = lintJourneyMap(q).map((m) => m.replace(/^[^:]+:\s*/, ""));
  return (
    <div data-testid="journey-settings">
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 10px", alignItems: "center" }}>
        <span className="flabel">Scale for each stage</span>
        <select className="input" style={{ maxWidth: 320 }} data-testid="journey-scale" value={journeyHalf(q) === 3 ? 7 : 5} onChange={(e) => patchSettings({ journeyScale: Number(e.target.value) === 7 ? 7 : undefined } as never)}>
          <option value={5}>5 points: −2 (very negative) to +2 (very positive)</option>
          <option value={7}>7 points: −3 (extremely negative) to +3</option>
        </select>
        <span className="flabel">A few words per stage</span>
        <select className="input" style={{ maxWidth: 320 }} data-testid="journey-notes" value={journeyNotesOf(q)} onChange={(e) => patchSettings({ journeyNotes: e.target.value === "optional" ? undefined : e.target.value } as never)}>
          <option value="low">asked, and required, only where the stage is scored negative</option>
          <option value="optional">offered at every stage, never required</option>
          <option value="required">required at every stage scored</option>
          <option value="off">not asked</option>
        </select>
      </div>
      <label className="row" style={{ gap: 6, fontSize: 13, marginTop: 10 }}>
        <input type="checkbox" checked={journeySkipAllowed(q)} data-testid="journey-skip" onChange={(e) => patchSettings({ journeySkip: e.target.checked ? undefined : false } as never)} />
        offer “I didn’t go through this stage” — so a stage that did not happen is not scored as neutral
      </label>
      <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
        Stages are the rows above, in the order they happen; touchpoints (what was used at a stage — the app, a shop, a call) are the options. Leave the options empty to ask only how each stage felt.
      </div>
      {problems.length > 0 && <ul className="muted" data-testid="journey-problems" style={{ fontSize: 12.5, margin: "6px 0 0 16px" }}>{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
    </div>
  );
}
registerVariantSettings("journeymap", (p) => <JourneySettings {...p} />);

/**
 * PROTOTYPE TEST — screens are pictures; links are rectangles drawn on a picture that lead to another screen.
 * Pick a screen, drag on its picture to draw a link, choose where it leads. The start screen is where the
 * respondent begins; reaching a goal screen is success.
 */
interface RawLink { x: number; y: number; w: number; h: number; to: string }
interface RawScreen { code: string; name: string; imageUrl?: string; links?: RawLink[] }
const pct = (n: number) => Math.max(0, Math.min(100, Math.round(n * 10) / 10));

function PrototypeSettings({ q, patchSettings }: VariantSettingsProps) {
  const st = q.settings as { screens?: RawScreen[]; protoStart?: string; protoGoals?: string[]; protoGiveUp?: string | false };
  const screens: RawScreen[] = Array.isArray(st.screens) ? st.screens : [];
  const proto = prototypeOf(q);
  const problems = lintPrototype(q).map((m) => m.replace(/^[^:]+:\s*/, ""));
  const [active, setActive] = React.useState<string>(screens[0]?.code ?? "");
  const [drag, setDrag] = React.useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const stage = React.useRef<HTMLDivElement>(null);
  const cur = screens.find((s) => s.code === active) ?? screens[0];
  const giveOn = st.protoGiveUp !== false;
  const shortest = protoShortest(proto);

  const write = (next: RawScreen[], more: Record<string, unknown> = {}) => patchSettings({ screens: next.length ? next : undefined, ...more } as never);
  const setScreen = (code: string, change: Partial<RawScreen>) => write(screens.map((s) => (s.code === code ? { ...s, ...change } : s)));
  const addScreen = () => {
    let n = screens.length + 1; while (screens.some((s) => s.code === `S${n}`)) n++;
    write([...screens, { code: `S${n}`, name: `Screen ${n}`, links: [] }]);
    setActive(`S${n}`);
  };
  const removeScreen = (code: string) => {
    /* links that led to it go with it; so do its start and goal marks */
    write(screens.filter((s) => s.code !== code).map((s) => ({ ...s, links: (s.links ?? []).filter((l) => l.to !== code) })),
      { protoStart: st.protoStart === code ? undefined : st.protoStart, protoGoals: (st.protoGoals ?? []).filter((c) => c !== code) });
    if (active === code) setActive(screens.find((s) => s.code !== code)?.code ?? "");
  };
  const move = (code: string, by: number) => {
    const i = screens.findIndex((s) => s.code === code), j = i + by;
    if (i < 0 || j < 0 || j >= screens.length) return;
    const next = [...screens]; [next[i], next[j]] = [next[j], next[i]]; write(next);
  };
  const toggleGoal = (code: string) => { const g = new Set(st.protoGoals ?? []); g.has(code) ? g.delete(code) : g.add(code); patchSettings({ protoGoals: g.size ? [...g] : undefined } as never); };

  const at = (e: React.PointerEvent) => { const r = stage.current!.getBoundingClientRect(); return { x: pct(((e.clientX - r.left) / r.width) * 100), y: pct(((e.clientY - r.top) / r.height) * 100) }; };
  const others = cur ? screens.filter((s) => s.code !== cur.code) : [];
  const curIndex = cur ? screens.findIndex((s) => s.code === cur.code) : -1;
  const nextCode = others.length ? (screens[curIndex + 1] ?? others[0]).code : "";
  const curLinks = cur?.links ?? [];
  const curImage = cur?.imageUrl ? resolveMediaUrl(cur.imageUrl).url ?? cur.imageUrl : "";

  return (
    <div data-testid="proto-settings">
      <div className="f"><span className="flabel">Screens — a picture of each, in any order</span>
        {screens.map((s, i) => (
          <div key={s.code} className="card" data-testid="proto-screen" data-code={s.code} style={{ padding: 8, marginBottom: 6, borderColor: s.code === cur?.code ? "var(--accent, #2563eb)" : undefined }}>
            <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <span className="chip" title="The screen's code in the data file">{s.code}</span>
              <input className="input" style={{ flex: "1 1 140px", minWidth: 0 }} value={s.name} aria-label={`Name of screen ${s.code}`} data-testid="proto-screen-name" onChange={(e) => setScreen(s.code, { name: e.target.value })} />
              <label className="row" style={{ gap: 4, fontSize: 12.5 }}><input type="radio" name={`${q.id}-proto-start`} checked={proto.start === s.code} data-testid="proto-start" onChange={() => patchSettings({ protoStart: s.code, protoGoals: (st.protoGoals ?? []).filter((c) => c !== s.code) } as never)} /> start</label>
              <label className="row" style={{ gap: 4, fontSize: 12.5 }}><input type="checkbox" checked={proto.goals.includes(s.code)} disabled={proto.start === s.code} data-testid="proto-goal" onChange={() => toggleGoal(s.code)} /> goal</label>
              <button type="button" className={`btn small ${s.code === cur?.code ? "primary" : ""}`} data-testid="proto-edit-links" onClick={() => setActive(s.code)}>Links ({(s.links ?? []).length})</button>
              <button type="button" className="btn small" aria-label={`Move ${s.name} up`} disabled={i === 0} onClick={() => move(s.code, -1)}>↑</button>
              <button type="button" className="btn small" aria-label={`Move ${s.name} down`} disabled={i === screens.length - 1} onClick={() => move(s.code, 1)}>↓</button>
              <button type="button" className="btn small" aria-label={`Remove ${s.name}`} data-testid="proto-screen-remove" onClick={() => removeScreen(s.code)}>✕</button>
            </div>
            <MediaUrlInput compact label="Picture" testId={`proto-image-${s.code}`} accept={["image"]} questionId={q.id} value={s.imageUrl} onChange={(v) => setScreen(s.code, { imageUrl: v || undefined })} />
          </div>
        ))}
        <div><button type="button" className="btn small" data-testid="proto-add-screen" disabled={screens.length >= MAX_PROTO_SCREENS} onClick={addScreen}>+ Add a screen</button></div>
      </div>

      {cur && (
        <div className="f" data-testid="proto-links">
          <span className="flabel">Links on “{cur.name}” — drag a rectangle on the picture where a click should lead somewhere</span>
          {curImage && others.length > 0 ? (
            <div ref={stage} data-testid="proto-canvas"
              style={{ position: "relative", width: "100%", maxWidth: 460, lineHeight: 0, border: "1px solid var(--border)", borderRadius: 8, overflow: "hidden", cursor: curLinks.length >= MAX_PROTO_LINKS ? "default" : "crosshair", touchAction: "none" }}
              onPointerDown={(e) => { if (curLinks.length >= MAX_PROTO_LINKS) return; const pt = at(e); (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); setDrag({ x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y }); }}
              onPointerMove={(e) => { if (drag) { const pt = at(e); setDrag({ ...drag, x1: pt.x, y1: pt.y }); } }}
              onPointerUp={() => {
                if (!drag) return;
                const r = { x: pct(Math.min(drag.x0, drag.x1)), y: pct(Math.min(drag.y0, drag.y1)), w: pct(Math.abs(drag.x1 - drag.x0)), h: pct(Math.abs(drag.y1 - drag.y0)) };
                setDrag(null);
                if (r.w < 2 || r.h < 2) return; // a click, not a drag
                setScreen(cur.code, { links: [...curLinks, { ...r, to: nextCode }] });
              }}
              onPointerCancel={() => setDrag(null)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={curImage} alt={cur.name} draggable={false} style={{ display: "block", width: "100%", height: "auto" }} />
              {curLinks.map((l, i) => (
                <div key={i} data-testid="proto-link-box" style={{ position: "absolute", left: `${l.x}%`, top: `${l.y}%`, width: `${l.w}%`, height: `${l.h}%`, border: "2px solid var(--accent, #2563eb)", background: "rgb(37 99 235 / 16%)", borderRadius: 4, pointerEvents: "none", fontSize: 11.5, color: "#0f172a", lineHeight: 1.2, padding: 2 }}>{i + 1}</div>
              ))}
              {drag && <div style={{ position: "absolute", left: `${Math.min(drag.x0, drag.x1)}%`, top: `${Math.min(drag.y0, drag.y1)}%`, width: `${Math.abs(drag.x1 - drag.x0)}%`, height: `${Math.abs(drag.y1 - drag.y0)}%`, border: "2px dashed var(--accent, #2563eb)", pointerEvents: "none" }} />}
            </div>
          ) : (
            <div className="chip warn" data-testid="proto-canvas-why">{others.length === 0 ? "Add a second screen first — a link needs somewhere to lead." : "Give this screen a picture to draw links on."}</div>
          )}
          {curLinks.map((l, i) => (
            <div key={i} className="row" data-testid="proto-link-row" style={{ gap: 6, alignItems: "center", fontSize: 13, marginTop: 4 }}>
              <span className="chip">{i + 1}</span><span>leads to</span>
              <select className="input" style={{ maxWidth: 220 }} value={l.to} data-testid="proto-link-to" aria-label={`Link ${i + 1} leads to`} onChange={(e) => setScreen(cur.code, { links: curLinks.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)) })}>
                {!others.some((o) => o.code === l.to) && <option value={l.to}>(a screen that is not there)</option>}
                {others.map((o) => <option key={o.code} value={o.code}>{o.name}</option>)}
              </select>
              <span className="muted">{l.x},{l.y} · {l.w}×{l.h}</span>
              <button type="button" className="btn small" aria-label={`Remove link ${i + 1}`} data-testid="proto-link-remove" onClick={() => setScreen(cur.code, { links: curLinks.filter((_, j) => j !== i) })}>✕</button>
            </div>
          ))}
        </div>
      )}

      <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }} data-testid="proto-summary">
        The question text is the task. {proto.goals.length ? (shortest != null ? `The shortest way to a goal is ${shortest - 1} click${shortest - 1 === 1 ? "" : "s"}; an answer that takes exactly that, with no misclick, counts as direct.` : "No goal can be reached from the start yet.") : "With no goal screen, respondents say when they are done and no success rate is reported."}
        {" "}Changing screens, links, the start or the goals after responses have come in sets those responses aside in the results.
      </div>
      <label className="row" style={{ gap: 6, fontSize: 13, marginTop: 10 }}>
        <input type="checkbox" checked={giveOn} data-testid="proto-giveup-on" onChange={(e) => patchSettings({ protoGiveUp: e.target.checked ? undefined : false } as never)} />
        let respondents give up — so that being stuck is recorded as such
      </label>
      {giveOn && (
        <label className="f" style={{ maxWidth: 320 }}><span>Its wording</span>
          <input className="input" value={typeof st.protoGiveUp === "string" ? st.protoGiveUp : ""} placeholder="I can't do this" data-testid="proto-giveup-label" onChange={(e) => patchSettings({ protoGiveUp: e.target.value || undefined } as never)} /></label>
      )}
      {problems.length > 0 && <ul className="muted" data-testid="proto-problems" style={{ fontSize: 12.5, margin: "6px 0 0 16px" }}>{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
    </div>
  );
}
registerVariantSettings("prototype", (p) => <PrototypeSettings {...p} />);

/** WEBSITE TASK — the address to open, and what the question may ask to check the outcome */
function SiteSettings({ q, patchSettings }: VariantSettingsProps) {
  const st = q.settings as { siteUrl?: string; protoGiveUp?: string | false };
  const problems = lintSiteTask(q).map((m) => m.replace(/^[^:]+:\s*/, ""));
  const giveOn = st.protoGiveUp !== false;
  return (
    <div data-testid="site-settings">
      <label className="f"><span>Website address (https://…)</span>
        <input className="input" type="url" value={st.siteUrl ?? ""} placeholder="https://www.example.com/" data-testid="site-url" onChange={(e) => patchSettings({ siteUrl: e.target.value.trim() || undefined } as never)} /></label>
      {st.siteUrl && !siteUrlOf(q) && <div className="chip warn" data-testid="site-url-bad">This is not an https:// address, so the respondent would have nothing to open.</div>}
      <label className="row" style={{ gap: 6, fontSize: 13, marginTop: 8 }}>
        <input type="checkbox" checked={siteAsksUrl(q)} data-testid="site-ask-url" onChange={(e) => patchSettings({ siteAskUrl: e.target.checked ? true : undefined } as never)} />
        ask respondents who finished to paste the address they ended on
      </label>
      {siteAsksUrl(q) && (
        <label className="f" style={{ maxWidth: 420 }}><span>A piece of the address that shows the task was completed (optional)</span>
          <input className="input" value={siteSuccessOf(q)} placeholder="/order/confirmed" data-testid="site-success" onChange={(e) => patchSettings({ siteSuccess: e.target.value.trim() || undefined } as never)} /></label>
      )}
      <label className="row" style={{ gap: 6, fontSize: 13, marginTop: 8 }}>
        <input type="checkbox" checked={giveOn} data-testid="site-giveup-on" onChange={(e) => patchSettings({ protoGiveUp: e.target.checked ? undefined : false } as never)} />
        let respondents say they could not do it
      </label>
      {giveOn && (
        <label className="f" style={{ maxWidth: 320 }}><span>Its wording</span>
          <input className="input" value={typeof st.protoGiveUp === "string" ? st.protoGiveUp : ""} placeholder="I couldn't do it" data-testid="site-giveup-label" onChange={(e) => patchSettings({ protoGiveUp: e.target.value || undefined } as never)} /></label>
      )}
      <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }} data-testid="site-limits">
        The site opens in its own tab. A survey cannot see what happens on another website, so the results hold what the respondent says (finished, or could not), how long they were away from the survey, and the pasted address when you ask for it —
        not their clicks or the pages they visited. To watch the task being done, put a Screen Recording question on the same page.
      </div>
      {problems.length > 0 && <ul className="muted" data-testid="site-problems" style={{ fontSize: 12.5, margin: "6px 0 0 16px" }}>{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
    </div>
  );
}
registerVariantSettings("sitetask", (p) => <SiteSettings {...p} />);
