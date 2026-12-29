"use client";
import React from "react";
import { registerVariantSettings, type VariantSettingsProps } from "./registry";
import { CountInput } from "../CountInput";
import { randomAxes, toggleRandomAxis } from "@/lib/builder/randomAxes";
import { qSortDistribution, lintQSort, bucketCapacity } from "@rescript/engine";

/**
 * BUCKET RULES AND DISPLAY — Drag into Buckets and Image Categorization
 * (October 2026 review).
 *
 * The items (Rows / Images) and the buckets (Options) are edited in the
 * sections above, drawn in the order the review asked for — "Question →
 * Rows/Items → Buckets → Bucket Rules → Layout → Validation" (the variant's
 * `builder` policy). This is the "Bucket Rules" step, plus Image
 * Categorization's "Display Settings". The rules are the engine's
 * `bucketRules.ts`, which both the respondent's view and validation apply, so
 * what is set here is what happens.
 */
function BucketRules({ q, patch, patchSettings, images }: VariantSettingsProps & { images: boolean }) {
  const mode = q.settings.bucketMode ?? "multiple";
  const axes = randomAxes(q.randomization);
  const noun = images ? "images" : "items";
  return (
    <div data-testid="bucket-rules">
      <h3 className="sec">Bucket rules</h3>
      <div className="row" style={{ flexWrap: "wrap", gap: 14, alignItems: "flex-end" }}>
        <label className="f" style={{ width: 250 }}><span>Items per bucket</span>
          <select className="select" data-testid="bucket-mode" value={mode}
            onChange={(e) => patchSettings({ bucketMode: e.target.value === "one" ? "one" : undefined })}>
            <option value="multiple">allow multiple {noun} per bucket</option>
            <option value="one">allow one {images ? "image" : "item"} per bucket</option>
          </select></label>
        <label className="f" style={{ width: 280 }}><span>When a bucket is full</span>
          <select className="select" data-testid="bucket-full" value={q.settings.bucketFull ?? "prevent"}
            onChange={(e) => patchSettings({ bucketFull: e.target.value === "replace" ? "replace" : undefined })}>
            <option value="prevent">prevent the drop and say why</option>
            <option value="replace">replace — the earlier one goes back</option>
          </select></label>
        {mode === "multiple" && (
          <label className="f" style={{ width: 190 }}><span>Maximum per bucket</span>
            <CountInput min={1} width={90} data-testid="bucket-max" value={q.settings.bucketMax}
              onChange={(v) => patchSettings({ bucketMax: v ?? undefined })} /></label>
        )}
        {mode === "multiple" && (
          <label className="f" style={{ width: 190 }}><span>Minimum per bucket</span>
            <CountInput min={0} width={90} data-testid="bucket-min" value={q.settings.bucketMin}
              onChange={(v) => patchSettings({ bucketMin: v ? v : undefined })} /></label>
        )}
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 16, marginTop: 6 }}>
        <label className="row" style={{ gap: 6, fontSize: 13 }}>
          <input type="checkbox" data-testid="bucket-require-all" checked={!!q.required}
            onChange={(e) => patch({ required: e.target.checked })} />
          require every {images ? "image" : "item"} to be categorized
        </label>
        <label className="row" style={{ gap: 6, fontSize: 13 }}>
          <input type="checkbox" data-testid="bucket-allow-empty" checked={q.settings.allowEmptyBuckets !== false}
            onChange={(e) => patchSettings({ allowEmptyBuckets: e.target.checked ? undefined : false })} />
          allow empty buckets
        </label>
      </div>
      <p className="muted" style={{ fontSize: 12.5 }}>
        A bucket's own capacity (below) overrides the maximum for that bucket.
      </p>
      {!images && mode === "multiple" && <QSortRules q={q} patch={patch} patchSettings={patchSettings} />}
      {images && (
        <>
          <h3 className="sec">Display settings</h3>
          <div className="row" style={{ flexWrap: "wrap", gap: 16 }} data-testid="bucket-display">
            <label className="row" style={{ gap: 6, fontSize: 13 }}>
              <input type="checkbox" data-testid="randomize-images" checked={axes.includes("rows")}
                onChange={(e) => patch({ randomization: toggleRandomAxis(q.randomization, "rows", e.target.checked) })} />
              randomize images
            </label>
            <label className="row" style={{ gap: 6, fontSize: 13 }}>
              <input type="checkbox" data-testid="randomize-buckets" checked={axes.includes("options")}
                onChange={(e) => patch({ randomization: toggleRandomAxis(q.randomization, "options", e.target.checked) })} />
              randomize buckets
            </label>
            <label className="row" style={{ gap: 6, fontSize: 13 }}>
              <input type="checkbox" data-testid="show-image-labels" checked={q.settings.showItemLabels !== false}
                onChange={(e) => patchSettings({ showItemLabels: e.target.checked ? undefined : false })} />
              show image labels
            </label>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Q-SORT (December 2026 audit, P2; engine bucketRules.ts). A capacity per bucket, and — ticked — the rule that every
 * bucket must be filled exactly, which is what makes a bucket sort a Q-sort. The button sets the conventional
 * flattened bell for the number of items and buckets there are; the numbers stay editable.
 */
function QSortRules({ q, patch, patchSettings }: Pick<VariantSettingsProps, "q" | "patch" | "patchSettings">) {
  const exact = (q.settings as { bucketExact?: boolean }).bucketExact === true;
  const n = (q.rows ?? []).length, k = q.options.length;
  const caps = q.options.map((o) => bucketCapacity({ ...q.settings, bucketMax: undefined }, o));
  const sum = caps.every(Number.isFinite) ? caps.reduce((a, c) => a + c, 0) : null;
  const setCap = (i: number, v: number | null) => patch({ options: q.options.map((o, j) => {
    if (j !== i) return o;
    const meta = { ...(o.meta ?? {}) } as Record<string, unknown>;
    if (v && v >= 1) meta.capacity = v; else delete meta.capacity;
    return { ...o, meta };
  }) });
  const bell = k % 2 === 1 && k >= 3 && k <= 13 && n >= k ? qSortDistribution(n, k) : [];
  const problems = lintQSort(q);
  return (
    <div data-testid="qsort-rules" style={{ marginTop: 8 }}>
      <h3 className="sec">Capacity of each bucket</h3>
      <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
        {q.options.map((o, i) => (
          <label key={String(o.code)} className="f" style={{ width: 92 }}>
            <span title={o.label.replace(/<[^>]*>/g, "")} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{o.label.replace(/<[^>]*>/g, "") || String(o.code)}</span>
            <CountInput min={1} width={80} data-testid={`bucket-cap-${i}`} value={Number.isFinite(caps[i]) ? caps[i] : undefined} onChange={(v) => setCap(i, v ?? null)} />
          </label>
        ))}
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 16, marginTop: 6, alignItems: "center" }}>
        <label className="row" style={{ gap: 6, fontSize: 13 }}>
          <input type="checkbox" data-testid="qsort-exact" checked={exact}
            onChange={(e) => { patchSettings({ bucketExact: e.target.checked ? true : undefined } as never); if (e.target.checked && !q.required) patch({ required: true }); }} />
          Q-sort — every bucket must be filled exactly to its capacity
        </label>
        <button type="button" className="btn small" data-testid="qsort-bell" disabled={!bell.length}
          title={bell.length ? `Sets ${bell.join(" ")}` : "Needs an odd number of buckets (3 to 13) and at least as many items as buckets"}
          onClick={() => patch({ options: q.options.map((o, i) => ({ ...o, meta: { ...(o.meta ?? {}), capacity: bell[i] } })) })}>
          Set a bell-shaped distribution{bell.length ? ` (${bell.join(" ")})` : ""}
        </button>
        {sum != null && <span className="muted" style={{ fontSize: 12.5 }} data-testid="qsort-sum">The buckets hold {sum}; there {n === 1 ? "is 1 item" : `are ${n} items`}.</span>}
      </div>
      {problems.length > 0 && <div className="chip warn" data-testid="qsort-problem" style={{ marginTop: 6, whiteSpace: "normal" }}>{problems[0].replace(/^[^:]+: /, "")}</div>}
    </div>
  );
}

registerVariantSettings("dragbuckets", (p) => <BucketRules {...p} images={false} />);
registerVariantSettings("categorize", (p) => <BucketRules {...p} images />);
