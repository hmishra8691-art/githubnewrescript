# Level 5 roadmap, Phase 3 (Differentiators): progress

Phase 3 of the roadmap ("ResLens.ai – Level 5 Product and Engineering Roadmap") builds every item it marks
**Differentiator**: 39 items across the seven areas. It ends when each area has at least two capabilities that no
compared competitor states, and the agent passes 90% of ResBench.

The order is the roadmap's priority order: AI design agents, fraud, reporting, qualitative, import, programming,
analytics.

## Carried over from Phase 2

These are not finished. The Phase 2 progress doc has the detail.

- **Blocked on something outside the code:**
  - Q2: a media server for live groups.
  - F2: a licensed VPN and proxy feed.
  - P4: the 80 languages.
  - I2: the Decipher quota sheet.
  - The model-dependent parts of A2, A4 and A8, and the content judgement in F5: live model runs.
- **Partly built:**
  - M1: on disk by column.
  - P1: measured in a browser.
  - P5: called over HTTP.
  - I1: 10 of 300 files.
  - R6: run against a database.
  - P11: not started.
- **The Phase 2 exit test** (the agent at 80% of ResBench) is not measured.

## Where each item starts (first pass, 2 December)

Found by searching the code. Each item is examined properly when it is started, and this table is corrected then.

| Area | Items | Earlier work found |
| --- | --- | --- |
| AI design agents | A9 specialist reviewers, A10 research memory, A11 study run with autonomy levels, A12 method agents, A13 cognitive pre-test, A14 multi-input briefs | A13: simulated respondents and path coverage (P2). A9: the engine's review. A12: method templates and the research planner. A14: the qualitative planner reads documents. No vector index for A10. |
| Fraud | F7 adaptive challenges, F8 learning thresholds, F9 coordinated groups, F10 supplier scorecards, F12 reconciliation | F9: the hourly ring graph (fraud-intelligence). F10: vendor quality metrics and reallocation. F12: settlement reconciliation with causes. F7: only the start-of-survey Turnstile challenge. F8: nothing, and it needs labelled decisions. |
| Reporting | R7 client portal, R8 ask the dashboard, R9 wave-on-wave narrative, R10 research repository, R11 collaborative editing, R12 video summaries | R8: the Ask panel. R12: the video renderer. Little for the others. |
| Qualitative | Q8 live synthesis board, Q9 quant to qual, Q10 diaries, Q11 live translation, Q12 delivery signals | Q11: live captions in the renderer. Q10: the diary template and the respondent portal. Q12: word timings. |
| Import | I7 tracker continuity, I8 portfolio migration, I9 script migration with tests, I10 export adapters, I11 learning from corrections | I4 data migration. The equivalence check (I2) could generate I9's tests. |
| Programming | P6 wave manager, P7 live co-editing, P8 semantic diff and merge, P9 custom question kit, P10 debugger | P10: the inspector and Flow's step-through debug. P7: presence and locks. |
| Analytics | M6 analysis agent, M7 more models, M8 reproducible export, M9 open text to numbers | M9: coded columns in exports (0300) and codedVariables. M7: latent-class choice (0305). |

## Done

### A13, the cognitive pre-test (0322)

`packages/templates/src/pretest.ts` reads the questionnaire over the paths that simulated respondents take through
the real engine. Every finding says how many simulated respondents met it, and a question nobody reaches is not
judged.

- **Ambiguity:**
  - vague frequency answers with no number behind them;
  - a behaviour question with no time frame;
  - an abbreviation the survey never spells out;
  - a double negative;
  - a pipe that cannot resolve (the engine's own piping lint).
- **Burden:**
  - minutes per route (median, 90th percentile, longest), from the planning rates;
  - grid pages in a row, grids over 12 rows, many open answers, long question text.
- **Wording:** leading and double-barreled questions, from the engine's own review. There is one rule set, not two.

It is labelled as a check of the questionnaire, never data. In Intelligent Mode, asking "pre-test the questionnaire",
"is anything ambiguous?" or "check the respondent burden" runs it.

**Not done:** a model reading as a respondent. That needs a provider; when one is used, its reading will be reported
beside these rules.

### A9, specialist reviewers (0322, migration 0118)

`packages/templates/src/specialistReview.ts` has four reviewers: methodologist, respondent advocate, programmer and
analyst. Each has a rubric of criteria. Each criterion is a check the engine already runs (the review, the pre-test,
path coverage).

- **Scores:** each reviewer starts at 100 and loses 25 for a critical finding, 10 for a warning and 3 for a
  suggestion. A passed criterion is listed too.
- **Disagreements are shown, not settled.** For example, the advocate would cut a grid down, but a hypothesis,
  construct, KPI or plan item reads it. The questions the advocate would cut that nothing reads are listed apart, as
  agreed by all four.
- **Large surveys:** above 120 questions, path coverage is left out of the review (it takes minutes there). The
  review says so and does not score it.

`/api/surveys/[id]/design-reviews` keeps each review (migration 0118, `design_reviews`) and lists them so scores can be
compared over time. Without 0118 the review is still returned, and the answer says it was not kept. In Intelligent
Mode, "review it as the four specialists" or "score my survey" runs it.

**Not done:**
- A model-read review per specialist. When a provider is used, it will be reported beside the rubric, never mixed in.
- A screen with the score history. The route returns it; nothing draws it yet.

**Measured:** on the templates the review takes 0.2 to 0.7 s. On the 200-question master demo it takes 7 s without
path coverage, and 95 s with it.

Tests:
- `pretest.test.ts` (4);
- `specialistReview.test.ts` (3: the rubric arithmetic, a disagreement and an agreed cut, a large survey);
- Studio `pretestRequest.test.ts` (the sentences that ask for each, and those that do not).

Templates: 191 pass. Studio: 1,368 pass.
