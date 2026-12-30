"use client";
import React from "react";
import {
  journeyHalf, journeyNotesOf, journeySkipAllowed, journeyStagesOf, journeyTouchpointsOf, journeyScoreText, journeyAnswerOf, journeySummary, JOURNEY_MAX_NOTE, uiText,
  prototypeOf, protoGiveUpLabelOf, protoLinkAt, protoResult, MAX_PROTO_CLICKS, MAX_PROTO_PATH,
  siteUrlOf, siteAsksUrl, siteGiveUpLabelOf, siteAnswerOf,
  type JourneyAnswer, type JourneyStage, type ProtoAnswer, type ProtoClick, type SiteAnswer,
} from "@rescript/engine";
import type { QRProps } from "../QuestionRenderer";
import { SafeImage } from "../Media";
import { registerVariantRenderer } from "./registry";

/**
 * THE P3 TASKS (December 2026 audit) — the respondent's screens. What an answer means is the engine's
 * (journeyMap.ts, prototypeTest.ts); nothing here decides success or a score.
 *
 * JOURNEY MAP — the stages of an experience, in order, each with how it felt (a scale from negative to positive),
 * the touchpoints used there, and a few words. The line across the top draws the scores given so far: the "map".
 */
export function JourneyMap(p: QRProps) {
  const ro = !!p.q.settings.readOnly;
  /* the screen's own words, in the respondent's language (engine taskWords.ts) */
  const t = (id: string, params?: Record<string, unknown>) => uiText(p.ui, id, params);
  const scoreName = (s: number) => journeyScoreText(p.ui, s, half);
  const half = journeyHalf(p.q), notes = journeyNotesOf(p.q), skip = journeySkipAllowed(p.q);
  const stages = journeyStagesOf(p.q), tps = journeyTouchpointsOf(p.q);
  const answer = journeyAnswerOf(p.q, p.value);
  const sum = journeySummary(p.q, p.value);
  const scores = Array.from({ length: half * 2 + 1 }, (_, i) => i - half);

  const patch = (code: string, next: JourneyStage | null) => {
    if (ro) return;
    const out: JourneyAnswer = { ...answer };
    if (next && (next.na || next.s != null || next.tp?.length || next.note)) out[code] = next; else delete out[code];
    p.onChange(Object.keys(out).length ? out : null);
  };

  if (!stages.length) return <div className="rs-geo-note" data-testid="rs-journey-empty">{t("journey_empty")}</div>;

  /* the line: one point per scored stage, at its place along the journey */
  const W = 100, H = 36, xAt = (i: number) => (stages.length === 1 ? W / 2 : 4 + (i * (W - 8)) / (stages.length - 1)), yAt = (s: number) => H / 2 - (s / half) * (H / 2 - 5);
  const pts = stages.map((st, i) => ({ i, s: answer[st.code]?.s })).filter((x): x is { i: number; s: number } => x.s != null);

  return (
    <div className="rs-journey" data-testid="rs-journey">
      <svg className="rs-journey-line" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true" data-testid="rs-journey-line">
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="rs-journey-zero" />
        {pts.length > 1 && <polyline className="rs-journey-path" points={pts.map((x) => `${xAt(x.i)},${yAt(x.s)}`).join(" ")} />}
        {pts.map((x) => <line key={x.i} x1={xAt(x.i)} x2={xAt(x.i)} y1={yAt(x.s)} y2={yAt(x.s)} className="rs-journey-dot" />)}
      </svg>
      <ol className="rs-journey-stages">
        {stages.map((st, i) => {
          const a = answer[st.code] ?? {};
          const showNote = !a.na && notes !== "off" && (notes !== "low" || (a.s != null && a.s < 0));
          const noteLabel = t(notes === "low" ? "journey_note_low" : notes === "required" ? "journey_note_required" : "journey_note_optional");
          return (
            <li key={st.code} className={`rs-journey-stage ${a.na ? "na" : ""}`} data-testid="rs-journey-stage" data-code={st.code}>
              <div className="rs-journey-head"><span className="rs-journey-n" aria-hidden="true">{i + 1}</span><span className="rs-journey-name">{st.label}</span></div>
              <div className="rs-journey-scale" role="radiogroup" aria-label={t("journey_how", { stage: st.label })}>
                {scores.map((s) => (
                  <button key={s} type="button" role="radio" aria-checked={a.s === s} aria-label={scoreName(s)} title={scoreName(s)}
                    className={`rs-journey-score ${a.s === s ? "on" : ""} ${s < 0 ? "neg" : s > 0 ? "pos" : ""}`} data-testid="rs-journey-score" data-score={s}
                    disabled={ro || !!a.na} onClick={() => patch(st.code, { ...a, na: undefined, s: a.s === s ? undefined : s })}>{s > 0 ? `+${s}` : s === 0 ? "0" : `−${Math.abs(s)}`}</button>
                ))}
              </div>
              <div className="rs-journey-ends" aria-hidden="true"><span>{scoreName(-half)}</span><span>{scoreName(half)}</span></div>
              {a.s != null && <div className="rs-journey-said" data-testid="rs-journey-said">{scoreName(a.s)}</div>}
              {tps.length > 0 && !a.na && (
                <div className="rs-journey-tps" role="group" aria-label={t("journey_used", { stage: st.label })}>
                  {tps.map((t) => {
                    const on = !!a.tp?.includes(t.code);
                    return <button key={t.code} type="button" aria-pressed={on} className={`rs-journey-tp ${on ? "on" : ""}`} data-testid="rs-journey-tp" data-code={t.code} disabled={ro}
                      onClick={() => patch(st.code, { ...a, tp: on ? a.tp!.filter((c) => c !== t.code) : [...(a.tp ?? []), t.code] })}>{t.label}</button>;
                  })}
                </div>
              )}
              {showNote && (
                <label className="rs-journey-note"><span>{noteLabel}</span>
                  <textarea rows={2} maxLength={JOURNEY_MAX_NOTE} dir="auto" data-testid="rs-journey-note" disabled={ro} defaultValue={a.note ?? ""}
                    onBlur={(e) => { const v = e.target.value.trim(); if (v !== (a.note ?? "")) patch(st.code, { ...a, note: v || undefined }); }}
                    onChange={(e) => { const v = e.target.value; if (!v.trim() !== !a.note) patch(st.code, { ...a, note: v.trim() || undefined }); }} />
                </label>
              )}
              {skip && (
                <label className="rs-journey-skip"><input type="checkbox" data-testid="rs-journey-na" checked={!!a.na} disabled={ro}
                  onChange={(e) => patch(st.code, e.target.checked ? { na: true } : null)} /> {t("journey_skip")}</label>
              )}
            </li>
          );
        })}
      </ol>
      <div className="rs-geo-note" role="status" aria-live="polite" data-testid="rs-journey-status">
        {sum.scored === 0 ? t("journey_status_start") : t("journey_status_n", { n: sum.scored, total: stages.length })}
      </div>
    </div>
  );
}
registerVariantRenderer("journeymap", JourneyMap);
registerVariantRenderer("base:journey_map", JourneyMap);

/**
 * PROTOTYPE TEST — a click-through of pictures of screens. A click on a link area moves to its screen; a click
 * anywhere else is recorded as a misclick and changes nothing. Reaching a goal screen ends the task; "I'm done"
 * ends it wherever the respondent believes they have finished; the give-up choice ends it as given up. The first
 * attempt is the answer — it cannot be run again, because a second run is not a first impression of the design.
 *
 * Link areas are buttons with no outline until focused, so a keyboard reaches every one of them.
 */
export function PrototypeTest(p: QRProps) {
  const proto = React.useMemo(() => prototypeOf(p.q), [p.q.settings.screens, p.q.settings.protoStart, p.q.settings.protoGoals]); // eslint-disable-line react-hooks/exhaustive-deps
  const ro = !!p.q.settings.readOnly;
  const t = (id: string, params?: Record<string, unknown>) => uiText(p.ui, id, params);
  const giveUp = protoGiveUpLabelOf(p.q);
  const stored = protoResult(p.q, p.value, proto);
  const ended = stored.answered && !stored.stale;
  const [at, setAt] = React.useState<string | null>(ended ? stored.last : proto.start);
  const [miss, setMiss] = React.useState<{ x: number; y: number; n: number } | null>(null);
  const path = React.useRef<string[]>(ended ? stored.path : proto.start ? [proto.start] : []);
  const clicks = React.useRef<ProtoClick[]>([]);
  const shownAt = React.useRef<number | null>(null);
  React.useEffect(() => { if (shownAt.current == null) shownAt.current = Date.now(); }, []);
  const seconds = () => (shownAt.current == null ? undefined : Math.round((Date.now() - shownAt.current) / 100) / 10);
  const finish = (how: "done" | "gaveUp") => { if (!ro && !ended) p.onChange({ h: proto.hash, path: path.current, clicks: clicks.current, ...(how === "done" ? { done: true } : { gaveUp: true }), t: seconds() } satisfies ProtoAnswer); };

  const screen = at ? proto.byCode.get(at) : undefined;
  if (!screen) return <div className="rs-geo-note" data-testid="rs-proto-empty">{t("proto_empty")}</div>;

  const record = (x: number, y: number, to?: string) => { if (clicks.current.length < MAX_PROTO_CLICKS) clicks.current = [...clicks.current, { s: screen.code, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, ...(to ? { to } : {}) }]; };
  const go = (to: string, x: number, y: number) => {
    if (ro || ended) return;
    record(x, y, to);
    if (path.current.length < MAX_PROTO_PATH) path.current = [...path.current, to];
    setMiss(null);
    setAt(to);
    if (proto.goals.includes(to)) finish("done");
  };
  const onStage = (e: React.MouseEvent<HTMLDivElement>) => {
    if (ro || ended) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const x = ((e.clientX - r.left) / r.width) * 100, y = ((e.clientY - r.top) / r.height) * 100;
    const link = protoLinkAt(screen, x, y);
    if (link) return go(link.to, x, y);
    record(x, y);
    setMiss({ x, y, n: (miss?.n ?? 0) + 1 });
  };

  return (
    <div className="rs-proto" data-testid="rs-proto" data-screen={screen.code}>
      <div className={`rs-proto-stage ${ended ? "ended" : ""}`} data-testid="rs-proto-stage" onClick={onStage}>
        <SafeImage className="rs-proto-img" src={screen.imageUrl} alt={screen.name} draggable={false} imageOnly />
        {!ended && screen.links.map((l, i) => (
          <button key={`${screen.code}-${i}`} type="button" className="rs-proto-link" data-testid="rs-proto-link" data-to={l.to} disabled={ro}
            aria-label={t("proto_link", { n: i + 1, total: screen.links.length })}
            style={{ left: `${l.x}%`, top: `${l.y}%`, width: `${l.w}%`, height: `${l.h}%` }}
            onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.parentElement!.getBoundingClientRect(); const viaKeys = e.detail === 0 || !r.width; go(l.to, viaKeys ? l.x + l.w / 2 : ((e.clientX - r.left) / r.width) * 100, viaKeys ? l.y + l.h / 2 : ((e.clientY - r.top) / r.height) * 100); }} />
        ))}
        {miss && !ended && <span key={miss.n} className="rs-proto-miss" aria-hidden="true" style={{ left: `${miss.x}%`, top: `${miss.y}%` }} />}
      </div>
      <div className="rs-proto-foot">
        <span className="rs-geo-note" role="status" aria-live="polite" data-testid="rs-proto-status">
          {ended ? t(stored.outcome === "gave_up" ? "proto_status_gave_up" : "proto_status_done") : t(miss ? "proto_status_miss" : "proto_status_start")}
        </span>
        {!ended && <button type="button" className="rs-btn-mini" data-testid="rs-proto-done" disabled={ro} onClick={() => finish("done")}>{t("proto_done")}</button>}
        {!ended && giveUp && <button type="button" className="rs-btn-mini" data-testid="rs-proto-giveup" disabled={ro} onClick={() => finish("gaveUp")}>{giveUp}</button>}
      </div>
    </div>
  );
}
registerVariantRenderer("prototype", PrototypeTest);
registerVariantRenderer("base:prototype_test", PrototypeTest);

/**
 * WEBSITE TASK — a task on a live site. The site opens in its own tab, because a survey page cannot see into
 * another site: what is recorded is how often it was opened, how long the respondent was away from this page
 * afterwards, what they say happened, and (when asked for) the address they ended on.
 */
export function SiteTask(p: QRProps) {
  const ro = !!p.q.settings.readOnly;
  const t = (id: string, params?: Record<string, unknown>) => uiText(p.ui, id, params);
  const url = siteUrlOf(p.q), asksUrl = siteAsksUrl(p.q), giveUp = siteGiveUpLabelOf(p.q);
  const stored = siteAnswerOf(p.value);
  const [opened, setOpened] = React.useState(stored?.opened ?? 0);
  const [outcome, setOutcome] = React.useState<SiteAnswer["outcome"] | null>(stored?.outcome ?? null);
  const [pasted, setPasted] = React.useState(stored?.url ?? "");
  const away = React.useRef(stored?.away ?? 0);
  const leftAt = React.useRef<number | null>(null);
  const shownAt = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (shownAt.current == null) shownAt.current = Date.now();
    /* time away counts from leaving this page after the site was opened, to coming back to it */
    const onVis = () => {
      if (document.visibilityState === "hidden") { if (leftAt.current == null) leftAt.current = Date.now(); }
      else if (leftAt.current != null) { away.current += (Date.now() - leftAt.current) / 1000; leftAt.current = null; }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  const emit = (o: SiteAnswer["outcome"] | null, n: number, u: string) => {
    if (ro) return;
    if (!o) return p.onChange(null);
    const t = shownAt.current == null ? undefined : Math.round((Date.now() - shownAt.current) / 100) / 10;
    p.onChange({ opened: n, away: Math.round(away.current * 10) / 10, outcome: o, ...(u.trim() ? { url: u.trim() } : {}), ...(t != null ? { t } : {}) } satisfies SiteAnswer);
  };
  const say = (o: SiteAnswer["outcome"]) => { const next = outcome === o ? null : o; setOutcome(next); emit(next, opened, pasted); };

  /*
   * No address set (the Studio names this as a problem): there is nothing to open, so "finished" cannot be said —
   * but the respondent is not left at a dead end on a required question: the give-up choice still answers it.
   */
  if (!url) return (
    <div className="rs-site" data-testid="rs-site-empty">
      <div className="rs-geo-note">{t("site_empty")}</div>
      {giveUp && <div className="rs-site-outcome"><button type="button" className={`rs-site-choice ${outcome === "gave_up" ? "on" : ""}`} aria-pressed={outcome === "gave_up"} data-testid="rs-site-giveup" disabled={ro} onClick={() => say("gave_up")}>{giveUp}</button></div>}
    </div>
  );
  let host = url; try { host = new URL(url).host; } catch { /* shown whole */ }

  return (
    <div className="rs-site" data-testid="rs-site">
      <a className="rs-btn rs-site-open" href={url} target="_blank" rel="noopener noreferrer" data-testid="rs-site-open" aria-disabled={ro}
        onClick={(e) => { if (ro) { e.preventDefault(); return; } const n = opened + 1; setOpened(n); if (leftAt.current == null) leftAt.current = Date.now(); if (outcome) emit(outcome, n, pasted); }}>
        {t(opened ? "site_open_again" : "site_open")} <span aria-hidden="true">↗</span>
      </a>
      <div className="rs-geo-note">{t("site_new_tab", { host })}</div>
      <div className="rs-site-outcome" role="group" aria-label={t("site_how")}>
        <button type="button" className={`rs-site-choice ${outcome === "done" ? "on" : ""}`} aria-pressed={outcome === "done"} data-testid="rs-site-done" disabled={ro || opened < 1} onClick={() => say("done")}>{t("site_done")}</button>
        {giveUp && <button type="button" className={`rs-site-choice ${outcome === "gave_up" ? "on" : ""}`} aria-pressed={outcome === "gave_up"} data-testid="rs-site-giveup" disabled={ro} onClick={() => say("gave_up")}>{giveUp}</button>}
      </div>
      {opened < 1 && <div className="rs-media-note" data-testid="rs-site-why">{t("site_open_first", { done: t("site_done") })}</div>}
      {asksUrl && outcome === "done" && (
        <label className="rs-journey-note"><span>{t("site_paste")}</span>
          <input type="url" inputMode="url" maxLength={500} dir="ltr" placeholder="https://" data-testid="rs-site-url" disabled={ro} value={pasted}
            onChange={(e) => { setPasted(e.target.value); emit(outcome, opened, e.target.value); }} />
        </label>
      )}
    </div>
  );
}
registerVariantRenderer("sitetask", SiteTask);
registerVariantRenderer("base:site_task", SiteTask);
