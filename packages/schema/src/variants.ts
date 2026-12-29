import { Registry } from "./registry.js";

/**
 * Question Family → Variant architecture.
 *
 * A VARIANT is a presentation + capability profile layered over one of the
 * canonical base types (`Question.type`). Many variants share one response
 * model (Radio, Dropdown, Button Select and Card Select all produce
 * `single_choice`), so reporting, logic, piping, exports and the variable
 * dictionary never fragment across hundreds of visual treatments.
 *
 * Every registered variant is `status: "stable"`: implemented end to end.
 * A `"planned"` status (a greyed "coming soon" card in the picker) existed
 * for variants registered ahead of their implementation; the helper that
 * created them was never called and the picker's branch for them could never
 * render (platform audit, 2026-11-05), so both are gone. A variant that is
 * not implemented is not registered.
 */

export type ResponseModel =
  | "single_choice" // one coded value
  | "multiple_choice" // set of coded values
  | "text"
  | "numeric"
  | "fields" // labeled typed fields keyed by row code
  | "per_row" // matrix: value per row
  | "cells" // composite: row × column cells
  | "rank_order" // ordered codes
  | "allocation" // code → number, summing rules
  | "tasks" // design-file driven (conjoint / maxdiff)
  | "coordinates" // clicked points on a stimulus image
  | "geo" // a place: { lat, lng, accuracy?, radiusM?, address? } — see GeoAnswer
  | "derived" // hidden / calculated
  | "media" // uploads, recordings
  /**
   * A researcher-led qualitative interview: the proof their video was
   * watched, the respondent's recorded answer, and its transcript, as one
   * record — see `InterviewAnswer`. Not `media`, because a file's shape
   * cannot carry a watch record or a transcript, and not `text`, because
   * the transcript without the clip is a summary of evidence rather than
   * the evidence.
   */
  | "interview"
  | "none"; // display-only

export type VariantCapability =
  | "options"
  | "rows"
  | "columns"
  | "fields" // labeled typed list fields
  | "search"
  | "exclusive_options"
  | "min_max_selections"
  | "numeric_bounds"
  | "scale_labels" // left/right end labels
  /**
   * A symbol beside the number, and which side it sits: a currency dropdown
   * (or a typed symbol for anything not in the list) and left/right. Declared
   * by Currency and Percentage, which were otherwise indistinguishable from
   * a plain numeric question.
   */
  | "currency_symbol"
  | "sum"
  | "sorting"
  | "randomization"
  | "layout_columns"
  | "carry_forward"
  | "list_logic"
  | "other_specify"
  | "images"
  | "design_ref"
  | "expression"
  /**
   * The respondent may dictate the answer. A microphone control on the text
   * field runs the browser's speech recogniser and puts the transcript into
   * the ordinary text value — so the answer IS an open-end answer, and every
   * validator, piping token, export column and quality rule that reads text
   * reads this without knowing it was spoken. This is why "Speech-to-Text
   * Response" is a capability of text questions and not a question type:
   * a type would have meant a second response model for the same data.
   */
  | "speech_input"
  /** `geo` questions: mode (pin / address / radius), map framing, geolocation, radius bounds. */
  | "geo_settings"
  /** `video_interview`: the researcher's clip, the watch gate, the spoken answer and its transcript. */
  | "video_interview";

export interface QuestionVariantDef {
  id: string; // "<family>.<key>"
  family: string;
  familyLabel: string;
  name: string;
  description: string;
  /** canonical base type this variant stores as (owns the response model) */
  baseType: string;
  /**
   * THE OTHER BASE TYPES THIS ONE VARIANT MAY LEGITIMATELY STORE AS.
   *
   * Almost every variant is one presentation over one base type, and the type
   * migration relies on that: a named variant whose `baseType` does not match
   * the type being asked for is an impossibility (`{ baseType: "numeric",
   * id: "text.email" }`) and is refused, falling back to the base type's own
   * default variant.
   *
   * Carousel + Choice/Slider/Text is the exception, and by design — one
   * variant whose "Judgement" control rewrites `question.type` between
   * matrix_single, matrix_numeric and matrix_text so the input under the card
   * can change without spawning three variants. The refusal above turned that
   * design into the bug the review filed: "changing Choice → Slider
   * automatically converts the question into a Grid Numeric question type …
   * changing Choice → Text automatically converts it into a Grid Text
   * question type. This is not the expected behavior because the question
   * should remain within the Carousel family."
   *
   * It did convert: with `carousel.judge` declaring only matrix_single, the
   * resolver could not keep it and fell through to `matrix.numeric`. Listing
   * the types a variant may span keeps the impossibility guard for everything
   * else while letting this one say what it actually is.
   */
  altBaseTypes?: string[];
  /** runtime renderer key; undefined = base type's default renderer */
  renderer?: string;
  responseModel: ResponseModel;
  capabilities: VariantCapability[];
  /** ValidationRule kinds the editor offers for this variant */
  validations: string[];
  /**
   * THE RANGE THIS VARIANT'S SCALE CAN ACTUALLY TAKE.
   *
   * A rating renderer can only draw so many symbols, and some scales are
   * standards rather than settings. Until this existed, neither fact was
   * written down anywhere: `maxValue` was an unbounded number in the schema,
   * the editor's Min/Max inputs carried no `min`/`max` attribute, and the
   * renderer quietly clamped — so a Heart Rating configured 1–50 showed ten
   * hearts, printed "3 / 10" next to them, and validated the answer against
   * 50. The September review reported that three times.
   *
   * `fixed` means the scale is the variant's definition rather than the
   * author's choice: an NPS that is not 0–10 is not an NPS, so the editor
   * shows the range and offers no way to change it.
   */
  scale?: { min: number; max: number; fixed?: boolean };
  /**
   * WHICH FIELD TYPES A FORM-STYLE LIST MAY USE, AND WHETHER ITS FIELD LIST
   * IS FIXED.
   *
   * There is one field-type dropdown in the Studio and it offered all twelve
   * types to every list question, so a Numeric Range's From and To could be
   * set to Long Text or Email, and a "+ field" button could turn a two-ended
   * range into a three-ended one. The review asked for exactly this: "remove
   * the irrelevant field types", "remove the +Field option if Numeric Range is
   * intended to support only predefined range-related field types".
   *
   * Absent means what it always meant: every type, and fields may be added.
   */
  fields?: {
    types?: string[];
    fixed?: boolean;
    /**
     * Every field has the same type — choosing one sets them all. "The From
     * and To fields should always use the same field type … It should not
     * be possible to configure From → Date, To → Time" (October 2026 review).
     */
    sameType?: boolean;
    /**
     * A from–to range whose type (date / time) and display format are set
     * ONCE for the range (Date/Time Range): the field rows show no type
     * select and no placeholder — the format is what the respondent sees.
     */
    range?: boolean;
    /**
     * Sections this form offers to add in one step. "address" adds Street,
     * City, State / Region and ZIP / Postal Code — the Contact Form's "the
     * user should also be able to add an Address section/field".
     */
    sections?: "address"[];
  };
  /**
   * WHAT THIS VARIANT'S OPTION LIST IS CALLED IN THE EDITOR.
   *
   * For a flat choice question the response choices are "Options" and there is
   * nothing to explain. For a grid they are the COLUMNS the respondent reads
   * across the top, and the review reported the mismatch as duplication —
   * "there are currently two options: Column and Option, which appear to serve
   * the same purpose … rename Option to Column and remove the existing Column
   * field". They were never the same field: one was the response choices, the
   * other a cell-column editor that this question shape cannot use (see
   * `readsCellColumns`). The phantom editor is gone; this is the rename.
   */
  optionsLabel?: string;
  /** Optional one-line note under the option list — what these entries become. */
  optionsHint?: string;
  /**
   * HOW MANY OPTIONS THIS VARIANT'S INTERACTION CAN ACTUALLY CARRY.
   *
   * A Tinder card has two edges and a four-direction card has four, so a deck
   * configured with seven "options" draws a card the respondent cannot answer.
   * The review filed that for both: "2 options should be mandatory … users
   * should not be allowed to add more than 2", "4 options should be mandatory
   * … a validation should be applied to enforce a minimum and maximum of 4".
   * The editor enforces the bound instead of letting the preview disagree.
   */
  optionCount?: { min?: number; max?: number; reason?: string };
  /**
   * WHICH CELL-COLUMN RESPONSE TYPES THIS VARIANT MAY USE.
   *
   * The column-type dropdown offered all eleven types to every grid, so a
   * Numeric Matrix could be given a Date column and a Constant-Sum Matrix a
   * checkbox — "most of these options are not relevant to the selected Matrix
   * subtype … this will prevent invalid combinations". A variant that says
   * nothing still gets the full list, which is what Mixed-Type Matrix wants:
   * "it is acceptable for the Mixed-Type Matrix to show the complete
   * field-type dropdown because its purpose is to support different response
   * types within the same matrix".
   */
  columnTypes?: string[];
  /**
   * HOW THE BUILDER IS LAID OUT FOR THIS VARIANT, where the generic layout is
   * wrong for it.
   *
   * The question editor draws its sections in one fixed order — Options,
   * then Rows, then any variant-specific block — and every variant that
   * declares `options` or `rows` gets the generic editor for them. The
   * October 2026 review found that wrong for the questions whose items are
   * not "options" at all: a bucket sort reads "Question → Rows/Items →
   * Buckets → Bucket rules → Layout → Validation", a pairwise question is
   * "Option A vs Option B, + Field for another pair" with no free option list,
   * a swipe deck is a list of CARDS with an image and a price on each, and a
   * watch-time question has fixed tracking fields nobody may edit.
   *
   *   hide       generic sections not drawn, because the variant's own block
   *              edits the same data in the shape the question has (or, for
   *              `fields`, because the data is system-controlled)
   *   rowsFirst  the rows (the things being sorted) above the options (the
   *              places they are sorted into)
   *   layoutLast the Layout control as its own block after the variant's
   *              settings, instead of beside the option list
   *   rowsLabel  what the rows are called in this question ("Items", "Images")
   *
   * Absent means the editor every variant has always had.
   */
  builder?: {
    hide?: ("options" | "rows" | "fields" | "bounds")[];
    rowsFirst?: boolean;
    layoutLast?: boolean;
    rowsLabel?: string;
    rowsHint?: string;
    /** each row carries a picture (`row.meta.image`) — the images of an Image Categorization */
    rowsImages?: boolean;
    /** the rows' add button ("+ Add card"); default "+ option" */
    rowsAddLabel?: string;
    /**
     * The option list's heading and hint follow a setting — Swipe to Rate /
     * Rank / Categorize calls its options "Scale points" or "Categories", and
     * has none to edit when the swipe records a rank (they are 1…N, kept in
     * step with the cards).
     */
    optionsBySetting?: { key: string; label: Record<string, string>; hint?: Record<string, string>; hide?: string[] };
  };
  /**
   * WHICH NUMBER CONTROLS A NUMERIC SUBTYPE OFFERS.
   *
   * Numeric Open End, Currency, Percentage and Quantity are one base type and
   * the presets share one capability list (a preset may not unlock what its
   * parent lacks, so `currency_symbol` sits on the parent). The editor drew
   * every number control for all four, and the review asked for the opposite:
   * "Remove Currency / Currency Type, Type a Symbol, and Symbol Side from
   * Numeric Open End, Percentage, Quantity. Keep these settings only for the
   * Currency subtype", with Min/Max, decimal/whole-number and sign options on
   * Open End, a fixed % on Percentage, and a Unit on Quantity.
   *
   *   symbol    "choose" — the currency list, a typed symbol and its side;
   *             "fixed"  — `fixedSymbol` is drawn and only its side may be
   *                        chosen; absent — no symbol controls
   *   unit      the unit word beside the number ("kg", "pieces")
   *   stepper   the − / + stepper toggle and its step
   *   format    whole number / decimal, and the maximum decimal places
   *   sign      any / zero or more / zero or less
   *
   * A question that already carries a setting this policy does not offer
   * keeps a control for it, so nothing authored before the policy becomes
   * uneditable.
   */
  numberInput?: {
    symbol?: "choose" | "fixed";
    fixedSymbol?: string;
    unit?: boolean;
    stepper?: boolean;
    format?: boolean;
    sign?: boolean;
  };
  /**
   * THIS VARIANT IS NO LONGER OFFERED; ANOTHER ONE IS, IN ITS PLACE.
   *
   * Unlike `supersededBy`, nothing is redirected: a question that stores this
   * id keeps its own response model, renderer and editor, because the
   * replacement stores its answers differently and rewriting the id would
   * change what every collected answer means. The picker and the type
   * switcher offer the named variant instead, and the editor offers the
   * conversion — through the ordinary type change, which shows what it does
   * to the answer shape before it happens.
   */
  pickerReplacedBy?: string;
  /**
   * WITHDRAWN FROM THE LIBRARY (December 2026 review). "Remove only the
   * question types explicitly mentioned … ensure that removing these options
   * does not affect existing survey questions, previously created studies,
   * stored data, or backward compatibility."
   *
   * So nothing is deleted and nothing is redirected. The variant stays
   * registered: a question that stores this id keeps its renderer, response
   * model, editor, export and import mapping exactly as before. What changes
   * is only that it cannot be CHOSEN — the picker, the type switcher and the
   * assistant's catalogue leave it out. Unlike `supersededBy` there is no
   * survivor to rewrite the id to, and unlike `pickerReplacedBy` there is no
   * replacement to offer.
   *
   * A preset of a withdrawn type is still offered, as a type of its own
   * (`pickerTypesOf`): Numeric / Text / Dropdown Matrix outlive the
   * Mixed-Type card they used to sit under.
   */
  withdrawn?: boolean;
  /** applied on creation / conversion (merged into the question) */
  defaults?: {
    settings?: Record<string, unknown>;
    options?: { code: string | number; label: string; flags?: string[]; imageUrl?: string; meta?: Record<string, unknown>; visibleIf?: unknown }[];
    /** a starter question text (presets that are recipes — an AI classification, a probe) */
    text?: string;
    /** a follow-up probe switched on (schema ProbeConfig) */
    probe?: Record<string, unknown>;
    /** per-question AI conversation overrides (schema AiQuestionOverride) */
    ai?: Record<string, unknown>;
    /** randomization switched on (schema Randomization) — Matrix with Randomized Rows */
    randomization?: Record<string, unknown>;
    rows?: Record<string, unknown>[];
    /** cell questions (composite / custom_table): starter columns */
    columns?: Record<string, unknown>[];
    validation?: { kind: string; value?: unknown; message?: string }[];
    instruction?: string;
  };
  status: "stable";
  mobile: boolean;
  /**
   * This variant is a duplicate of another one and has been retired from the
   * picker. It stays registered so surveys that already reference the id keep
   * resolving to the right renderer, response model and capabilities — only
   * the authoring UI hides it, and the switcher offers the survivor instead.
   */
  supersededBy?: string;
  /**
   * THIS VARIANT IS A NAMED STARTING POINT FOR ANOTHER ONE, NOT A TYPE.
   *
   * "Email" is Single-Line Text with the email validator switched on. "Pick
   * Exactly N" is Checkbox with min = max = N. "Likert Matrix" is Single-Select
   * Matrix with a preset scale. Each is worth a place in the picker — a
   * programmer who wants an email field should not have to know to choose text
   * and then hunt for the validator — but none of them is a different question.
   * They collect the same shape of answer through the same renderer, and the
   * only thing that distinguishes them is what they start out configured as.
   *
   * The taxonomy audit (2026-09-10) found this class filed as full variants,
   * which made the same question appear several times in a flat list and let
   * the registry's identity rule be broken in ways nobody could see. A preset:
   *
   *   · MUST share baseType, renderer and responseModel with its parent — the
   *     registry test enforces this, so a preset cannot quietly become a type;
   *   · is selectable, and the picker shows it nested under its parent;
   *   · resolves to itself at runtime (its defaults were applied at creation
   *     and live on the question, so nothing has to be looked up later);
   *   · is exempt from the "no two variants share an identity" rule, because
   *     it is not claiming a separate identity.
   *
   * Contrast `supersededBy`, which is for a genuine duplicate: same identity
   * AND nothing distinct worth starting from, so it is hidden rather than
   * nested.
   */
  presetOf?: string;
}

export const variantRegistry = new Registry<QuestionVariantDef>("id");

/** Variants a programmer may choose today: stable, and not retired. */
export function isSelectableVariant(v: QuestionVariantDef): boolean {
  return v.status === "stable" && !v.supersededBy && !v.pickerReplacedBy && !v.withdrawn;
}

/**
 * Follow a retired variant to the one that replaced it.
 * Loops and dangling pointers resolve to the original rather than throwing.
 */
export function resolveVariant(id: string | undefined): QuestionVariantDef | undefined {
  let cur = id ? variantRegistry.get(id) : undefined;
  const seen = new Set<string>();
  while (cur?.supersededBy && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = variantRegistry.get(cur.supersededBy) ?? cur;
    if (!cur.supersededBy) break;
  }
  return cur;
}

/* ------------------------------------------------------------------ helpers */

const CAP_SINGLE: VariantCapability[] = [
  "options", "sorting", "randomization", "layout_columns",
  "carry_forward", "list_logic", "other_specify",
];
const VAL_SINGLE = ["required", "custom_expression"];

const CAP_MULTI: VariantCapability[] = [...CAP_SINGLE, "exclusive_options", "min_max_selections"];
const VAL_MULTI = ["required", "min_selections", "max_selections", "custom_expression"];

/**
 * The same capability list minus the ones a particular renderer cannot
 * honour. Spreading `CAP_MULTI` and leaving the extras in is how a dropdown
 * came to advertise a column layout it has no way to draw — the review
 * reported that control as broken three times, on three different variants,
 * and it was never implemented in the first place.
 */
const without = (caps: VariantCapability[], ...drop: VariantCapability[]): VariantCapability[] =>
  caps.filter((c) => !drop.includes(c));

/**
 * Stars, hearts and emoji are drawn one symbol per scale point, and past ten
 * they stop fitting on a phone. The renderers already knew that and clamped
 * silently; the bound is declared here so the editor can refuse the value
 * instead, and so the stored scale and the drawn scale can never disagree.
 */
const SCALE_SYMBOLS = { min: 1, max: 10 } as const;

/**
 * Validation kinds that every question type supports, whatever its variant.
 *
 * The per-variant `validations` lists below describe what is *characteristic*
 * of a variant — `min_selections` belongs to multi-select, `min_length` to
 * text. They were never meant to be a capability ceiling, but they are read as
 * one: the properties panel offers exactly the variant's list, and switching
 * variants DELETES any rule whose kind is not in the new list.
 *
 * These four are type-agnostic in the engine — `required` and `condition` are
 * evaluated for every question shape, and the two custom kinds run an
 * expression that can say anything — so listing them per-variant would be a
 * hundred copies of the same four strings, and forgetting one (as happened to
 * `condition`, which made the Universal Logic Engine's validation mode
 * unreachable for every question carrying a variant) silently removes a
 * working feature. Kept in one place instead.
 */
export const UNIVERSAL_VALIDATIONS = [
  "required", "condition", "custom_expression", "custom_script",
] as const;

/**
 * The validation kinds a question may use: its variant's characteristic list
 * (or a per-type fallback when it has no variant), plus the universal four.
 */
export function allowedValidationKinds(
  variantValidations: readonly string[] | undefined,
  fallback: readonly string[],
): string[] {
  const base = variantValidations ?? fallback;
  return [...new Set([...base, ...UNIVERSAL_VALIDATIONS])];
}

/*
 * The parent of every text preset declares everything its presets narrow to —
 * the registry test enforces that, and rightly: a preset that unlocks a
 * validator its type lacks is a type wearing a preset's label. `phone`, `url`
 * and `zip` join the list because the specialised subtypes now seed a real
 * check of their own instead of a regex that only looked like one.
 */
const VAL_TEXT = ["required", "min_length", "max_length", "length_range", "pattern", "email", "phone", "url", "zip", "us_state", "date_format", "number_only", "text_only", "custom_expression"];
const VAL_NUM = ["required", "min_value", "max_value", "integer", "custom_expression"];

interface Fam {
  family: string;
  familyLabel: string;
}

function stable(
  f: Fam,
  key: string,
  name: string,
  description: string,
  def: Omit<Partial<QuestionVariantDef>, "id" | "family" | "familyLabel" | "name" | "description" | "status"> &
    Pick<QuestionVariantDef, "baseType" | "responseModel">,
): QuestionVariantDef {
  return {
    id: `${f.family}.${key}`,
    ...f,
    name,
    description,
    capabilities: [],
    validations: ["required"],
    mobile: true,
    status: "stable",
    ...def,
  };
}

/* ------------------------------------------------------------------ catalog */

/**
 * A swipe deck's rows are its CARDS (October 2026 review). The rows section
 * keeps what it always edited — code, title, order, anchoring, show-when
 * logic — under the name the author uses; the picture, subtitle,
 * information, price and fields are edited under "Card content"
 * (Studio `variantConfig/swipe.tsx`).
 */
const SWIPE_CARDS = {
  rowsLabel: "Cards",
  rowsAddLabel: "+ Add card",
  rowsHint: "Each card's code, title, order, anchoring and show-when logic. Its picture, subtitle, information, price and fields are under Card content below.",
} as const;

const F = {
  single: { family: "single_select", familyLabel: "Single Select" },
  multi: { family: "multi_select", familyLabel: "Multi Select" },
  text: { family: "text", familyLabel: "Text / Open End" },
  numeric: { family: "numeric", familyLabel: "Numeric" },
  list: { family: "list", familyLabel: "List / Form Fields" },
  matrix: { family: "matrix", familyLabel: "Grid / Matrix" },
  ranking: { family: "ranking", familyLabel: "Ranking" },
  /*
   * "Since MaxDiff uses a different methodology from traditional ranking
   * questions, it should be moved into a separate MaxDiff / Best-Worst
   * Question section." It is: a MaxDiff answers design-generated TASKS, not
   * an ordering of the author's own list, so it never belonged beside
   * Click-to-Rank in the picker.
   */
  maxdiff: { family: "maxdiff", familyLabel: "MaxDiff / Best–Worst" },
  slider: { family: "slider", familyLabel: "Slider / Rating" },
  image: { family: "image", familyLabel: "Image" },
  media: { family: "media", familyLabel: "Video / Audio" },
  dragdrop: { family: "dragdrop", familyLabel: "Drag & Drop" },
  swipe: { family: "swipe", familyLabel: "Swipe / Gesture" },
  carousel: { family: "carousel", familyLabel: "Carousel" },
  card: { family: "card", familyLabel: "Cards" },
  comparison: { family: "comparison", familyLabel: "Comparison" },
  conjoint: { family: "conjoint", familyLabel: "Conjoint / Choice Modeling" },
  allocation: { family: "allocation", familyLabel: "Constant Sum / Allocation" },
  hotspot: { family: "hotspot", familyLabel: "Hotspot / Heatmap" },
  location: { family: "location", familyLabel: "Location / Map" },
  datetime: { family: "datetime", familyLabel: "Date / Time" },
  upload: { family: "upload", familyLabel: "File / Media Upload" },
  form: { family: "form", familyLabel: "Custom Form" },
  dynamic: { family: "dynamic", familyLabel: "Dynamic / Adaptive" },
  calculated: { family: "calculated", familyLabel: "Calculated / Derived" },
  gamified: { family: "gamified", familyLabel: "Gamified / Assessment" },
  experimental: { family: "experimental", familyLabel: "Experimental / Behavioral" },
  ai: { family: "ai", familyLabel: "AI-Enabled" },
  conversational: { family: "conversational", familyLabel: "Conversational" },
  content: { family: "content", familyLabel: "Content / Hidden" },
  qualitative: { family: "qualitative", familyLabel: "Qualitative / Interview" },
} as const;

export const QUESTION_VARIANTS: QuestionVariantDef[] = [
  /* ------------------------------------------------------- SINGLE SELECT */
  stable(F.single, "radio", "Radio Button", "Classic vertical (or multi-column) radio list.", {
    baseType: "single_select", responseModel: "single_choice",
    capabilities: CAP_SINGLE, validations: VAL_SINGLE,
  }),
  stable(F.single, "dropdown", "Dropdown", "Compact native select for medium lists.", {
    baseType: "dropdown", responseModel: "single_choice",
    capabilities: ["options", "sorting", "randomization", "carry_forward", "list_logic"],
    validations: VAL_SINGLE,
  }),
  stable(F.single, "searchable_dropdown", "Searchable Dropdown", "Type-to-filter dropdown for long lists (autocomplete/combobox behaviour).", {
    baseType: "dropdown", renderer: "searchable_single", responseModel: "single_choice",
    capabilities: ["options", "search", "sorting", "randomization", "carry_forward", "list_logic"],
    validations: VAL_SINGLE,
  }),
  /*
   * AQ-08 (2026-10-31): parent list → child list filtered by the parent's code. Children are the question's options
   * (`meta.parent` = a parent code); the parents are `settings.cascadeParents`. Answer = the child code.
   */
  stable(F.single, "cascading_dropdown", "Cascading Dropdown", "Two linked dropdowns: pick a parent (country), then a child filtered to it (state); stores the child code and derives the parent.", {
    baseType: "dropdown", renderer: "cascading_dropdown", responseModel: "single_choice",
    capabilities: ["options", "sorting", "carry_forward", "list_logic"],
    validations: VAL_SINGLE,
    defaults: {
      settings: {
        cascadeParents: [{ code: "A", label: "Group A" }, { code: "B", label: "Group B" }],
        cascadeParentLabel: "Choose a group",
        cascadeChildLabel: "Choose an item",
      },
      options: [
        { code: 1, label: "A — first", meta: { parent: "A" } },
        { code: 2, label: "A — second", meta: { parent: "A" } },
        { code: 3, label: "B — first", meta: { parent: "B" } },
      ],
    },
  }),
  stable(F.single, "buttons", "Button Select", "Large tap-friendly buttons — one per option.", {
    withdrawn: true,
    baseType: "single_select", renderer: "buttons", responseModel: "single_choice",
    capabilities: CAP_SINGLE, validations: VAL_SINGLE,
  }),
  stable(F.single, "cards", "Card Select", "Cards with a title and description per option.", {
    baseType: "single_select", renderer: "cards", responseModel: "single_choice",
    capabilities: [...CAP_SINGLE, "images"], validations: VAL_SINGLE,
  }),
  /*
   * RETIRED IN THE SEPTEMBER 2026 REVIEW. "Card Select and Tile Select
   * display the same preview and functionality" — and in the definition they
   * differed by one number, a default of three columns, which is a setting
   * rather than a question. `supersededBy` keeps every stored id rendering;
   * `migrateRetiredVariants` rewrites it the next time the survey is opened.
   * The defaults were applied when the question was created, so it is still a
   * three-column card grid afterwards.
   */
  stable(F.single, "tiles", "Tile Select", "Compact card grid; set 2–4 columns in Layout.", {
    baseType: "single_select", renderer: "cards", responseModel: "single_choice",
    capabilities: [...CAP_SINGLE, "images"], validations: VAL_SINGLE,
    defaults: { settings: { columnsLayout: 3 } },
    supersededBy: "single_select.cards",
  }),
  stable(F.single, "image", "Image Select", "Pick one image from a grid.", {
    baseType: "image_select", responseModel: "single_choice",
    capabilities: [...CAP_SINGLE, "images"], validations: VAL_SINGLE,
    defaults: { settings: { zoom: "click", maxSelections: 1 } },
  }),
  // Retired duplicates — the rating scales live in the Slider / Rating family.
  // Kept registered so existing surveys keep rendering; hidden from the picker.
  stable(F.single, "stars", "Star Rating", "1–N stars stored as a numeric score.", {
    baseType: "numeric", renderer: "stars", responseModel: "numeric",
    capabilities: ["numeric_bounds"], validations: VAL_NUM,
    defaults: { settings: { minValue: 1, maxValue: 5 } },
    scale: SCALE_SYMBOLS,
    supersededBy: "slider.stars",
  }),
  stable(F.single, "emoji", "Emoji / Smiley Rating", "Five-point emoji scale stored as 1–5.", {
    baseType: "numeric", renderer: "emoji", responseModel: "numeric",
    capabilities: ["numeric_bounds"], validations: VAL_NUM,
    defaults: { settings: { minValue: 1, maxValue: 5 } },
    scale: SCALE_SYMBOLS,
    supersededBy: "slider.emoji",
  }),
  /*
   * "Likelihood Scale (1–7)" carried its range in its name while the Min and
   * Max fields let the author set any range at all — so the label and the
   * configuration could disagree, which the review reported. The name no
   * longer claims a range; `scale` says what the range may be, and the
   * editor enforces it.
   */
  stable(F.single, "likelihood", "Likelihood Scale", "Numbered scale with end labels — set the range and the labels.", {
    baseType: "nps", responseModel: "numeric",
    capabilities: ["numeric_bounds", "scale_labels"], validations: ["required"],
    defaults: { settings: { minValue: 1, maxValue: 7, npsLeftLabel: "Not at all likely", npsRightLabel: "Extremely likely" } },
    scale: { min: 0, max: 15 },
    presetOf: "single_select.nps",
  }),
  /*
   * An NPS that is not 0–10 is not an NPS. It declared `numeric_bounds` and
   * seeded no defaults at all, so the scale started empty and the author
   * could set it to anything — the review asked for the fields to go. They
   * are gone: `fixed` tells the editor to show the range and offer no way to
   * change it, and the defaults make the standard scale the actual stored
   * configuration rather than a fallback two layers down in the renderer.
   */
  stable(F.single, "nps", "NPS (0–10)", "Standard Net Promoter Score scale — fixed 0–10, with editable end labels.", {
    baseType: "nps", responseModel: "numeric",
    /*
     * `numeric_bounds` stays: the capability says this question SHAPE has a
     * min and a max, which is what the shape table and the migration read it
     * for. Whether the author may set them is a different question, and
     * `scale.fixed` is where that answer lives. Conflating the two would also
     * break the registry's rule that a preset may not unlock what its parent
     * lacks — Likelihood Scale is a preset of this one and does set its range.
     */
    capabilities: ["numeric_bounds", "scale_labels"], validations: ["required"],
    defaults: { settings: { minValue: 0, maxValue: 10, npsLeftLabel: "Not at all likely", npsRightLabel: "Extremely likely" } },
    scale: { min: 0, max: 10, fixed: true },
  }),
  stable(F.single, "slider", "Slider Selection", "Continuous slider between two anchors.", {
    baseType: "slider", responseModel: "numeric",
    capabilities: ["numeric_bounds", "scale_labels"], validations: VAL_NUM,
    supersededBy: "slider.single",
  }),
  stable(F.single, "discrete_slider", "Discrete Slider", "Slider snapping to whole steps.", {
    baseType: "slider", responseModel: "numeric",
    capabilities: ["numeric_bounds", "scale_labels"], validations: VAL_NUM,
    defaults: { settings: { step: 1 } },
    supersededBy: "slider.discrete",
  }),
  stable(F.single, "carousel", "Single-Item Carousel", "One option at a time; browse with ‹ › and select.", {
    baseType: "single_select", renderer: "carousel", responseModel: "single_choice",
    capabilities: [...CAP_SINGLE, "images"], validations: VAL_SINGLE,
    supersededBy: "carousel.single",
  }),
  stable(F.single, "icon_select", "Icon Select", "Pick one option shown as an icon — an emoji, short text or image per option.", {
    baseType: "single_select", renderer: "icons", responseModel: "single_choice",
    capabilities: [...CAP_SINGLE, "images"], validations: VAL_SINGLE,
    defaults: {
      options: [
        { code: 1, label: "Home", meta: { icon: "🏠" } },
        { code: 2, label: "Work", meta: { icon: "💼" } },
        { code: 3, label: "Travel", meta: { icon: "✈️" } },
      ],
      settings: { columnsLayout: 3 },
    },
  }),
  stable(F.single, "list_select", "List Select", "Selectable list rows with a description, badge and right-hand figure per option.", {
    withdrawn: true,
    baseType: "single_select", renderer: "listrows", responseModel: "single_choice",
    capabilities: [...CAP_SINGLE, "images"], validations: VAL_SINGLE,
  }),
  stable(F.single, "heart_rating", "Heart Rating", "1–N hearts stored as a score (up to 10).", {
    baseType: "numeric", renderer: "hearts", responseModel: "numeric",
    capabilities: ["numeric_bounds"], validations: VAL_NUM,
    defaults: { settings: { minValue: 1, maxValue: 5 } },
    scale: SCALE_SYMBOLS,
  }),
  stable(F.single, "product_choice", "Product Choice", "Rich product cards — image, description, price, badge — pick one.", {
    baseType: "single_select", renderer: "richcards", responseModel: "single_choice",
    capabilities: [...CAP_SINGLE, "images"], validations: VAL_SINGLE,
    defaults: { settings: { columnsLayout: 3 } },
  }),
  stable(F.single, "statement_choice", "Statement Choice", "Full-width statements — choose the one you agree with most.", {
    withdrawn: true,
    baseType: "single_select", renderer: "statements", responseModel: "single_choice",
    capabilities: CAP_SINGLE, validations: VAL_SINGLE,
    defaults: { instruction: "Which statement comes closest to your view?" },
  }),
  /*
   * THE OLDER, SINGLE-COMPARISON PAIRWISE. The October 2026 review asked for
   * one Pairwise Choice: "Combine Pairwise Choice and Pairwise Comparison Set
   * into a single Pairwise Choice question type … with exactly two options
   * per comparison and a + Field button to add additional pairs". This one
   * stores ONE code, so it cannot grow a second pair without changing what
   * its stored answers mean; the set below stores one code per pair. So the
   * set takes the name and the picker, and this keeps working — editor,
   * renderer, answers — for every question already authored with it, with
   * the conversion offered in its editor.
   */
  stable(F.single, "pairwise_choice", "Pairwise Choice (single comparison)", "One A vs B forced choice — the older form; Pairwise Choice now holds any number of pairs.", {
    baseType: "single_select", renderer: "pairwise", responseModel: "single_choice",
    capabilities: ["options", "images", "randomization", "carry_forward"], validations: VAL_SINGLE,
    defaults: { options: [{ code: 1, label: "Option A" }, { code: 2, label: "Option B" }] },
    pickerReplacedBy: "single_select.pairwise_set",
  }),
  /*
   * PAIRWISE, THE WAY THE REVIEW ASKED FOR IT.
   *
   * `pairwise_choice` above is one comparison: it shows the first two options
   * and the rest are unreachable, which the review found and which the editor
   * only warned about. Its answer is a single code, so it cannot become
   * several comparisons without changing what every stored answer means.
   *
   * So this is a second variant rather than a rewrite of the first, and it
   * borrows a response model the platform already has instead of inventing
   * one. "Pair 1: Choice 1 vs Choice 2, Pair 2: Choice 3 vs Choice 4" is a
   * question with several items, each taking one answer — which is exactly a
   * single-select matrix: the ROWS are the pairs, the OPTIONS are the pool of
   * choices, and each row's answer is the code of the choice that won it. The
   * exporter, the analytics, the logic engine and the variable dictionary
   * already know that shape, so none of them had to learn anything.
   *
   * Each pair names its two choices in `row.meta.left` / `row.meta.right`.
   */
  /*
   * PAIRWISE CHOICE — one or more A-vs-B comparisons. The review's builder:
   * "For the initial comparison, show only Option A, Option B. Remove the
   * existing + Option button … add a + Field option after Option A and
   * Option B. When + Field is selected, add another complete pair: Option C,
   * Option D." The pair editor (`variantConfig/pairwise.tsx`) is the whole
   * builder, so the generic Options and Rows editors are not drawn: each
   * pair's two options are written as the pair is, and there is no free
   * option list to fill with a third.
   */
  stable(F.single, "pairwise_set", "Pairwise Choice", "A vs B forced choice — exactly two options per comparison; + Field adds another pair.", {
    baseType: "matrix_single", renderer: "pairwiseset", responseModel: "per_row",
    capabilities: ["options", "rows", "images", "randomization"], validations: ["required"],
    builder: { hide: ["options", "rows"] },
    defaults: {
      options: [
        { code: 1, label: "Option A" }, { code: 2, label: "Option B" },
      ],
      rows: [
        { code: "p1", label: "Pair 1", meta: { left: "1", right: "2" } },
      ],
      instruction: "For each pair, choose the one you prefer.",
    },
  }),

  /* -------------------------------------------------------- MULTI SELECT */
  stable(F.multi, "checkbox", "Checkbox", "Classic checkbox list with exclusive-option support.", {
    baseType: "multi_select", responseModel: "multiple_choice",
    capabilities: CAP_MULTI, validations: VAL_MULTI,
  }),
  stable(F.multi, "dropdown", "Multi-Select Dropdown", "Searchable chip dropdown: select all, clear all, min/max, exclusives.", {
    baseType: "multi_dropdown", responseModel: "multiple_choice",
    /* no layout_columns: a dropdown list is one column by construction */
    capabilities: [...without(CAP_MULTI, "layout_columns"), "search"], validations: VAL_MULTI,
  }),
  stable(F.multi, "searchable", "Searchable Multi-Select", "Same as Multi-Select Dropdown (search built in).", {
    baseType: "multi_dropdown", responseModel: "multiple_choice",
    capabilities: [...without(CAP_MULTI, "layout_columns"), "search"], validations: VAL_MULTI,
    supersededBy: "multi_select.dropdown",
  }),
  stable(F.multi, "buttons", "Button Multi-Select", "Toggleable buttons; exclusives clear the rest.", {
    withdrawn: true,
    baseType: "multi_select", renderer: "buttons", responseModel: "multiple_choice",
    capabilities: CAP_MULTI, validations: VAL_MULTI,
  }),
  stable(F.multi, "cards", "Card Multi-Select", "Select any number of option cards.", {
    baseType: "multi_select", renderer: "cards", responseModel: "multiple_choice",
    capabilities: [...CAP_MULTI, "images"], validations: VAL_MULTI,
  }),
  stable(F.multi, "image", "Image Multi-Select / Image Grid", "Pick several images from a grid.", {
    withdrawn: true,
    baseType: "image_select", responseModel: "multiple_choice",
    capabilities: [...CAP_MULTI, "images"], validations: VAL_MULTI,
    defaults: { settings: { zoom: "click", maxSelections: 99 } },
  }),
  /*
   * RETIRED. "Checkbox with Min = 3 and Max = 3 already forces respondents to
   * select exactly 3 options, which is the same as Select N = 3" — correct,
   * and it was already implemented that way: this carried no renderer and no
   * capability of its own, only those two defaults.
   */
  stable(F.multi, "top_n", "Pick Exactly N", "A multi-select that accepts exactly N answers — \"choose your 3 favourites\". Set N with min/max selections.", {
    baseType: "multi_select", responseModel: "multiple_choice",
    capabilities: CAP_MULTI, validations: VAL_MULTI,
    defaults: { settings: { minSelections: 3, maxSelections: 3 }, instruction: "Please select exactly 3." },
    supersededBy: "multi_select.checkbox",
  }),
  stable(F.multi, "icon_multi_select", "Icon Multi-Select", "Select any number of icons.", {
    withdrawn: true,
    baseType: "multi_select", renderer: "icons", responseModel: "multiple_choice",
    capabilities: [...CAP_MULTI, "images"], validations: VAL_MULTI,
    defaults: { settings: { columnsLayout: 4 } },
  }),
  stable(F.multi, "list_multi_select", "List Multi-Select", "Selectable list rows with a description, badge and right-hand figure.", {
    withdrawn: true,
    baseType: "multi_select", renderer: "listrows", responseModel: "multiple_choice",
    capabilities: [...CAP_MULTI, "images"], validations: VAL_MULTI,
  }),
  stable(F.multi, "multi_item_carousel", "Multi-Item Carousel", "Browse one card at a time and select as many as apply.", {
    withdrawn: true,
    baseType: "multi_select", renderer: "multicarousel", responseModel: "multiple_choice",
    /* no layout_columns: a carousel shows one card at a time */
    capabilities: [...without(CAP_MULTI, "layout_columns"), "images"], validations: VAL_MULTI,
  }),
  stable(F.multi, "product_multi_select", "Product Multi-Select", "Rich product cards — select several.", {
    baseType: "multi_select", renderer: "richcards", responseModel: "multiple_choice",
    capabilities: [...CAP_MULTI, "images"], validations: VAL_MULTI,
    defaults: { settings: { columnsLayout: 3 } },
  }),

  /* ----------------------------------------------------------------- TEXT */
  /**
   * TEXT HIGHLIGHTER (December 2026 audit, P0). The respondent marks the words or sentences of a passage that stand
   * out, optionally with a tag and a comment. ONE type for what is elsewhere sold as five — highlighter, tagging,
   * annotation, clickable text, sentiment selection — because they store the same thing (which words, which tag,
   * what was said about them) and differ in three settings: the unit, the tags, the comment. Its own base type,
   * because nothing else stores positions in a text; its answer, validation, variables, quality rule, analysis
   * and report are all in place — the audit's rule that a type is offered only when every stage is.
   */
  stable(F.text, "highlighter", "Text Highlighter", "Mark the words or sentences of a passage that stand out — with like / dislike or your own tags, and a comment if you want one.", {
    baseType: "text_highlight", renderer: "texthighlight", responseModel: "coordinates",
    capabilities: ["options", "min_max_selections"], validations: ["required", "min_selections", "max_selections"],
    optionsLabel: "Tags",
    optionsHint: "What a highlight can mean. Leave empty for a plain highlighter. Each tag's code becomes part of a variable name.",
    optionCount: { max: 8, reason: "a highlighter shows at most eight tags" },
    defaults: {
      settings: { passage: "Replace this with the text you want respondents to read and mark up. A concept description, a claim or a piece of ad copy works well. Two or three short paragraphs are plenty.", highlightUnit: "word", highlightNotes: "off" },
      options: [
        { code: "like", label: "Like", meta: { valence: 1 } },
        { code: "dislike", label: "Dislike", meta: { valence: -1 } },
      ],
      instruction: "Choose Like or Dislike, then tap the words that make you feel that way.",
    },
  }),
  stable(F.text, "single_line", "Single-Line Text", "One-line open end.", {
    baseType: "open_text", responseModel: "text", validations: VAL_TEXT,
    capabilities: ["speech_input"],
  }),
  stable(F.text, "multi_line", "Multi-Line Text", "Paragraph answer.", {
    baseType: "long_text", responseModel: "text", validations: VAL_TEXT,
    capabilities: ["speech_input"],
  }),
  stable(F.text, "essay", "Essay / Long Text", "Long-form answer with a minimum length.", {
    baseType: "long_text", responseModel: "text", validations: VAL_TEXT,
    // the threshold has to be in the message: a respondent who types a
    // sentence and is refused with "write a few sentences" has no idea why.
    defaults: { validation: [{ kind: "min_length", value: 100, message: "Please write at least 100 characters." }] },
    presetOf: "text.multi_line",
  }),
  /*
   * PASSWORD (2026-11-07, Excel item 3): Single-Line Text whose characters are masked as they are typed. The
   * Open-End family's picker (Studio, `OPEN_END_PICKER`) offers four types — Single-Line, Multiple-Line, Essay and
   * Password; the content types (email, phone, US state, postal code, date, number, text only, URL) are Validation
   * Rules → Content Type. The other text variants stay registered — every question that uses one, and Intelligent
   * Mode's friendly names ("email", "address"), keep working exactly as before.
   */
  stable(F.text, "password", "Password", "Masked input — the characters are hidden as they are typed.", {
    baseType: "open_text", responseModel: "text", validations: VAL_TEXT,
    defaults: { settings: { masked: true } },
    presetOf: "text.single_line",
  }),
  stable(F.text, "email", "Email", "Validated email address.", {
    baseType: "open_text", responseModel: "text",
    validations: ["required", "email"],
    defaults: { validation: [{ kind: "email" }], settings: { placeholder: "name@example.com" } },
    presetOf: "text.single_line",
  }),
  /*
   * THE SPECIALISED TEXT SUBTYPES NOW SEED THEIR OWN CHECK.
   *
   * Phone, URL and ZIP each seeded a `pattern` rule carrying a regex, which
   * had three consequences the review reported. The Validation panel showed
   * the author an expression instead of "is a phone number". Switching
   * subtype left the previous subtype's expression sitting there, because one
   * pattern rule looks like any other. And a pattern is one rule for the
   * whole world, so there was nowhere to say which country's format applied.
   *
   * Each has a kind of its own now — `phone`, `url`, `zip` — which reads the
   * question's country where there is one. `min_length` / `max_length` are
   * gone from their validation lists: the review asked for that directly
   * ("these fields are not necessary for these specialized inputs"), and a
   * length bound on a postal code is a way to reject a real address.
   */
  stable(F.text, "phone", "Phone Number", "Validated phone number, optionally for a chosen country.", {
    baseType: "open_text", responseModel: "text",
    validations: ["required", "phone"],
    defaults: {
      validation: [{ kind: "phone" }],
      settings: { placeholder: "+1 555 123 4567" },
    },
    presetOf: "text.single_line",
  }),
  stable(F.text, "url", "URL", "Validated web address.", {
    baseType: "open_text", responseModel: "text",
    validations: ["required", "url"],
    defaults: { validation: [{ kind: "url" }], settings: { placeholder: "https://example.com" } },
    presetOf: "text.single_line",
  }),
  stable(F.text, "zip", "ZIP / Postal Code", "Validated postal code, optionally for a chosen country.", {
    baseType: "open_text", responseModel: "text",
    validations: ["required", "zip"],
    defaults: { validation: [{ kind: "zip" }], settings: { placeholder: "Enter ZIP / postal code" } },
    presetOf: "text.single_line",
  }),
  stable(F.text, "regex", "Masked / Regex Text", "Free text constrained by a custom pattern.", {
    baseType: "open_text", responseModel: "text",
    validations: ["required", "pattern", "min_length", "max_length"],
    defaults: { validation: [{ kind: "pattern", value: "", message: "Invalid format." }] },
    presetOf: "text.single_line",
  }),
  stable(F.text, "name", "Name (First / Last)", "Two labeled name fields.", {
    baseType: "text_list", responseModel: "fields",
    capabilities: ["fields", "layout_columns"], validations: ["required"],
    defaults: {
      rows: [
        { code: "first", label: "First Name", fieldType: "text", required: true, flags: [], validation: [] },
        { code: "last", label: "Last Name", fieldType: "text", required: true, flags: [], validation: [] },
      ],
    },
    /* "only two fields … Short Text and fixed … Both fields should be editable so the user can change the field label" */
    fields: { types: ["text"], fixed: true },
    presetOf: "list.text_list",
  }),
  stable(F.text, "address", "Address", "Street / city / state / ZIP field set.", {
    baseType: "text_list", responseModel: "fields",
    capabilities: ["fields", "layout_columns"], validations: ["required"],
    defaults: {
      rows: [
        { code: "street", label: "Street Address", fieldType: "text", required: true, flags: [], validation: [] },
        { code: "city", label: "City", fieldType: "text", required: true, flags: [], validation: [] },
        { code: "state", label: "State / Region", fieldType: "text", required: false, flags: [], validation: [] },
        { code: "zip", label: "ZIP / Postal Code", fieldType: "zip", required: true, flags: [], validation: [] },
      ],
    },
    /* "Allowed field types should be: Short Text, ZIP / Postal Code" — and more address fields may be added */
    fields: { types: ["text", "zip"] },
    presetOf: "list.text_list",
  }),
  stable(F.text, "company", "Company Name", "Single company field.", {
    baseType: "open_text", responseModel: "text", validations: VAL_TEXT,
    defaults: { settings: { placeholder: "Company name" } },
    presetOf: "text.single_line",
  }),
  stable(F.text, "rich_text", "Rich Text", "Formatted-text answer.", {
    baseType: "long_text", renderer: "richtext", responseModel: "text",
    validations: ["required", "min_length", "max_length", "custom_expression"],
    // The answer is sanitized HTML, so the length rules measure the visible
    // text rather than the markup (see validate.ts) — otherwise bolding a
    // word would spend twenty of the respondent's characters on tags.
    defaults: { settings: { placeholder: "Type your answer — use the toolbar to format it." } },
  }),

  /* -------------------------------------------------------------- NUMERIC */
  /*
   * `currency_symbol` is declared here, on the type, because its presets —
   * Currency and Percentage — are the ones that use it, and a preset may not
   * unlock what its parent lacks. A plain Numeric Open End can therefore take
   * a symbol too, which is the right answer for a question measured in kg, £
   * or hours and was the other half of "the five numeric subtypes look the
   * same": there was no way to say what the number was OF.
   */
  stable(F.numeric, "open", "Numeric Open End", "Any number — set the range, whole or decimal, and whether negatives are allowed.", {
    baseType: "numeric", responseModel: "numeric",
    capabilities: ["numeric_bounds", "currency_symbol"], validations: VAL_NUM,
    numberInput: { format: true, sign: true },
  }),
  stable(F.numeric, "integer", "Integer", "Whole numbers only.", {
    baseType: "numeric", responseModel: "numeric",
    capabilities: ["numeric_bounds"], validations: VAL_NUM,
    numberInput: { format: true, sign: true },
    defaults: { validation: [{ kind: "integer" }] },
    presetOf: "numeric.open",
  }),
  /*
   * Currency and Percentage now SEED THE SYMBOL that makes them recognisable.
   * Until this they were Numeric Open End with a different minimum, which is
   * why the review could not tell the five numeric subtypes apart: a currency
   * question showed no currency and a percentage question showed no per cent
   * sign. `currency_symbol` is the capability that puts the dropdown and the
   * left/right choice in the editor.
   */
  stable(F.numeric, "currency", "Currency", "Monetary amount with a currency symbol.", {
    baseType: "numeric", responseModel: "numeric",
    capabilities: ["numeric_bounds", "currency_symbol"], validations: VAL_NUM,
    numberInput: { symbol: "choose", format: true },
    defaults: { settings: { minValue: 0, placeholder: "0.00", currencyCode: "USD", symbolSide: "left" } },
    presetOf: "numeric.open",
  }),
  stable(F.numeric, "percentage", "Percentage", "0–100 value, shown with a per cent sign.", {
    baseType: "numeric", responseModel: "numeric",
    capabilities: ["numeric_bounds", "currency_symbol"], validations: VAL_NUM,
    numberInput: { symbol: "fixed", fixedSymbol: "%", format: true },
    defaults: { settings: { minValue: 0, maxValue: 100, currencySymbol: "%", symbolSide: "right" } },
    presetOf: "numeric.open",
  }),
  /*
   * A quantity that looks like one. The review said it "currently looks very
   * similar to other numeric question types" and asked for a dedicated input
   * — a stepper, or a unit label, or both. It gets both, seeded on.
   */
  stable(F.numeric, "quantity", "Quantity", "Non-negative whole number with − / + steppers.", {
    baseType: "numeric", responseModel: "numeric",
    capabilities: ["numeric_bounds", "currency_symbol"], validations: VAL_NUM,
    numberInput: { unit: true, stepper: true, format: true },
    defaults: { settings: { minValue: 0, stepper: true, step: 1, unitLabel: "items" }, validation: [{ kind: "integer" }] },
    presetOf: "numeric.open",
  }),
  /*
   * HOW LONG (audit 2026-10-16, QT-12): one duration, typed as hours, minutes
   * and seconds, stored as whole SECONDS on a numeric question — so it sums,
   * averages, bands and exports like any number, and min/max (in seconds)
   * are the numeric bounds every other numeric question has.
   */
  stable(F.numeric, "duration", "Duration", "How long — hours, minutes and seconds, stored as seconds.", {
    baseType: "numeric", renderer: "duration", responseModel: "numeric",
    capabilities: ["numeric_bounds"], validations: VAL_NUM,
    defaults: { settings: { minValue: 0, durationParts: "hms" } },
  }),
  stable(F.numeric, "slider", "Number Slider", "Numeric input as a slider.", {
    baseType: "slider", responseModel: "numeric",
    capabilities: ["numeric_bounds", "scale_labels"], validations: VAL_NUM,
    supersededBy: "slider.single",
  }),
  /*
   * RETIRED. "All three have almost the same functionality and preview, with
   * only the Percentage Slider displaying a percentage sign" — and that sign
   * was a default end label. It also dropped `numeric_bounds` from its own
   * capabilities while its defaults set a minimum and a maximum, so its
   * editor hid the very fields it had filled in.
   */
  stable(F.numeric, "percentage_slider", "Percentage Slider", "0–100 slider.", {
    baseType: "slider", responseModel: "numeric",
    capabilities: ["numeric_bounds", "scale_labels"], validations: VAL_NUM,
    defaults: { settings: { minValue: 0, maxValue: 100, sliderRightLabel: "100%" } },
    supersededBy: "slider.single",
  }),
  /*
   * S5c (SM-07): ADAPTIVE GABOR–GRANGER — one "would you buy at <price>?" at a time, up after yes, down after no,
   * stopping at the first boundary (engine priceLadder.ts). The answer is the highest price accepted (0 = none),
   * a plain numeric the pricing analysis reads with method gabor_granger, ladder: true.
   */
  stable(F.numeric, "price_ladder", "Price Ladder (adaptive Gabor–Granger)", "Would you buy at this price? Yes moves up the ladder, no moves down — the answer is the highest price accepted.", {
    baseType: "numeric", renderer: "priceladder", responseModel: "numeric",
    capabilities: ["numeric_bounds"], validations: ["required", "custom_expression"],
    builder: { hide: ["bounds"] },
    defaults: {
      settings: { minValue: 0, maxValue: 1_000_000, priceLadder: { prices: [5, 10, 15, 20, 25], start: "middle", yesLabel: "Yes, I would buy it", noLabel: "No" } },
      instruction: "Answer for each price shown.",
    },
  }),
  stable(F.numeric, "numeric_range", "Numeric Range", "A from–to pair of numbers.", {
    // Two labelled numeric fields — exactly what a numeric list stores — so
    // the pair exports as VAR_from / VAR_to and needs no new response model.
    baseType: "numeric_list", renderer: "numrange", responseModel: "fields",
    capabilities: ["fields", "numeric_bounds"], validations: ["required"],
    defaults: {
      rows: [
        { code: "from", label: "From", fieldType: "number" },
        { code: "to", label: "To", fieldType: "number" },
      ],
      settings: { rangePair: true },
    },
    /* a from–to pair is two fields of a range-shaped kind, and exactly two */
    fields: { types: ["number", "decimal", "integer", "date", "time", "hours"], fixed: true, sameType: true },
  }),

  /* ----------------------------------------------------------------- LIST */
  /*
   * STARTER FIELDS, ONE BY ONE (07-10 review, Suraj #3). These two used to
   * arrive with no fields, which drew the older numbered list — N identical
   * boxes made by an "item count", with one Required for all of them and no
   * way to make a single box required. They now arrive with three ordinary
   * fields, each with its own label, type and Required / Optional, and
   * "+ field" adds one more at a time.
   */
  stable(F.list, "text_list", "Open Text List", "Labeled text fields, one variable per row.", {
    withdrawn: true,
    baseType: "text_list", responseModel: "fields",
    capabilities: ["fields", "layout_columns"], validations: ["required"],
    defaults: { rows: [1, 2, 3].map((n) => ({ code: `f${n}`, label: `Item ${n}`, fieldType: "text" })) },
  }),
  stable(F.list, "numeric_list", "Numeric List", "Labeled numeric fields.", {
    withdrawn: true,
    baseType: "numeric_list", responseModel: "fields",
    capabilities: ["fields", "layout_columns"], validations: ["required"],
    defaults: { rows: [1, 2, 3].map((n) => ({ code: `f${n}`, label: `Item ${n}`, fieldType: "number" })) },
    /* "only numeric field types should be available: Number, Decimal, Integer" */
    fields: { types: ["number", "decimal", "integer"] },
  }),
  stable(F.list, "mixed", "Multi-Field List / Custom Form", "Rows mixing text, email, currency, date… any field type per row.", {
    baseType: "text_list", responseModel: "fields",
    capabilities: ["fields", "layout_columns"], validations: ["required"],
    supersededBy: "list.text_list",
  }),
  stable(F.list, "ranking", "Ranking List", "Tap-to-rank ordered list.", {
    supersededBy: "ranking.click",
    baseType: "ranking", responseModel: "rank_order",
    capabilities: ["options", "sorting", "randomization", "carry_forward", "list_logic"],
    validations: ["required", "min_selections", "max_selections"],
  }),
  stable(F.list, "carry_forward", "Carry-Forward List", "Options pulled from an earlier question's selections.", {
    baseType: "multi_select", responseModel: "multiple_choice",
    capabilities: CAP_MULTI, validations: VAL_MULTI,
    defaults: { instruction: "Configure the source under Carry-forward in the right panel." },
    supersededBy: "multi_select.checkbox",
  }),
  stable(F.list, "dynamic_list", "Dynamic List", "Respondent adds rows as needed.", {
    withdrawn: true,
    baseType: "repeating_group", renderer: "dynamiclist", responseModel: "fields",
    capabilities: ["fields"], validations: ["required"],
    defaults: {
      // one field per entry: the list is a column of single values
      rows: [{ code: "item", label: "Item", fieldType: "text", required: true }],
      settings: { minRepeats: 1, maxRepeats: 10 },
    },
  }),
  stable(F.list, "editable_table", "Editable Table", "Spreadsheet-style entry grid — set each column's title, type and validation.", {
    withdrawn: true,
    baseType: "custom_table", renderer: "spreadsheet", responseModel: "cells",
    /* `randomization`: "Randomize rows (if applicable)" — the right panel's row randomization */
    capabilities: ["rows", "columns", "randomization"], validations: ["required"],
    /* the cell types the table draws; a number column takes whole-number and currency options in the Columns editor */
    columnTypes: ["text", "longtext", "numeric", "date", "time", "dropdown", "checkbox"],
    defaults: {
      rows: [1, 2, 3].map((n) => ({ code: String(n), label: `Row ${n}` })),
      columns: [
        { id: "c1", label: "Item", responseType: "text" },
        { id: "c2", label: "Detail", responseType: "text" },
        { id: "c3", label: "Amount", responseType: "numeric" },
      ],
      instruction: "Tab or the arrow keys move between cells; Enter moves down.",
    },
  }),

  /* --------------------------------------------------------------- MATRIX */
  stable(F.matrix, "single", "Single-Select Matrix", "Statements down the side, response choices across the top — one answer per row.", {
    baseType: "matrix_single", responseModel: "per_row",
    capabilities: ["rows", "options", "randomization", "carry_forward"],
    validations: ["required"],
    optionsLabel: "Columns",
    optionsHint: "Each entry is one column of the grid — the response choices a respondent picks between, one per row.",
  }),
  stable(F.matrix, "multi", "Multi-Select Matrix", "Multiple answers per row, exclusive-aware.", {
    baseType: "matrix_multi", responseModel: "per_row",
    capabilities: ["rows", "options", "randomization", "carry_forward", "exclusive_options"],
    validations: ["required", "min_selections", "max_selections"],
    optionsLabel: "Columns",
    optionsHint: "Each entry is one column of the grid; respondents may tick more than one per row.",
  }),
  /*
   * LIKERT, RATING AND SINGLE-SELECT ARE THREE DIFFERENT QUESTIONS AGAIN.
   *
   * They were one renderer with three option presets, and both reviews said
   * so: "all four are displaying essentially the same preview", and then
   * "Single Select Matrix, Likert Matrix and Rating Matrix (1–5) look very
   * similar in Preview/Test Survey — they should have clearly different
   * structures and visual presentation based on their purpose".
   *
   * They now differ where the respondent can see it. A Likert grid draws its
   * agreement scale as a labelled, colour-graded band running disagree →
   * agree; a Rating grid draws numbered scale points rather than a column of
   * words. Both still store one code per row through `matrix_single`, so
   * every export, condition, quota and pipe that reads them is untouched —
   * which is also why they remain presets rather than separate types.
   */
  /*
   * NOT PRESETS ANY MORE, and that is the whole point of the change. A preset
   * must share its parent's renderer — it is the same question with different
   * starting values — and these two were exactly that, which is why all three
   * grids previewed identically and both reviews said so. Giving them a
   * renderer of their own is what makes them different questions; they keep
   * `matrix_single` and `per_row`, so the answer, the exports and every
   * condition that reads them are unchanged.
   */
  stable(F.matrix, "likert", "Likert Matrix", "Agreement scale across the columns — disagree to agree, colour-graded.", {
    baseType: "matrix_single", renderer: "likert", responseModel: "per_row",
    capabilities: ["rows", "options", "randomization", "carry_forward"],
    validations: ["required"],
    optionsLabel: "Columns (the Likert scale)",
    optionsHint: "The scale points, left to right — these are the grid's columns.",
    defaults: {
      options: [
        { code: 1, label: "Strongly disagree" }, { code: 2, label: "Disagree" },
        { code: 3, label: "Neither agree nor disagree" },
        { code: 4, label: "Agree" }, { code: 5, label: "Strongly agree" },
      ],
    },
  }),
  /*
   * 07-10 review (Prince #1): Rows, then Columns, then the Rating scale &
   * labels block (Numbers or Text labels, 1–3 … 1–10), then display settings;
   * the preview is a grid with the points as aligned column headers.
   */
  stable(F.matrix, "rating", "Rating Matrix (1–5)", "Numbered rating points across the columns.", {
    baseType: "matrix_single", renderer: "ratingmatrix", responseModel: "per_row",
    capabilities: ["rows", "options", "randomization", "carry_forward"],
    validations: ["required"],
    optionsLabel: "Columns (the rating scale)",
    optionsHint: "The rating points, left to right — set the range and the header words in Rating scale & labels below.",
    builder: { rowsFirst: true },
    defaults: {
      options: [1, 2, 3, 4, 5].map((n) => ({ code: n, label: String(n) })),
    },
  }),
  /*
   * NUMERIC / TEXT / DROPDOWN MATRICES ARE CELL GRIDS, NOT ONE-VALUE-PER-ROW.
   *
   * "If the user wants to create a Numeric Matrix with 4 columns … the
   * builder indicates that multiple columns have been added. However, the
   * additional columns are not actually displayed." They could not be: the
   * `matrix_numeric` base type stores ONE value per row, so a second column
   * had nowhere to go. These three are now the `composite` cell grid that
   * Mixed-Type Matrix and Constant-Sum Matrix already use — the same editor,
   * the same renderer, the same per-column min/max — narrowed by
   * `columnTypes` to the field types their name promises, which is the other
   * half of the same report ("the column type should automatically be set to
   * Numeric … remove all other options from the column-type dropdown").
   *
   * Questions already programmed keep the base type stored on them and go on
   * rendering exactly as before; a variant's baseType is read at creation.
   */
  /*
   * The bounds are PER COLUMN here, not per question — "if Numeric Matrix is
   * configured with Min = 0 and Max = 100, values below 0 or above 100 should
   * not be accepted … the validation should be applied consistently to every
   * relevant row/column response". A cell grid's min and max live on the
   * column (ColumnEditor's min/max inputs), which the validator already
   * checks for every visible row; a question-level pair would have had
   * nothing to apply itself to.
   */
  stable(F.matrix, "numeric", "Numeric Matrix", "A number in every cell — rows × numeric columns, each with its own min and max.", {
    baseType: "composite", responseModel: "cells",
    capabilities: ["rows", "columns", "randomization", "carry_forward"],
    validations: ["required"],
    columnTypes: ["numeric"],
    defaults: {
      rows: [1, 2, 3].map((n) => ({ code: String(n), label: `Item ${n}` })),
      columns: [{ id: "c1", label: "Amount", responseType: "numeric" }],
    },
    presetOf: "matrix.mixed",
  }),
  stable(F.matrix, "text", "Text Matrix", "A written answer in every cell — rows × text columns.", {
    baseType: "composite", responseModel: "cells",
    capabilities: ["rows", "columns", "randomization", "carry_forward"],
    validations: ["required"],
    columnTypes: ["text", "longtext"],
    defaults: {
      rows: [1, 2, 3].map((n) => ({ code: String(n), label: `Item ${n}` })),
      columns: [{ id: "c1", label: "Comment", responseType: "text" }],
    },
    presetOf: "matrix.mixed",
  }),
  stable(F.matrix, "dropdown", "Dropdown Matrix", "A dropdown in every cell — rows × dropdown columns.", {
    baseType: "composite", responseModel: "cells",
    capabilities: ["rows", "columns", "randomization", "carry_forward"],
    validations: ["required"],
    columnTypes: ["dropdown", "multi_dropdown"],
    defaults: {
      rows: [1, 2, 3].map((n) => ({ code: String(n), label: `Item ${n}` })),
      columns: [{
        id: "c1", label: "Choice", responseType: "dropdown",
        options: [1, 2, 3].map((n) => ({ code: n, label: `Choice ${n}` })),
      }],
    },
    presetOf: "matrix.mixed",
  }),
  /*
   * The one grid that keeps the whole field-type list, and deliberately:
   * "it is acceptable for the Mixed-Type Matrix to show the complete
   * field-type dropdown because its purpose is to support different response
   * types within the same matrix."
   */
  stable(F.matrix, "mixed", "Mixed-Type Matrix (Composite)", "Each column its own response type, variable and validation.", {
    withdrawn: true,
    baseType: "composite", responseModel: "cells",
    capabilities: ["rows", "columns", "randomization", "carry_forward"], validations: ["required"],
  }),
  /*
   * "If the user selects this specific subtype, the purpose already indicates
   * that the rows should be randomized" — so it arrives randomizing, instead
   * of arriving identical to a plain matrix with a toggle the author still
   * has to find. `randomizeRowCount` is the "Randomize first N rows" the same
   * note asked for; unset means all of them.
   */
  stable(F.matrix, "random_rows", "Matrix with Randomized Rows", "Single-select matrix that shuffles its rows for every respondent.", {
    withdrawn: true,
    baseType: "matrix_single", responseModel: "per_row",
    capabilities: ["rows", "options", "randomization", "carry_forward"], validations: ["required"],
    optionsLabel: "Columns",
    optionsHint: "Each entry is one column of the grid — the response choices.",
    /*
     * 07-10 review (Suraj #2): this used to seed `settings.randomizeRows`, a
     * setting nothing in the engine reads — the preset promised shuffled rows
     * and every respondent saw them in programmed order. Rows are shuffled by
     * the question's `randomization`, the same model the Randomization panel
     * edits, so that is what the preset switches on (seeded per respondent;
     * anchored rows stay put). Older questions carrying the dead setting are
     * migrated on parse (`normalizeLegacyRowRandomization`).
     */
    defaults: { randomization: { enabled: true, scope: "rows", method: "shuffle" } },
    presetOf: "matrix.single",
  }),
  /*
   * A BIPOLAR SCALE, NOT A RADIO GRID. "In Preview, the question mainly
   * appears like a standard Radio Button/Single Select Matrix, which does not
   * clearly represent a Semantic Differential scale … a respondent should see
   * the two opposite labels at the ends of the scale and select one point
   * between them." Each row carries its own pair, written "Left | Right";
   * the columns are the scale points between them.
   */
  stable(F.matrix, "semantic", "Semantic Differential", "Opposing adjectives at each end of every row — write rows as \"Cheap | Expensive\".", {
    baseType: "matrix_single", renderer: "semantic", responseModel: "per_row",
    capabilities: ["rows", "options", "randomization", "carry_forward"],
    validations: ["required"],
    optionsLabel: "Scale points (columns)",
    optionsHint: "The points between the two adjectives — add or remove entries for a 5, 7 or 9-point scale.",
    defaults: {
      options: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ code: n, label: String(n) })),
      rows: [
        { code: "r1", label: "Expensive | Affordable" },
        { code: "r2", label: "Difficult | Easy" },
        { code: "r3", label: "Poor | Excellent" },
      ],
      instruction: "For each pair, pick the point closest to your view.",
    },
  }),
  /*
   * "Remove the Columns section from Slider Matrix … keep the configuration
   * focused on Rows, Minimum, Maximum, Step and a Labels section." The
   * columns section is gone with the phantom-column fix; `scale_labels` is
   * the Labels section, and every row draws its own slider.
   */
  /*
   * SLIDER MATRIX IS THE TRADITIONAL GRID; MULTI-ATTRIBUTE IS THE RICH ONE.
   *
   * "The Slider Matrix and Multi-Attribute Slider currently look and behave
   * very similarly … there is not enough difference between the two to
   * understand when each should be used", with the distinction the review
   * itself drew: "Slider Matrix: a traditional matrix where each row has its
   * own independent slider using the same scale. Multi-Attribute Slider: a
   * more advanced slider question … with additional attribute-level
   * configuration."
   *
   * That is exactly what the two layouts already are — `grid` is
   * label | slider | value under one pair of end labels, `stack` gives every
   * attribute its own labelled slider and readout — so the difference is kept
   * and made real, not removed. (An earlier pass at this brief set both to
   * `stack`, which would have made them identical again; g2.test.ts caught
   * it.) The Columns section this one should never have had goes with the
   * phantom-column fix, and `scale_labels` is the Labels section asked for.
   */
  stable(F.matrix, "slider_matrix", "Slider Matrix", "A traditional grid: one slider per row, all on the same scale.", {
    baseType: "matrix_numeric", renderer: "slidermatrix", responseModel: "per_row",
    capabilities: ["rows", "numeric_bounds", "scale_labels", "randomization", "carry_forward"],
    validations: ["required", "min_value", "max_value"],
    defaults: {
      settings: { sliderLayout: "grid", minValue: 0, maxValue: 10, step: 1 },
      rows: [
        { code: "r1", label: "Quality" },
        { code: "r2", label: "Price" },
        { code: "r3", label: "Design" },
      ],
    },
  }),
  /*
   * "The Builder … allows the user to enter arbitrary values in the Minimum
   * and Maximum fields, such as 100 or 500. However, the Preview currently
   * displays only 10 stars." `scale` is the bound the editor now enforces, so
   * the configured star count and the drawn star count cannot disagree.
   */
  stable(F.matrix, "star_matrix", "Star Rating Matrix", "Stars per row — the star count follows the configured range.", {
    baseType: "matrix_numeric", renderer: "starmatrix", responseModel: "per_row",
    capabilities: ["rows", "numeric_bounds", "randomization", "carry_forward"],
    validations: ["required", "min_value", "max_value"],
    defaults: { settings: { minValue: 1, maxValue: 5 } },
    scale: SCALE_SYMBOLS,
  }),
  /**
   * Each ROW spreads `settings.sumTarget` across the COLUMNS — "split 100
   * points between the brands, for every attribute". The cells are an
   * ordinary composite, so variables, piping and the CSV layout are the ones
   * the Mixed-Type Matrix already exports; `settings.rowSum` is what tells
   * the validator to hold each row to the target (see validate.ts).
   */
  /*
   * "The column-type dropdown should be restricted to Numeric only, because
   * Constant Sum requires numeric values", and the starter columns ship with
   * the question so the preview never opens on "NO column configured —
   * respondents see three starter columns, create them for editing", which
   * the review read as an error rather than as a default.
   */
  stable(F.matrix, "constant_sum", "Constant-Sum Matrix", "Every row's numbers must total the target.", {
    baseType: "composite", renderer: "summatrix", responseModel: "cells",
    capabilities: ["rows", "columns", "sum", "randomization", "carry_forward"],
    validations: ["required"],
    columnTypes: ["numeric"],
    defaults: {
      // composite is not row-driven, so this variant brings its own rows
      rows: [1, 2, 3].map((n) => ({ code: String(n), label: `Attribute ${n}` })),
      // same ids as the runtime's fallbackSumColumns, so a table authored before
      // this existed and one created now store cells under the same keys
      columns: [1, 2, 3].map((n) => ({ id: `c${n}`, label: `Column ${n}`, responseType: "numeric", min: 0 })),
      settings: { rowSum: true, sumTarget: 100, sumTotalPosition: "horizontal" },
      instruction: "Split the total across the columns — every row must reach the target.",
    },
  }),
  /*
   * "The Options section is not the most suitable configuration for a Drag
   * and Drop Matrix … the items that respondents drag should be configured as
   * draggable items, while the Columns should define the categories/drop
   * zones." Rows are the draggable items and the option list IS the set of
   * drop zones, so this is the rename plus the starter categories.
   */
  stable(F.matrix, "dragdrop_matrix", "Drag-and-Drop Matrix", "Drag each row item into one of the column categories.", {
    baseType: "matrix_single", renderer: "dragmatrix", responseModel: "per_row",
    capabilities: ["rows", "options", "randomization", "carry_forward"],
    validations: ["required"],
    optionsLabel: "Column categories (drop zones)",
    optionsHint: "Each entry is a category the respondent can drop an item into.",
    defaults: {
      rows: ["Product A", "Product B", "Product C", "Product D"].map((label, i) => ({ code: String(i + 1), label })),
      options: [
        { code: 1, label: "Very important" }, { code: 2, label: "Important" },
        { code: 3, label: "Neutral" }, { code: 4, label: "Not important" },
      ],
      instruction: "Drag each item into a category — or tap the item, then the category.",
    },
  }),

  /* -------------------------------------------------------------- RANKING */
  // The three ranking variants differ by `settings.rankMode`, which the
  // renderer and the validator both read — without it they were three labels
  // over one identical tap-to-rank behaviour.
  stable(F.ranking, "click", "Click-to-Rank", "Tap items in order; rank as many as you like.", {
    baseType: "ranking", responseModel: "rank_order",
    capabilities: ["options", "sorting", "randomization", "carry_forward", "list_logic", "min_max_selections"],
    validations: ["required", "min_selections", "max_selections"],
    defaults: { settings: { rankMode: "click" } },
  }),
  /*
   * RETIRED. "Rank All allows respondents to rank all options, while Click to
   * Rank can achieve the same functionality when no minimum or maximum
   * validation is applied." The defaults carry the difference — `rankMode`
   * and the instruction — and they are applied to the question at creation,
   * so a Rank All question keeps ranking everything after the rewrite.
   */
  stable(F.ranking, "rank_all", "Rank All Items", "Every item must receive a rank.", {
    baseType: "ranking", responseModel: "rank_order",
    capabilities: ["options", "sorting", "randomization", "carry_forward", "list_logic"],
    validations: ["required"],
    defaults: { settings: { rankMode: "all" }, instruction: "Please rank every item." },
    supersededBy: "ranking.click",
  }),
  /*
   * RETIRED. "Setting Max = 3 already allows respondents to rank only the top
   * 3 options, which is the same functionality as Rank Top N = 3." It is —
   * `rankMode: "top_n"` plus `maxSelections`, both stored on the question.
   */
  stable(F.ranking, "top_n", "Rank Top N", "Respondents rank only their best N items and leave the rest unranked — \"rank your top 3 of 10\".", {
    baseType: "ranking", responseModel: "rank_order",
    capabilities: ["options", "sorting", "randomization", "carry_forward", "list_logic", "min_max_selections"],
    validations: ["required", "min_selections", "max_selections"],
    defaults: { settings: { rankMode: "top_n", maxSelections: 3 }, instruction: "Rank your top 3." },
    supersededBy: "ranking.click",
  }),
  stable(F.ranking, "image", "Image Ranking", "Rank images by tapping them in order.", {
    baseType: "image_ranking", responseModel: "rank_order",
    capabilities: ["options", "images", "randomization", "carry_forward"], validations: ["required"],
    defaults: { settings: { zoom: "click" } },
  }),
  /*
   * RETIRED FROM RANKING, not from the product: the same question now lives
   * in its own MaxDiff / Best–Worst family (`maxdiff.best_worst`). Surveys
   * that already name `ranking.best_worst` keep resolving through
   * `supersededBy` to the identical definition, so nothing programmed breaks.
   */
  stable(F.ranking, "best_worst", "Best–Worst (MaxDiff)", "Best/worst tasks from a generated MaxDiff design.", {
    baseType: "maxdiff_task", responseModel: "tasks",
    capabilities: ["design_ref"], validations: [],
    supersededBy: "maxdiff.best_worst",
  }),
  stable(F.maxdiff, "best_worst", "Best–Worst (MaxDiff)", "Best/worst tasks from a generated MaxDiff design (Design Generators tab).", {
    baseType: "maxdiff_task", responseModel: "tasks",
    capabilities: ["design_ref"], validations: [],
  }),
  stable(F.ranking, "drag", "Drag-and-Drop Ranking", "Drag items into order (arrow buttons on touch).", {
    baseType: "ranking", renderer: "dragrank", responseModel: "rank_order",
    capabilities: ["options", "sorting", "randomization", "carry_forward", "list_logic"],
    validations: ["required"],
  }),
  /*
   * Tournament and bucket ranking both store an ordinary rank_order array, so
   * logic, piping, exports and VAR_<code> rank positions see nothing new.
   *
   * Both default to `rankMode: "top_n"`, which with no `maxSelections` is
   * exactly "rank everything" — and the moment the author caps the list
   * ("stop after top 3", "rank your top 3") completeness follows the cap
   * instead of demanding a rank nobody was ever asked for.
   */
  /*
   * "For Pairwise / Tournament Ranking, add an Image option so that
   * respondents can compare items visually … the system should allow the user
   * to configure whether the comparison is based on text, images, or
   * products." An option already carries an image URL and a description; the
   * capability is what lets the editor offer them, and the `tournament`
   * renderer draws whichever the author fills in.
   */
  stable(F.ranking, "tournament", "Pairwise / Tournament Ranking", "Repeated A-vs-B duels — text, images or product cards — and binary insertion turns the answers into a full ranking.", {
    baseType: "ranking", renderer: "tournament", responseModel: "rank_order",
    capabilities: ["options", "images", "randomization", "carry_forward", "list_logic"],
    validations: ["required"],
    defaults: {
      settings: { rankMode: "top_n" },
      options: [
        { code: 1, label: "Price" }, { code: 2, label: "Quality" },
        { code: 3, label: "Speed" }, { code: 4, label: "Service" },
      ],
      instruction: "Pick the one you prefer in each pair.",
    },
  }),
  /*
   * NAMED BUCKETS, AND RULES ABOUT WHAT MAY GO IN THEM.
   *
   * It drew numbered rank slots and nothing else, so "if the user creates 15
   * options, they should be able to create 15 buckets and place the options
   * into those buckets" had no way to be said. The ROWS are now the buckets —
   * an author names them, or leaves them empty for the numbered slots this
   * always drew — and the bucket rules live in settings, where the renderer
   * and the validator both read them.
   */
  stable(F.ranking, "buckets", "Bucket Ranking", "Drag items into named buckets or numbered rank slots, under rules you set.", {
    baseType: "ranking", renderer: "rankbuckets", responseModel: "rank_order",
    capabilities: ["options", "rows", "sorting", "randomization", "carry_forward", "list_logic", "min_max_selections"],
    validations: ["required", "min_selections", "max_selections"],
    optionsLabel: "Items to rank",
    optionsHint: "The things a respondent places into buckets.",
    defaults: {
      settings: { rankMode: "top_n", bucketMaxItems: 1, bucketRequireAll: false },
      options: [
        { code: 1, label: "Price" }, { code: 2, label: "Quality" },
        { code: 3, label: "Speed" }, { code: 4, label: "Service" },
      ],
      rows: [
        { code: "b1", label: "Most important" },
        { code: "b2", label: "Important" },
        { code: "b3", label: "Less important" },
        { code: "b4", label: "Least important" },
      ],
      instruction: "Put each item in a bucket.",
    },
  }),

  /* ---------------------------------------------------------------- SLIDER */
  /*
   * One slider, with a unit. The review retired Percentage Slider and
   * Discrete Slider into this one and asked for "a unit/symbol toggle in
   * Single Slider so the programmer can optionally add %, points, or other
   * symbols" — `currency_symbol` is that toggle, the same one the numeric
   * questions use, so there is one place to set a symbol in the product.
   */
  /*
   * "For the Single Slider subtype, remove Currency, Type a Symbol and Symbol
   * Side — these settings are not required for a standard slider." A slider
   * that reads 0 … 10 does not want a £ in front of it, and the control was
   * three rows of builder that never changed the preview.
   *
   * And the range is now the range the builder shows: "the Minimum and
   * Maximum fields in the Framing Builder are currently empty, even though
   * the Preview automatically shows 0–100 … for a standard Single Slider the
   * default range should preferably be 0–10". Both ends ship as defaults, so
   * the two can never open disagreeing.
   */
  stable(F.slider, "single", "Single Slider", "One continuous slider between two labelled ends.", {
    baseType: "slider", responseModel: "numeric",
    capabilities: ["numeric_bounds", "scale_labels"], validations: VAL_NUM,
    defaults: { settings: { minValue: 0, maxValue: 10, step: 1 } },
  }),
  /* RETIRED. Single Slider with `step: 1` — the review counted it as one of
     the three sliders that are one slider, and it is. */
  stable(F.slider, "discrete", "Discrete Slider", "Slider snapping to whole steps.", {
    baseType: "slider", responseModel: "numeric",
    capabilities: ["numeric_bounds", "scale_labels"], validations: VAL_NUM,
    defaults: { settings: { step: 1 } },
    supersededBy: "slider.single",
  }),
  stable(F.slider, "stars", "Star Rating", "1–N stars stored as a numeric score (up to 10).", {
    baseType: "numeric", renderer: "stars", responseModel: "numeric",
    capabilities: ["numeric_bounds"], validations: VAL_NUM,
    defaults: { settings: { minValue: 1, maxValue: 5 } },
    scale: SCALE_SYMBOLS,
  }),
  /*
   * "Emoji Rating should support a clear 10-point scale", with the faces
   * running 😡 → 🤩 and the author free to relabel any point. The face row is
   * drawn from the effective scale, so 1–5 gives five faces and 1–10 ten.
   */
  stable(F.slider, "emoji", "Emoji / Smiley Rating", "Emoji scale; the face count follows min–max (up to 10).", {
    baseType: "numeric", renderer: "emoji", responseModel: "numeric",
    capabilities: ["numeric_bounds"], validations: VAL_NUM,
    defaults: { settings: { minValue: 1, maxValue: 5 } },
    scale: SCALE_SYMBOLS,
  }),
  /*
   * A NUMERIC RANGE, NOT TWO FORM FIELDS. The builder offered From and To as
   * full field rows with the whole type dropdown — "most of these field types
   * are not relevant to a Dual Range Slider … a Dual Range Slider should use
   * a numeric value for both slider handles" — and the range itself was
   * invisible in the builder while the preview drew 0–100 regardless.
   *
   * `fields.fixed` stops the pair becoming a triple, `fields.types` holds
   * both ends numeric, and the range/step/handle defaults are on the question
   * from the moment it is created, so the builder and the preview agree.
   */
  stable(F.slider, "dual", "Dual / Range Slider", "Two handles selecting a from–to range on one numeric scale.", {
    // The same from–to pair as numeric.numeric_range, dragged instead of
    // typed: one response model, one export layout, two presentations.
    baseType: "numeric_list", renderer: "rangeslider", responseModel: "fields",
    capabilities: ["numeric_bounds", "scale_labels"], validations: ["required"],
    fields: { types: ["number"], fixed: true },
    defaults: {
      rows: [
        { code: "from", label: "From", fieldType: "number" },
        { code: "to", label: "To", fieldType: "number" },
      ],
      settings: {
        rangePair: true, minValue: 0, maxValue: 100, step: 1,
        rangeFromDefault: 20, rangeToDefault: 80, showSelectedValues: true,
      },
    },
  }),
  stable(F.slider, "vertical", "Vertical Slider", "Vertical orientation.", {
    baseType: "slider", renderer: "vslider", responseModel: "numeric",
    capabilities: ["numeric_bounds", "scale_labels"], validations: VAL_NUM,
    defaults: { settings: { minValue: 0, maxValue: 100, step: 1, orientation: "vertical" } },
  }),
  /*
   * The richer of the two slider grids — "a more advanced slider question
   * designed specifically for comparing/evaluating multiple attributes, with
   * additional attribute-level configuration". `stack` gives every attribute
   * its own labelled slider and its own readout, against Slider Matrix's
   * single shared header row; `currency_symbol` is the review's "Scale Type —
   * Number / Percentage / Custom".
   */
  stable(F.slider, "multi_attribute", "Multi-Attribute Slider", "Each attribute its own labelled slider and readout — for comparing several at once.", {
    withdrawn: true,
    // Rows are the attributes; a number per row is what a numeric matrix
    // stores, so required-per-row, exports and VAR_<row> all come for free.
    baseType: "matrix_numeric", renderer: "slidermatrix", responseModel: "per_row",
    capabilities: ["rows", "numeric_bounds", "scale_labels", "randomization", "carry_forward"],
    validations: ["required", "min_value", "max_value"],
    defaults: {
      rows: [
        { code: "r1", label: "Price" },
        { code: "r2", label: "Quality" },
        { code: "r3", label: "Service" },
      ],
      settings: { minValue: 0, maxValue: 100, step: 1, sliderLayout: "stack", showSelectedValues: true },
    },
    presetOf: "matrix.slider_matrix",
  }),
  stable(F.slider, "allocation_slider", "Allocation Slider", "Sliders that must total 100.", {
    baseType: "allocation", renderer: "sliderallocation", responseModel: "allocation",
    capabilities: ["options", "sum", "carry_forward", "list_logic"],
    validations: ["required", "sum_equals", "sum_max", "sum_min"],
    defaults: {
      options: [
        { code: 1, label: "Option A" }, { code: 2, label: "Option B" }, { code: 3, label: "Option C" },
      ],
      settings: { sumTarget: 100, sumUnit: " %" },
    },
    supersededBy: "allocation.slider_allocation",
  }),

  /* ---------------------------------------------------------------- IMAGE */
  stable(F.image, "choice", "Image Choice", "Pick one image.", {
    baseType: "image_select", responseModel: "single_choice",
    capabilities: [...CAP_SINGLE, "images"], validations: VAL_SINGLE,
    defaults: { settings: { zoom: "click", maxSelections: 1 } },
    supersededBy: "single_select.image",
  }),
  stable(F.image, "grid", "Image Grid (Multi)", "Pick several images.", {
    baseType: "image_select", responseModel: "multiple_choice",
    capabilities: [...CAP_MULTI, "images"], validations: VAL_MULTI,
    defaults: { settings: { zoom: "click", maxSelections: 99 } },
    supersededBy: "multi_select.image",
  }),
  stable(F.image, "ranking", "Image Ranking", "Rank images in order.", {
    baseType: "image_ranking", responseModel: "rank_order",
    capabilities: ["options", "images", "randomization"], validations: ["required"],
    supersededBy: "ranking.image",
  }),
  stable(F.image, "hotspot", "Image Hotspot / Click Points", "Respondents click up to N points on a stimulus image; X/Y coordinates are captured.", {
    baseType: "hotspot", renderer: "hotspotclick", responseModel: "coordinates",
    /* options = TAGS a click can carry ("what do you like here?"), optional — none is a plain click (December 2026, P1) */
    capabilities: ["options", "min_max_selections"], validations: ["required", "min_selections", "max_selections"],
    optionsLabel: "Tags for a click (optional)",
    optionsHint: "Leave empty for plain clicks. With tags, the respondent chooses what a click means — Like, Dislike, Confusing — before placing it.",
    optionCount: { max: 8, reason: "a click question shows at most eight tags" },
    defaults: { settings: { maxSelections: 1 }, instruction: "Click on the image." },
    supersededBy: "hotspot.click",
  }),
  stable(F.image, "comparison", "Image Comparison (Side-by-Side)", "Two or more large images side by side — pick one.", {
    baseType: "single_select", renderer: "compare", responseModel: "single_choice",
    capabilities: [...CAP_SINGLE, "images"], validations: VAL_SINGLE,
    defaults: { settings: { zoom: "click" } },
    supersededBy: "comparison.side_by_side",
  }),
  /*
   * IMAGE → BUCKET, built as one (October 2026 review): "Remove: Rows,
   * Columns, Search Box. Add: Images, Buckets / Categories, Bucket Rules,
   * Image/Display Settings". The images are the rows (each with its picture
   * in `meta.image` and a label), the buckets are the options (each with a
   * description, an image and a capacity), and the respondent drags one into
   * the other — the same sorter and the same rules as Drag into Buckets.
   * The answer is still `{ imageCode: bucketCode }`.
   */
  stable(F.image, "categorization", "Image Categorization / Buckets", "Drag each image into the bucket it belongs to.", {
    baseType: "matrix_single", renderer: "categorize", responseModel: "per_row",
    capabilities: ["rows", "options", "randomization", "carry_forward", "images"],
    validations: ["required"],
    optionsLabel: "Buckets / Categories",
    optionsHint: "The drop zones — each with an optional description, image and capacity.",
    builder: {
      rowsFirst: true, rowsImages: true, rowsLabel: "Images",
      rowsHint: "The pictures respondents sort — upload, replace or remove each, label it, and reorder.",
    },
    defaults: {
      options: [
        { code: "keep", label: "Keep" }, { code: "unsure", label: "Unsure" }, { code: "drop", label: "Drop" },
      ],
      rows: [
        { code: "1", label: "Image 1" }, { code: "2", label: "Image 2" }, { code: "3", label: "Image 3" },
      ],
      instruction: "Drag each image into the bucket it belongs to.",
    },
  }),
  stable(F.image, "annotation", "Image Annotation / Markup", "Draw or comment on an image.", {
    baseType: "annotation", renderer: "annotate", responseModel: "coordinates",
    capabilities: ["min_max_selections", "images"],
    validations: ["required", "min_selections", "max_selections"],
    defaults: {
      settings: { tools: ["pin", "pen"], penColor: "#e11d48", penWidth: 3 },
      instruction: "Drop a pin to comment, or draw on the image.",
    },
    presetOf: "hotspot.draw",
  }),

  /* ------------------------------------------------------------ VIDEO/AUDIO */
  /*
   * A dedicated builder (October 2026 review): "Video Rating should not use
   * generic Rows, Columns, or Options sections … The builder should
   * dynamically show only the settings relevant to the selected rating
   * method." Its own block (variantConfig/media.tsx) holds the clip, the
   * rating type and range, the labels, the response settings and playback;
   * the generic Min / Max (which sat beside "Lowest star / Highest star",
   * the same two numbers twice) is not drawn.
   */
  stable(F.media, "video_rating", "Video Rating", "Watch a clip, then rate it — stars, numbers, faces, a slider or a labelled scale.", {
    baseType: "numeric", renderer: "videorating", responseModel: "numeric",
    capabilities: ["numeric_bounds"], validations: VAL_NUM,
    builder: { hide: ["bounds"] },
    scale: { min: 0, max: 10 },
    defaults: {
      settings: { minValue: 1, maxValue: 5, requireComplete: true, ratingType: "stars" },
      instruction: "Watch the clip, then rate it.",
    },
  }),
  stable(F.media, "video_timeline", "Video Hotspot / Annotation", "React on the video timeline.", {
    baseType: "media_timeline", renderer: "videotimeline", responseModel: "coordinates",
    capabilities: ["options", "min_max_selections"],
    validations: ["required", "min_selections", "max_selections"],
    defaults: {
      /* "the first video should auto-play by default" (October 2026 review) */
      settings: { timelineMode: "options", autoPlayVideo: true },
      options: [
        { code: "like", label: "👍 Like" },
        { code: "dislike", label: "👎 Dislike" },
        { code: "confusing", label: "❓ Confusing" },
      ],
      instruction: "While the clip plays, tap a reaction whenever you feel it.",
    },
  }),
  /*
   * The tracking fields are the system's (engine `watchTimeRows`) — "Remove
   * the 'Each Row Its Own Type / Validation / Variable' section completely,
   * including the '+ Field' option" (October 2026 review). The builder holds
   * the clips and the playback settings; the fields follow the clip list.
   */
  stable(F.media, "watch_time", "Video Watch-Time Tracking", "Capture how long respondents watch.", {
    baseType: "numeric_list", renderer: "watchtime", responseModel: "fields",
    capabilities: ["fields"], validations: ["required"],
    builder: { hide: ["fields"] },
    defaults: {
      settings: { requireComplete: false },
      rows: [
        { code: "watched", label: "Seconds watched", fieldType: "number" },
        { code: "duration", label: "Clip duration (s)", fieldType: "number" },
        { code: "percent", label: "Percent watched", fieldType: "number" },
        { code: "completed", label: "Watched to the end", fieldType: "number" },
      ],
      instruction: "Please watch the clip.",
    },
  }),
  /*
   * VIDEO INTERVIEW — the researcher asks, on camera; the respondent answers
   * out loud. Offered in Qualitative (where somebody planning depth work
   * looks) and, as a cross-family preset below, in Video / Audio (where
   * somebody who thinks "I want video" looks). One type, two doors.
   */
  stable(F.qualitative, "video_interview", "Video Interview", "You record yourself asking the question; the respondent watches it through, answers out loud, and the recording is transcribed.", {
    baseType: "video_interview", renderer: "videointerview", responseModel: "interview",
    capabilities: ["video_interview"], validations: ["required"],
    defaults: {
      settings: {
        /* the qualitative defaults the brief asks for, all on */
        requireWatch: true,
        requireAudioAnswer: true,
        transcribeAnswer: true,
        saveAnswerAudio: true,
        saveTranscript: true,
        allowSeek: false,
        allowReplay: true,
        showProgress: true,
        autoPlayVideo: false,
        allowAnswerPause: true,
        reviewBeforeSubmit: true,
        transcriptVisibility: "respondent",
        maxRetakes: 3,
        minAnswerSeconds: 3,
        maxAnswerSeconds: 300,
      },
      instruction: "Watch the whole clip, then record your answer in your own words.",
    },
  }),
  /*
   * The same type with the interview discipline relaxed, listed in Video /
   * Audio so somebody who thinks "show a clip, get a spoken reaction" finds
   * it. It is a preset and not a second type because it is the same
   * question, drawn the same way, storing the same record — what differs is
   * the starting point: the gate is off, seeking is allowed, and nothing is
   * transcribed, which is what ad-reaction work wants and depth work does
   * not. A programmer can turn any of it back on.
   */
  stable(F.media, "video_prompt_voice", "Video Prompt → Voice Reply", "Play a clip and collect a spoken reaction. No forced completion, no transcript — the qualitative discipline of Video Interview, switched off.", {
    baseType: "video_interview", renderer: "videointerview", responseModel: "interview",
    capabilities: ["video_interview"], validations: ["required"],
    presetOf: "qualitative.video_interview",
    defaults: {
      settings: {
        requireWatch: false,
        allowSeek: true,
        allowReplay: true,
        showProgress: true,
        requireAudioAnswer: true,
        transcribeAnswer: false,
        saveAnswerAudio: true,
        saveTranscript: false,
        transcriptVisibility: "hidden",
        reviewBeforeSubmit: true,
        allowAnswerPause: true,
        maxRetakes: 3,
        maxAnswerSeconds: 120,
      },
      instruction: "Watch the clip, then tell us what you think.",
    },
  }),
  /*
   * S5a (MM2-09): RESPONDENT VIDEO — camera + microphone (getUserMedia), a live preview, a duration limit
   * (maxAnswerSeconds), re-record (maxRetakes), consent text before the camera turns on, and a video file input when
   * there is no camera. Stored through the session's resumable media pipeline as a respondent file (answer_upload,
   * WebM / MP4 / MOV only, sniffed on the server, ≤ maxSizeMb ≤ 50 MB); the answer is the upload's [{url, name, size,
   * type}].
   */
  stable(F.media, "video_recording", "Video Recording / Video Response", "Record a video answer with the camera (or upload a video).", {
    baseType: "upload", renderer: "videorecording", responseModel: "media",
    capabilities: [], validations: ["required"],
    defaults: {
      settings: { accept: "video/webm,video/mp4,video/quicktime", maxFiles: 1, maxSizeMb: 50, maxAnswerSeconds: 60, maxRetakes: 3, allowFileUpload: true,
        consentText: "I agree to be recorded on video. The recording is used only for this research and is stored securely." },
      instruction: "Turn on your camera and record your answer.",
    },
  }),
  /*
   * SCREEN RECORDING (December 2026 audit, P3): the same recorded answer, with the respondent's SCREEN as its picture
   * (and their voice, when they allow the microphone) — a think-aloud of a task. Everything after the capture — the
   * consent, the time limit, the upload, the transcript — is the Video Recording's (engine videoRecording.ts).
   */
  stable(F.media, "screen_recording", "Screen Recording", "Record the respondent's screen, with their voice, while they do a task.", {
    baseType: "upload", renderer: "screenrecording", responseModel: "media",
    capabilities: [], validations: ["required"],
    defaults: {
      settings: { accept: "video/webm,video/mp4,video/quicktime", maxFiles: 1, maxSizeMb: 50, maxAnswerSeconds: 180, maxRetakes: 3, allowFileUpload: true, recordSource: "screen",
        consentText: "I agree to record my screen and my voice while I do this task. I will close anything private first. The recording is used only for this research and is stored securely." },
      text: "Please do the task below while recording your screen, and say what you are thinking as you go.",
      instruction: "Choose what to share when your browser asks. Stop the recording when you are done.",
    },
  }),
  stable(F.media, "audio_recording", "Audio Recording / Voice Response", "Record a spoken answer.", {
    baseType: "upload", renderer: "audiorec", responseModel: "media",
    capabilities: [], validations: ["required"],
    defaults: {
      settings: { accept: "audio/*", maxFiles: 1, maxSizeMb: 10 },
      instruction: "Record your answer in your own words.",
    },
  }),
  /*
   * "Speech-to-Text Response" is not a type: it is the `speech_input`
   * capability on Multi-Line Text (the transcript IS the text answer), and
   * survey-wide it is `branding.layout.voice.dictation`. It stays PICKABLE
   * here as a preset — a Multi-Line Text with dictation already on — so a
   * programmer looking in Video / Audio finds it, and what they get is the
   * one text type with one setting switched, not a second kind of question.
   */
  stable(F.media, "speech_to_text", "Speech-to-Text Response", "An open end the respondent can dictate: the microphone transcribes into the ordinary text answer.", {
    baseType: "long_text", responseModel: "text",
    capabilities: ["speech_input"], validations: ["required", "min_length", "max_length"],
    defaults: { settings: { speechInput: true }, instruction: "Type, or tap the microphone and speak." },
    presetOf: "text.multi_line",
  }),
  stable(F.dragdrop, "ranking", "Drag-and-Drop Ranking", "Drag items into order.", {
    baseType: "ranking", renderer: "dragrank", responseModel: "rank_order",
    capabilities: ["options", "sorting", "randomization", "carry_forward", "list_logic"],
    validations: ["required"],
    supersededBy: "ranking.drag",
  }),
  /*
   * "Question → Rows/Items → Buckets Editor → Bucket Rules → Layout →
   * Validation" (October 2026 review) — the builder policy draws it in that
   * order; the rules block is `variantConfig/buckets.tsx`.
   */
  stable(F.dragdrop, "buckets", "Drag into Buckets / Categorization", "Sort items into named buckets — drag a chip, or tap the chip then the bucket.", {
    baseType: "matrix_single", renderer: "dragbuckets", responseModel: "per_row",
    capabilities: ["rows", "options", "randomization", "carry_forward", "layout_columns"],
    validations: ["required"],
    optionsLabel: "Buckets / Categories",
    builder: { rowsFirst: true, rowsLabel: "Rows / Items", layoutLast: true },
    defaults: {
      settings: { columnsLayout: 3 },
      options: [
        { code: "must", label: "Must have" },
        { code: "nice", label: "Nice to have" },
        { code: "no", label: "Not needed" },
      ],
      rows: [
        { code: "1", label: "Item 1" }, { code: "2", label: "Item 2" },
        { code: "3", label: "Item 3" }, { code: "4", label: "Item 4" },
      ],
      instruction: "Drag each item into a bucket — or tap the item, then the bucket.",
    },
  }),
  stable(F.dragdrop, "scale", "Drag onto Scale", "Place items along a continuous scale; each item's position is its score.", {
    baseType: "matrix_numeric", renderer: "dragscale", responseModel: "per_row",
    capabilities: ["rows", "numeric_bounds", "scale_labels", "randomization", "carry_forward"],
    validations: ["required"],
    defaults: {
      settings: {
        minValue: 0, maxValue: 100, step: 1,
        sliderLeftLabel: "Not at all important", sliderRightLabel: "Extremely important",
      },
      rows: [
        { code: "1", label: "Item 1" }, { code: "2", label: "Item 2" },
        { code: "3", label: "Item 3" }, { code: "4", label: "Item 4" },
      ],
      instruction: "Drag each item onto the scale — or select it and use the arrow keys.",
    },
  }),
  stable(F.dragdrop, "allocation", "Drag-and-Drop Allocation", "Distribute chips across items; each chip is worth a fixed amount.", {
    baseType: "allocation", renderer: "chipallocation", responseModel: "allocation",
    capabilities: ["options", "sum", "randomization", "carry_forward", "list_logic"],
    validations: ["required", "sum_equals", "sum_max", "sum_min"],
    defaults: {
      settings: { sumTarget: 100, chipValue: 10, sumUnit: " pts" },
      options: [
        { code: 1, label: "Price" }, { code: 2, label: "Quality" },
        { code: 3, label: "Speed" }, { code: 4, label: "Service" },
      ],
      instruction: "Drag chips onto the items — or use + and −.",
    },
    supersededBy: "allocation.drag",
  }),
  /*
   * A CARD HAS TWO EDGES, SO IT HAS TWO ANSWERS.
   *
   * "Tinder-style swiping should have exactly 2 options only, since the
   * interaction is based on two actions: Swipe Left and Swipe Right … users
   * should not be allowed to add more than 2 options." The deck accepted any
   * number and drew the first two, so a third option was an answer no
   * respondent could ever give. `optionCount` is the bound the editor holds.
   */
  stable(F.swipe, "tinder", "Tinder-Style Swipe", "Card deck: swipe right = like, left = dislike (buttons too). One judgement per item.", {
    baseType: "matrix_single", renderer: "swipe", responseModel: "per_row",
    capabilities: ["rows", "options", "randomization", "carry_forward"],
    validations: ["required"],
    /* the rows are CARDS; their image, subtitle, price and fields are edited under Card content (variantConfig/swipe.tsx) */
    builder: SWIPE_CARDS,
    optionsLabel: "Swipe answers (left, then right)",
    optionsHint: "Exactly two — the first is the left swipe, the second the right.",
    optionCount: { min: 2, max: 2, reason: "a swipe card has two edges: left and right" },
    defaults: {
      options: [
        { code: 0, label: "👎 Dislike" },
        { code: 1, label: "👍 Like" },
      ],
      instruction: "Swipe right to like, left to dislike — or use the buttons.",
    },
  }),
  /*
   * RETIRED. Reported twice, in both files: "the Tinder-style swipe and
   * statement swipe options appear to have the same preview and provide
   * essentially the same functionality … keep Tinder Style Swipe and remove
   * Statement Swipe." Same renderer, same model, same two-edged card — the
   * only difference was the wording of the two labels, which any author can
   * type. Kept registered so programmed surveys keep resolving.
   */
  stable(F.swipe, "statement", "Statement Swipe", "Swipe through statements, agreeing or disagreeing.", {
    baseType: "matrix_single", renderer: "swipe", responseModel: "per_row",
    capabilities: ["rows", "options", "randomization", "carry_forward"],
    validations: ["required"],
    optionCount: { min: 2, max: 2, reason: "a swipe card has two edges: left and right" },
    defaults: {
      options: [
        { code: 0, label: "✗ Disagree" },
        { code: 1, label: "✓ Agree" },
      ],
      instruction: "Swipe right if you agree, left if you disagree.",
    },
    supersededBy: "swipe.tinder",
  }),
  /*
   * THE SCALE IS THE POINT OF THIS ONE, and that is what distinguishes it
   * from the two-edged deck. "The interaction is based on Left/Right swiping,
   * while all the added options are also displayed below the card … this
   * creates confusion about whether the question is intended to work through
   * swiping or through multiple option selection." Both are true and neither
   * was said: swiping to an extreme picks the end point of a scale, and the
   * scale is also tappable. So the option list is named for what it is, and
   * the instruction says both ways of answering.
   */
  stable(F.swipe, "rate", "Swipe-to-Rate / Rank / Categorize", "Card deck whose swipe records a rating, a rank or a category — rich cards with an image, title and price.", {
    baseType: "matrix_single", renderer: "swiperate", responseModel: "per_row",
    capabilities: ["rows", "options", "randomization", "carry_forward"],
    validations: ["required"],
    builder: {
      ...SWIPE_CARDS,
      optionsBySetting: {
        key: "swipeResponse",
        label: { rate: "Scale points", categorize: "Categories" },
        hint: {
          rate: "The scale under the card. A swipe left picks the first, a swipe right the last; any point can be tapped.",
          categorize: "Where a card can be filed. Swipe left files it in the first, right in the last; every category is a button.",
        },
        hide: ["rank"],
      },
    },
    optionsLabel: "Scale points",
    optionsHint: "The scale under the card. A swipe left picks the first, a swipe right the last; any point can be tapped.",
    optionCount: { min: 2, reason: "a scale needs at least two points" },
    defaults: {
      options: [
        { code: 1, label: "1" }, { code: 2, label: "2" }, { code: 3, label: "3" },
        { code: 4, label: "4" }, { code: 5, label: "5" },
      ],
      rows: [
        { code: "1", label: "Card 1" }, { code: "2", label: "Card 2" }, { code: "3", label: "Card 3" },
      ],
      instruction: "Swipe left for the lowest, right for the highest — or tap a point on the scale.",
    },
  }),
  /*
   * "The preview displays only 4 options for each card … 4 options should be
   * mandatory, users should not be allowed to add fewer or more than 4." One
   * per direction, which is the whole interaction.
   */
  stable(F.swipe, "four_direction", "Four-Direction Swipe", "Card deck with four buckets: up, down, left and right.", {
    baseType: "matrix_single", renderer: "swipe4", responseModel: "per_row",
    capabilities: ["rows", "options", "randomization", "carry_forward"],
    validations: ["required"],
    builder: SWIPE_CARDS,
    optionsLabel: "Directions (left, right, up, down)",
    optionsHint: "Exactly four — one per direction, in the order left, right, up, down.",
    optionCount: { min: 4, max: 4, reason: "the card is swiped in four directions" },
    defaults: {
      options: [
        { code: "dislike", label: "Dislike" }, { code: "like", label: "Like" },
        { code: "love", label: "Love" }, { code: "unknown", label: "Never heard of it" },
      ],
      rows: [
        { code: "1", label: "Card 1" }, { code: "2", label: "Card 2" }, { code: "3", label: "Card 3" },
      ],
      instruction: "Swipe each card towards the verdict that fits — or tap an arrow.",
    },
  }),
  stable(F.carousel, "single", "Single-Item Carousel", "Browse options one card at a time and select one.", {
    withdrawn: true,
    baseType: "single_select", renderer: "carousel", responseModel: "single_choice",
    capabilities: [...CAP_SINGLE, "images"], validations: VAL_SINGLE,
  }),
  /**
   * Judge each carousel item. One variant, three judgement inputs: the base
   * type switches between matrix_single (a choice scale), matrix_numeric (a
   * slider) and matrix_text (a comment) from the editor's "Judgement" select,
   * so all three store the same `{ rowCode: value }` per-row shape and the
   * variant id never changes underneath a programmed survey.
   */
  stable(F.carousel, "judge", "Carousel + Choice / Slider / Text", "Judge each carousel item — a choice scale, a slider or a comment per card.", {
    baseType: "matrix_single", renderer: "carouseljudge", responseModel: "per_row",
    /* the Judgement control switches between these three and the question
       stays a Carousel — see `altBaseTypes` */
    altBaseTypes: ["matrix_numeric", "matrix_text"],
    capabilities: ["rows", "options", "randomization", "carry_forward", "numeric_bounds", "scale_labels"],
    validations: ["required"],
    defaults: {
      options: [
        { code: 1, label: "Dislike" },
        { code: 2, label: "Neutral" },
        { code: 3, label: "Like" },
      ],
      rows: [
        { code: 1, label: "Item one", meta: { description: "Describe this item in the Rows section." } },
        { code: 2, label: "Item two", meta: { description: "Each row is one card in the carousel." } },
        { code: 3, label: "Item three", meta: { description: "Add an image per card if you have one." } },
      ],
      settings: { minValue: 0, maxValue: 10, step: 1 },
      instruction: "Browse the items with ‹ › and judge each one.",
    },
  }),
  stable(F.carousel, "comparison", "Comparison Carousel", "Browse and compare — two items side by side per slide, choose one.", {
    baseType: "single_select", renderer: "comparecarousel", responseModel: "single_choice",
    capabilities: [...CAP_SINGLE, "images"], validations: VAL_SINGLE,
    defaults: {
      options: [
        { code: 1, label: "Item A", meta: { description: "What makes this one different." } },
        { code: 2, label: "Item B", meta: { description: "What makes this one different." } },
        { code: 3, label: "Item C", meta: { description: "What makes this one different." } },
      ],
      instruction: "Two at a time — browse the pairs with ‹ › and choose one.",
    },
  }),
  stable(F.card, "rich", "Profile / Product / Statement Cards", "Rich selectable cards — image, title, description, price, badge.", {
    baseType: "single_select", renderer: "richcards", responseModel: "single_choice",
    capabilities: [...CAP_SINGLE, "images"], validations: VAL_SINGLE,
    defaults: { settings: { columnsLayout: 3 } },
    supersededBy: "single_select.product_choice",
  }),
  stable(F.card, "flip", "Expandable / Flip Cards", "Cards revealing detail — flip a card for the full description, then select it.", {
    baseType: "single_select", renderer: "flipcards", responseModel: "single_choice",
    capabilities: [...CAP_SINGLE, "images"], validations: VAL_SINGLE,
    defaults: {
      options: [
        { code: 1, label: "Option one", meta: { description: "The detail a respondent sees after flipping this card.", icon: "①" } },
        { code: 2, label: "Option two", meta: { description: "The detail a respondent sees after flipping this card.", icon: "②" } },
        { code: 3, label: "Option three", meta: { description: "The detail a respondent sees after flipping this card.", icon: "③" } },
      ],
      instruction: "Open a card for details, then select it.",
    },
  }),
  /*
   * SORTING INTO NAMED PILES IS THE DIFFERENCE, so the piles are what the
   * option list is called. "The Sortable Swipeable Card question type has
   * almost the same preview and interaction as the Statement Swipe, Tinder
   * Style Swipe and Swipe to Rate … if it is intended to remain as a separate
   * question type, its interaction and preview should be made sufficiently
   * different." It is the only one of the four that sorts a deck into any
   * number of author-named piles rather than answering a fixed two-edged or
   * four-edged card, and it says so now — in its description, in the name of
   * its option list, and in starter piles that are categories rather than a
   * verdict. The phantom Column section it also reported is gone with the
   * cell-column fix.
   */
  stable(F.card, "sortable", "Sortable / Swipeable Cards", "Sort a card deck into any number of named piles — swipe, drag or tap.", {
    baseType: "matrix_single", renderer: "cardsort", responseModel: "per_row",
    capabilities: ["rows", "options", "randomization", "carry_forward"],
    validations: ["required"],
    optionsLabel: "Piles to sort into",
    optionsHint: "Any number of named piles — this is what separates a card sort from a two-edged swipe deck.",
    optionCount: { min: 2, reason: "a sort needs at least two piles" },
    defaults: {
      options: [
        { code: 1, label: "Must have" },
        { code: 2, label: "Nice to have" },
        { code: 3, label: "Not interested" },
      ],
      rows: [
        { code: 1, label: "Card one" },
        { code: 2, label: "Card two" },
        { code: 3, label: "Card three" },
      ],
      instruction: "Drag each card onto a pile, or tap the card then the pile.",
    },
  }),
  /*
   * RETIRED. "The same type of question can already be created using Single
   * Select → Product Choice, where users can select one option and add images
   * and secondary text … Side-by-Side Comparison appears to be redundant."
   * Same base type, same single_choice answer, same images-and-description
   * cards; Product Choice is the one with the richer card, so it survives.
   */
  stable(F.comparison, "side_by_side", "Side-by-Side Comparison", "Large option cards/images side by side — pick one.", {
    baseType: "single_select", renderer: "compare", responseModel: "single_choice",
    capabilities: [...CAP_SINGLE, "images"], validations: VAL_SINGLE,
    defaults: { settings: { zoom: "click" } },
    supersededBy: "single_select.product_choice",
  }),
  /* Same duels, same `tournament` renderer, same rank_order answer as
   * ranking.tournament — it lives in both families because programmers look
   * for "which do you prefer?" under Comparison as often as under Ranking. */
  stable(F.comparison, "tournament", "Pairwise / Tournament Comparison", "Repeated A-vs-B duels; the winner order is the ranking.", {
    baseType: "ranking", renderer: "tournament", responseModel: "rank_order",
    capabilities: ["options", "randomization", "carry_forward", "list_logic"],
    validations: ["required"],
    defaults: {
      settings: { rankMode: "top_n" },
      options: [
        { code: 1, label: "Option A" }, { code: 2, label: "Option B" },
        { code: 3, label: "Option C" }, { code: 4, label: "Option D" },
      ],
      instruction: "Pick the one you prefer in each pair.",
    },
    supersededBy: "ranking.tournament",
  }),
  /*
   * S5a (MM2-06): BEFORE / AFTER — two images stacked under one draggable divider (a "wipe"). The images are the
   * question's stimulus (mediaItems[0] before, [1] after — set_question_media with two items); the answer is the
   * optional rating after (numeric, minValue..maxValue), or the final divider position 0–100 when askRating is
   * false. recordPosition stores BA_<CODE>_POSITION / _DWELL_BEFORE / _DWELL_AFTER as paradata.
   */
  stable(F.comparison, "before_after", "Before / After Slider", "Two images under a draggable divider — wipe between before and after, then rate.", {
    baseType: "numeric", renderer: "beforeafter", responseModel: "numeric",
    capabilities: ["numeric_bounds"], validations: VAL_NUM,
    builder: { hide: ["bounds"] },
    defaults: {
      settings: { minValue: 1, maxValue: 5, beforeAfter: { beforeLabel: "Before", afterLabel: "After", startPosition: 50, askRating: true }, recordPosition: false },
      instruction: "Drag the divider to compare, then rate the change.",
    },
  }),
  /**
   * A comparison table: the options are the columns (items), `rows` are the
   * attributes compared, and each cell's text lives in
   * `option.meta.attributes[rowCode]`. The answer is still one code — the
   * item chosen — so logic, exports and the dictionary see an ordinary
   * single select.
   */
  stable(F.comparison, "attributes", "Multi-Item / Attribute Comparison", "Compare across attributes in a table, then choose an item.", {
    baseType: "single_select", renderer: "attrcompare", responseModel: "single_choice",
    capabilities: ["options", "rows", "images", "sorting", "randomization", "carry_forward", "list_logic"],
    validations: VAL_SINGLE,
    defaults: {
      options: [
        { code: 1, label: "Model A", meta: { attributes: { price: "$249", warranty: "2 years", weight: "1.2 kg" } } },
        { code: 2, label: "Model B", meta: { attributes: { price: "$319", warranty: "3 years", weight: "0.9 kg" } } },
      ],
      rows: [
        { code: "price", label: "Price" },
        { code: "warranty", label: "Warranty" },
        { code: "weight", label: "Weight" },
      ],
      instruction: "Compare the attributes, then choose one.",
    },
  }),

  /* -------------------------------------------------------------- CONJOINT */
  stable(F.conjoint, "cbc", "Choice-Based Conjoint (CBC)", "Tasks from a generated conjoint design (Design Generators tab).", {
    baseType: "conjoint_task", responseModel: "tasks",
    capabilities: ["design_ref"], validations: [],
  }),
  stable(F.conjoint, "maxdiff", "MaxDiff", "Best/worst tasks from a generated MaxDiff design.", {
    baseType: "maxdiff_task", responseModel: "tasks",
    capabilities: ["design_ref"], validations: [],
    supersededBy: "ranking.best_worst",
  }),
  /*
   * MENU-BASED CONJOINT is the `conjoint_task` base type with a MENU design
   * (`packages/designs/menu.ts`): every task shows the whole menu at varying
   * prices and the respondent ticks what they would buy. The answer per task
   * is the set of chosen items rather than one alternative, which is why it
   * is its own renderer and therefore its own type under the identity rule.
   * The Pricing / Configurator exercise is the same type with a required base
   * item — a preset, not a fourth generator.
   */
  stable(F.conjoint, "menu", "Menu-Based Conjoint (MBC)", "Every task is the whole menu at varying prices; respondents tick what they would buy. Needs a Menu design (Design Generators).", {
    baseType: "conjoint_task", renderer: "menutasks", responseModel: "tasks",
    capabilities: ["design_ref"], validations: ["required"],
    defaults: { instruction: "Tick everything you would buy at these prices. Prices change from one menu to the next." },
  }),
  stable(F.conjoint, "pricing_configurator", "Pricing / Configurator Choice", "A base product that is always included, plus add-ons at varying prices — the running total updates as the respondent configures.", {
    baseType: "conjoint_task", renderer: "menutasks", responseModel: "tasks",
    capabilities: ["design_ref"], validations: ["required"],
    defaults: { instruction: "Configure the product you would buy at these prices. The base is included; add what you would pay for." },
    presetOf: "conjoint.menu",
  }),
  stable(F.conjoint, "acbc", "Adaptive CBC (ACBC)", "Build-your-own → screening with unacceptable / must-have rules → choice tournament, built around each respondent's answers. Needs an ACBC design (Design Generators).", {
    baseType: "acbc_task", renderer: "acbctasks", responseModel: "tasks",
    capabilities: ["design_ref"], validations: ["required"],
    defaults: { instruction: "First build the product you would most like. Then tell us which of the alternatives could work for you." },
  }),
  /*
   * RATING-BASED CONJOINT (CVA, F4 2026-10-22) is the `conjoint_task` base type with a CVA design
   * (`packages/designs/cva.ts`): every task is one full profile to RATE (or a pair to rate on a
   * preference scale). The answer per task is a number, not an alternative — its own renderer, hence
   * its own variant, exactly as the menu is.
   */
  stable(F.conjoint, "cva", "Rating-based conjoint (CVA)", "Respondents rate full-profile concepts (0–10 or likelihood to buy), or pairs on a preference scale; utilities per respondent by least squares. Needs a Rating-based conjoint (CVA) design (Design Generators).", {
    baseType: "conjoint_task", renderer: "cvatasks", responseModel: "tasks",
    capabilities: ["design_ref"], validations: ["required"],
    defaults: { instruction: "Rate each product: how likely would you be to buy it?" },
  }),

  /* ------------------------------------------------------------ ALLOCATION */
  /*
   * ONE CONSTANT SUM, WITH A UNIT TOGGLE.
   *
   * "All four question types appear to have very similar functionality and
   * previews … instead of maintaining separate question types, keep only one
   * Constant Sum question type and providing a Unit/Scale toggle within it:
   * Currency/Unit for Budget Allocation, Percentage for Percentage
   * Allocation, Points for Point Allocation, Discrete/Whole Number."
   *
   * They were already one question — three of them were presets over the same
   * base type, renderer and answer, differing only in `sumUnit` — so the
   * toggle is `sumUnit` promoted from a preset's hidden default into a
   * control the author can see and change (Properties → Allocation total).
   * The three presets are retired from the picker rather than deleted, so
   * every survey that names one keeps resolving to the survivor.
   */
  stable(F.allocation, "constant_sum", "Constant Sum", "Values must total the target — in currency, per cent, points or plain numbers.", {
    baseType: "allocation", responseModel: "allocation",
    capabilities: ["options", "sum", "sorting", "randomization", "carry_forward", "list_logic"],
    validations: ["required", "sum_equals", "sum_max", "sum_min"],
    defaults: { settings: { sumTarget: 100 } },
  }),
  stable(F.allocation, "budget", "Budget Allocation", "Distribute a budget (currency).", {
    baseType: "allocation", responseModel: "allocation",
    capabilities: ["options", "sum", "carry_forward", "list_logic"],
    validations: ["required", "sum_equals", "sum_max", "sum_min"],
    defaults: { settings: { sumTarget: 100, sumUnit: " $" } },
    supersededBy: "allocation.constant_sum",
  }),
  stable(F.allocation, "percentage", "Percentage Allocation", "Percentages totalling 100.", {
    baseType: "allocation", responseModel: "allocation",
    capabilities: ["options", "sum", "carry_forward", "list_logic"],
    validations: ["required", "sum_equals"],
    defaults: { settings: { sumTarget: 100, sumUnit: " %" } },
    supersededBy: "allocation.constant_sum",
  }),
  stable(F.allocation, "points", "Point Allocation", "Distribute N points.", {
    baseType: "allocation", responseModel: "allocation",
    capabilities: ["options", "sum", "carry_forward", "list_logic"],
    validations: ["required", "sum_equals", "sum_max"],
    defaults: { settings: { sumTarget: 100, sumUnit: " pts" } },
    supersededBy: "allocation.constant_sum",
  }),
  /*
   * NO PER-SLIDER MIN/MAX ON AN ALLOCATION. "If there are 5 sliders with a
   * total allocation of 1000, and we set the Max validation to 100, the
   * respondent would not be able to reach the required total of 1000" — the
   * two rules contradict each other, and the configuration that results is
   * one no respondent can satisfy. The total is the constraint here, so
   * `min_value`/`max_value` are not offered; the sum rules remain.
   */
  stable(F.allocation, "slider_allocation", "Slider Allocation", "Sliders constrained to a total.", {
    // Same renderer and model as slider.allocation_slider — the two families
    // both legitimately offer it, and one implementation serves both.
    baseType: "allocation", renderer: "sliderallocation", responseModel: "allocation",
    capabilities: ["options", "sum", "carry_forward", "list_logic"],
    validations: ["required", "sum_equals", "sum_max", "sum_min"],
    defaults: {
      options: [
        { code: 1, label: "Option A" }, { code: 2, label: "Option B" }, { code: 3, label: "Option C" },
      ],
      settings: { sumTarget: 100, sumUnit: " %" },
    },
  }),
  /* The same `chipallocation` renderer as dragdrop.allocation — chips are how
   * a phone respondent splits a budget, and it belongs in both families. */
  stable(F.allocation, "drag", "Drag Allocation", "Drag chips onto items; each chip is worth a fixed amount.", {
    baseType: "allocation", renderer: "chipallocation", responseModel: "allocation",
    capabilities: ["options", "sum", "randomization", "carry_forward", "list_logic"],
    validations: ["required", "sum_equals", "sum_max", "sum_min"],
    defaults: {
      settings: { sumTarget: 100, chipValue: 10, sumUnit: " pts" },
      options: [
        { code: 1, label: "Price" }, { code: 2, label: "Quality" },
        { code: 3, label: "Speed" }, { code: 4, label: "Service" },
      ],
      instruction: "Drag chips onto the items — or use + and −.",
    },
  }),

  stable(F.hotspot, "click", "Image Hotspot / Click Heatmap", "Click up to N points on an image; coordinates recorded as percentages.", {
    baseType: "hotspot", renderer: "hotspotclick", responseModel: "coordinates",
    capabilities: ["min_max_selections"], validations: ["required", "min_selections", "max_selections"],
    defaults: { settings: { maxSelections: 1 }, instruction: "Click on the image." },
  }),
  stable(F.hotspot, "regions", "Region / Area Selection", "Select predefined regions.", {
    baseType: "image_select", renderer: "regions", responseModel: "multiple_choice",
    capabilities: ["options", "images", "min_max_selections", "randomization", "list_logic"],
    validations: VAL_MULTI,
    defaults: {
      settings: { maxSelections: 1, multiRegion: false },
      options: [
        { code: "top", label: "Top half", meta: { region: { x: 5, y: 5, w: 90, h: 42 } } },
        { code: "bottom", label: "Bottom half", meta: { region: { x: 5, y: 53, w: 90, h: 42 } } },
      ],
      instruction: "Select the region you mean.",
    },
  }),
  /*
   * S5c (SM-16): SHELF TEST — the regions machinery with a task: pick the product you would buy on a shelf image.
   * The answer is the product's code; time to find, the products examined (hover / focus order) and an optional
   * second choice are paradata (engine shelf.ts).
   */
  stable(F.hotspot, "shelf", "Shelf Test", "Pick the product you would buy from a shelf image — with time to find and the products looked at.", {
    baseType: "image_select", renderer: "shelf", responseModel: "multiple_choice",
    capabilities: ["options", "images", "randomization"],
    validations: ["required"],
    defaults: {
      settings: { maxSelections: 1, shelf: { secondPick: false } },
      options: [
        { code: "p1", label: "Product 1", meta: { region: { x: 4, y: 10, w: 28, h: 80 } } },
        { code: "p2", label: "Product 2", meta: { region: { x: 36, y: 10, w: 28, h: 80 } } },
        { code: "p3", label: "Product 3", meta: { region: { x: 68, y: 10, w: 28, h: 80 } } },
      ],
      instruction: "Look at the shelf and click the product you would buy.",
    },
  }),
  stable(F.hotspot, "draw", "Draw-on-Image", "Free-form marking.", {
    baseType: "annotation", renderer: "annotate", responseModel: "coordinates",
    capabilities: ["min_max_selections", "images"],
    validations: ["required", "min_selections", "max_selections"],
    defaults: {
      settings: { tools: ["pen", "highlight"], penColor: "#e11d48", penWidth: 3 },
      instruction: "Draw on the image to mark what you mean.",
    },
  }),
  /*
   * ONE RESPONSE MODEL, THREE RENDERERS. Pin, address and radius all store a
   * GeoAnswer; they differ in how the respondent produces it, which is the
   * renderer — so they are three types by the identity rule
   * (baseType, renderer, responseModel), and not one type with two presets,
   * because a preset may not change how the answer is captured. Distance is
   * the calc function `distance_km(Q1, Q2)`, not a fourth type.
   */
  stable(F.location, "pin", "Location Picker / Map Pin", "Drop a pin on a map; latitude and longitude are recorded. Optionally \"use my location\".", {
    baseType: "geo", renderer: "geopin", responseModel: "geo",
    capabilities: ["geo_settings"], validations: ["required"],
    defaults: { settings: { geoMode: "pin", mapZoom: 4, allowGeolocation: true }, instruction: "Click the map to place the pin. Drag to move it." },
  }),
  stable(F.location, "address", "Address Search", "Type an address; it is geocoded to a point when a geocoding provider is configured, and stored as text either way.", {
    baseType: "geo", renderer: "geoaddress", responseModel: "geo",
    capabilities: ["geo_settings"], validations: ["required"],
    defaults: { settings: { geoMode: "address", mapZoom: 12 }, instruction: "Start typing an address and choose a match." },
  }),
  stable(F.location, "radius", "Radius / Distance Selection", "A pin with a radius around it — \"how far would you travel?\" — stored as centre and metres.", {
    baseType: "geo", renderer: "georadius", responseModel: "geo",
    capabilities: ["geo_settings"], validations: ["required"],
    defaults: { settings: { geoMode: "radius", mapZoom: 10, allowGeolocation: true, radiusMinM: 500, radiusMaxM: 50000, radiusDefaultM: 5000 }, instruction: "Place the pin, then set the distance." },
  }),

  /* --------------------------------------------------------------- DATE */
  stable(F.datetime, "date", "Date Picker", "Single date.", {
    baseType: "date", responseModel: "text", validations: ["required"],
  }),
  stable(F.datetime, "time", "Time Picker", "Single time of day.", {
    baseType: "time", responseModel: "text", validations: ["required"],
  }),
  /*
   * DATE AND TIME TOGETHER (audit 2026-10-16, QT-12). A `date` stored as an
   * ISO local date-time, "YYYY-MM-DDTHH:MM" — the respondent's wall clock,
   * like the two pickers above — so date bounds, logic and exports read it
   * as the date answer it is. `minDate` / `maxDate` may carry a time.
   */
  stable(F.datetime, "datetime", "Date & Time Picker", "One moment: a date and a time of day, stored together.", {
    baseType: "date", renderer: "datetime", responseModel: "text", validations: ["required"],
  }),
  /*
   * DATE/TIME RANGE (October 2026 review): "rename Date Range to Date/Time
   * Range … Range Type: Date / Time … Date Format / Time Format … From and To
   * must use the same format". The id stays `datetime.date_range`, which
   * every stored question and export already carries.
   */
  stable(F.datetime, "date_range", "Date/Time Range", "From and to — two dates or two times, in one chosen format.", {
    baseType: "text_list", responseModel: "fields",
    capabilities: ["fields"], validations: ["required"],
    defaults: {
      rows: [
        { code: "from", label: "From", fieldType: "date", required: true, flags: [], validation: [] },
        { code: "to", label: "To", fieldType: "date", required: true, flags: [], validation: [] },
      ],
    },
    fields: { types: ["date", "time"], fixed: true, sameType: true, range: true },
    presetOf: "list.text_list",
  }),
  stable(F.datetime, "calendar", "Calendar / Appointment Selection", "Pick slots on a calendar.", {
    baseType: "date", renderer: "calendar", responseModel: "text",
    capabilities: [], validations: ["required"],
    defaults: {
      settings: { disabledWeekdays: [0, 6], timeSlots: ["09:00", "10:30", "13:00", "14:30", "16:00"] },
      instruction: "Choose a day, then a time.",
    },
  }),
  stable(F.datetime, "month_year", "Month / Year Picker", "Coarse date entry.", {
    baseType: "date", renderer: "monthyear", responseModel: "text",
    capabilities: [], validations: ["required"],
  }),

  /* --------------------------------------------------- FILE / MEDIA UPLOAD */
  // `upload.file` is the base type's own presentation, so it carries no
  // renderer key: the runtime finds it under `base:upload`, and a question
  // typed `upload` with no variant stored infers this one rather than a
  // camera or a signature pad.
  stable(F.upload, "file", "File / Document Upload", "Attach a file.", {
    baseType: "upload", responseModel: "media",
    capabilities: [], validations: ["required"],
    defaults: { settings: { maxFiles: 1, maxSizeMb: 10 } },
  }),
  stable(F.upload, "photo", "Photo / Camera Capture", "Take a photo in-survey.", {
    baseType: "upload", renderer: "camera", responseModel: "media",
    capabilities: [], validations: ["required"],
    defaults: {
      settings: { accept: "image/*", maxFiles: 1, maxSizeMb: 10 },
      instruction: "Take a photo, or choose one from your device.",
    },
  }),
  stable(F.upload, "signature", "Signature Capture", "Draw a signature.", {
    baseType: "upload", renderer: "signature", responseModel: "media",
    capabilities: [], validations: ["required"],
    defaults: {
      settings: { maxFiles: 1 },
      instruction: "Sign in the box below.",
    },
  }),

  /* ----------------------------------------------------------------- FORM */
  stable(F.form, "custom", "Custom Form", "Any mix of labeled, typed, validated fields.", {
    baseType: "text_list", responseModel: "fields",
    capabilities: ["fields", "layout_columns"], validations: ["required"],
    /*
     * OFFERED AGAIN (December 2026). This was folded into Open Text List as a
     * duplicate; the List / Form Fields family has now been withdrawn from
     * the library ("we already have Form Fields available separately"), which
     * would have left no way to start a plain form. It is the same question
     * as Open Text List — same base type, renderer and answer shape — so it
     * is a preset of it, and starts with the same three fields.
     */
    defaults: { rows: [1, 2, 3].map((n) => ({ code: `f${n}`, label: `Field ${n}`, fieldType: "text" })) },
    presetOf: "list.text_list",
  }),
  stable(F.form, "contact", "Contact Form", "Name, email, phone preset.", {
    baseType: "text_list", responseModel: "fields",
    capabilities: ["fields", "layout_columns"], validations: ["required"],
    defaults: {
      rows: [
        { code: "name", label: "Full Name", fieldType: "text", required: true, flags: [], validation: [] },
        { code: "email", label: "Email Address", fieldType: "email", required: true, flags: [], validation: [] },
        /* a new Contact Form's phone field offers the country-code list ("pick"); a configured country hides it */
        { code: "phone", label: "Phone Number", fieldType: "phone", required: false, flags: [], validation: [], meta: { phoneCountry: "pick" } },
      ],
    },
    /* "Short Text, Long Text, Email, Phone, Address fields" — ZIP is the address section's postal code */
    fields: { types: ["text", "longtext", "email", "phone", "zip"], sections: ["address"] },
    presetOf: "list.text_list",
  }),
  stable(F.form, "repeating", "Repeating / Nested Form", "Respondent-driven repetition.", {
    baseType: "repeating_group", renderer: "repeatform", responseModel: "fields",
    capabilities: ["fields"], validations: ["required"],
    defaults: {
      rows: [
        { code: "name", label: "Name", fieldType: "text", required: true },
        { code: "email", label: "Email", fieldType: "email" },
        { code: "relationship", label: "Relationship", fieldType: "text" },
      ],
      settings: { minRepeats: 1, maxRepeats: 5 },
    },
  }),
  /**
   * An ordinary field list whose ROWS carry `visibleIf` — the runtime
   * re-evaluates row visibility on every answer change, so a field appears
   * and disappears live as an earlier question is answered. No renderer of
   * its own: the condition is the whole feature.
   */
  stable(F.form, "conditional", "Conditional Form", "Fields appearing per earlier answers.", {
    baseType: "text_list", responseModel: "fields",
    capabilities: ["fields", "layout_columns"], validations: ["required"],
    defaults: {
      rows: [
        { code: "employed", label: "Are you employed?", fieldType: "text" },
        { code: "employer", label: "Employer", fieldType: "text" },
      ],
      instruction: "Add a Show-when condition on any field in its ⑂ logic — it appears only when the condition holds.",
    },
    /*
     * "only field types that are relevant to conditional form creation" —
     * the review gave no list, so this is the set a follow-up field is made
     * of: text, a longer explanation, contact details, a number and a date.
     * Currency, clock times, durations, URLs and postal codes are left to
     * the Open Text List, which offers every type.
     */
    fields: { types: ["text", "longtext", "email", "phone", "number", "integer", "date"] },
    presetOf: "list.text_list",
  }),

  /* -------------------------------------------------------------- DYNAMIC */
  stable(F.dynamic, "previous_answer", "Previous-Answer-Driven Options", "Options carried from an earlier question (include/exclude/prioritize).", {
    baseType: "multi_select", responseModel: "multiple_choice",
    capabilities: CAP_MULTI, validations: VAL_MULTI,
    defaults: { instruction: "Configure Carry-forward and List logic in the right panel." },
    supersededBy: "multi_select.checkbox",
  }),
  stable(F.dynamic, "adaptive", "Adaptive Question / Scale", "Content adapting mid-survey.", {
    baseType: "single_select", renderer: "adaptive", responseModel: "single_choice",
    capabilities: CAP_SINGLE, validations: VAL_SINGLE,
    defaults: {
      options: [
        { code: 1, label: "Option 1" },
        { code: 2, label: "Option 2" },
        { code: 3, label: "Option 3" },
      ],
      instruction: "Add alternatives in the right panel: the first whose condition holds replaces the wording and/or the options.",
    },
  }),
  /*
   * "Respondent-Specific Options" was planned here as a new question type. It
   * is not one: option-level `show_when` already takes any Condition — embedded
   * data, variables, quotas, previous answers — with the `$option` placeholder
   * for per-option rules (optionLogic.test.ts:770 proves it against embedded
   * data), and masking does the same with set algebra. Removed 2026-09-10 so
   * the picker stops promising a capability that is already switched on.
   */

  /*
   * "Respondent-Specific Options" is option `visibleIf` logic on an ordinary
   * choice question — every option can carry a Condition over embedded data,
   * variables or earlier answers. Offered here as a preset with one such
   * option already written, so the mechanism is found where it was looked for.
   */
  stable(F.dynamic, "respondent_specific", "Respondent-Specific Options", "A choice question whose options appear per respondent — each option carries a show-when condition over embedded data, variables or earlier answers.", {
    withdrawn: true,
    baseType: "single_select", responseModel: "single_choice",
    capabilities: CAP_SINGLE, validations: VAL_SINGLE,
    defaults: {
      options: [
        { code: "a", label: "Shown to everyone" },
        { code: "b", label: "Shown only when embedded SEGMENT = premium", visibleIf: { type: "rule", source: { kind: "embedded", ref: "SEGMENT" }, operator: "eq", value: "premium" } },
        /* audit 2026-11-07: the sample named a question "Q1" that a new survey may not have (or that is this question) — a lint error on creation */
        { code: "c", label: "Shown only when embedded SEGMENT is not premium", visibleIf: { type: "rule", source: { kind: "embedded", ref: "SEGMENT" }, operator: "ne", value: "premium" } },
      ],
      instruction: "Edit each option's show-when condition in the Options panel.",
    },
    presetOf: "single_select.radio",
  }),

  /* ----------------------------------------------------------- CALCULATED */
  stable(F.calculated, "value", "Calculated Value", "Expression-driven derived variable (calc DSL).", {
    baseType: "calculated", responseModel: "derived",
    capabilities: ["expression"], validations: [],
  }),
  stable(F.calculated, "hidden", "Hidden Variable", "Invisible variable set by URL, scripts or piping.", {
    baseType: "hidden", responseModel: "derived",
    capabilities: [], validations: [],
  }),
  stable(F.calculated, "score", "Respondent Score", "Weighted score preset (edit the expression).", {
    baseType: "calculated", responseModel: "derived",
    capabilities: ["expression"], validations: [],
    defaults: { settings: { expression: "weighted(Q1, 0.5, Q2, 0.5)" } },
    presetOf: "calculated.value",
  }),

  /* -------------------------------------------------------------- GAMIFIED */
  stable(F.gamified, "quiz", "Quiz / Knowledge Test", "Scored right/wrong questions.", {
    baseType: "single_select", renderer: "quiz", responseModel: "single_choice",
    capabilities: ["options", "sorting", "randomization", "layout_columns"],
    validations: VAL_SINGLE,
    defaults: {
      settings: { showFeedback: true, pointsPerCorrect: 1 },
      options: [
        { code: 1, label: "Answer A", meta: { correct: true } },
        { code: 2, label: "Answer B" },
        { code: 3, label: "Answer C" },
      ],
      instruction: "Choose the correct answer.",
    },
  }),
  stable(F.gamified, "timed", "Timed Question / Reaction Test", "Response-time capture.", {
    baseType: "single_select", renderer: "timed", responseModel: "single_choice",
    capabilities: ["options", "sorting", "randomization"],
    validations: VAL_SINGLE,
    defaults: {
      settings: { timeLimitSeconds: 10, onTimeout: "lock" },
      options: [
        { code: 1, label: "Option 1" },
        { code: 2, label: "Option 2" },
      ],
      instruction: "Answer as quickly as you can.",
    },
  }),
  stable(F.gamified, "matching", "Matching / Puzzle / Memory", "Game-mechanic tasks.", {
    baseType: "matrix_single", renderer: "matching", responseModel: "per_row",
    capabilities: ["options", "rows", "randomization"],
    validations: ["required"],
    defaults: {
      settings: { showFeedback: true },
      rows: [
        { code: "r1", label: "Prompt 1", flags: [], validation: [], required: false, meta: { answer: "a1" } },
        { code: "r2", label: "Prompt 2", flags: [], validation: [], required: false, meta: { answer: "a2" } },
        { code: "r3", label: "Prompt 3", flags: [], validation: [], required: false, meta: { answer: "a3" } },
      ],
      options: [
        { code: "a1", label: "Match for 1" },
        { code: "a2", label: "Match for 2" },
        { code: "a3", label: "Match for 3" },
      ],
      instruction: "Pair each prompt on the left with its match on the right.",
    },
  }),

  /* ---------------------------------------------------------- EXPERIMENTAL */
  /**
   * TREE TESTING (December 2026 audit, P2). The respondent is given a task and a text-only menu tree and clicks down
   * to where they would look. Its own base type: the answer is a path through a tree, which nothing else stores,
   * and its results — success, directness, first click, time — are its own (engine treeTest.ts).
   */
  stable(F.experimental, "tree_test", "Tree Test", "Give a task and a menu tree; see whether people find the right place, how directly, and where they start.", {
    baseType: "tree_test", renderer: "treetest", responseModel: "coordinates",
    capabilities: [], validations: ["required"],
    defaults: {
      settings: { tree: "Shop\n  Clothing\n  Shoes\n  Sale\nHelp\n  Delivery\n  Returns\n  Contact us\nAbout us", treeTargets: ["2.2"] },
      text: "Where would you look to find out how to send an item back?",
      instruction: "Open the menu items to get to where you would expect to find it, then choose “I'd find it here”.",
    },
  }),
  /**
   * THE AUDIT'S P3 (December 2026). Three research tasks the audit had left for last, each its own base type
   * because nothing else stores its answer:
   *   prototype_test  a path of screens and the clicks on them (engine prototypeTest.ts)
   *   site_task       what can be observed of a task on a live website (engine prototypeTest.ts)
   *   journey_map     a score, touchpoints and a comment per stage of an experience (engine journeyMap.ts)
   */
  stable(F.experimental, "prototype_test", "Prototype Test", "Screens of a design with the links that work; see whether people complete a task, how directly, and where they misclick.", {
    baseType: "prototype_test", renderer: "prototype", responseModel: "coordinates",
    capabilities: [], validations: ["required"],
    defaults: {
      settings: { screens: [{ code: "s1", name: "Screen 1", imageUrl: "", links: [] }, { code: "s2", name: "Screen 2", imageUrl: "", links: [] }], protoGoals: ["s2"] },
      text: "Using this design, how would you add an item to your basket?",
      instruction: "Click where you would click on the real thing. Nothing you do here is wrong — we are testing the design, not you.",
    },
  }),
  stable(F.experimental, "site_task", "Website Task", "A task on a live website, opened in its own tab: whether the respondent says they finished, the time away, and the page they ended on.", {
    baseType: "site_task", renderer: "sitetask", responseModel: "coordinates",
    capabilities: [], validations: ["required"],
    defaults: {
      settings: { siteUrl: "" },
      text: "On this website, find out how much delivery costs.",
      instruction: "The website opens in a new tab. When you have found it — or if you cannot — come back to this tab.",
    },
  }),
  stable(F.experimental, "journey_map", "Journey Map", "How an experience felt at each stage, with the touchpoints used and what happened there.", {
    baseType: "journey_map", renderer: "journeymap", responseModel: "per_row",
    capabilities: ["rows", "options"], validations: ["required"],
    optionsLabel: "Touchpoints (optional)",
    builder: { rowsFirst: true, rowsLabel: "Stages, in the order they happen" },
    defaults: {
      rows: [{ code: "find", label: "Finding out about it" }, { code: "buy", label: "Buying" }, { code: "deliver", label: "Delivery" }, { code: "use", label: "Using it" }, { code: "help", label: "Getting help" }],
      options: [{ code: "web", label: "Website" }, { code: "app", label: "App" }, { code: "store", label: "In a store" }, { code: "phone", label: "By phone" }],
      settings: { journeyNotes: "low" },
      text: "Thinking about your last order with us, how did each stage feel?",
      instruction: "Rate each stage. If you did not go through one, say so.",
    },
  }),
  stable(F.experimental, "attention_check", "Attention Check", "Trap question with expected answer.", {
    baseType: "single_select", renderer: "attention", responseModel: "single_choice",
    capabilities: ["options", "randomization"], validations: VAL_SINGLE,
    defaults: {
      settings: { expectedCodes: [3], onFail: "flag" },
      instruction: "Trap wording goes in the question text — e.g. “please select Somewhat agree”. Mark the expected answer in the right panel.",
      options: [
        { code: 1, label: "Strongly disagree" },
        { code: 2, label: "Somewhat disagree" },
        { code: 3, label: "Somewhat agree" },
        { code: 4, label: "Strongly agree" },
      ],
    },
  }),
  stable(F.experimental, "reaction_time", "Reaction-Time / Implicit Association", "Millisecond-timed stimulus response.", {
    baseType: "matrix_single", renderer: "iat", responseModel: "per_row",
    capabilities: ["options", "rows", "randomization"], validations: ["required"],
    defaults: {
      rows: [
        { code: "s1", label: "Flower", flags: [], validation: [], required: false },
        { code: "s2", label: "Insect", flags: [], validation: [], required: false },
        { code: "s3", label: "Joy", flags: [], validation: [], required: false },
        { code: "s4", label: "Pain", flags: [], validation: [], required: false },
      ],
      options: [
        { code: 1, label: "Pleasant" },
        { code: 2, label: "Unpleasant" },
      ],
      instruction: "Sort each word as fast as you can — press E or I.",
    },
  }),
  stable(F.experimental, "ab", "A/B / Multivariate Experiment", "Random treatment assignment.", {
    baseType: "experiment", renderer: "experiment", responseModel: "derived",
    capabilities: [], validations: [],
    defaults: {
      settings: {
        arms: [
          { code: "A", label: "Control", weight: 1, html: "<p>Control wording goes here.</p>" },
          { code: "B", label: "Treatment", weight: 1, html: "<p>Treatment wording goes here.</p>" },
        ],
      },
    },
  }),
  stable(F.experimental, "stimulus", "Random Stimulus", "Randomly assigned stimulus display.", {
    baseType: "experiment", renderer: "experiment", responseModel: "derived",
    capabilities: [], validations: [],
    defaults: {
      settings: {
        arms: [
          { code: "S1", label: "Stimulus 1", weight: 1 },
          { code: "S2", label: "Stimulus 2", weight: 1 },
          { code: "S3", label: "Stimulus 3", weight: 1 },
        ],
      },
      instruction: "Each respondent sees one of these at random.",
    },
    presetOf: "experimental.ab",
  }),
  /*
   * THE AI FAMILY HAS NO TYPES OF ITS OWN, by design. Each capability once
   * planned here landed as a mechanism the rest of the platform already had,
   * and each is offered below as a PRESET of that mechanism's type — pickable
   * from this family, stored as the ordinary type with the mechanism on:
   *   · AI Open-End Classification → `calculated` with `ai_classify(Q1, "A|B|C")`
   *   · AI Sentiment Analysis       → `calculated` with `ai_sentiment(Q1)`
   *   · AI Follow-Up / Dynamic Probe → Multi-Line Text with `q.probe` switched on
   *   · AI Conversational Question  → Multi-Line Text with `q.ai` (adaptive follow-ups on)
   *   · AI Conversational Survey    → `branding.aiConversation` — a survey mode, offered
   *                                   as a mode card in the AI and Conversational families
   *   · AI Quality Check            → the response-quality engine (`@rescript/quality`), which
   *                                   already grades every open end including probe answers
   */
  stable(F.ai, "classification", "AI Open-End Classification", "Codes an open end into the themes you name — a calculated variable: ai_classify(Q1, \"Price|Quality|Other\"). Edit the source question and the list.", {
    baseType: "calculated", responseModel: "derived",
    capabilities: ["expression"], validations: [],
    defaults: { settings: { expression: 'ai_classify(Q1, "Theme A|Theme B|Other")' }, text: "Theme of Q1 (AI-coded)" },
    presetOf: "calculated.value",
  }),
  stable(F.ai, "sentiment", "AI Sentiment Analysis", "positive / neutral / negative for an open end — a calculated variable: ai_sentiment(Q1).", {
    baseType: "calculated", responseModel: "derived",
    capabilities: ["expression"], validations: [],
    defaults: { settings: { expression: "ai_sentiment(Q1)" }, text: "Sentiment of Q1 (AI-scored)" },
    presetOf: "calculated.value",
  }),
  stable(F.ai, "conversational_question", "AI Conversational Question", "An open end asked by the AI interviewer: spoken and answered by voice when the survey has voice on, with adaptive follow-ups (up to 2) within the survey's research objective and guardrails — Branding → AI Conversational Survey.", {
    baseType: "long_text", responseModel: "text",
    capabilities: ["speech_input"], validations: ["required", "min_length", "max_length"],
    defaults: { ai: { conversation: "adaptive", adaptive: { enabled: true, maxFollowUps: 2 } }, text: "In your own words, what stood out most for you?" },
    presetOf: "text.multi_line",
  }),
  stable(F.ai, "probe", "AI Follow-Up / Dynamic Probe", "An open end that asks a follow-up written from the answer, up to twice. Properties → Follow-up probe holds the rules.", {
    baseType: "long_text", responseModel: "text",
    capabilities: ["speech_input"], validations: ["required", "min_length", "max_length"],
    defaults: { probe: { maxProbes: 2, minWords: 0, required: false, instruction: "Find out what lies behind the answer." } },
    presetOf: "text.multi_line",
  }),
  stable(F.conversational, "chat_based_question", "Chat-Based Question", "One-at-a-time chat presentation.", {
    baseType: "matrix_text", renderer: "chat", responseModel: "per_row",
    capabilities: ["rows"], validations: ["required"],
    defaults: {
      settings: { chatDelayMs: 600 },
      rows: [
        { code: "q1", label: "Hi! What first brought you to us?", flags: [], validation: [], required: false },
        { code: "q2", label: "And what has kept you coming back?", flags: [], validation: [], required: false },
        { code: "q3", label: "Last one — what would you change?", flags: [], validation: [], required: false },
      ],
    },
  }),
  /*
   * "Voice Survey", "Conversational Survey" and "Adaptive Conversation" are
   * ONE setting of the same survey, not question types: `branding.aiConversation`
   * — Interaction Mode (text / voice / text + voice) and Conversation Behavior
   * (standard / conversational / adaptive), with the voice, the interviewer
   * and the follow-up rules. The picker offers it as the "AI Conversational
   * Survey" mode card; Branding → AI Conversational Survey holds the controls.
   */

  /* --------------------------------------------------------------- CONTENT */
  stable(F.content, "html", "Text / HTML Block", "Display-only content with piping.", {
    baseType: "html", responseModel: "none", capabilities: [], validations: [],
  }),
  stable(F.content, "embedded", "Embedded Data Field", "Captured from the URL or panel.", {
    baseType: "embedded_data", responseModel: "derived", capabilities: [], validations: [],
  }),
];

/**
 * Row-based question types are unusable with zero rows: a matrix renders an
 * empty grid, and a swipe deck reports "0 cards judged" because its cards ARE
 * its rows. Nothing in the catalog declared starter rows, so every one of them
 * was born broken. Rather than repeat a `defaults.rows` block on a dozen
 * entries, seed any stable row-driven variant that doesn't bring its own.
 */
const ROW_DRIVEN_BASE_TYPES = [
  "matrix_single",
  "matrix_multi",
  "matrix_numeric",
  "matrix_text",
  "matrix_dropdown",
];

/**
 * Numeric codes, so the seeded rows and anything the programmer adds after
 * them form one consistent 1..N sequence (and stay re-sequenceable). A mixed
 * list like r1, r2, r3, 4 is exactly the confusion this batch was reported for.
 */
function starterRows(v: QuestionVariantDef): { code: string; label: string }[] {
  const noun = v.renderer === "swipe" ? "Card" : "Statement";
  return [1, 2, 3].map((n) => ({ code: String(n), label: `${noun} ${n}` }));
}

for (const v of QUESTION_VARIANTS) {
  if (
    v.status === "stable" &&
    ROW_DRIVEN_BASE_TYPES.includes(v.baseType) &&
    !v.defaults?.rows
  ) {
    v.defaults = { ...(v.defaults ?? {}), rows: starterRows(v) };
  }
  if (!variantRegistry.has(v.id)) variantRegistry.register(v);
}

/* ------------------------------------------------------------- utilities */

export function variantFamilies(): { family: string; familyLabel: string; stable: number; withdrawn?: boolean }[] {
  const map = new Map<string, { family: string; familyLabel: string; stable: number; withdrawn?: boolean }>();
  for (const v of QUESTION_VARIANTS) {
    const e = map.get(v.family) ?? { family: v.family, familyLabel: v.familyLabel, stable: 0 };
    /* a family whose types were withdrawn and which offers nothing is GONE from the picker, not "coming soon" (set below) */
    if (v.withdrawn) e.withdrawn = true;
    /*
     * `stable` counts what a programmer can actually PICK as a distinct type
     * in this family: selectable, and not a preset (a preset is shown under
     * its parent, wherever that parent lives). It used to count every
     * `status: "stable"` record, which included the retired duplicates and
     * every preset — so the Single Select family advertised 20 when it offers
     * 12, and the number nobody trusted was the one meant to help them.
     */
    if (isSelectableVariant(v) && !offeredParentOf(v)) e.stable++;
    // a preset whose parent lives elsewhere is something this family OFFERS (a card in its pane), so it counts here
    else if (isSelectableVariant(v) && offeredParentOf(v)?.family !== v.family) e.stable++;
    map.set(v.family, e);
  }
  for (const e of map.values()) if (e.stable > 0) delete e.withdrawn;
  return [...map.values()];
}

/**
 * The type a preset is shown under — or nothing, when the variant is a type
 * itself, or its parent has been withdrawn / retired and is no longer a card
 * to sit under.
 */
export function offeredParentOf(v: QuestionVariantDef): QuestionVariantDef | undefined {
  const parent = v.presetOf ? variantRegistry.get(v.presetOf) : undefined;
  return parent && isSelectableVariant(parent) ? parent : undefined;
}

/** The family whose pane holds this variant in the picker and the type switcher. */
export function pickerFamilyOf(v: QuestionVariantDef): string {
  return offeredParentOf(v)?.family ?? v.family;
}

export function variantsOf(family: string): QuestionVariantDef[] {
  return QUESTION_VARIANTS.filter((v) => v.family === family);
}

/**
 * THE PICKER'S VIEW OF A FAMILY: its types, each carrying its presets.
 *
 * A type is a selectable variant that is not itself a preset. Its presets are
 * every selectable variant that names it as `presetOf` — from ANY family, so
 * `numeric.percentage_slider` appears under `slider.single` in the Slider
 * family and nowhere else. That is the whole point: a starting point is found
 * next to the thing it starts from, and the same question has one home.
 *
 * Planned entries are returned separately so the picker can still show what
 * is coming, greyed out, without a placeholder ever being mistaken for a type.
 */
/** the Open-End family's picker: Single-Line, Multiple-Line, Essay, Password — the other text variants stay registered for the surveys and actions that use them */
export const OPEN_END_PICKER = ["text.single_line", "text.multi_line", "text.essay", "text.password", "text.highlighter"] as const;

export function pickerTypesOf(family: string): {
  types: { type: QuestionVariantDef; presets: QuestionVariantDef[] }[];
  /**
   * Presets registered IN this family whose parent type lives elsewhere —
   * "Speech-to-Text Response" in Video / Audio (a Multi-Line Text with
   * dictation on), the AI family's classification / sentiment / probe. They
   * are shown here as cards saying what they create, AND under their parent.
   * Two places to find them, one thing created.
   */
  crossPresets: { preset: QuestionVariantDef; parent: QuestionVariantDef }[];
} {
  /* THE OPEN-END FAMILY OFFERS FOUR TYPES (2026-11-07, Excel item 3) — formats are Validation Rules → Content Type */
  if (family === "text") {
    return {
      types: OPEN_END_PICKER.map((id) => variantRegistry.get(id)).filter((v): v is QuestionVariantDef => !!v).map((type) => ({ type, presets: [] })),
      crossPresets: [],
    };
  }
  const inFamily = variantsOf(family);
  /* a preset whose parent type is no longer offered is a card of its own — it has nothing left to sit under */
  const types = inFamily
    .filter((v) => isSelectableVariant(v) && !offeredParentOf(v))
    .map((type) => ({ type, presets: presetsOf(type.id) }));
  const crossPresets = inFamily
    .filter((v) => isSelectableVariant(v) && offeredParentOf(v) && offeredParentOf(v)!.family !== family)
    .map((preset) => ({ preset, parent: offeredParentOf(preset)! }));
  return { types, crossPresets };
}

/**
 * WHAT A QUESTION MAY BE CONFIGURED WITH, given the variant it stores.
 *
 * A preset borrows its parent's identity, and it must borrow its parent's
 * configurability too — "Email" is Single-Line Text, so if Single-Line Text
 * can take dictation, so can Email. Reading the preset's own `capabilities`
 * would make a preset LESS configurable than the type it is a preset of,
 * which is the opposite of what a starting point is for. A retired id
 * resolves to its survivor first, as everywhere else.
 */
export function effectiveCapabilities(variantId: string | undefined): readonly VariantCapability[] | null {
  const v = resolveVariant(variantId);
  if (!v) return null;
  const parent = v.presetOf ? variantRegistry.get(v.presetOf) : undefined;
  return (parent ?? v).capabilities;
}

/** Every live preset of a type, in registry order. */
export function presetsOf(typeId: string): QuestionVariantDef[] {
  return QUESTION_VARIANTS.filter((v) => v.presetOf === typeId && isSelectableVariant(v));
}

/** Response model of a base type — the ground truth for conversion safety. */
export function responseModelOf(baseType: string): ResponseModel {
  switch (baseType) {
    case "single_select": case "dropdown": return "single_choice";
    case "multi_select": case "multi_dropdown": return "multiple_choice";
    case "image_select": return "multiple_choice"; // stored as array
    case "numeric": case "slider": case "nps": return "numeric";
    case "open_text": case "long_text": case "date": case "time": return "text";
    case "text_list": case "numeric_list": return "fields";
    case "matrix_single": case "matrix_multi": case "matrix_numeric":
    case "matrix_text": case "matrix_dropdown": return "per_row";
    case "composite": case "custom_table": return "cells";
    case "ranking": case "image_ranking": return "rank_order";
    case "allocation": return "allocation";
    case "conjoint_task": case "maxdiff_task": case "acbc_task": return "tasks";
    case "hotspot": case "annotation": case "media_timeline": case "text_highlight": case "tree_test": case "prototype_test": case "site_task": return "coordinates";
    case "journey_map": return "per_row";
    case "upload": return "media";
    case "geo": return "geo";
    case "video_interview": return "interview";
    case "repeating_group": return "fields";
    case "hidden": case "calculated": case "embedded_data": case "experiment": return "derived";
    case "html": return "none";
    default: return "none";
  }
}

/**
 * The response model actually in force for a question: its variant's, when it
 * has one, else the base type's default.
 *
 * `image_select` is why this exists — it backs both a single-choice and a
 * multiple-choice variant, so the base type alone cannot say what shape the
 * answer has. Anything deciding "is this answer an array or a scalar?" must
 * ask this rather than testing `q.type` against a hand-written list, because
 * such lists drift: one in the auto-punch engine omitted `image_select` (so a
 * punch overwrote the whole array with a single code) while one in the
 * response filter asserted it was scalar (so a filter on it matched nothing).
 */
export function effectiveResponseModel(q: { type: string; variant?: string | null }): ResponseModel {
  const v = q.variant ? resolveVariant(q.variant) : null;
  return v?.responseModel ?? responseModelOf(q.type);
}

/** Whether this question holds several codes at once. */
export function isMultiValuedQuestion(q: { type: string; variant?: string | null }): boolean {
  const m = effectiveResponseModel(q);
  return m === "multiple_choice" || m === "rank_order";
}

/**
 * Whether this question's answer is a single scalar stored directly under its
 * question id — the only shape for which a JSON containment test is equivalent
 * to equality.
 */
export function isScalarAnswerQuestion(q: { type: string; variant?: string | null }): boolean {
  const m = effectiveResponseModel(q);
  return m === "single_choice" || m === "numeric" || m === "text" || m === "derived";
}

/** Default variant id for a legacy question that has none stored.
 *  Prefers the variant with the base type's default renderer, so a plain
 *  numeric question infers as "Numeric Open End", never as "Star Rating". */
export function variantForLegacyType(baseType: string): string | undefined {
  const candidates = QUESTION_VARIANTS.filter(
    (v) => v.status === "stable" && v.baseType === baseType,
  );
  return (candidates.find((v) => !v.renderer) ?? candidates[0])?.id;
}

/** Is switching between these variants non-destructive for collected data,
 *  logic and exports? Same response model = safe. */
export function isSafeConversion(
  from: QuestionVariantDef | undefined,
  to: QuestionVariantDef,
  fromBaseType: string,
): boolean {
  const fromModel = from?.responseModel ?? responseModelOf(fromBaseType);
  return fromModel === to.responseModel;
}
