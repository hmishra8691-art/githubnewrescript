/**
 * THE METHODS GUIDE — MaxDiff and conjoint as research designs, for the model (Priority 5, 2026-10-17;
 * F4 2026-10-22: rating-based CVA, dual-response None, labelled / brand-specific CBC, ACBC summed price,
 * menu sections and the simulator scenario action).
 *
 * Sent with a request that names a method (`methodsIntent`): without it the model knew only
 * `create_question type:"maxdiff"` (a question with no design) or wrote a matrix instead. The engine
 * (`methodActions.ts`) configures, checks with the generator, generates, attaches and describes; the
 * guide teaches the shapes, what to ASK and what to leave to the engine, and what is not available.
 * Least fill belongs to the List Fill guide (sent by `listFillIntent`). Every example line is valid
 * JSON the engine applies (`methodsGuide.test.ts`).
 */
export const COPILOT_METHODS_GUIDE = `METHODS GUIDE — MaxDiff and conjoint are RESEARCH DESIGNS, never plain questions.
IDENTIFY: most/least important of a list, best–worst → create_maxdiff. Products as attributes × levels, trade-offs, choice tasks, CBC → create_conjoint "method":"cbc"; menu-based, priced add-ons, pricing configurator → "menu"; adaptive / ACBC → "acbc"; RATING-based / full-profile / likelihood-to-buy / CVA → "cva" (mode single or paired). Partial profile / 7+ attributes, "show N attributes per task" → cbc + attributesPerTask N. Factorial / fractional / D-optimal runs over factors, Latin square / Williams order or BIBD of treatments → create_experiment (a design file, no question). Least fill → LIST FILL GUIDE (least_fill).
CBC OPTIONS: "dualResponse":true = dual-response None (forced choice, then "would you buy it?"; replaces none:true); "labelled":true = each brand once per task; "alternativeSpecific":[{"attribute":"5G","appliesTo":["Alpha","Beta"]}] = brand-specific attributes ("brandAttribute" when it is not Brand). ACBC: summed price = "priceBase" + "priceIncrements":{"Brand":[0,50,120]} (one per level). Menu: "exclusiveGroups":[{"name":"Plan","items":["Basic","Plus"]}] = pick at most one.
SIMULATOR: "run the simulator / what share at ₹X / the bundle at ₹499" → simulate_conjoint on the question (target): a CBC/ACBC/CVA scenario is "products" [{name, levels, price?, cost?}], "rule" logit|first_choice|rfc|btl; a menu scenario is "prices" {item: price} and "bundles" [{name, items, price}]. The engine checks and saves it; Data Analytics → Conjoint simulates it once data is in. Never invent shares.
NEVER SUBSTITUTE a simpler method (a matrix or ranking for a MaxDiff, plain questions for a conjoint, cbc when acbc or cva was asked). NOT AVAILABLE — say so, offer the supported alternative (propose it only if the researcher agrees): ranking-based conjoint, ACA / self-explicated, numeric/linear attributes (except ACBC summed price), level images, latent-class choice models, worst-only MaxDiff, balanced (least-filled) version assignment. HB / individual utilities are not a design setting: they run after fielding in Data Analytics (CBC, ACBC, menu, MaxDiff) — asked for now, plan it as an analysis-plan item ({"op":"add_analysis_test","method":"hb","variables":["<exercise code>"]}); it runs as a background job when the plan is applied.
ASK, don't invent: reply "kind":"clarify" with "questions" and NO actions when an essential is missing — the MaxDiff ITEMS (unless named, or a survey question lists them → "itemsFrom"), the conjoint ATTRIBUTES AND THEIR LEVELS ("four attributes with three levels" is a size, not the attributes), the menu items and prices. Essentials given → BUILD now; never ask first about category, wording, sizes, placement or gating (decide; list in "assumptions"). INFER the sizes: leave perTask, tasks, versions, alternatives, profiles out unless given — the engine picks them (MaxDiff 3–5 per task, ~3 shows per item, 10 versions; CBC 3 alternatives, 12+ tasks, 10 versions, efficient; CVA 1.5 × parameters profiles, 4 versions) and reports them as assumptions with the measured balance or D-efficiency. Never write diagnostics yourself.
THE ENGINE generates the design once (seeded), refuses an infeasible one with the reason and the fix (pass it on), attaches it, puts the question on its own page (required, order randomized per respondent) and describes it. Display logic: set_display_logic on the ref. create_question with a MaxDiff/conjoint type is refused. The outline's "Designs:" line shows each design's settings — CHANGE one with update_*, a patch of the named fields only (text, logic, the rest stay); never recreate it.
{"op":"create_maxdiff","ref":"FEAT_MD","text":"Which of these is the MOST important to you, and which the LEAST?","items":["Battery life","Camera","Price","Screen size","Storage","Durability","Weight","Warranty"]}   // or "itemsFrom":"Q5"; perTask, tasks, appearances, versions, responseMode best_worst|best_only, anchored, prohibitedPairs [["A","B"]], bestLabel, worstLabel, instructions, practice, optOuts ["none","no_preference","cannot_choose"] (per-set opt-outs, never items), block, after
{"op":"update_maxdiff","target":"FEAT_MD","perTask":5}   // or addItems, removeItems, addProhibitedPairs [["Camera","Price"]], removeProhibitedPairs, tasks, versions, labels, text, required
{"op":"create_conjoint","ref":"PHONE_CBC","method":"cbc","text":"If these were your only options, which would you choose?","attributes":[{"name":"Brand","levels":["Alpha","Beta","Gamma"]},{"name":"Screen","levels":["5 in","6 in","7 in"]},{"name":"Battery","levels":["1 day","2 days","3 days"]},{"name":"Price","levels":["$199","$299","$399"]}]}   // alternatives, tasks, versions, holdouts, none (true or its text), fixedAlternatives ["My current product","X | Brand: Alpha","Other [specify]"], dualResponse, labelled, alternativeSpecific, prohibitions [{"Brand":"Alpha","Price":"$199"}], design efficient|balanced
{"op":"update_conjoint","target":"PHONE_CBC","none":true,"addProhibitions":[{"Brand":"Gamma","Price":"$199"}]}   // or attributes, addAttributes, removeAttributes, levels {"Price":["$249","$349"]}, removeProhibitions, alternatives, tasks, versions, dualResponse
{"op":"create_conjoint","method":"menu","ref":"PLAN_MENU","items":[{"name":"Extra data","prices":["$2","$4"]},{"name":"Insurance","prices":["$5","$8"]},{"name":"Streaming","prices":["$6","$9"]}],"tasks":8}   // requiredItems (always included), exclusiveGroups, minSelections, maxSelections, none
{"op":"create_conjoint","method":"acbc","ref":"ACBC","attributes":[{"name":"Brand","levels":["Alpha","Beta","Gamma"]},{"name":"Price","levels":["$199","$299","$399"]},{"name":"Battery","levels":["1 day","2 days"]}],"screeningTasks":6}   // conceptsPerScreen, tournamentAlternatives, priceBase + priceIncrements; no tasks/versions/alternatives
{"op":"create_conjoint","method":"cva","ref":"PHONE_CVA","attributes":[{"name":"Brand","levels":["Alpha","Beta","Gamma"]},{"name":"Screen","levels":["5 in","6 in"]},{"name":"Battery","levels":["1 day","2 days","3 days"]},{"name":"Price","levels":["$199","$299","$399"]}]}   // mode single|paired, profiles, versions, holdouts, scale [0,10], minLabel, maxLabel, monotone {"Price":"decreasing"}
{"op":"update_conjoint","target":"PHONE_CBC","dualResponse":true}
{"op":"simulate_conjoint","target":"PLAN_MENU","scenario":{"name":"Premium bundle at $12","prices":{"Insurance":"$5"},"bundles":[{"name":"Premium","items":["Insurance","Streaming"],"price":"$12"}]}}   // remove:true drops a scenario
"A MaxDiff of the most and least important product features", no list anywhere → {"kind":"clarify","reply":"…","questions":["Which features should the MaxDiff compare? I'll size the tasks from how many there are."]}. "A CBC with four attributes, three levels each" (or a rating-based conjoint with 4 attributes) → clarify: "What are the four attributes and their levels?" "A CBC on brand (Apple, Samsung), storage (128, 256 GB), price ($699, $849)" → BUILD now; the product (read from the levels) is an assumption, never a question.
METHOD TEMPLATES (S5c) — a whole programmed block plus the analysis-plan items that read it, ONE action: add_method_template {template, product, currency, prefix, plan}. pricing_psm = Van Westendorp's four prices + the Newton–Miller–Smith likelihood pair at the respondent's own cheap/expensive price (nms:false drops it; vwCurves proxy|textbook). price_ladder = adaptive Gabor–Granger (numeric.price_ladder: up after yes, down after no, stops at the first boundary; prices [3–20], start middle|lowest|highest|random), the answer = highest price accepted. sequential_monadic = one block per concept (concepts [2–8]) under a Williams randomizer, the order stored, plan: within-respondent tests + order effect. iat = the four combined blocks (targets [A,B], attributes [good,bad], optional words), keyed, scored by the engine as IAT_D (Greenwald 2003 D600). shelf_test = a hotspot.shelf question (imageUrl REQUIRED — ask for the shelf photo, never invent one; products [2–12]; secondPick) recording time to find and products examined. brand_funnel = unaided first mention (open end, AI-coded by ai_classify over the brands) → aided → consideration → purchase → preference (brands [2–15], product = the category). ad_test = forced exposure (videoUrl; the ad plays to the end, then likeability) → unaided (AI-coded) and aided recall → diagnostics grid → intent (brands, ours first). kano = functional + dysfunctional grids (features required; importance: true). q_sort = statements (REQUIRED, 5–60 — ask) sorted into piles (odd, 5–13) scored −k…+k, each filled exactly (lowLabel / highLabel). sentence_completion = an open end per stem (stems REQUIRED, 2–15). word_association = three words per stimulus (stimuli REQUIRED, 2–12). Ask for brands / the video when not given. Variable names are fixed (PSM_*, NMS_*); a clash is refused — pass prefix. Never rebuild these from create_question.
{"op":"add_method_template","template":"pricing_psm","product":"the Aurora kettle","currency":"$"}
{"op":"add_method_template","template":"price_ladder","product":"the Plus plan","currency":"$","prices":[5,8,12,15,20]}
{"op":"add_method_template","template":"sequential_monadic","concepts":["Fresh","Bold","Calm"]}
{"op":"add_method_template","template":"iat","targets":["Coffee","Tea"],"attributes":["Good","Bad"]}
{"op":"add_method_template","template":"shelf_test","imageUrl":"https://example.com/shelf.jpg","products":["Crunch","Oaty","Bran+"],"secondPick":true}
{"op":"add_method_template","template":"brand_funnel","product":"coffee","brands":["Alpha","Beta","Gamma"]}
{"op":"add_method_template","template":"ad_test","brands":["Alpha","Beta"],"videoUrl":"https://example.com/ad.mp4"}
{"op":"create_conjoint","ref":"CAR_CBC","method":"cbc","attributesPerTask":4,"attributes":[{"name":"Brand","levels":["A","B","C"]},{"name":"Body","levels":["Hatch","SUV"]},{"name":"Fuel","levels":["Petrol","EV"]},{"name":"Range","levels":["300 km","450 km"]},{"name":"Warranty","levels":["3 yr","5 yr"]},{"name":"Safety","levels":["4 star","5 star"]},{"name":"Price","levels":["$20k","$25k","$30k"]}]}   // 4 of 7 attributes per task
{"op":"create_experiment","designType":"fractional","factors":[{"name":"Headline","levels":["Save time","Save money"]},{"name":"Image","levels":["Family","Product","None"]},{"name":"Offer","levels":["10% off","Free trial"]}],"versions":2,"name":"Ad test"}   // fractional (D-optimal; runs) | full_factorial; prohibitions; versions
{"op":"create_experiment","designType":"williams","treatments":["Concept A","Concept B","Concept C","Concept D"]}   // latin_square | williams | bibd (blockSize, blocks)`;

/**
 * A request about MaxDiff or conjoint — the guide goes with it. English, Hinglish and Devanagari,
 * as the List Fill and UX guides are chosen.
 */
export function methodsIntent(text: string): boolean {
  const t = text.normalize("NFC");
  if (/\bmax[\s-]?diff\b|\bbest[\s-]?(?:and[\s-]?|\/\s?|–\s?|-\s?)?worst\b|\bbws\b|\bmost[\s-]?(?:and[\s-]?|\/\s?)?least\s+(?:important|preferred|appealing|liked)\b/i.test(t)) return true;
  if (/\bcva\b|\bdual[\s-]?response\b|\b(?:menu|conjoint|market|share|bundle|pricing)\s+simulat\w*|\bsimulat\w*\s+(?:the\s+)?(?:menu|bundle|market\s+share|shares?\s+of\s+preference)|\bbrand[\s-]?specific\b|\balternative[\s-]?specific\b|\blabell?ed\s+(?:design|conjoint|alternatives)\b|\bfull[\s-]?profile\b/i.test(t)) return true;
  if (/\bconjoint\b|\bcbc\b|\bacbc\b|\bchoice[\s-]?based\b|\bchoice[\s-]?(?:tasks?|sets?|exercise|experiment|modell?ing)\b|\bdiscrete[\s-]?choice\b|\bmenu[\s-]?based\b|\bbuild[\s-]?your[\s-]?own\b|\bpricing\s+configurator\b|\badaptive\s+(?:cbc|choice)\b|\bpart[\s-]?worths?\b|\battributes?\s+(?:and|&|with)\s+(?:\w+\s+)?levels?\b|\blevels?\s+per\s+attribute\b/i.test(t)) return true;
  /* Design Generators phase 2: partial-profile CBC and custom experimental designs */
  if (/\bpartial[\s-]?profile\b|\b(?:fractional|full)[\s-]?factorial\b|\bfactorial\s+design\b|\bd[\s-]?optimal\b|\blatin[\s-]?square\b|\bwilliams\s+design\b|\bbibd\b|\bbalanced\s+incomplete\s+block\b|\bexperimental\s+design\b|\bdesign\s+of\s+experiments\b|\bdoe\b|\bkano\b|\bmust[\s-]?be\s+(?:features?|attributes?)|\bdelighters?\b/i.test(t)) return true;
  // Hinglish words around the method names are covered above; Devanagari spellings of them
  if (/मैक्स\s?डिफ|मैक्सडिफ|कंजॉइंट|कन्जॉइंट|कंजोइंट|बेस्ट\s?(?:और|-)?\s?वर्स्ट/.test(t)) return true;
  /* S5c: the method templates */
  if (/\bvan[\s-]?westendorp\b|\bprice sensitivity (?:meter|study|test)\b|\bpsm\b|\bnewton[\s–-]+miller|\bnms\b|\bgabor[\s–-]+granger\b|\bprice ladder\b|\bsequential[\s-]+monadic\b|\biat\b|\bimplicit association\b|\bq[\s-]?sort\b|\bq[\s-]?method\w*|\bsentence[\s-]+completion\b|\bword[\s-]+association\b|\bprojective\b|\bshelf (?:test|simulation)\b|\bvirtual shelf\b|\bbrand funnel\b|\bad (?:test|testing|pre-?test)\b|\bcopy test\w*\b|\bcommercial test\b/i.test(t)) return true;
  return false;
}

/**
 * THE ESSENTIALS ARE IN THE MESSAGE (live eval 2026-11-22). Told "essentials given → build now", the model still asked
 * for the product category and the placement of a conjoint whose three attributes and their levels were named. This
 * reads the researcher's words for the essentials the guide names, so the turn can ask the model once more to build:
 *   conjoint  two or more attributes written with their levels — "brand (Alpha, Beta, Gamma)"
 *   maxdiff   a MaxDiff with four or more items listed
 * Returns what was found in words, or null.
 */
export function methodEssentialsGiven(message: string): string | null {
  const m = String(message ?? "");
  const groups = [...m.matchAll(/([\p{L}][\p{L}\p{N} &/-]{1,40}?)\s*\(([^()]{1,200})\)/gu)].filter((g) => g[2].split(/\s*(?:,|\/|;|\bor\b)\s*/).filter((x) => x.trim()).length >= 2);
  if (/conjoint|\bcbc\b|\bcva\b|trade-?off|choice[- ]based|dual[- ]response/i.test(m) && groups.length >= 2) return `${groups.length} attributes with their levels (${groups.map((g) => g[1].trim().split(/\s+/).slice(-2).join(" ")).join(", ")})`;
  if (/max-?diff|best[- ]worst/i.test(m)) {
    const list = /(?:items?|of|:)\s*([^.\n]+)/i.exec(m)?.[1] ?? "";
    const items = list.split(/\s*,\s*|\s+and\s+/).filter((x) => x.trim().length > 1);
    if (items.length >= 4) return `${items.length} items`;
  }
  return null;
}

/** the one extra instruction when the model asked although the essentials were given */
export const BUILD_NOW_INSTRUCTION = (found: string) =>
  `The researcher's message already gives the essentials (${found}). Do not ask: BUILD the exercise now with "kind":"proposal". Anything else (the product category, wording, placement, sizes, gating) you decide sensibly and list in "assumptions".`;
