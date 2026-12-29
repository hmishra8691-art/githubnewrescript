"use client";
import React from "react";
import type { Question, QuestionVariantDef } from "@rescript/schema";
import { variantRegistry } from "@rescript/schema";
import {
  OPTION_META_FIELDS, VARIANT_SETTINGS, registerOptionMetaFields, registerVariantSettings,
  DESC, BADGE, PRICE, type MetaField, type VariantSettingsProps,
} from "./variantConfig/registry";

/**
 * Variant-specific authoring, kept out of the (already large) question editor.
 *
 * Two hooks into the editor:
 *   - `optionMetaFields(variant)` — extra per-option inputs, written to
 *     `option.meta.<key>`, for renderers that draw more than a label.
 *   - `<VariantSettings>` — a settings block for renderers that need one
 *     (media URL, time limit, arms, …).
 *
 * Families register both from `./variantConfig/<family>.tsx`, imported at the
 * bottom of this file. The store itself lives in `./variantConfig/registry`
 * so those files can register at load without a circular import.
 *
 * A variant that declares nothing gets exactly the editor it had.
 */

export type { MetaField, VariantSettingsProps };
export { registerOptionMetaFields, registerVariantSettings };

// the Single / Multi Select batch, and pre-existing renderers that already read meta.description
registerOptionMetaFields("icons", [{ key: "icon", label: "icon", kind: "icon", width: 110 }]);
registerOptionMetaFields("listrows", [DESC, BADGE, PRICE]);
registerOptionMetaFields("richcards", [{ key: "subtitle", label: "subtitle", placeholder: "subtitle", width: 130 }, DESC, PRICE, BADGE]);
registerOptionMetaFields("pairwise", [DESC]);
registerOptionMetaFields("multicarousel", [DESC]);
registerOptionMetaFields("cards", [DESC]);
registerOptionMetaFields("carousel", [DESC]);
registerOptionMetaFields("compare", [DESC]);
/* a bucket: an optional description, and a capacity that overrides the question's maximum (bucket rules) */
registerOptionMetaFields("categorize", [{ ...DESC, placeholder: "description (optional)" }, { key: "capacity", label: "capacity", placeholder: "no limit", width: 90, kind: "number" }]);
registerOptionMetaFields("dragbuckets", [{ key: "capacity", label: "capacity", placeholder: "no limit", width: 90, kind: "number" }]);

registerVariantSettings("pairwise", ({ q }) =>
  q.options.length !== 2 ? (
    <div className="chip warn" data-testid="pairwise-count">
      A pairwise choice shows exactly two options — this one has {q.options.length}. Only the first two will be offered.
    </div>
  ) : null,
);

export function optionMetaFields(v: QuestionVariantDef | undefined): MetaField[] {
  if (!v?.renderer) return [];
  return OPTION_META_FIELDS[v.renderer] ?? [];
}

/**
 * Renderer-keyed settings. Returns null for renderers with nothing extra, so
 * the editor can always mount it.
 */
export function VariantSettings({ q, v, patch, patchSettings }: VariantSettingsProps): React.ReactElement | null {
  /* a block for one variant (`variant:<id>`) before the renderer's, then the base type's */
  const key = v && VARIANT_SETTINGS[`variant:${v.id}`] ? `variant:${v.id}` : v?.renderer ?? `base:${q.type}`;
  const block = VARIANT_SETTINGS[key] ?? VARIANT_SETTINGS[`base:${q.type}`];
  /*
   * A VARIANT NO LONGER OFFERED says so, and names its replacement — the
   * conversion is the ordinary type change, which shows what it does to the
   * answers before it happens.
   */
  const replaced = v?.pickerReplacedBy ? variantRegistry.get(v.pickerReplacedBy) : undefined;
  const note = replaced ? (
    <p className="chip" data-testid="variant-replaced-note" style={{ display: "block", whiteSpace: "normal" }}>
      This is the older “{v!.name}”. New questions use “{replaced.name}” — choose it under Question type to convert this one.
    </p>
  ) : v?.withdrawn ? (
    /* withdrawn from the library (December 2026): the question is untouched, and says why its type is missing from the list */
    <p className="chip" data-testid="variant-withdrawn-note" style={{ display: "block", whiteSpace: "normal" }}>
      “{v.name}” is no longer offered for new questions. This question keeps working exactly as it is; changing its type cannot be undone by choosing “{v.name}” again.
    </p>
  ) : null;
  if (!block) return note;
  return (
    <div className="variant-settings" data-testid={`variant-settings-${key.replace(":", "-")}`}>
      {note}
      {block({ q, v, patch, patchSettings })}
    </div>
  );
}

/* one import per family — each registers its own settings blocks and meta fields */
import "./variantConfig/text";
import "./variantConfig/highlight";
import "./variantConfig/tree";
import "./variantConfig/tasks";
import "./variantConfig/numeric";
import "./variantConfig/list";
import "./variantConfig/matrix";
import "./variantConfig/ranking";
import "./variantConfig/slider";
import "./variantConfig/image";
import "./variantConfig/media";
import "./variantConfig/interview";
import "./variantConfig/dragdrop";
import "./variantConfig/buckets";
import "./variantConfig/swipe";
import "./variantConfig/carousel";
import "./variantConfig/card";
import "./variantConfig/comparison";
import "./variantConfig/beforeAfter";
import "./variantConfig/priceLadder";
import "./variantConfig/videoRecording";
import "./variantConfig/pairwise";
import "./variantConfig/allocation";
import "./variantConfig/hotspot";
import "./variantConfig/datetime";
import "./variantConfig/upload";
import "./variantConfig/form";
import "./variantConfig/dynamic";
import "./variantConfig/gamified";
import "./variantConfig/cascade";
import "./variantConfig/experimental";
import "./variantConfig/conversational";
