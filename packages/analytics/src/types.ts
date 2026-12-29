/**
 * THE ANALYTICS DATA MODEL.
 *
 *   Survey → Dataset (which responses) → AnalysisDefinition (what to compute)
 *          → AnalysisResult (tables, series, tests, insights)
 *          → ChartSpec (how to draw it) → ReportDefinition → published version → share
 *
 * Everything a saved analysis needs to be regenerated later is in
 * `AnalysisDefinition` (§39): dataset, variables, filters, segments, weighting,
 * method, options. Results are derived and never the source of truth — except
 * inside a published report snapshot, where they are frozen on purpose (§34).
 */
import type { Condition } from "@rescript/schema";

/* ------------------------------------------------------------ dataset */

export type Environment = "TEST" | "LIVE" | "ALL";

export interface DatasetSpec {
  environment: Environment;
  /** all responses, only quality-clean ones, or specific quality classes */
  dataset: "all" | "clean" | "custom";
  qualityClasses?: string[];
  /** response statuses to include; default complete only */
  statuses?: string[];
  from?: string;
  to?: string;
}

/* ------------------------------------------------------------ segments / filters */

export interface SegmentDef {
  id: string;
  name: string;
  /** an ordinary survey Condition over the response */
  condition: Condition;
  kind?: "segment" | "filter";
  description?: string;
  color?: string;
}

/* ------------------------------------------------------------ weighting */

export interface WeightingSpec {
  /** a numeric variable already holding a weight */
  variable?: string;
  /** rim targets: variable → category share (percent or proportion) */
  rim?: { variable: string; targets: Record<string, number> }[];
  cap?: [number, number];
}

/* ------------------------------------------------------------ analysis */

export type AnalysisKind =
  | "descriptive" | "topbox" | "crosstab" | "test" | "correlation" | "regression"
  | "segmentation" | "cluster" | "factor" | "reliability" | "trend"
  | "nps" | "csat" | "turf" | "gap" | "pricing" | "brand" | "ranking" | "allocation"
  | "text" | "quality" | "weighting" | "conjoint" | "maxdiff"
  /* advanced models (2026-10-18): hierarchical Bayes, latent class, structural equations */
  | "hb" | "lca" | "sem" | "iat" | "sequential_monadic" | "shelf" | "kano"
  /* M7 (2026-12-03): a map of a crosstab, and a CHAID-style segmentation tree */
  | "correspondence" | "tree"
  /* December 2026 audit, P0: results for the interactive question types that analytics could not read */
  | "click_map" | "reaction_timeline" | "card_sort" | "text_highlight" | "image_marks" | "tree_test" | "manova" | "q_method" | "journey_map" | "prototype_test" | "site_task";

export const ANALYSIS_KINDS: { kind: AnalysisKind; label: string; group: string; description: string }[] = [
  { kind: "descriptive", label: "Descriptive", group: "Basics", description: "Frequencies, means, medians, spread, percentiles and confidence intervals" },
  { kind: "topbox", label: "Top / Bottom box", group: "Basics", description: "Top-1/2/3 and bottom-1/2/3 shares of a scale" },
  { kind: "crosstab", label: "Crosstab / Banner", group: "Tables", description: "Rows × columns (× layers) with row / column / total %, weighted, significance letters" },
  { kind: "test", label: "Statistical test", group: "Statistics", description: "Chi-square, Fisher, t-tests, ANOVA, Mann-Whitney, Wilcoxon, Kruskal-Wallis, Friedman, proportions" },
  { kind: "correlation", label: "Correlation", group: "Statistics", description: "Pearson, Spearman, Kendall — pairs and matrices with significance" },
  { kind: "regression", label: "Regression", group: "Statistics", description: "Linear, logistic, multinomial; interactions, moderation, mediation" },
  { kind: "segmentation", label: "Segment profile", group: "Segments", description: "Compare saved segments across variables, with sizing and significance" },
  { kind: "cluster", label: "Cluster analysis", group: "Segments", description: "K-means and hierarchical clustering with profiles and a dendrogram" },
  { kind: "factor", label: "Factor / PCA", group: "Statistics", description: "Loadings, eigenvalues, scree, rotation and factor scores" },
  { kind: "reliability", label: "Reliability", group: "Statistics", description: "Cronbach's alpha, item-total and inter-item correlations" },
  { kind: "trend", label: "Trend", group: "Time", description: "Wave-over-wave or period-over-period metrics with rolling averages and baselines" },
  { kind: "nps", label: "NPS", group: "KPIs", description: "Net Promoter Score, groups, by segment, trend and drivers" },
  { kind: "csat", label: "CSAT / CES", group: "KPIs", description: "Satisfaction and effort scores, top-box, segments and drivers" },
  { kind: "turf", label: "TURF", group: "Choice", description: "Total unduplicated reach and frequency, best combinations, incremental reach" },
  { kind: "gap", label: "Importance × Performance", group: "Choice", description: "Gaps, opportunity scores and the priority matrix" },
  { kind: "sequential_monadic", label: "Sequential monadic", group: "Choice", description: "Concepts rated by every respondent: within-respondent tests (paired t / Friedman, Holm) and the order effect from the stored order" },
  { kind: "iat", label: "IAT D-score", group: "Choice", description: "Implicit association: the per-respondent D-score (improved algorithm, D600) — mean, t against 0, strength bands" },
  { kind: "click_map", label: "Click map", group: "Interactive", description: "Where respondents clicked on an image: respondents and clicks per area of interest, first clicks, and a density map" },
  { kind: "reaction_timeline", label: "Reaction timeline", group: "Interactive", description: "When respondents reacted to a video: reactions over time and the peak moment per reaction" },
  { kind: "card_sort", label: "Card sort", group: "Interactive", description: "Which cards go together: cards by pile, the similarity matrix, a dendrogram and a suggested grouping" },
  { kind: "manova", label: "MANOVA", group: "Statistics", description: "Whether groups differ on several outcomes taken together: Wilks' lambda, Pillai's trace, Hotelling–Lawley, Roy, then an ANOVA per outcome" },
  { kind: "q_method", label: "Q-method (viewpoints)", group: "Segments", description: "The viewpoints in a Q-sort: people who sorted the statements alike, each viewpoint's statement scores, and the statements that set them apart" },
  { kind: "prototype_test", label: "Prototype test", group: "Interactive", description: "Whether respondents completed a task in a click-through prototype: success, directness, misclicks by screen, time, first click and paths" },
  { kind: "site_task", label: "Website task", group: "Interactive", description: "What respondents said happened on a live website: finished or could not, time away, and whether the address they pasted confirms it" },
  { kind: "journey_map", label: "Journey map", group: "Interactive", description: "How each stage of a journey felt: the mean per stage with an interval, the low point, touchpoints by stage and what was written where it went badly" },
  { kind: "tree_test", label: "Tree test", group: "Interactive", description: "Whether respondents found the right place in a menu tree: success, directness, time, first click and where they ended up" },
  { kind: "image_marks", label: "Image marks", group: "Interactive", description: "The pins, strokes and comments respondents put on an image: by area of interest, with every mark drawn on the picture" },
  { kind: "text_highlight", label: "Highlighted text", group: "Interactive", description: "Which words and sentences of a passage respondents marked: share per word and sentence, by tag, net liked minus disliked, and the comments" },
  { kind: "shelf", label: "Shelf test", group: "Choice", description: "Share of choice per product on a shelf image, second choice, products examined and time to find" },
  { kind: "kano", label: "Kano model", group: "Choice", description: "Must-be, performance, attractive and indifferent features from functional / dysfunctional pairs, with Better / Worse coefficients" },
  { kind: "pricing", label: "Pricing", group: "Choice", description: "Van Westendorp price sensitivity and Gabor-Granger demand" },
  { kind: "brand", label: "Brand", group: "Brand", description: "Funnel (awareness → consideration → usage → preference), conversion, image and equity" },
  { kind: "ranking", label: "Ranking", group: "Basics", description: "Average rank, rank distribution, first/last-place shares and rank scores" },
  { kind: "allocation", label: "Allocation", group: "Basics", description: "Average allocation, share and distribution of constant-sum questions" },
  { kind: "text", label: "Text analytics", group: "Text", description: "Word and keyword frequency, sentiment, themes, coding frames, by segment" },
  { kind: "quality", label: "Data quality", group: "Data", description: "Speeding, straight-lining, missingness, duplicates, attention checks, quality classes" },
  { kind: "weighting", label: "Weighting", group: "Data", description: "Cell and rim weighting with efficiency diagnostics" },
  { kind: "conjoint", label: "Conjoint", group: "Choice", description: "CBC (dual-response None, brand-specific), ACBC, menu-based and rating-based (CVA) conjoint: utilities, importances, counts and the market simulator (shares, revenue, WTP, demand, optimisation)" },
  { kind: "maxdiff", label: "MaxDiff", group: "Choice", description: "Best/worst counts, utility scores, relative importance and segment comparison" },
  { kind: "hb", label: "Hierarchical Bayes (HB)", group: "Advanced models", description: "Individual-level utilities for CBC, ACBC, menu-based conjoint or MaxDiff (HB-MNL, MCMC) with convergence diagnostics, importances and simulation" },
  { kind: "lca", label: "Latent class", group: "Advanced models", description: "Latent class analysis of categorical indicators: 1..K classes, BIC / AIC / entropy, class profiles and membership" },
  { kind: "sem", label: "SEM / CFA", group: "Advanced models", description: "Confirmatory factor and structural equation models (ML) from lavaan-style syntax, with fit indices and indirect effects" },
  { kind: "correspondence", label: "Correspondence map", group: "Advanced models", description: "A map of the rows and columns of a table (brands × attributes, segments × reasons): which go together, how much of the association the map shows, how well each point is placed" },
  { kind: "tree", label: "Segmentation tree", group: "Segments", description: "A CHAID-style tree: the rules that best separate an outcome, with categories merged where they do not differ and p-values adjusted for the merging" },
];

export interface AnalysisDefinition {
  id?: string;
  name: string;
  kind: AnalysisKind;
  dataset: DatasetSpec;
  /** the variables the analysis works on (dictionary names) */
  variables: string[];
  /** crosstab / banner / test groupings */
  rows?: string[];
  columns?: string[];
  layers?: string[];
  measure?: "count" | "pct_row" | "pct_col" | "pct_total" | "mean";
  /** a filter applied before anything else */
  filter?: Condition | null;
  /** saved filter ids resolved by the caller into `filter` */
  filterIds?: string[];
  /** segments compared side by side */
  segments?: SegmentDef[];
  weighting?: WeightingSpec | null;
  /** per-kind options (test name, k, factors, price variables, …) */
  options?: Record<string, unknown>;
  /** for reproducibility: the survey version the analysis was written against */
  surveyVersion?: string;
  version?: number;
  notes?: string;
}

/* ------------------------------------------------------------ result */

export type CellType = "text" | "number" | "pct" | "sig" | "count";

export interface ResultColumn {
  key: string; label: string; type?: CellType; decimals?: number;
  /** banner tables: the column variable this category belongs to (header group) */
  group?: string;
  /** the significance letter this column answers to */
  letter?: string;
  /** the column's base fell under the analysis's minimum and its cells were suppressed */
  suppressed?: boolean;
}

/**
 * Row markers a crosstab writes beside its cells (all optional, all prefixed
 * `__` so they never collide with a column key):
 * - `__kind`: `category` | `noanswer` | `summary` | `total` | `base` | `section` | `group`
 * - `__level`: nesting depth (0 = top); `__group`: the key of the group row this row belongs to
 * - `__format`: cell type override for the whole row
 * - `<key>__sig` letters, `<key>__vs` "+" / "−" against Total, `<key>__n` unweighted cell count
 */
export type CrosstabRowKind = "category" | "noanswer" | "summary" | "total" | "base" | "section" | "group";

export interface ResultTable {
  id: string;
  title: string;
  columns: ResultColumn[];
  /** cells by column key; `<key>__sig` carries significance letters, `<key>__n` a cell base, `__format` overrides the column type for a whole row (e.g. a base row inside a % table) */
  rows: Record<string, unknown>[];
  base?: { n: number; weightedN?: number; label?: string };
  /** column bases for banner-style tables (key → n) */
  columnBases?: Record<string, number>;
  notes?: string[];
}

export interface TreeNode { name: string; value?: number; children?: TreeNode[] }

/** Chart-ready data. Categories × series is the workhorse; the rest serve specific families. */
export interface ChartData {
  categories?: string[];
  series?: { name: string; values: (number | null)[]; errors?: (number | null)[]; ci?: ([number, number] | null)[]; sig?: string[]; meta?: Record<string, unknown> }[];
  matrix?: { rows: string[]; columns: string[]; values: (number | null)[][]; rowBases?: number[] };
  points?: { x: number; y: number; label?: string; size?: number; group?: string }[];
  /** the points are a map: draw both axes on one scale, centred on the origin (correspondence analysis) */
  equalAxes?: boolean;
  nodes?: { id: string; label: string; value?: number; group?: string }[];
  links?: { source: string; target: string; value: number }[];
  tree?: TreeNode[];
  words?: { text: string; value: number; sentiment?: number }[];
  kpis?: { label: string; value: number | string; delta?: number; unit?: string; target?: number }[];
  dendrogram?: { left: number; right: number; height: number; size: number }[];
  /**
   * A click map (Image Hotspot): the image, the clicks as percentages of it, the areas of interest with the share
   * of respondents who clicked in each, and a density grid (row 0 at the top). `sampled` = the points are a
   * sample for drawing; the grid and the tables count every click.
   */
  /**
   * A marked-up passage (Text Highlighter): every word with the share of respondents who highlighted it, in all and
   * per tag, so the text can be drawn shaded. `gap` is what stands between a word and the next.
   */
  textmap?: {
    lead: string;
    tokens: { t: string; gap: string; pct: number; tags: Record<string, number>; sentence: number }[];
    tags: { code: string; label: string; color: string; valence: number }[];
    respondents: number;
  };
  clickmap?: {
    imageUrl?: string;
    points: { x: number; y: number; first?: boolean }[];
    areas: { code: string; label: string; x: number; y: number; w: number; h: number; shape?: "ellipse"; pct: number | null }[];
    grid: number[][]; respondents: number; clicks: number; sampled?: boolean;
    /** freehand strokes (Draw-on-Image), each a line of points in percentages; and what a point is called there ("pin") */
    strokes?: { x: number; y: number }[][]; noun?: string;
  };
  /** factor analysis: one score per case (dataset order) and factor — for an export or a segment; null where a case lacked an item */
  scores?: { factors: string[]; values: (number | null)[][] };
  valueFormat?: "pct" | "number" | "score";
}

/**
 * WHERE A NUMBER CAME FROM. Every result carries the analysis exactly as it was run, the dataset and data version it
 * was run on, the engine version, and a hash of those inputs: two results with the same `inputHash` are the same
 * numbers (so an unchanged one can be served from a cache), and a report can tell whether what it shows still matches
 * what the analysis would compute now.
 */
export interface ResultProvenance {
  /** the analysis as run, keys sorted */
  definition: AnalysisDefinition;
  definitionHash: string;
  dataset: DatasetSpec;
  /** what the data was: the loader's stamp (response count and newest change); null when the caller gave none */
  dataVersion: string | null;
  /** the questionnaire version or draft revision the responses were read through; null when not given */
  surveyVersion: string | null;
  /** which version of the computations produced it (`ANALYTICS_ENGINE_VERSION`) */
  engineVersion: string;
  /** hash of definition + dataset + data + questionnaire + engine: equal inputs, equal hash */
  inputHash: string;
  computedAt: string;
  durationMs: number;
}

export interface AnalysisResult {
  kind: AnalysisKind;
  name: string;
  base: { total: number; filtered: number; n: number; weightedN: number; label: string };
  tables: ResultTable[];
  chart: ChartData;
  /** statistical tests attached to the analysis */
  tests: import("./stats/tests.js").TestResult[];
  insights: string[];
  warnings: string[];
  recommendedCharts: ChartType[];
  /** the question-aware chart choice this result was run with — the one every surface (app, report, deck, story, export) reads (audit C-5) */
  advice?: import("./questionChart.js").ChartAdvice;
  /** per-segment sub-results for segment switching */
  segments?: { name: string; n: number; chart: ChartData }[];
  computedAt: string;
  definitionHash: string;
  variablesUsed: string[];
  /** what this result was computed from, and how long it took (audit S-14) — set by `runAnalysis` */
  provenance?: ResultProvenance;
  /**
   * The analysis layer this result was computed on (2026-11-15): each derived variable the analysis defined
   * (`options.layer`), how many respondents it was populated for, what fitted no rule, and the checks that held —
   * plus the filters applied (`options.layerFilter`). Absent when the analysis defines none.
   */
  layer?: { reports: import("./analysisLayer.js").LayerReport[]; filtered?: { label: string; before: number; after: number }[] };
  /**
   * WHETHER THE METHOD'S ASSUMPTIONS HOLD (Level 5 roadmap M5): each check with what was measured, the threshold,
   * holds / caution / fails, and what to do. Regression models check their own fit; tables and tests carry the
   * data advice. Absent where the method has no assumption to check.
   */
  assumptions?: import("./modelChecks.js").AssumptionCheck[];
  /** set when the analysis could not be computed at all — a stable code and a sentence a researcher can act on, never a raw exception */
  /** `job_pending` (2026-10-22): a model that runs as a background job (HB) has not finished yet — nothing is read from it until it has */
  error?: { code: "unknown_kind" | "not_computable" | "no_data" | "unknown_variable" | "job_pending"; message: string };
}

/* ------------------------------------------------------------ charts */

export type ChartFamily =
  | "bar" | "pie" | "trend" | "statistical" | "relationship" | "heatmap" | "radar" | "funnel" | "kpi"
  | "ranking" | "significance" | "segmentation" | "advanced" | "geographic" | "text" | "conjoint" | "maxdiff" | "pricing" | "table";

export type ChartType =
  // bar / column
  | "bar_vertical" | "bar_horizontal" | "bar_grouped" | "bar_stacked" | "bar_stacked_100" | "column_clustered" | "lollipop" | "dot_plot" | "pareto" | "ranking_bar"
  // pie
  | "pie" | "donut" | "donut_nested" | "donut_semi" | "donut_radial"
  // trend
  | "line" | "line_multi" | "area" | "area_stacked" | "spline" | "step_line" | "rolling_average" | "wave_trend" | "yoy_trend" | "mom_trend"
  // statistical
  | "histogram" | "box_plot" | "violin" | "density" | "strip" | "beeswarm" | "raincloud"
  // relationship
  | "scatter" | "bubble" | "scatter_trendline" | "scatter_ci" | "correlation_matrix" | "correlogram"
  // heatmaps
  | "heatmap" | "heatmap_crosstab" | "heatmap_correlation" | "heatmap_satisfaction" | "heatmap_ipa" | "heatmap_quota"
  // radar
  | "radar" | "spider" | "radar_multi" | "radar_brand" | "radar_segment"
  // funnel
  | "funnel" | "funnel_brand" | "funnel_purchase" | "funnel_awareness" | "funnel_dropout"
  // kpi
  | "kpi_card" | "gauge" | "progress_circle" | "bullet" | "target_actual" | "scorecard"
  // ranking
  | "bump" | "rank_movement" | "rank_heatmap"
  // significance
  | "ci_plot" | "error_bar" | "forest" | "diff_means" | "diff_proportions" | "coefficient_plot"
  // segmentation
  | "segment_size" | "segment_comparison" | "segment_profile" | "segment_heatmap" | "segment_bubble"
  // advanced
  | "click_map" | "text_map" | "sankey" | "alluvial" | "treemap" | "sunburst" | "dendrogram" | "chord" | "network" | "parallel_coordinates" | "waterfall" | "marimekko"
  // geographic
  | "map_country" | "map_state" | "choropleth" | "map_bubble" | "map_heat"
  // text
  | "word_cloud" | "keyword_bar" | "theme_distribution" | "topic_distribution" | "sentiment_distribution" | "sentiment_trend" | "theme_segment_heatmap"
  // conjoint / maxdiff / pricing
  | "attribute_importance" | "part_worth" | "utility_by_level" | "preference_share" | "choice_probability" | "simulation" | "wtp"
  | "maxdiff_utility" | "maxdiff_preference" | "maxdiff_best_worst" | "maxdiff_segment" | "maxdiff_heatmap"
  | "price_sensitivity" | "demand_curve" | "purchase_probability" | "revenue_curve" | "price_elasticity"
  // diverging likert
  | "diverging_likert" | "mean_ci"
  | "table";

export interface ChartOptions {
  title?: string;
  subtitle?: string;
  xLabel?: string;
  yLabel?: string;
  legend?: "top" | "right" | "bottom" | "none";
  dataLabels?: boolean;
  decimals?: number;
  percent?: boolean;
  numberFormat?: "plain" | "thousands" | "compact";
  fontFamily?: string;
  fontSize?: number;
  lineWidth?: number;
  markerSize?: number;
  gridLines?: boolean;
  background?: string;
  margins?: { top?: number; right?: number; bottom?: number; left?: number };
  width?: number;
  height?: number;
  orientation?: "horizontal" | "vertical";
  /**
   * §39 — which gazetteer a map chart resolves its categories against.
   * Left unset, the map picks whichever explains more of the labels, so a
   * banner of US states and one of countries both just work; set it when the
   * data is ambiguous (a "Georgia" that is the country, not the state).
   */
  mapScope?: "world" | "us";
  /**
   * §39 — treat this result's `points` as longitude/latitude.
   *
   * Off by default, and deliberately opt-in: a scatter of satisfaction (1–5)
   * against age (18–78) consists of numbers that are perfectly valid
   * coordinates, and a map that plotted them would place this study's
   * respondents in the Gulf of Guinea without ever admitting it. A map draws
   * points only when someone has said they are places.
   */
  pointsAreCoordinates?: boolean;
  sort?: "none" | "asc" | "desc" | "value" | "label";
  topN?: number;
  hiddenCategories?: string[];
  notes?: string;
  footnote?: string;
  source?: string;
  showSignificance?: boolean;
  showCI?: boolean;
  benchmark?: { value: number; label?: string } | null;
  target?: { value: number; label?: string } | null;
  showBase?: boolean;
  colors?: string[];
  segmentIndex?: number;
}

export interface ChartSpec {
  id?: string;
  name?: string;
  analysisId?: string;
  type: ChartType;
  options: ChartOptions;
  themeId?: string | null;
  version?: number;
}

/* ------------------------------------------------------------ themes */

export interface ReportTheme {
  id?: string;
  name: string;
  logoUrl?: string;
  colors: { primary: string; secondary: string; accent: string; background: string; text: string; subtle: string; palette: string[] };
  fontFamily: string;
  headingFontFamily?: string;
  header?: string;
  footer?: string;
  guidelines?: string;
  cover?: { background?: string; textColor?: string; layout?: "left" | "center" };
  chart?: { gridLines?: boolean; dataLabels?: boolean; decimals?: number; cornerRadius?: number };
  typography?: { baseSize?: number; titleSize?: number };
  /** R4 — a client's PowerPoint master the deck is built on (export/clientTemplate.ts `readClientMaster`) */
  master?: DeckMaster;
}

/** R4 — what is read from a client's .pptx / .potx master: see export/clientTemplate.ts */
export interface DeckMaster {
  name: string;
  /** inches, as the client's file has it */
  size: { w: number; h: number };
  background: { color?: string; image?: string };
  pictures: { dataUri: string; x: number; y: number; w: number; h: number }[];
  title?: { x: number; y: number; w: number; h: number };
  body?: { x: number; y: number; w: number; h: number };
  colors: { dk1?: string; lt1?: string; dk2?: string; lt2?: string; accents: string[] };
  fonts: { heading?: string; body?: string };
  /** the client's theme part, put back into each deck built on this master */
  themeXml?: string;
  layouts: string[];
  notes: string[];
}


export const DEFAULT_THEME: ReportTheme = {
  name: "Rescript",
  // brand-aligned: Electric Indigo first, Cyan second, then a balanced categorical ramp
  colors: { primary: "#4f46e5", secondary: "#131a2b", accent: "#06b6d4", background: "#ffffff", text: "#131a2b", subtle: "#6b7690",
    palette: ["#4f46e5", "#06b6d4", "#f59e0b", "#10b981", "#f43f5e", "#8b5cf6", "#f97316", "#84cc16", "#ec4899", "#64748b"] },
  fontFamily: "Inter, system-ui, sans-serif",
  chart: { gridLines: true, dataLabels: true },
  typography: { baseSize: 12, titleSize: 16 },
};

/* ------------------------------------------------------------ reports / dashboards */

/**
 * WHERE A REPORT OR DASHBOARD CAME FROM. Set by "Apply analysis plan" (Data
 * Analytics → Analysis plan) on the one findings report and the one dashboard
 * it maintains for a survey, so applying the plan again refreshes them instead
 * of creating a second pair. `definitionHash` is the definition exactly as the
 * apply wrote it: a definition that no longer hashes to it was edited by hand,
 * and the apply leaves it alone unless told to replace it.
 */
export interface OutputOrigin {
  /** "findings_run": a report drafted from a run on demand or by the milestone cron — one is kept, not one per trigger (audit P-12) */
  kind: "analysis_plan" | "findings_run";
  appliedAt: string;
  runId?: string | null;
  definitionHash?: string;
}


export type ReportBlock =
  | { id: string; type: "cover"; title: string; subtitle?: string; date?: string; author?: string }
  | { id: string; type: "section"; title: string; subtitle?: string }
  | { id: string; type: "text"; title?: string; markdown: string }
  | { id: string; type: "chart"; title?: string; analysisId: string; chart: ChartSpec; caption?: string }
  | { id: string; type: "table"; title?: string; analysisId: string; tableId?: string; caption?: string }
  | { id: string; type: "kpi"; title?: string; analysisId: string; metric?: string }
  | { id: string; type: "insights"; title?: string; analysisIds: string[] }
  | { id: string; type: "executive_summary"; title?: string; analysisIds: string[]; text?: string }
  /*
   * §37 — A PANEL GRID: SEVERAL ANALYSES, ONE PAGE, ONE TAKEAWAY.
   *
   * A tracker snapshot — "here is where this innovation's awareness and
   * trial stand" — is never one chart. It is a headline sentence and two or
   * three small panels read together: a funnel next to its sources, a trial
   * rate next to its motivations, eight small monthly trend lines side by
   * side. The old report model could only put one chart or table per block,
   * which meant per page, which meant this shape did not exist — a team
   * wanting it had to hand-build the slide outside the platform every wave.
   *
   * A panel is deliberately the same shape as a chart/table block (an
   * analysisId plus either a ChartSpec or a tableId) rather than a new kind
   * of thing, so every existing analysis — a brand funnel, a crosstab with
   * significance letters, a wave-trend line — drops into a panel unchanged.
   * `columns` is a layout hint the export/renderer may still wrap; leaving it
   * out means "pick something sensible for how many panels there are."
   */
  | {
      id: string; type: "panel_grid"; title?: string;
      /** the one sentence a reader sees before the panels — "so what" */
      headline?: string;
      columns?: number;
      panels: {
        id: string;
        /** empty = unfilled placeholder, same convention as a chart/table block */
        analysisId: string;
        title?: string;
        caption?: string;
        chart?: ChartSpec;
        tableId?: string;
      }[];
    }
  /*
   * §36 — WHERE ONE PAGE ENDS.
   *
   * A report has always been a flat list of blocks and a single scroll, which
   * is fine on screen and wrong everywhere the report actually goes: printed,
   * saved as PDF, or turned into slides. A page break is a marker rather than
   * a container so that every existing report, every published version and
   * both export builders keep working unchanged — they simply see one more
   * block type — while `reportPages()` derives the pages from it for anything
   * that needs them.
   */
  | { id: string; type: "page_break" }
  /*
   * §36 — THE METHODOLOGY, AUTHORED RATHER THAN ASSUMED.
   *
   * The PowerPoint export has always produced a methodology slide, from four
   * lines of hard-coded boilerplate: who generated it, that percentages are
   * of valid responses, how significance letters work. Every one of those is
   * a claim about how the study was run, and only the research team knows
   * whether it is true of THIS study — the fieldwork dates, the sample frame,
   * the weighting, what was excluded from the clean base. This block is where
   * they say so, and the exports use it when it is present instead of
   * asserting the boilerplate.
   */
  | {
      id: string; type: "methodology"; title?: string;
      /** free-form rows, so a team's own methodology vocabulary survives */
      items?: { label: string; value: string }[];
      fieldwork?: { from?: string; to?: string };
      sampleFrame?: string;
      weighting?: string;
      notes?: string;
      /** show the standard statistical footnotes underneath the authored rows */
      includeStandardNotes?: boolean;
    };

export interface ReportDefinition {
  title: string;
  subtitle?: string;
  themeId?: string | null;
  mode: "live" | "snapshot";
  blocks: ReportBlock[];
  /** segments a shared viewer may switch — everything else is fixed */
  viewerSegments?: string[];
  /**
   * §36 — SAVED FILTERS A SHARED VIEWER MAY APPLY.
   *
   * Ids from `analytics_segments` (kind = "filter"). Every one of them is
   * computed AT PUBLISH TIME and frozen alongside the base results, so
   * switching filter in a shared report reads a pre-computed answer rather
   * than reaching the dataset — the same bargain `viewerSegments` already
   * makes. That is the whole reason this is a list of allowed filters and not
   * a filter builder in the viewer: a public page that can compose arbitrary
   * conditions against live response data is a different security question,
   * and not one a report needs to ask.
   */
  viewerFilters?: string[];
  /**
   * A filter applied to EVERY analysis in this report — "the North region
   * report", "completes since the refresh". Merged into each analysis at
   * compute time rather than copied into the analyses themselves, so the same
   * saved analysis can appear in a national report and a regional one without
   * being duplicated.
   */
  filterId?: string | null;
  /**
   * R2 — the ONE variable a shared viewer may drill into: each listed value is computed at publish time and frozen
   * (dashboardData.ts `drillPlan`), at most 12. A viewer never composes a condition of their own.
   */
  drillDown?: { variable: string; label?: string; values: { value: string | number; label: string }[] };
  /**
   * R2 — no number from fewer than this many respondents leaves a shared report. Applied to the main results when set,
   * and to filter and drill variants always (30 when not set). dashboardData.ts `protectResult`.
   */
  minBase?: number;
  branding?: { showLogo?: boolean; footer?: string; header?: string };
  exportDefaults?: ExportSettings;
  origin?: OutputOrigin;
  /** the animated story told from the same analyses (Data Analytics audit, Oct 2026) — scenes, not a second source of numbers */
  story?: StoryDefinition;
}

/* ------------------------------------------------------------ the animated story */

export type SceneType = "title" | "objective" | "sample" | "finding" | "comparison" | "difference" | "interpretation" | "summary";
export interface StoryScene {
  id: string;
  type: SceneType;
  title: string;
  /** what is on screen: the sentence(s) of this scene */
  text: string;
  /** what is read aloud, when narration is added (the text, plus the base it stands on) */
  narration: string;
  analysisId?: string;
  chart?: { type: ChartType };
  /** what the figures are percentages / means of */
  base?: string;
  /** "finding" is a number the data produced; "interpretation" is what it might mean — never mixed */
  nature: "frame" | "finding" | "interpretation";
  /** who wrote the words: the engine from the results, a model that passed the number gate, or the researcher */
  source: "engine" | "model" | "manual";
  durationMs: number;
  hidden?: boolean;
}
export interface StoryDefinition {
  title: string;
  subtitle?: string;
  audience: "executive" | "client" | "researcher";
  tone: "plain" | "formal" | "concise";
  scenes: StoryScene[];
  transition: "fade" | "slide" | "zoom";
  accent?: string;
  logoUrl?: string;
  /** the brief it was built from, so a scene can be rebuilt */
  brief?: { objective: string; keyQuestions: string[]; client?: string };
  builtAt: string;
}

/**
 * §36 — A REPORT TEMPLATE.
 *
 * The structure of a deliverable, without the study in it. A team reports the
 * same way every time — cover, executive summary, sample profile,
 * section-per-topic, methodology at the back — and rebuilding that block by
 * block for every wave of every tracker is the single most repeated piece of
 * work in reporting.
 *
 * A template's blocks carry no `analysisId`: applying one produces the shape
 * and leaves the placeholders to be filled, which is why `analysisId` is
 * optional in `TemplateBlock` and why applying a template never overwrites a
 * block that already points at an analysis.
 */
export type TemplateBlock =
  | Exclude<ReportBlock, { type: "chart" } | { type: "table" } | { type: "kpi" } | { type: "insights" } | { type: "executive_summary" }>
  | { id: string; type: "chart"; title?: string; analysisId?: string; chart?: ChartSpec; caption?: string; placeholder?: string }
  | { id: string; type: "table"; title?: string; analysisId?: string; tableId?: string; caption?: string; placeholder?: string }
  | { id: string; type: "kpi"; title?: string; analysisId?: string; metric?: string; placeholder?: string }
  | { id: string; type: "insights"; title?: string; analysisIds?: string[]; placeholder?: string }
  | { id: string; type: "executive_summary"; title?: string; analysisIds?: string[]; text?: string; placeholder?: string };

export interface ReportTemplate {
  id?: string;
  name: string;
  /**
   * §42 — which gallery this belongs to. Absent means "report": every
   * template stored before dashboards had any is one, and reading the missing
   * value that way is what keeps the existing gallery working.
   */
  kind?: "report" | "dashboard";
  description?: string;
  /** a built-in template shipped with the platform, not authored here */
  builtIn?: boolean;
  themeId?: string | null;
  blocks: TemplateBlock[];
  exportDefaults?: ExportSettings;
}

/**
 * §38 — a small, self-contained glyph set for the operational-dashboard
 * widgets (pictogram panels, numbered steps, iconed ranked lists). Deliberately
 * a closed set of generic shapes, not an icon font or a third-party library:
 * these dashboards are client-facing and the glyphs need to render identically
 * on screen with no new dependency, the same reasoning that keeps the chart
 * library in plain SVG (`Chart.tsx`).
 */
export type IconKey = "person" | "star" | "flag" | "check" | "trend_up" | "trend_down" | "building" | "car" | "hotel" | "generic";

export interface DashboardWidget {
  id: string;
  type: "kpi" | "chart" | "table" | "text" | "filter" | "photo" | "icon_panel" | "steps" | "ranked_list";
  title?: string;
  analysisId?: string;
  chart?: ChartSpec;
  text?: string;
  /** for filter widgets: the variable a viewer can pick a value of */
  variable?: string;
  w: number; h: number; x: number; y: number;
  /**
   * §38 — the operational-dashboard widgets (photo tiles, pictogram panels,
   * numbered steps, iconed ranked lists), modelled on Forsta/Dapresy-style
   * CX/EX dashboards: heavy photography, icon-based breakdowns, gauge/ring
   * KPIs (already served by "kpi") and step-by-step process panels.
   */
  /** photo: an image URL — pasted, or chosen/uploaded from the asset library */
  imageUrl?: string;
  /** photo: a large figure drawn over the image, e.g. "77%" */
  overlayValue?: string;
  /** photo: a small trend chip under the figure, e.g. "+2%" / "-2%" / "0%" — color follows the sign */
  overlayTrend?: string;
  /** photo: fill the tile (cropping the image) or letterbox the whole image */
  fit?: "cover" | "contain";
  /** icon_panel / ranked_list: which glyph represents one row */
  icon?: IconKey;
  /** steps: an ordered list of numbered process steps, each with its own icon */
  steps?: { icon?: IconKey; title: string; description?: string }[];
  /**
   * §41 — a photograph behind THIS widget's own content, with the same scrim
   * reasoning as the hero: a KPI over a picture needs the wash to stay
   * readable, whatever picture is chosen.
   */
  backgroundImageUrl?: string;
  backgroundScrim?: number;
  /**
   * §42 — what a filled-in version of this widget is for, carried over from
   * the template that created it. A freshly applied template is all empty
   * slots, and "Your NPS analysis" tells the reader what to pick where a
   * blank card tells them the dashboard is broken.
   */
  placeholder?: string;
}

/**
 * §41 — the banner across the top of a dashboard: a photograph, a title over
 * it, and a scrim between the two.
 *
 * The scrim is not decoration. White text over an arbitrary photograph is
 * legible or not depending on the photograph, and a dashboard whose title
 * disappears into a bright sky is broken in a way its author cannot see
 * before they pick the image. A dark wash between the picture and the words
 * makes the result readable whatever the picture turns out to be.
 */
export interface DashboardHero {
  imageUrl?: string;
  title?: string;
  subtitle?: string;
  /** banner height, in the canvas's own row units */
  rows?: number;
  /** 0–100: how much dark wash sits between the photograph and the text */
  scrim?: number;
  align?: "left" | "center";
  textColor?: string;
}

/**
 * §41 — a background behind a RANGE OF ROWS of the canvas, so a cluster of
 * widgets can sit on a photograph.
 *
 * Bands are a separate list from `widgets` on purpose: they are scenery, not
 * content. If they were widgets the no-overlap rule would push them out from
 * under the very widgets they are meant to sit behind.
 */
export interface DashboardBand {
  id: string;
  /** inclusive, 0-based canvas rows */
  fromRow: number;
  toRow: number;
  imageUrl?: string;
  /** a flat colour, for a band that separates sections without a photograph */
  color?: string;
  scrim?: number;
  title?: string;
}

export interface DashboardDefinition {
  title: string;
  themeId?: string | null;
  widgets: DashboardWidget[];
  crossFilter?: boolean;
  /** §41 */
  hero?: DashboardHero;
  /** §41 */
  bands?: DashboardBand[];
  origin?: OutputOrigin;
}

/* ------------------------------------------------------------ export */

export interface ExportSettings {
  format: "pptx" | "xlsx";
  themeId?: string | null;
  include: { executiveSummary: boolean; charts: boolean; tables: boolean; tests: boolean; sampleProfile: boolean; methodology: boolean; footnotes: boolean };
  pptx?: { slideSize?: "16x9" | "4x3" | "16x10"; titlePlacement?: "top" | "left"; chartWidth?: number; chartHeight?: number; fontFamily?: string; footer?: string; background?: string; logoUrl?: string; sectionDividers?: boolean; slideNumbers?: boolean };
  xlsx?: { workbookName?: string; sheetOrder?: string[]; sheetNames?: Record<string, string>; decimals?: number; percentFormat?: "0%" | "0.0%" | "0.00%"; tableStyle?: "plain" | "striped" | "bordered"; freezePanes?: boolean; autoFilter?: boolean; fontFamily?: string; includeNotes?: boolean; includeMetadata?: boolean };
}

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  format: "pptx",
  include: { executiveSummary: true, charts: true, tables: true, tests: true, sampleProfile: true, methodology: true, footnotes: true },
  pptx: { slideSize: "16x9", titlePlacement: "top", sectionDividers: true, slideNumbers: true },
  xlsx: { decimals: 1, percentFormat: "0.0%", tableStyle: "striped", freezePanes: true, autoFilter: true, includeNotes: true, includeMetadata: true },
};
