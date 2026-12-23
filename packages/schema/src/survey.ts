import { UxConfig } from "./ux.js";
import { z } from "zod";
import { AiConversation } from "./aiConversation.js";
import { Localization } from "./localization.js";
import { AnalysisPlan } from "./analysisPlan.js";
import { Condition } from "./conditions.js";
import { Question } from "./question.js";
import { FlowNode, LogicFlow, EmbeddedDataType } from "./flow.js";
import { QualityConfig } from "./quality.js";
import { ListFill } from "./listFill.js";
import { MediaDisplay } from "./mediaDisplay.js";
import { QualStudy } from "./qualStudy.js";
import { WavePlan } from "./waves.js";
import { AlertSettings, PanelConfig } from "./integrations.js";
import { AudienceSpecification } from "./recruitment.js";
import { AssessmentSettings } from "./assessment.js";
import { PortalSettings } from "./portal.js";

export const LibraryLink = z.object({
  id: z.string(),
  /** the library survey the element came from */
  library: z.object({ surveyId: z.string().optional(), title: z.string().optional() }),
  /** the item in the library: a block's id, `q:<question id>` or `list:<question id>` */
  itemId: z.string(),
  kind: z.enum(["block", "question", "list"]),
  version: z.union([z.number(), z.string()]),
  /** fingerprint of the item's content when it was inserted or last updated */
  hash: z.string(),
  /** the local flow node a block became */
  nodeId: z.string().optional(),
  /** the local question whose options a list became */
  optionsOf: z.string().optional(),
  /** library question id → local question id */
  keys: z.record(z.string()).default({}),
  /** library question id → fingerprint of that question as inserted: tells which questions were edited here */
  hashes: z.record(z.string()).optional(),
  insertedAt: z.string().optional(),
});
export type LibraryLink = z.infer<typeof LibraryLink>;

/** Named display-logic rules that can target anything (requirement §6). */
export const DisplayRule = z.object({
  id: z.string(),
  label: z.string().optional(),
  target: z.object({
    kind: z.enum(["question", "page", "section", "block", "option", "row", "column"]),
    ref: z.string(), // question/page/... id
    subRef: z.string().optional(), // option code / row code / column id
  }),
  action: z.enum(["show", "hide"]).default("show"),
  when: Condition,
});
export type DisplayRule = z.infer<typeof DisplayRule>;

/** Calculation definitions (requirement §14). Expressions use the calc DSL:
 *  e.g. "Q1 + Q2 + Q3", "pct(SCORE, 200)", "countif(Q5_*, '>', 3)". */
export const Calculation = z.object({
  id: z.string(),
  targetVariable: z.string(),
  label: z.string().optional(),
  expression: z.string(),
  /** When to (re)compute. */
  trigger: z.enum(["on_change", "on_page_submit", "on_complete"]).default("on_page_submit"),
  when: Condition.optional(),
  dataType: z.enum(["numeric", "text", "boolean"]).default("numeric"),
  notes: z.string().optional(),
});
export type Calculation = z.infer<typeof Calculation>;

/** Quotas (requirement §15). */
export const QuotaCell = z.object({
  id: z.string(),
  label: z.string(),
  when: Condition,
  /** The MAXIMUM: once `count >= limit` the cell is full and a hard quota routes on it. */
  limit: z.number(),
  limitType: z.enum(["count", "percent"]).default("count"),
  /**
   * The desired number of completes for this cell (same unit as `limit`),
   * optional and informational: the dashboard shows "remaining to target" next
   * to "remaining to maximum" and warns when the two are inconsistent. The
   * engine routes on `limit` alone, so a cell without a target behaves exactly
   * as every cell always has.
   */
  target: z.number().optional(),
  /**
   * I5 (2026-11-22) — COMPLETES THIS CELL ALREADY HAS FROM FIELDWORK ELSEWHERE: a survey moved from another platform
   * mid-field brings the counts it reached there (from the source file or a quota report), so a cell that was full
   * there is full here. Added to the LIVE counter wherever fullness is decided (the runtime, List Fill, conditions
   * that read the quota, the dashboard); never to the test counters. It lives on the definition, not in the
   * counters, so a recount from responses never wipes it; the dashboard shows it apart from the live count, and the
   * researcher can change or clear it.
   */
  carried: z.object({
    count: z.number().int().nonnegative(),
    /** where the number came from: "Qualtrics export", "quota report (quota.xlsx)", "entered by hand" */
    source: z.string().max(200),
    at: z.string().optional(),
  }).optional(),
});
export type QuotaCell = z.infer<typeof QuotaCell>;

export const Quota = z.object({
  id: z.string(),
  name: z.string(),
  mode: z.enum(["hard", "soft"]).default("hard"),
  /** Multi-dimensional quotas: cells are the cross-cells (e.g. Male×18-24). */
  cells: z.array(QuotaCell),
  /** Base for percent limits. */
  targetTotal: z.number().optional(),
  onFull: z
    .object({
      kind: z.enum(["terminate", "redirect", "flag", "warn"]).default("terminate"),
      url: z.string().optional(),
      message: z.string().optional(),
    })
    .default({ kind: "terminate" }),
  countStatus: z.array(z.enum(["complete", "in_progress"])).default(["complete"]),
});
export type Quota = z.infer<typeof Quota>;

/**
 * A REDIRECT RULE AT THE END OF THE SURVEY (2026-12-25): "respondents like THIS, leaving THIS way, go to THIS link".
 *
 * An ordered list on the survey. When a respondent reaches an end (a completed interview, a screen-out, a full
 * quota, a termination) the rules are read from the top and the first one that applies sends them to its link.
 * When none applies nothing changes: the respondent leaves as the survey already said (their vendor's own link,
 * the quota's over-quota link, the end's own link or message). A survey with no rules behaves exactly as before.
 */
export const ExitRule = z.object({
  id: z.string(),
  name: z.string().max(120).optional(),
  enabled: z.boolean().default(true),
  /** which ways of leaving this rule is for; empty = every one */
  outcomes: z.array(z.enum(["complete", "screened", "quota_full", "terminated"])).default([]),
  /** with "quota_full": only when one of THESE quotas was the full one; empty = any quota */
  quotaIds: z.array(z.string()).default([]),
  /** who it is for (a hidden value from the link, a vendor, an answer); absent = everyone */
  when: Condition.optional(),
  /** where to send them; may carry values ({{ed.pid}}, {{response.id}}) like every other redirect */
  url: z.string().max(2000),
});
export type ExitRule = z.infer<typeof ExitRule>;

export const ResearchConstruct = z.object({
  name: z.string(),
  role: z.enum(["independent", "dependent", "mediator", "moderator", "control", "screening", "descriptive"]).default("descriptive"),
  definition: z.string().optional(),
  /** question ids that measure it */
  questionIds: z.array(z.string()).default([]),
  /**
   * HOW IT CAME TO BE (2026-11-02): "hypothesis" when the engine created it from a hypothesis's reading
   * (researchLinks.ts) rather than a person or a design proposal. Absent on every construct made before.
   */
  origin: z.enum(["hypothesis", "qualitative"]).optional(),
  /** the facets of a construct handed over from the qualitative phase: its subthemes and codes (2026-11-05) */
  facets: z.array(z.string()).optional(),
  /**
   * Questions that MAY measure it but were not linked because the match was not certain — a person decides
   * (link, or dismiss). Never counted as measuring the construct. Rebuilt on every linking pass.
   */
  review: z.array(z.object({ questionId: z.string(), reason: z.string() })).optional(),
  /** question ids a person dismissed from `review`: never suggested again for this construct */
  dismissed: z.array(z.string()).optional(),
});
export type ResearchConstruct = z.infer<typeof ResearchConstruct>;

/**
 * WHAT A HYPOTHESIS STATES, structured (Research Engine audit, Phase 3). The
 * statement itself stays in `ResearchDesign.hypotheses[i]` (every label,
 * tag and plan item names a hypothesis by position); this is the reading of
 * it — type, direction, the constructs on each side, the effect expected —
 * recorded by the researcher or the copilot, or parsed from the words when
 * absent. Aligned with `hypotheses` by index.
 */
export const HypothesisDetail = z.object({
  /** causal (X drives Y), association (X relates to Y), difference (A is higher than B), descriptive (a level or share) */
  type: z.enum(["causal", "association", "difference", "descriptive"]).optional(),
  /** positive / negative: the sign of the relation or the side of the difference; "difference" when a side is not stated */
  direction: z.enum(["positive", "negative", "difference", "none"]).optional(),
  /** construct names from `constructs`, or the words of the statement when no construct is recorded */
  independent: z.string().optional(),
  dependent: z.string().optional(),
  moderator: z.string().optional(),
  mediator: z.string().optional(),
  /** difference: the group said to be higher, and the one said to be lower */
  group: z.string().optional(),
  lower: z.string().optional(),
  expectedEffect: z.enum(["small", "medium", "large"]).optional(),
  /**
   * A DIFFERENCE BETWEEN GROUPS, at the level of answer options (2026-11-02): the question that defines the groups
   * and the option codes on each side — "women are more satisfied than men" → Q2 codes [2] higher, [1] lower.
   * Written by the linking pass when the groups' words name a question's options; absent otherwise.
   */
  groupOptions: z.object({ questionId: z.string(), higher: z.array(z.union([z.string(), z.number()])).default([]), lower: z.array(z.union([z.string(), z.number()])).default([]) }).optional(),
  /** the researcher's own standing of it — the fieldwork verdicts live on the analysis run */
  status: z.enum(["proposed", "supported", "not_supported", "mixed", "inconclusive"]).optional(),
  note: z.string().optional(),
});
export type HypothesisDetail = z.infer<typeof HypothesisDetail>;

/** a key performance indicator the study reports: a variable (or derived variable) and, when known, the target */
export const ResearchKpi = z.object({
  name: z.string(),
  /** the variable name it is read from */
  variable: z.string().optional(),
  /** "top-2-box share", "mean", "NPS" */
  measure: z.string().optional(),
  target: z.string().optional(),
  direction: z.enum(["higher", "lower"]).optional(),
});
export type ResearchKpi = z.infer<typeof ResearchKpi>;

/** who the questionnaire is written for — what adaptation reads (Phase 3) */
export const ResearchAudience = z.object({
  description: z.string(),
  /** what sets them apart and what to assume: "first-time buyers — no brand vocabulary, no prior experience of the category" */
  characteristics: z.array(z.string()).default([]),
  /** plain / general / expert */
  literacy: z.enum(["plain", "general", "expert"]).optional(),
  tone: z.string().optional(),
  language: z.string().optional(),
});
export type ResearchAudience = z.infer<typeof ResearchAudience>;

/**
 * THE PROJECT BRIEF (Phase 8) — what the study is for, in the client's terms:
 * who asked, the business question behind the research objective, the
 * decision the findings will inform, who will read them, when. Carried into
 * the proposal, the report and the deck, and copied between projects.
 */
export const ResearchBrief = z.object({
  /** the organisation the study is for */
  client: z.string().optional(),
  /** the business question, in the client's words ("Should we cut the price of Brand A?") */
  businessQuestion: z.string().optional(),
  /** the decision the findings inform ("whether to launch the 500ml pack in Q2") */
  decision: z.string().optional(),
  /** context the reader needs: the market, what is already known, why now */
  background: z.string().optional(),
  /** who reads the findings and acts on them */
  stakeholders: z.array(z.string()).default([]),
  /** when the findings are needed, as a date or in words */
  deadline: z.string().optional(),
  /** what the client receives */
  deliverables: z.array(z.string()).default([]),
});
export type ResearchBrief = z.infer<typeof ResearchBrief>;

/**
 * THE FIELDWORK PLAN (Intelligent Mode IM5, 2026-11-06): what the study will field, when, at what pace and with
 * which risks — written from a brief by `fieldworkPlan` in @rescript/engine and stored as the plan of record, so
 * the timeline, the daily targets and the quota pacing are the same wherever they are shown. Every number carries
 * where it came from (`basis`): the brief, the survey, or an assumption that is said to be one.
 */
export const FieldworkPlanRecord = z.object({
  completes: z.number().int().positive(),
  startDate: z.string(),
  endDate: z.string(),
  fieldDays: z.number().int().positive(),
  softLaunch: z.number().int().nonnegative(),
  dailyTarget: z.number().nonnegative(),
  loiMinutes: z.number().positive().optional(),
  incidence: z.number().min(0).max(100).optional(),
  invitations: z.number().int().nonnegative().optional(),
  cpi: z.number().nonnegative().optional(),
  budget: z.number().nonnegative().optional(),
  currency: z.string().optional(),
  cost: z.number().nonnegative().optional(),
  markets: z.array(z.object({ market: z.string(), completes: z.number().int().nonnegative() })).default([]),
  milestones: z.array(z.object({ date: z.string(), what: z.string() })).default([]),
  risks: z.array(z.object({ risk: z.string(), because: z.string(), mitigation: z.string() })).default([]),
  basis: z.record(z.string()).default({}),
  plannedAt: z.string().optional(),
});
export type FieldworkPlanRecord = z.infer<typeof FieldworkPlanRecord>;

export const ResearchDesign = z.object({
  /** the project brief — the client's question and decision behind the objective (Phase 8) */
  brief: ResearchBrief.optional(),
  objective: z.string().optional(),
  hypotheses: z.array(z.string()).default([]),
  /** the structured reading of each hypothesis, by index (Phase 3) */
  hypothesisDetails: z.array(HypothesisDetail).default([]),
  /** the questions the research answers, in words ("Why do customers switch?") */
  researchQuestions: z.array(z.string()).default([]),
  kpis: z.array(ResearchKpi).default([]),
  audience: ResearchAudience.optional(),
  population: z.string().optional(),
  /**
   * The completes the study is planned to achieve, when the researcher says
   * so. The analysis framework reads it (with the quotas' targets) to say
   * whether a planned table or test has the base it needs.
   */
  sampleSize: z.number().int().positive().optional(),
  methodology: z.string().optional(),
  constructs: z.array(ResearchConstruct).default([]),
  /** analysis the design anticipates: "compare purchase intent by exposure tertile" */
  analysis: z.array(z.string()).default([]),
  /** what the design rests on that the researcher has not confirmed */
  assumptions: z.array(z.string()).default([]),
  /** the research documents it drew on, by name */
  sources: z.array(z.string()).default([]),
  /**
   * The analysis framework, planned before fieldwork: the crosstabs, tests,
   * derived variables and segments the study will run — see analysisPlan.ts.
   */
  analysisPlan: AnalysisPlan.optional(),
  /**
   * The research design ENFORCED (Research Engine audit, Phase 7): when
   * true, the research-level checks are blockers — a change that leaves a
   * hypothesis unmeasured, a planned analysis reading a variable that is
   * gone, a KPI with no variable or a construct with no question is refused
   * at the change, with the gap named, rather than reported later. Off by
   * default; the researcher asks for it ("enforce the research design").
   */
  strict: z.boolean().optional(),
  /** the fieldwork plan of record (IM5) — see FieldworkPlanRecord */
  fieldwork: FieldworkPlanRecord.optional(),
  updatedAt: z.string().optional(),
});
export type ResearchDesign = z.infer<typeof ResearchDesign>;

export const ImportMapEntry = z.object({
  kind: z.enum(["question", "variable", "option", "row", "block", "page", "embedded", "quota", "loop", "branch", "randomizer", "group", "end"]),
  /** the source's identifier: QID15, Q5, BL_3pT, Country, QID15/choice 3 */
  source: z.string(),
  /** what it is in this survey */
  rescript: z.string(),
  /** why it differs, when it does: "id already used", "not a valid variable name" */
  reason: z.string().optional(),
});
export type ImportMapEntry = z.infer<typeof ImportMapEntry>;

export const ImportRecord = z.object({
  id: z.string(),
  platform: z.string(),
  format: z.string(),
  fileName: z.string(),
  fingerprint: z.string(),
  importedAt: z.string(),
  scope: z.string().optional(),
  /** into a new project, or merged into an existing one */
  mode: z.enum(["new", "merge"]).default("new"),
  /**
   * Identity: every question, variable, block, page, embedded field, quota
   * and loop, source → Rescript. Option and row entries are kept only where
   * the code changed (the codes are otherwise the source's own), so the
   * record stays small in every stored version.
   */
  map: z.array(ImportMapEntry).default([]),
  /**
   * What the migration left for a person to decide (the report's "requires
   * review" list), so the project carries it: Intelligent mode answers "what
   * could not be migrated?" from here in any later session.
   */
  review: z.array(z.object({
    location: z.string(),
    type: z.string(),
    severity: z.enum(["high", "medium", "low", "info"]),
    message: z.string(),
    suggestion: z.string().optional(),
    refs: z.array(z.string()).optional(),
    /** the Rescript question it concerns, when there is one */
    questionId: z.string().optional(),
  })).default([]),
});
export type ImportRecord = z.infer<typeof ImportRecord>;

/** Custom scripts (requirement §13). Executed by the sandboxed script host. */
export const CustomScript = z.object({
  id: z.string(),
  name: z.string(),
  scope: z.enum(["survey", "page", "question"]).default("survey"),
  ref: z.string().optional(), // page/question id when scoped
  event: z
    .enum(["on_load", "on_change", "on_submit", "on_validate", "on_complete"])
    .default("on_load"),
  code: z.string(),
  enabled: z.boolean().default(true),
  notes: z.string().optional(),
  /** Run only when this condition holds (any nesting) — the "script guard". */
  when: Condition.optional(),
  /**
   * Who wrote it (2026-11-09): a person in the Scripts panel, the AI (logic-script actions), or an import. Shown with the
   * script's lifecycle — generated / executed / validated (packages/templates/src/scriptLifecycle.ts). Absent on older
   * scripts ("unknown").
   */
  origin: z.enum(["person", "ai", "import"]).optional(),
});
export type CustomScript = z.infer<typeof CustomScript>;

export const BrandingBackground = z.object({
  image: z.string().optional(),
  size: z.enum(["cover", "contain", "auto"]).default("cover"),
  position: z.string().default("center"),
  repeat: z.boolean().default(false),
  attachment: z.enum(["fixed", "scroll"]).default("fixed"),
  /** a translucent colour laid over the image (rgba / hex with alpha) */
  overlay: z.string().optional(),
  /** a CSS gradient, used on its own or under the image */
  gradient: z.string().optional(),
});
export type BrandingBackground = z.infer<typeof BrandingBackground>;

export const BrandingAppearance = z.object({
  shadow: z.enum(["none", "soft", "medium", "strong"]).optional(),
  cardPadding: z.string().optional(),
  borderWidth: z.string().optional(),
  /**
   * how answer options are drawn: bordered rows (default), raised cards, pills, minimal — or "tiles": selection
   * cards with no visible radio button / checkbox (a check badge marks the choice), grids as selectable boxes. The
   * input stays in the page for keyboards and screen readers; the stored answer is the same.
   */
  optionStyle: z.enum(["default", "cards", "pills", "minimal", "tiles"]).optional(),
  /**
   * THE THEME'S IDENTITY (2026-11-07): beyond colours — typography accents, backgrounds, decorations, how selection
   * looks and moves. peach (signature, premium), kids (playful, cartoon), robotics (futuristic, glowing), creative
   * (gradients, SaaS). Absent = the plain look every existing survey has.
   */
  motif: z.enum(["peach", "kids", "robotics", "creative"]).optional(),
  /** the motif's illustrations (original artwork drawn in CSS / SVG); default on when a motif is set */
  illustrations: z.boolean().optional(),
  /** transitions and selection feedback: none, subtle (default), lively (a small pop on selection) */
  motion: z.enum(["none", "subtle", "lively"]).optional(),
  /** radio buttons and checkboxes: the browser's own, or drawn in the theme's colours */
  controlStyle: z.enum(["native", "custom"]).optional(),
  optionGap: z.string().optional(),
  inputStyle: z.enum(["outlined", "filled", "underline"]).optional(),
  focusColor: z.string().optional(),
  /** how strongly a selected option is tinted with the primary colour, 0–40 (%) */
  selectedTint: z.number().min(0).max(40).optional(),
  buttonRadius: z.string().optional(),
  progressHeight: z.string().optional(),
  logoMaxHeight: z.string().optional(),
});
export type BrandingAppearance = z.infer<typeof BrandingAppearance>;

export const DeviceOverrides = z.object({
  baseSize: z.string().optional(),
  maxWidth: z.string().optional(),
  cardPadding: z.string().optional(),
  optionGap: z.string().optional(),
  radius: z.string().optional(),
  questionSize: z.string().optional(),
  hideBackgroundImage: z.boolean().optional(),
});
export type DeviceOverrides = z.infer<typeof DeviceOverrides>;

/** Branding / theming (requirement §19). */
export const Branding = z.object({
  themeId: z.string().optional(),
  logoUrl: z.string().optional(),
  logoPosition: z.enum(["left", "center", "right"]).default("left"),
  /** the logo's size and fit — set with controls in Branding, not CSS */
  logoDisplay: MediaDisplay.optional(),
  colors: z
    .object({
      primary: z.string().default("#2563eb"),
      secondary: z.string().default("#0f172a"),
      background: z.string().default("#f8fafc"),
      surface: z.string().default("#ffffff"),
      text: z.string().default("#0f172a"),
      subtleText: z.string().default("#64748b"),
      border: z.string().default("#e2e8f0"),
      error: z.string().default("#dc2626"),
      /*
       * Sept 21 (Desktop layout + Advanced Theming): every one of these is
       * OPTIONAL and left unset by default, on purpose — each has a CSS
       * fallback chain (see questions.css's `:root`) back to one of the
       * eight colors above, so a survey that never touches them renders
       * byte-for-byte as it did before this existed. Setting one is an
       * explicit decoupling: "buttons are not the same color as selected
       * options," not a requirement to restate the whole palette.
       */
      accent: z.string().optional(), // falls back to primary
      heading: z.string().optional(), // falls back to text
      link: z.string().optional(), // falls back to accent -> primary
      inputBackground: z.string().optional(), // falls back to surface
      buttonBackground: z.string().optional(), // falls back to primary
      buttonText: z.string().optional(), // falls back to white
      progress: z.string().optional(), // falls back to accent -> primary
    })
    .default({}),
  typography: z
    .object({
      fontFamily: z.string().default("Inter, system-ui, sans-serif"),
      baseSize: z.string().default("16px"),
      headingWeight: z.number().default(650),
      /* optional refinements (Sept 28, advanced theming) — absent, the renderer's defaults stand */
      headingFont: z.string().optional(),
      lineHeight: z.string().optional(),
      letterSpacing: z.string().optional(),
      /** the question text's size, relative to the base size (default 1.08em) */
      questionSize: z.string().optional(),
    })
    .default({}),
  layout: z
    .object({
      maxWidth: z.string().default("760px"),
      /*
       * Sept 21 (Desktop layout fix): "full" is the NEW field's own default —
       * not a change to `maxWidth`'s default, deliberately. `maxWidth` has
       * been "760px" since this schema's first version, and every survey
       * ever saved already has that literal baked into its stored JSON (zod
       * defaults materialize on parse); changing ITS default would do
       * nothing for a single already-created survey. `widthMode` is a name
       * that has never existed in any stored definition, so its default
       * applies uniformly — old surveys and new ones alike — the next time
       * each is loaded, with no migration and no guessing at which "760px"
       * was a deliberate choice.
       *
       * "full": the desktop shell ignores `maxWidth` and fills the
       * available width (a small fixed gutter aside) — the September
       * review's "the survey should feel like a complete, full-width
       * experience". "contained": the pre-existing centered, capped-width
       * look, for a designer who wants it back.
       */
      widthMode: z.enum(["full", "contained"]).default("full"),
      /** Where survey content sits when it is narrower than the shell —
       *  always in "contained" mode, and whenever `maxWidth` still applies
       *  in "full" mode via custom CSS. Left is the LTR default; a designer
       *  building for an RTL locale or a centered brand look picks the
       *  other two explicitly — this never inverts itself automatically. */
      contentAlign: z.enum(["left", "center", "right"]).default("left"),
      cardStyle: z.enum(["flat", "card", "line"]).default("card"),
      radius: z.string().default("12px"),
      spacing: z.enum(["compact", "regular", "relaxed"]).default("regular"),
      progressBar: z.enum(["top", "bottom", "none"]).default("top"),
      progressStyle: z.enum(["bar", "steps", "percent"]).default("bar"),
      /**
       * Survey-wide default for whether block names reach respondents. `true`
       * keeps what every existing survey did; a block can override it either
       * way with its own `showTitle`.
       */
      showBlockTitles: z.boolean().default(true),
      /**
       * QUESTION NUMBERS SHOWN TO RESPONDENTS (audit 2026-11-07). "none" (the default — every survey so far),
       * "code" (the question's code: "Q7."), or "sequence" (1., 2., 3. … in survey order, counting only questions a
       * respondent answers — not text blocks, hidden or calculated questions). Static, like Qualtrics' numbering.
       */
      questionNumbers: z.enum(["none", "code", "sequence"]).optional(),
      /** OPTION LETTERING: "none" (default), "letters" (A. B. C.) or "numbers" (1. 2. 3.) before each choice of a list question */
      optionNumbering: z.enum(["none", "letters", "numbers"]).optional(),
      /**
       * AUTO-ADVANCE (audit 2026-11-07): on a page whose only answerable question is a single choice, choosing an
       * answer moves on by itself (after a short beat, so the choice is seen). Never when the choice opens an "Other"
       * box, has an error, or the page holds anything else to answer. Off unless switched on.
       */
      autoAdvance: z.boolean().optional(),
      /**
       * PRESENTATION MODE — how the SAME survey is shown, never what it asks.
       *
       * "pages" is every survey so far: a page's questions together, Next
       * between pages. "conversational" shows one question at a time inside
       * each page, with the questions already answered above it as a
       * transcript, in chat framing. The flow, the pages, validation, logic,
       * quotas and exports are identical in both — the Runner walks the
       * page's visible questions with a cursor instead of listing them. That
       * is why this is a layout setting and not a question type: a
       * "conversational survey" is the survey, presented differently.
       */
      presentation: z.enum(["pages", "conversational"]).default("pages"),
      /**
       * VOICE — read questions aloud (speech synthesis) and let every text
       * question be dictated (`speech_input`, as if each had it set). Both
       * are per-survey switches over capabilities that already exist per
       * question; `lang` is a BCP-47 tag for both, falling back to the
       * survey's language and then the browser's. A "voice survey" is the
       * survey, spoken.
       */
      voice: z
        .object({
          readAloud: z.boolean().default(false),
          dictation: z.boolean().default(false),
          lang: z.string().optional(),
        })
        .default({}),
    })
    .default({}),
  buttons: z
    .object({
      style: z.enum(["solid", "outline", "pill"]).default("solid"),
      nextLabel: z.string().default("Next"),
      backLabel: z.string().default("Back"),
      submitLabel: z.string().default("Submit"),
      showBack: z.boolean().default(true),
    })
    .default({}),
  /**
   * THE PAGE BEHIND THE SURVEY: an image (https or an inline image), how it
   * sits, a colour overlay to keep text readable over it, or a gradient.
   * Absent, the page is `colors.background` as before.
   */
  background: BrandingBackground.optional(),
  /**
   * WHAT THE RENDERER USED TO HARD-CODE — shadows, padding, borders, option
   * and control style, inputs, focus, the selected tint, button radius,
   * progress height, logo size. Every field optional; each falls back to the
   * value the stylesheet always used, so an unset survey looks exactly as it
   * did.
   */
  appearance: BrandingAppearance.optional(),
  /** per-device overrides of the sizes that matter on small screens */
  responsive: z.object({ tablet: DeviceOverrides.optional(), mobile: DeviceOverrides.optional() }).optional(),
  headerHtml: z.string().optional(),
  footerHtml: z.string().optional(),
  customCss: z.string().optional(),
  customJs: z.string().optional(),
  /**
   * THE AI INTERVIEWER — interaction (text / voice / both), conversation
   * (standard / conversational / adaptive), voice profile, locale, reading
   * controls, audio, guardrails. Part of the brand experience so a client's
   * voice travels with their logo. Optional: absent, the engine derives it
   * from `layout.presentation` / `layout.voice` (the older settings), so
   * every existing survey behaves exactly as before. See aiConversation.ts.
   */
  aiConversation: AiConversation.optional(),
});
export type Branding = z.infer<typeof Branding>;

/** Reference to a generated research design file (requirements §16–18). */
export const DesignReference = z.object({
  id: z.string(),
  kind: z.string(), // "conjoint" | "maxdiff" | custom generator key
  name: z.string(),
  version: z.number().default(1),
  seed: z.number().optional(),
  /** Generator configuration — shape owned by the generator plugin. */
  config: z.record(z.any()),
  /** Inline generated design (rows) or storage pointer. */
  file: z
    .object({
      format: z.enum(["json", "csv"]).default("json"),
      columns: z.array(z.string()).default([]),
      rows: z.array(z.record(z.any())).default([]),
      storagePath: z.string().optional(),
      generatedAt: z.string().optional(),
      /**
       * What the generator reported about the design it made — level
       * frequencies, `diagnostics` (two-way balance, METHOD-05), `warnings`
       * and, for a menu, the `currency` its totals are shown in (METHOD-15).
       * Optional and additive: a design file without it reads exactly as
       * before.
       */
      summary: z.record(z.any()).optional(),
    })
    .optional(),
});
export type DesignReference = z.infer<typeof DesignReference>;

/** Variable dictionary entry (requirement §9) — generated, stored for export. */
/* ==================================================== named expressions (§34, §35)
 *
 * IS_HIGH_VALUE, HAS_APPLE, PREMIUM_CUSTOMER — a condition written once and
 * referenced everywhere.
 *
 * THE WHOLE IMPLEMENTATION IS A NEW SOURCE KIND. A named expression is an
 * ordinary `Condition` stored under a name; referencing one is a rule whose
 * source is `{ kind: "rule", ref: <id> }`, and the evaluator resolves it by
 * evaluating the stored tree in the same context. So it works in display
 * logic, skip logic, masking, option and row logic, eligibility, auto punch,
 * auto select, list logic, list operations, branching, loop conditions, quota
 * cells and validation — all fourteen — without any of them being told it
 * exists. Anything else would have been fourteen implementations of "look up
 * a rule".
 *
 * It is deliberately NOT a calculation. A calculation is a stored string in
 * the calc language, evaluated on a trigger and snapshotted into a variable;
 * a named expression is a live predicate in the condition language, evaluated
 * where it is used. The difference matters when the answer changes after the
 * trigger fired.
 *
 * Recursion is the obvious hazard — a macro that references itself, or two
 * that reference each other, is a hang rather than a wrong answer — so the
 * evaluator carries a resolution stack and `lintNamedExpressions` reports
 * cycles before deployment.
 */
export const NamedExpression = z.object({
  /** Stable id. What a reference stores, so renaming is free. */
  id: z.string(),
  /**
   * What a programmer types: IS_HIGH_VALUE. Upper snake case by convention
   * rather than by rule, because it reads as a constant at the point of use.
   */
  name: z.string(),
  description: z.string().optional(),
  when: Condition,
});
export type NamedExpression = z.infer<typeof NamedExpression>;

export const VariableDef = z.object({
  name: z.string(),
  label: z.string(),
  questionId: z.string().optional(),
  questionCode: z.string().optional(),
  questionText: z.string().optional(),
  dataType: z.enum(["numeric", "text", "date", "time", "boolean"]),
  responseType: z.string(),
  valueCodes: z.array(z.union([z.string(), z.number()])).default([]),
  valueLabels: z.record(z.string()).default({}),
  /** code → the option's export value, present only when some option sets one (2026-11-07) */
  exportValues: z.record(z.union([z.string(), z.number()])).optional(),
  pageId: z.string().optional(),
  sectionId: z.string().optional(),
  derived: z.boolean().default(false),
  hidden: z.boolean().default(false),
  sourceQuestion: z.string().optional(),
  rowCode: z.string().optional(),
  columnId: z.string().optional(),
  optionCode: z.string().optional(),
  notes: z.string().optional(),
  /*
   * LOOP SCOPE (§36, §37). A variable produced by a loop — an iteration of a
   * question inside it, or one of the loop's own LOOP_* variables — says which
   * loop, which iteration and, for a reference value, which column. The
   * dictionary UI groups by `loopId` so a loop's references read as belonging
   * to the loop rather than as more survey-wide fields.
   */
  loopId: z.string().optional(),
  loopVar: z.string().optional(),
  iteration: z.number().optional(),
  referenceColumn: z.string().optional(),

  /*
   * DELIVERY PROPERTIES (§44, phase 2).
   *
   * Everything above describes what the variable IS, and is derived from the
   * questionnaire. These three describe how it should LEAVE the platform, and
   * are the researcher's to set — which is why they are the first structural
   * fields `applyOverrides` accepts.
   */

  /*
   * Codes that mean "no answer" rather than an answer: 99 = Prefer not to
   * say, 999 = Not asked. SPSS and SAS can declare these, so a mean excludes
   * them automatically instead of averaging 99s into the result — which is
   * the kind of error that survives all the way to a client report.
   *
   * Declared, never removed. The value stays in the cell and stays readable;
   * what changes is that the package knows not to treat it as data.
   *
   * Optional rather than defaulted to `[]`, so that every existing place that
   * builds a VariableDef literal stays valid and "nothing declared" is one
   * state rather than two. Read it as `v.missingValues ?? []`.
   */
  missingValues: z.array(z.union([z.string(), z.number()])).optional(),

  /*
   * The column name in exported data files, when it should differ from the
   * variable name. A house standard may want `Q1` in the platform and
   * `S1_GENDER` in every delivery, and renaming the variable to get that
   * would rewrite the logic that refers to it.
   *
   * Empty means "use the variable name", which is the normal case.
   */
  exportName: z.string().optional(),

  /*
   * How a statistical package should treat the variable: nominal categories,
   * an ordered scale, or a continuous measure. It drives SPSS's measurement
   * level and what a package offers by default — a mean on a nominal
   * variable is nonsense, and the file can say so.
   */
  measure: z.enum(["nominal", "ordinal", "scale"]).optional(),
});
export type VariableDef = z.infer<typeof VariableDef>;

/**
 * A VARIABLE NAMING TEMPLATE (§44, phase 3).
 *
 * A house standard, written down once and applied to the whole
 * questionnaire: `Q{number}`, `SEC{section}_Q{number:2}`, `DEM_{shortname}`.
 * Research teams have these conventions already — they just keep them in a
 * Word document and apply them by hand, which is why a study's variable
 * names drift halfway through fieldwork.
 *
 * The pattern names the QUESTION's base variable only. The engine composes
 * the derived columns from that base (`_<row>`, `_<option>`, `_LAT`), and
 * those suffixes are fixed: the dictionary builder and the runtime flattener
 * each spell them out in their own code, and a template that changed one
 * without the other would declare columns nothing fills.
 */
export const NamingTemplate = z.object({
  id: z.string(),
  name: z.string(),
  /** e.g. `SEC{section}_Q{number:2}` — see `renderNamingTemplate` for the tokens */
  pattern: z.string(),
  /**
   * How the DERIVED columns are named — `Q1_1` per option, `Q1_R2` per row,
   * `Q1_R2_C1` per cell. Absent means the platform's own scheme, which is
   * what every survey so far produces. See `derivedNames.ts`, and note these
   * can only be changed before a survey has responses.
   */
  suffixes: z.object({
    option: z.string().optional(),
    row: z.string().optional(),
    cell: z.string().optional(),
    index: z.string().optional(),
  }).optional(),
  notes: z.string().optional(),
});
export type NamingTemplate = z.infer<typeof NamingTemplate>;

/**
 * A SAVED SET OF EXPORT CHOICES (§44, phase 4).
 *
 * "SPSS Research Export", "Client Data Export", "Raw Data" — the settings a
 * team delivers with, under a name they recognise. Stored workspace-wide in
 * `public.data_export_presets`, not on the survey, because a delivery
 * standard belongs to the team: a tracker's wave 6 has to export exactly as
 * wave 1 did, and a new study should start from the house standard rather
 * than from whatever was last clicked.
 *
 * Validated on the way OUT of the database as well as in. A row written by an
 * older build must not be able to make a newer one export something it did
 * not mean to, and an unknown format silently falling through to CSV is the
 * sort of thing nobody notices until the client opens it.
 */
export const DataExportPreset = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  format: z.enum(["csv", "xlsx", "json", "sav", "sas", "dta"]).default("csv"),
  /** how coded answers are written — ignored by sav/sas, which carry metadata */
  values: z.enum(["code", "label", "code_label"]).default("code"),
  headers: z.enum(["name", "label", "name_label"]).default("name"),
  /** `all`, `clean`, or `custom:CLS1,CLS2` — the same grammar the route parses */
  dataset: z.string().default("all"),
  quality: z.boolean().default(false),
  /** ship the data dictionary alongside the data */
  includeDictionary: z.boolean().default(false),
});
export type DataExportPreset = z.infer<typeof DataExportPreset>;

export const DeploymentConfig = z.object({
  clientSlug: z.string().default("client"),
  studySlug: z.string().default("study-001"),
  customDomain: z.string().optional(),
  access: z
    .object({
      mode: z.enum(["open", "password", "unique_links", "invitation"]).default("open"),
      password: z.string().optional(),
      allowRetake: z.boolean().default(false),
      captureAnonymous: z.boolean().default(true),
      /**
       * A bot challenge (Cloudflare Turnstile) before the first page of an OPEN live link (audit P1-08). Off when
       * absent. It only runs where the runtime has TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY; elsewhere it does
       * nothing. Test links, resumes and closed access modes are never challenged.
       */
      botChallenge: z.boolean().optional(),
    })
    .default({}),
  languages: z.array(z.string()).default(["en"]),
  /**
   * DICTATION ON EVERY OPEN TEXT FIELD — the survey-wide switch. Absent (every
   * survey so far) or true: each editable free-text field shows a microphone
   * when the respondent's browser can recognise speech (browser-native, no
   * audio leaves the device). `false` turns it off everywhere; a question
   * turns it off for itself with `settings.speechInput: false`. See
   * `speechInputFor` in `@rescript/engine`.
   */
  speechInput: z.boolean().optional(),
  /**
   * SERVER DICTATION (2026-10-22, engine item #16): where the browser has no
   * speech recogniser (Firefox) or it fails, the microphone records the answer
   * and sends it to the runtime's speech-to-text (metered to the project), after
   * the respondent agrees once. Absent or true = on (it only appears when the
   * runtime has speech-to-text configured); `false` keeps dictation
   * browser-native only — no audio ever leaves the device.
   */
  speechServer: z.boolean().optional(),
  activeFrom: z.string().optional(),
  activeUntil: z.string().optional(),
  /*
   * SAMPLE SOURCE CAPTURE (§23). Which URL parameter carries the supplier and
   * their own respondent id. Both are optional: the runtime accepts the
   * conventional names (`src`, `source`, `panel`, `pid`, `rid`, …) without any
   * configuration, and these override that when a supplier insists on a name
   * of their own. See `resolveSampleSource` in `@rescript/engine`.
   */
  sample: z
    .object({
      sourceParam: z.string().optional(),
      respondentParam: z.string().optional(),
    })
    .default({}),
});
export type DeploymentConfig = z.infer<typeof DeploymentConfig>;

/**
 * THE survey definition — the single JSON document that fully describes a
 * survey (requirement §11 / §31). The runtime interprets exactly this.
 */
/**
 * SECTION NAVIGATION (2026-10-30). Beside `branding.buttons.showBack` in
 * spirit — how a respondent moves — but a survey-level BEHAVIOUR the engine
 * and the save route's replay read, so it is not part of the brand.
 *
 *   sectionNav  "off"      no navigator; Next / Back only (the default — every existing survey)
 *               "visited"  jump back to any earlier section, forward only to sections already visited
 *               "free"     jump anywhere reachable with the current answers; skipped required
 *                          questions are checked at Submit (an assessment only asks to confirm)
 *   position    where the navigator sits: a bar above the page, or a side rail on wide screens
 */
export const SectionNavSetting = z.enum(["off", "visited", "free"]);
export const SurveyNavigation = z.object({
  sectionNav: SectionNavSetting.default("off"),
  position: z.enum(["top", "side"]).default("top"),
});
export type SurveyNavigation = z.infer<typeof SurveyNavigation>;

/**
 * S5a (GA-06, GA-07) GAMIFICATION: points, badges and levels, survey-wide (engine gamification.ts). Everything it
 * produces is a calculated variable — POINTS, LEVEL, BADGES (+ POINTS_ANSWERED, POINTS_CORRECT) — recomputed with the
 * survey's calculations (client and server replay alike) and exported with them. Absent = no gamification.
 */
export const BADGE_ICONS = ["star", "trophy", "medal", "rocket", "fire", "heart", "lightbulb", "target", "crown", "check"] as const;
export const GamificationBadge = z.object({
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/),
  title: z.string().min(1).max(80),
  description: z.string().max(200).optional(),
  icon: z.enum(BADGE_ICONS).default("star"),
  /** the rule: earned (once, for good) the first time this is true — e.g. calculation POINTS ≥ 30 */
  when: Condition,
});
export type GamificationBadge = z.infer<typeof GamificationBadge>;
export const GamificationLevel = z.object({ name: z.string().min(1).max(60), minPoints: z.number().min(0) });
export const Gamification = z.object({
  enabled: z.boolean().default(true),
  points: z.object({
    /** per answered question (questions a respondent sees and answers; not hidden / calculated / content) */
    perAnswer: z.number().min(0).max(1000).default(10),
    /** per correct answer by the answer key (set_answer_key / the quiz key) */
    perCorrect: z.number().min(0).max(1000).default(0),
    /** a calculated variable whose value is ADDED to the points (a custom score) */
    customVariable: z.string().max(80).optional(),
  }).default({}),
  badges: z.array(GamificationBadge).max(30).default([]),
  /** ascending thresholds; LEVEL = the 1-based index of the highest reached (0 = none) */
  levels: z.array(GamificationLevel).max(20).default([]),
  hud: z.object({
    show: z.boolean().default(true),
    position: z.enum(["top-right", "top-left", "bottom-right", "bottom-left"]).default("top-right"),
  }).default({}),
});
export type Gamification = z.infer<typeof Gamification>;

export const SurveyDefinition = z.object({
  meta: z.object({
    id: z.string(),
    code: z.string().default("SURVEY_001"),
    title: z.string(),
    description: z.string().optional(),
    version: z.string().default("1.0"),
    status: z.enum(["draft", "testing", "live", "closed"]).default("draft"),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional(),
    schemaVersion: z.literal(1).default(1),
  }),
  branding: Branding.default({}),
  questions: z.array(Question).default([]),
  flow: z.array(FlowNode).default([]),
  logicFlow: LogicFlow.default({ nodes: [], edges: [] }),
  displayRules: z.array(DisplayRule).default([]),
  calculations: z.array(Calculation).default([]),
  quotas: z.array(Quota).default([]),
  scripts: z.array(CustomScript).default([]),
  designs: z.array(DesignReference).default([]),
  /** Generated dictionary (kept in the JSON so exports reflect exact state). */
  variables: z.array(VariableDef).default([]),
  /**
   * Saved variable naming conventions (§44, phase 3). Empty by default, so a
   * survey that never opens the feature is byte-identical to before. Storing
   * them on the survey rather than globally is deliberate: a naming standard
   * belongs to a study and travels with it when the study is cloned.
   */
  namingTemplates: z.array(NamingTemplate).default([]),
  /**
   * The derived-column naming scheme in force for this survey (§44).
   *
   * Absent — which is every survey so far and every survey that never opens
   * the feature — means the platform's own suffixes, so nothing changes by
   * this field existing. Changing it renames hundreds of columns and cannot
   * be repaired automatically (saved analyses name columns directly), so the
   * Studio only offers it while the survey has no responses.
   */
  variableNaming: z.object({
    option: z.string().optional(),
    row: z.string().optional(),
    cell: z.string().optional(),
    index: z.string().optional(),
  }).optional(),
  /**
   * TRANSLATIONS AND AUDIO, per language, addressed by stable element keys —
   * a layer over this language-neutral definition, never a copy of it. Absent
   * = a single-language survey exactly as before (see localization.ts).
   */
  localization: Localization.optional(),
  /**
   * Reusable named conditions (§34, §35). Empty by default, so every existing
   * survey is unchanged and nothing resolves differently until a programmer
   * writes one.
   */
  namedExpressions: z.array(NamedExpression).default([]),
  /** Redirect rules at the ends of the survey, in priority order (see `ExitRule`). Absent = none: nothing is routed differently. */
  exitRules: z.array(ExitRule).optional(),
  embeddedData: z
    .array(z.object({
      name: z.string(),
      label: z.string().optional(),
      source: z.string().optional(),
      /** Declared type; absent = string, which is the historical behaviour. */
      dataType: EmbeddedDataType.optional(),
      defaultValue: z.string().optional(),
    }))
    .default([]),
  /**
   * HOW CALCULATIONS TREAT EMBEDDED DATA. One setting, read by the
   * Calculations list, Embedded Data calculations and every Calc DSL
   * expression, so they cannot disagree:
   *   zero  — an empty embedded field counts as 0 (default; the old behaviour)
   *   error — the calculation fails and names the empty field
   *   skip  — an empty field is left out of sums, averages, counts, min and max
   */
  calculationSettings: z.object({
    emptyEmbedded: z.enum(["zero", "error", "skip"]).default("zero"),
  }).optional(),
  deployment: DeploymentConfig.default({}),
  /** Response quality & fraud detection settings (`@rescript/quality`). */
  quality: QualityConfig.default({}),
  /**
   * Advanced List Fill / allocation objects (`docs/LIST-FILL.md`). First-class
   * and versioned with the survey, so a deployment always allocates with the
   * configuration its pinned version carries.
   */
  listFills: z.array(ListFill).default([]),
  /**
   * LIBRARY LINKS (Level 5 roadmap P5). Elements that came from a library — a block, a question or an option list
   * kept in a library survey of the workspace — remember where they came from, the version, and a fingerprint of
   * the content as it was inserted, so "update available" and "changed here" can be told apart later. Absent on
   * every survey that never uses a library.
   */
  libraryLinks: z.array(LibraryLink).optional(),
  meta_extensions: z.record(z.any()).optional(),
  /**
   * WHERE THIS SURVEY CAME FROM (Intelligent import, §25–§26). One entry per
   * import — the source file, its fingerprint, and the source → Rescript map
   * of every identifier the import touched (QID15 → QID15, QID15 →
   * QID15_Imported and why). Read by the migration report, by re-imports
   * (a second upload of the same survey is recognised by fingerprint and by
   * the map), and by anyone debugging a question that came from elsewhere.
   * Absent on every survey that was built here.
   */
  imports: z.array(ImportRecord).optional(),
  /**
   * THE RESEARCH DESIGN the survey is built to test (Intelligent copilot):
   * the objective, the hypotheses, the population, and the constructs with
   * their roles and the questions that measure them. Written when the
   * copilot proposes a survey from a hypothesis and the researcher applies
   * it — and editable like anything else — so a later "review my survey"
   * can check hypothesis coverage against what the study set out to test.
   * Absent on every survey that never had one.
   */
  research: ResearchDesign.optional(),
  /**
   * THE QUALITATIVE STUDY (2026-10-18): the interview or focus-group guide and its protocol, screening,
   * consent, segments and session plan (see qualStudy.ts). Its sessions, transcripts and codes are data
   * and live in their own tables (0065). Absent on every survey that never had one.
   */
  qualStudy: QualStudy.optional(),
  /** P6: the waves of a tracking study, the questions tracked across them and how they were last asked (waves.ts) */
  waves: WavePlan.optional(),
  /**
   * THE SURVEY'S UX — scoped styles, animations and behaviours (see ux.ts).
   * Part of the definition so preview, test, publish, export and duplicate
   * all carry it; absent, the runtime renders exactly as before.
   */
  ux: UxConfig.optional(),
  /**
   * PANEL RECRUITMENT (2026-10-22, see integrations.ts): entry parameters, outcome redirects (optionally signed),
   * duplicate prevention and completes per panel, for AI interviews, group / live sessions and the survey link.
   * The signing secret is sealed in the database (0072), never here. Absent on every survey that never had one.
   */
  panels: z.array(PanelConfig).optional(),
  /** ALERTS (2026-10-22, see integrations.ts): which study events go to which channels. Absent = the organisation's defaults. */
  alerts: AlertSettings.optional(),
  /**
   * AUDIENCE (2026-11-03, see recruitment.ts): who this study is looking for — the structured specification the
   * recruitment exchange prices and buys against. On the definition, like `panels`, so it is versioned with the
   * study, cloned with it, undone with it, and editable by Intelligent Mode through the gate (`define_audience`).
   *
   * This is the WORKING specification. When a recruitment project is created it takes a snapshot into
   * `audience_specifications` and buys against that, so editing the draft afterwards cannot silently change what
   * was ordered. Absent on every study that never had one.
   */
  audience: AudienceSpecification.optional(),
  /** ASSESSMENT (2026-10-25, ported 2026-10-29, see assessment.ts): scoring, pass mark and the results report. Absent on every survey that is not a test. */
  assessment: AssessmentSettings.optional(),
  /** RESPONDENT PORTAL (2026-11-20, see portal.ts): what signed-in respondents may see and change. Absent = no portal for this survey. */
  portal: PortalSettings.optional(),
  /**
   * SECTION NAVIGATION (2026-10-30, engine sectionNav.ts): a built-in
   * navigator that jumps between sections (the flow's blocks). Absent = "off",
   * exactly the survey as before — Next / Back only. See `SurveyNavigation`.
   */
  navigation: SurveyNavigation.optional(),
  /** S5a GAMIFICATION (GA-06, GA-07): points, badges, levels and the HUD — see `Gamification`. Absent = none. */
  gamification: Gamification.optional(),
});
export type SurveyDefinition = z.infer<typeof SurveyDefinition>;

export function parseSurvey(json: unknown): SurveyDefinition {
  return SurveyDefinition.parse(json);
}

export function safeParseSurvey(json: unknown) {
  return SurveyDefinition.safeParse(json);
}
