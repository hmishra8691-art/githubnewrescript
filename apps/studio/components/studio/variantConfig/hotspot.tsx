"use client";
import React from "react";
import { registerVariantSettings, type VariantSettingsProps } from "./registry";
import { lintShelf, markupToText, clickAreasOf, lintClickAreas, MAX_CLICK_AREAS } from "@rescript/engine";

/**
 * Studio authoring for the hotspot family — see docs/VARIANT-BATCH.md §4.
 *
 * Region / Area Selection needs a region per option, and typing four numbers
 * per region is not authoring — it is arithmetic. So this is a drawing tool:
 * pick an option, drag a rectangle on the stimulus, and the rectangle is
 * written to `option.meta.region` as percentages of the image (the same units
 * the runtime draws with, so it survives any image size).
 */

interface Rect { x: number; y: number; w: number; h: number }

function rectOf(meta: Record<string, unknown> | undefined): Rect | null {
  const r = meta?.region as Rect | undefined;
  if (!r) return null;
  const ok = [r.x, r.y, r.w, r.h].every((n) => Number.isFinite(Number(n)));
  return ok && Number(r.w) > 0 && Number(r.h) > 0
    ? { x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h) }
    : null;
}
const pct = (n: number) => Math.max(0, Math.min(100, Math.round(n * 10) / 10));
const plain = (s: string) => markupToText(s);

function RegionSettings({ q, patch, patchSettings }: VariantSettingsProps) {
  const [active, setActive] = React.useState<string>(String(q.options[0]?.code ?? ""));
  const [drag, setDrag] = React.useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const stage = React.useRef<HTMLDivElement>(null);
  const multi = (q.settings.maxSelections ?? 1) > 1;

  const activeOpt = q.options.find((o) => String(o.code) === active) ?? q.options[0];

  const writeRegion = (code: string, region: Rect | null) =>
    patch({
      options: q.options.map((o) => {
        if (String(o.code) !== code) return o;
        const meta = { ...(o.meta ?? {}) };
        if (region) meta.region = region;
        else delete meta.region;
        return { ...o, meta };
      }),
    });

  const at = (e: React.PointerEvent) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: pct(((e.clientX - r.left) / r.width) * 100), y: pct(((e.clientY - r.top) / r.height) * 100) };
  };
  const rectFromDrag = (d: NonNullable<typeof drag>): Rect => ({
    x: pct(Math.min(d.x0, d.x1)),
    y: pct(Math.min(d.y0, d.y1)),
    w: pct(Math.abs(d.x1 - d.x0)),
    h: pct(Math.abs(d.y1 - d.y0)),
  });

  return (
    <>
      <label className="f"><span>Stimulus image URL</span>
        <input className="input" value={q.settings.imageUrl ?? ""}
          placeholder="https://…/image.jpg"
          data-testid="region-image-url"
          onChange={(e) => patchSettings({ imageUrl: e.target.value || undefined })} /></label>

      <label className="f" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <input type="checkbox" checked={multi}
          data-testid="region-multi"
          onChange={(e) => patchSettings({ multiRegion: e.target.checked, maxSelections: e.target.checked ? 99 : 1 })} />
        <span>Allow several regions (otherwise picking one replaces the last)</span>
      </label>

      <div className="f">
        <span className="flabel">Regions — pick an option, then drag a rectangle on the image</span>
        <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
          {q.options.map((o) => {
            const r = rectOf(o.meta);
            return (
              <button key={String(o.code)} type="button"
                className={`btn small ${String(o.code) === active ? "primary" : ""}`}
                data-testid={`region-pick-${o.code}`}
                onClick={() => setActive(String(o.code))}>
                {plain(o.label) || String(o.code)}
                <span style={{ marginLeft: 6, opacity: 0.7 }}>
                  {r ? `${r.x},${r.y} ${r.w}×${r.h}` : "no region"}
                </span>
              </button>
            );
          })}
          {q.options.length === 0 && (
            <div className="chip warn" data-testid="region-no-options">
              Add options first — each option is one selectable region.
            </div>
          )}
        </div>
      </div>

      {q.settings.imageUrl ? (
        <div
          ref={stage}
          data-testid="region-canvas"
          style={{
            position: "relative", width: "100%", maxWidth: 420, lineHeight: 0,
            border: "1px solid var(--border)", borderRadius: 8, overflow: "hidden",
            cursor: activeOpt ? "crosshair" : "default", touchAction: "none",
          }}
          onPointerDown={(e) => {
            if (!activeOpt) return;
            const pt = at(e);
            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
            setDrag({ x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y });
          }}
          onPointerMove={(e) => { if (drag) { const pt = at(e); setDrag({ ...drag, x1: pt.x, y1: pt.y }); } }}
          onPointerUp={() => {
            if (!drag || !activeOpt) return setDrag(null);
            const r = rectFromDrag(drag);
            setDrag(null);
            // a click, not a drag: leave the existing region alone
            if (r.w < 2 || r.h < 2) return;
            writeRegion(String(activeOpt.code), r);
          }}
          onPointerCancel={() => setDrag(null)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={q.settings.imageUrl} alt="stimulus" draggable={false} style={{ display: "block", width: "100%", height: "auto" }} />
          {q.options.map((o, i) => {
            const r = rectOf(o.meta);
            if (!r) return null;
            const isActive = String(o.code) === active;
            return (
              <div key={String(o.code)}
                data-testid={`region-box-${o.code}`}
                style={{
                  position: "absolute", left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%`,
                  border: `2px ${isActive ? "solid" : "dashed"} var(--accent, #2563eb)`,
                  background: isActive ? "rgb(37 99 235 / 22%)" : "rgb(37 99 235 / 10%)",
                  borderRadius: 4, pointerEvents: "none",
                  fontSize: 11.5, color: "#0f172a", lineHeight: 1.2, padding: 2,
                }}>
                {i + 1}
              </div>
            );
          })}
          {drag && (
            <div style={{
              position: "absolute",
              left: `${Math.min(drag.x0, drag.x1)}%`, top: `${Math.min(drag.y0, drag.y1)}%`,
              width: `${Math.abs(drag.x1 - drag.x0)}%`, height: `${Math.abs(drag.y1 - drag.y0)}%`,
              border: "2px solid #e11d48", background: "rgb(225 29 72 / 18%)", pointerEvents: "none",
            }} />
          )}
        </div>
      ) : (
        <div className="chip warn" data-testid="region-no-image">
          Add the stimulus image URL above to draw regions on it.
        </div>
      )}

      {activeOpt && rectOf(activeOpt.meta) && (
        <div className="row" style={{ gap: 8 }}>
          <button className="btn small" type="button"
            data-testid={`region-del-${activeOpt.code}`}
            onClick={() => writeRegion(String(activeOpt.code), null)}>
            delete “{plain(activeOpt.label) || String(activeOpt.code)}” region
          </button>
        </div>
      )}
    </>
  );
}

registerVariantSettings("regions", (p) => <RegionSettings {...p} />);

/*
 * S5c (SM-16): the Shelf Test reuses the regions editor (the shelf image, one region per product) and adds the
 * second choice. Time to find and the products examined are always recorded (SHELF_<CODE>_TIME / _EXAMINED).
 */
function ShelfSettings(p: VariantSettingsProps) {
  const { q, patchSettings } = p;
  const s = (q.settings as { shelf?: { secondPick?: boolean; secondPrompt?: string } }).shelf ?? {};
  const problems = lintShelf(q).map((m) => m.replace(/^[^:]+:\s*/, ""));
  return (
    <>
      <RegionSettings {...p} />
      <div className="card" style={{ padding: 10, marginTop: 8 }} data-testid="shelf-editor">
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" data-testid="shelf-second" checked={!!s.secondPick} onChange={(e) => patchSettings({ shelf: { ...s, secondPick: e.target.checked || undefined } })} />
          Ask a second choice (“if that one were not on the shelf”) — SHELF_{q.code}_PICK2
        </label>
        {s.secondPick && <input className="input" style={{ marginTop: 6 }} placeholder="If that product were not on the shelf, which would you buy instead?" value={s.secondPrompt ?? ""} onChange={(e) => patchSettings({ shelf: { ...s, secondPrompt: e.target.value || undefined } })} />}
        <p className="muted" style={{ fontSize: 12.5, margin: "6px 0 0" }}>Recorded with every pick: SHELF_{q.code}_TIME (seconds to find) and SHELF_{q.code}_EXAMINED (products hovered or focused before the pick, in order). Analyse with Shelf test (share of choice, find time per product).</p>
        {problems.length > 0 && <ul className="muted" data-testid="shelf-problems" style={{ fontSize: 12.5, color: "var(--warn, #b45309)", margin: "6px 0 0 16px" }}>{problems.map((m) => <li key={m}>{m}</li>)}</ul>}
      </div>
    </>
  );
}
registerVariantSettings("shelf", (p) => <ShelfSettings {...p} />);

/* ------------------------------------------------------------------------- */

/**
 * AREAS OF INTEREST on an Image Hotspot (December 2026 audit, P0).
 *
 * Free clicks only become a table when somebody says which parts of the image matter. An area is a named rectangle
 * drawn here; it is kept on the question (`settings.areas`) in percentages of the image, the units the clicks are
 * stored in. Areas READ the clicks, they are not part of the answer: drawing, moving or renaming one after
 * fieldwork changes no response, and the click map and the `…_A_<code>` variables recompute from the stored
 * clicks.
 */
interface AreaRow { code: string; label: string; x: number; y: number; w: number; h: number }

function nextAreaCode(areas: readonly AreaRow[]): string {
  for (let i = 1; i <= MAX_CLICK_AREAS + 1; i++) if (!areas.some((a) => a.code === `a${i}`)) return `a${i}`;
  return `a${Date.now()}`;
}

export function AreaSettings({ q, patchSettings, noTarget }: VariantSettingsProps & { noTarget?: boolean }) {
  const areas: AreaRow[] = Array.isArray((q.settings as { areas?: AreaRow[] }).areas) ? (q.settings as { areas: AreaRow[] }).areas : [];
  const [active, setActive] = React.useState<string>(areas[0]?.code ?? "");
  const [drag, setDrag] = React.useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const stage = React.useRef<HTMLDivElement>(null);
  const write = (next: AreaRow[]) => patchSettings({ areas: next.length ? next : undefined } as never);
  const at = (e: React.PointerEvent) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: pct(((e.clientX - r.left) / r.width) * 100), y: pct(((e.clientY - r.top) / r.height) * 100) };
  };
  const add = () => {
    const code = nextAreaCode(areas);
    /* a new area starts as a visible rectangle in the middle, so it can be seen and re-drawn straight away */
    write([...areas, { code, label: `Area ${areas.length + 1}`, x: 35, y: 35, w: 30, h: 30 }]);
    setActive(code);
  };
  const problems = lintClickAreas(q);
  const used = clickAreasOf(q);
  const current = areas.find((a) => a.code === active);

  return (
    <div className="card" style={{ padding: 10, marginTop: 8 }} data-testid="areas-editor">
      <div className="flabel">Areas of interest</div>
      <div className="muted" style={{ fontSize: 12.5, marginBottom: 6 }}>
        {noTarget
          ? <>Name the parts of the image you want counted. Each area gives a row in the Image marks analysis: who marked it, how many pins and strokes, and the comments made there. Areas can be changed after fieldwork; the marks themselves never change.</>
          : <>Name the parts of the image you want counted. Each area gives a table row in the click map and a variable for
        crosstabs (<code>{q.variableName}_A_code</code>), plus <code>{q.variableName}_FIRST</code> for the first click. Areas can be
        changed after fieldwork; the clicks themselves never change.</>}
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
        {areas.map((a) => (
          <button key={a.code} type="button" className={`btn small ${a.code === active ? "primary" : ""}`} data-testid={`area-pick-${a.code}`} onClick={() => setActive(a.code)}>
            {a.label || a.code}
          </button>
        ))}
        <button type="button" className="btn small" data-testid="area-add" disabled={areas.length >= MAX_CLICK_AREAS} onClick={add}>+ Add area</button>
      </div>
      {current && (
        <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label className="f" style={{ width: 200, marginBottom: 0 }}><span>Name</span>
            <input className="input" value={current.label} data-testid="area-label"
              onChange={(e) => write(areas.map((a) => (a.code === current.code ? { ...a, label: e.target.value } : a)))} /></label>
          <label className="f" style={{ width: 130, marginBottom: 0 }}><span>Code (in the variable name)</span>
            <input className="input mono" value={current.code} data-testid="area-code"
              onChange={(e) => {
                const code = e.target.value.replace(/[^A-Za-z0-9_]/g, "").slice(0, 24);
                if (!code || areas.some((a) => a.code === code)) return;
                write(areas.map((a) => (a.code === current.code ? { ...a, code } : a)));
                setActive(code);
              }} /></label>
          <label className="f" style={{ width: 130 }}><span>Shape</span>
            <select className="select" data-testid="area-shape" value={(current as { shape?: string }).shape === "ellipse" ? "ellipse" : "rect"}
              onChange={(e) => write(areas.map((a) => (a.code === current.code ? { ...a, shape: e.target.value === "ellipse" ? "ellipse" : undefined } : a)) as never)}>
              <option value="rect">Rectangle</option>
              <option value="ellipse">Oval</option>
            </select></label>
          <button type="button" className="btn small" data-testid="area-delete"
            onClick={() => { const next = areas.filter((a) => a.code !== current.code); write(next); setActive(next[0]?.code ?? ""); }}>
            Delete area
          </button>
        </div>
      )}
      {q.settings.imageUrl ? (
        areas.length > 0 && (
          <div ref={stage} data-testid="area-canvas"
            style={{ position: "relative", width: "100%", maxWidth: 420, lineHeight: 0, marginTop: 8, border: "1px solid var(--border)", borderRadius: 8, overflow: "hidden", cursor: current ? "crosshair" : "default", touchAction: "none" }}
            onPointerDown={(e) => { if (!current) return; const pt = at(e); (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); setDrag({ x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y }); }}
            onPointerMove={(e) => { if (drag) { const pt = at(e); setDrag({ ...drag, x1: pt.x, y1: pt.y }); } }}
            onPointerUp={() => {
              if (!drag || !current) return setDrag(null);
              const r = { x: pct(Math.min(drag.x0, drag.x1)), y: pct(Math.min(drag.y0, drag.y1)), w: pct(Math.abs(drag.x1 - drag.x0)), h: pct(Math.abs(drag.y1 - drag.y0)) };
              setDrag(null);
              if (r.w < 2 || r.h < 2) return;      // a click, not a drag: the area stays where it is
              write(areas.map((a) => (a.code === current.code ? { ...a, ...r } : a)));
            }}
            onPointerCancel={() => setDrag(null)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={q.settings.imageUrl} alt="stimulus" draggable={false} style={{ display: "block", width: "100%", height: "auto" }} />
            {areas.map((a) => (
              <div key={a.code} data-testid={`area-box-${a.code}`}
                style={{ position: "absolute", left: `${a.x}%`, top: `${a.y}%`, width: `${a.w}%`, height: `${a.h}%`, border: `2px ${a.code === active ? "solid" : "dashed"} var(--accent)`, background: "var(--c-warning-bg)", opacity: a.code === active ? 0.75 : 0.45, borderRadius: (a as { shape?: string }).shape === "ellipse" ? "50%" : 4, pointerEvents: "none", fontSize: 11.5, lineHeight: 1.2, padding: 2, color: "var(--c-warning-fg)" }}>
                {a.label || a.code}
              </div>
            ))}
            {drag && <div style={{ position: "absolute", left: `${Math.min(drag.x0, drag.x1)}%`, top: `${Math.min(drag.y0, drag.y1)}%`, width: `${Math.abs(drag.x1 - drag.x0)}%`, height: `${Math.abs(drag.y1 - drag.y0)}%`, border: "2px solid var(--accent)", pointerEvents: "none" }} />}
          </div>
        )
      ) : (
        <div className="chip warn" data-testid="area-no-image" style={{ marginTop: 8 }}>Add the question's image first; areas are drawn on it.</div>
      )}
      {current && q.settings.imageUrl && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Drag on the image to draw “{current.label || current.code}”.</div>}
      {problems.length > 0 && <ul className="muted" data-testid="area-problems" style={{ fontSize: 12.5, margin: "6px 0 0 16px" }}>{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {used.length > 0 && !noTarget && (
        <label className="f" style={{ maxWidth: 340, marginTop: 8 }}>
          <span>First-click test — the right place to click (optional)</span>
          <select className="select" data-testid="area-target" value={(q.settings as { clickTarget?: string }).clickTarget ?? ""}
            onChange={(e) => patchSettings({ clickTarget: e.target.value || undefined } as never)}>
            <option value="">no right answer</option>
            {used.map((a) => <option key={a.code} value={a.code}>{a.label}</option>)}
          </select>
          <span className="muted" style={{ fontSize: 12 }}>Gives <code>{q.variableName}_HIT</code> (the first click landed there) and a success rate with the time to click in the click map.</span>
        </label>
      )}
      {areas.length > 0 && <div className="muted" style={{ fontSize: 12, marginTop: 4 }} data-testid="area-count">{used.length} area{used.length === 1 ? "" : "s"} in use.</div>}
    </div>
  );
}

registerVariantSettings("hotspotclick", (p) => <AreaSettings {...p} />);
