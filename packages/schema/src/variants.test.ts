import { test } from "node:test";
import assert from "node:assert/strict";
import {
  QUESTION_VARIANTS, isSelectableVariant, resolveVariant, variantRegistry, variantFamilies, pickerTypesOf, pickerFamilyOf,
} from "./index.js";

/**
 * THE REGISTRY'S INVARIANTS (question taxonomy audit, 2026-09-10).
 *
 * The audit found ELEVEN pairs of variants that were the same base type and
 * the same renderer under two names in two families — "Image Ranking" existed
 * twice under the identical label. The cause was one field doing two jobs:
 * `family` sometimes named what a question collects and sometimes how it is
 * drawn, so a question that was both got filed twice.
 *
 * Retiring the duplicates is eleven `supersededBy` lines. What stops them
 * coming back is this file. A registry that can be extended by anybody needs
 * its rules written down where a failing build will state them.
 */

const selectable = QUESTION_VARIANTS.filter(isSelectableVariant);
/** the variants that claim an identity of their own — presets borrow their parent's */
const types = selectable.filter((v) => !v.presetOf);
const presets = selectable.filter((v) => v.presetOf);
const identity = (v: { baseType: string; renderer?: string; responseModel: string }) =>
  `${v.baseType} · ${v.renderer ?? "(base)"} · ${v.responseModel}`;

test("NO TWO SELECTABLE VARIANTS SHARE A BASE TYPE, RENDERER AND RESPONSE MODEL", () => {
  /*
   * Same baseType + renderer + responseModel = the same question, drawn the same
   * way, collecting the same shape of answer. Two
   * of those are one variant with two names, and a programmer browsing the
   * picker sees the duplicate before they see anything else. Anything that
   * legitimately differs — a validation preset, starter labels, a default
   * layout — is CONFIGURATION on one variant, not a second variant.
   */
  const seen = new Map<string, string>();
  const collisions: string[] = [];
  for (const v of types) {
    const key = identity(v);
    const prior = seen.get(key);
    if (prior) collisions.push(`${key}: ${prior} and ${v.id}`);
    else seen.set(key, v.id);
  }
  assert.deepEqual(collisions, [], `duplicate variants:\n  ${collisions.join("\n  ")}`);
});

test("A PRESET IS ITS PARENT WITH DIFFERENT DEFAULTS — never a type in disguise", () => {
  /*
   * The whole point of `presetOf` is that a preset borrows its parent's
   * identity. If one could differ in base type, renderer or response model it
   * would be a separate question wearing a preset's label — exactly the
   * confusion the audit was clearing up, reintroduced through a side door.
   */
  assert.ok(presets.length >= 22, `expected the audit's presets to be registered, saw ${presets.length}`);
  for (const v of presets) {
    const parent = variantRegistry.get(v.presetOf!);
    assert.ok(parent, `${v.id} is a preset of ${v.presetOf}, which does not exist`);
    /* live = registered and not retired into another. A parent WITHDRAWN from the library still lends its identity: the preset is then offered as a card of its own. */
    assert.ok((isSelectableVariant(parent!) || parent!.withdrawn) && !parent!.supersededBy && !parent!.presetOf,
      `${v.id} → ${parent!.id}, which must be a live, non-preset variant`);
    assert.equal(identity(v), identity(parent!),
      `${v.id} claims to be a preset of ${parent!.id} but differs in identity:\n    ${identity(v)}\n    ${identity(parent!)}`);
    /*
     * A preset PICKS DEFAULTS. It may not unlock a capability or a validator its
     * parent lacks — if it could, choosing the preset would let a programmer do
     * something the type itself cannot, which makes it a type. The parent
     * declares everything configurable; the preset chooses a starting point.
     */
    const pc = new Set(parent!.capabilities), pv = new Set(parent!.validations);
    const extraC = (v.capabilities ?? []).filter((c) => !pc.has(c));
    const extraV = (v.validations ?? []).filter((c) => !pv.has(c));
    assert.deepEqual(extraC, [], `${v.id} unlocks capabilities its parent ${parent!.id} lacks: ${extraC.join(", ")} — add them to the parent`);
    assert.deepEqual(extraV, [], `${v.id} unlocks validators its parent ${parent!.id} lacks: ${extraV.join(", ")} — add them to the parent`);
    assert.ok(v.defaults, `${v.id} has no defaults — nothing distinguishes it from ${parent!.id}, so it is a duplicate to retire, not a preset`);
  }
});

test("EVERY RETIRED VARIANT STILL RESOLVES, and to something selectable", () => {
  /*
   * Retirement must be invisible to a survey in field. A stored id keeps
   * resolving — to a variant that is itself live, so the chain cannot dead-end
   * on something that was retired later.
   */
  const retired = QUESTION_VARIANTS.filter((v) => v.supersededBy);
  assert.ok(retired.length >= 19, `expected the 7 earlier + 12 new retirements, saw ${retired.length}`);
  for (const v of retired) {
    const target = resolveVariant(v.id);
    assert.ok(target, `${v.id} → nothing`);
    assert.notEqual(target!.id, v.id, `${v.id} points at itself`);
    /* the survivor renders the stored question; it may itself have been withdrawn from the library since, which changes nothing for a question that exists */
    assert.ok(isSelectableVariant(target!) || target!.withdrawn, `${v.id} → ${target!.id}, which is neither offered nor a withdrawn-but-working type`);
  }
});

test("A RETIREMENT NEVER CHANGES WHAT A STORED ANSWER MEANS", () => {
  /*
   * The one property that makes retirement safe: the survivor collects the
   * same shape of data as the variant it replaces. Same responseModel means
   * the response rows, exports, logic references and analytics that were
   * written against the old id read identically against the new one.
   */
  for (const v of QUESTION_VARIANTS.filter((x) => x.supersededBy)) {
    const target = resolveVariant(v.id)!;
    assert.equal(target.responseModel, v.responseModel,
      `${v.id} (${v.responseModel}) → ${target.id} (${target.responseModel}) changes the response model`);
    assert.equal(target.baseType, v.baseType,
      `${v.id} → ${target.id} changes the base type`);
  }
});

test("THE TEN CROSS-FAMILY DUPLICATES RETIRED IN THE TAXONOMY AUDIT resolve to their named survivors", () => {
  const expected: Record<string, string> = {
    "image.ranking": "ranking.image",
    "dragdrop.ranking": "ranking.drag",
    /*
     * Both of these now resolve one hop further than they did, because the
     * September review retired their old survivors too:
     *   · MaxDiff moved out of Ranking into its own family ("since MaxDiff
     *     uses a different methodology from traditional ranking questions, it
     *     should be moved into a separate MaxDiff / Best-Worst section"), so
     *     conjoint.maxdiff → ranking.best_worst → maxdiff.best_worst;
     *   · Side-by-Side Comparison was found to be Product Choice ("the same
     *     type of question can already be created using Single Select →
     *     Product Choice"), so image.comparison → comparison.side_by_side →
     *     single_select.product_choice.
     * `resolveVariant` follows the chain, and the test above proves neither
     * hop changes the base type or the response model.
     */
    "conjoint.maxdiff": "maxdiff.best_worst",
    "ranking.best_worst": "maxdiff.best_worst",
    "comparison.side_by_side": "single_select.product_choice",
    "comparison.tournament": "ranking.tournament",
    "slider.allocation_slider": "allocation.slider_allocation",
    "dragdrop.allocation": "allocation.drag",
    "image.hotspot": "hotspot.click",
    "image.comparison": "single_select.product_choice",
    "card.rich": "single_select.product_choice",
    // found by this test on its first run — byte-identical to its parent
    "multi_select.searchable": "multi_select.dropdown",
  };
  for (const [from, to] of Object.entries(expected)) {
    assert.ok(variantRegistry.get(from), `${from} must stay registered — surveys store it`);
    assert.equal(resolveVariant(from)?.id, to);
    assert.ok(!isSelectableVariant(variantRegistry.get(from)!), `${from} must be hidden from the picker`);
  }
});

test("every selectable variant has a renderer or is a bare base type — never both missing", () => {
  for (const v of selectable) {
    assert.ok(v.baseType, `${v.id} has no baseType`);
    assert.ok(v.responseModel, `${v.id} has no responseModel`);
  }
});

/* ------------------------------------------------ December 2026 library review */

const WITHDRAWN = [
  "single_select.buttons", "single_select.list_select", "single_select.statement_choice", "dynamic.respondent_specific",
  "multi_select.buttons", "multi_select.image", "multi_select.icon_multi_select", "multi_select.list_multi_select", "multi_select.multi_item_carousel",
  "list.text_list", "list.numeric_list", "list.dynamic_list", "list.editable_table",
  "matrix.mixed", "matrix.random_rows", "slider.multi_attribute", "carousel.single",
];

test("THE DECEMBER 2026 REVIEW WITHDREW EXACTLY THE TYPES IT NAMED — no more, no fewer", () => {
  const flagged = QUESTION_VARIANTS.filter((v) => v.withdrawn).map((v) => v.id).sort();
  assert.deepEqual(flagged, [...WITHDRAWN].sort());
  for (const id of WITHDRAWN) assert.equal(isSelectableVariant(variantRegistry.get(id)!), false, `${id} is still offered`);
});

test("A WITHDRAWN TYPE STILL WORKS FOR THE QUESTIONS THAT HAVE IT — registered, resolving to itself, nothing redirected", () => {
  for (const id of WITHDRAWN) {
    const v = variantRegistry.get(id);
    assert.ok(v, `${id} was deleted — every stored question of that type would lose its renderer`);
    assert.equal(resolveVariant(id)!.id, id, `${id} now resolves elsewhere, which changes how a stored question renders`);
    assert.ok(!v!.supersededBy, `${id} is withdrawn AND superseded — a stored id would be rewritten`);
  }
});

test("NO WITHDRAWN TYPE IS OFFERED ANYWHERE IN THE PICKER, and no card is offered twice", () => {
  const offered: string[] = [];
  for (const f of variantFamilies()) {
    const { types, crossPresets } = pickerTypesOf(f.family);
    for (const t of types) { offered.push(t.type.id); for (const p of t.presets) offered.push(p.id); }
    for (const c of crossPresets) offered.push(c.preset.id);
    for (const c of crossPresets) assert.ok(!c.parent.withdrawn, `${c.preset.id} is shown as "creates a ${c.parent.name}", a type nobody can see`);
  }
  for (const id of WITHDRAWN) assert.ok(!offered.includes(id), `${id} is still in the picker`);
  /* a cross-family starting point is a chip under its type AND a card in its own family, by design — a TYPE card is never repeated */
  const cards = variantFamilies().flatMap((f) => pickerTypesOf(f.family).types.map((t) => t.type.id));
  assert.deepEqual(cards.filter((id, i) => cards.indexOf(id) !== i), [], "a type card appears twice in the picker");
});

test("THE LIST / FORM FIELDS FAMILY IS GONE FROM THE PICKER; the form family offers the plain form in its place", () => {
  assert.equal(variantFamilies().find((f) => f.family === "list")!.stable, 0);
  assert.deepEqual(pickerTypesOf("list"), { types: [], crossPresets: [] });
  const form = pickerTypesOf("form").types.map((t) => t.type.id);
  assert.deepEqual(form, ["form.custom", "form.contact", "form.repeating", "form.conditional"]);
  assert.equal(pickerFamilyOf(variantRegistry.get("form.contact")!), "form");
});

test("WHAT SAT UNDER A WITHDRAWN CARD AND WAS NOT NAMED IS STILL OFFERED — as a card of its own", () => {
  const matrix = pickerTypesOf("matrix");
  const ids = matrix.types.map((t) => t.type.id);
  for (const id of ["matrix.numeric", "matrix.text", "matrix.dropdown", "matrix.single", "matrix.slider_matrix"]) assert.ok(ids.includes(id), `${id} is missing from Grid / Matrix`);
  assert.deepEqual(matrix.types.find((t) => t.type.id === "matrix.slider_matrix")!.presets, [], "Slider Matrix still offers Multi-Attribute Slider");
  assert.deepEqual(matrix.types.find((t) => t.type.id === "matrix.single")!.presets.map((p) => p.id).includes("matrix.random_rows"), false);
  assert.deepEqual(pickerTypesOf("carousel").types.map((t) => t.type.id), ["carousel.judge", "carousel.comparison"]);
  assert.equal(pickerTypesOf("single_select").types.find((t) => t.type.id === "single_select.radio")!.presets.some((p) => p.id === "dynamic.respondent_specific"), false);
});
