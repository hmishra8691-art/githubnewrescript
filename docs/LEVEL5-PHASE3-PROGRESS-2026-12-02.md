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
- The roadmap places the reviewers inside the agent loop, where a critic can send a proposal back before it is
  shown. Today they review on request. Wiring them into `runAgentLoop` as a verifier is the next step.

**Measured:** on the templates the review takes 0.2 to 0.7 s. On the 200-question master demo it takes 7 s without
path coverage, and 95 s with it.

### A11, the study run with autonomy levels (0323, migration 0119)

`packages/engine/src/studyRun.ts` is one tracked object for the whole study. It records the stages (design,
programming, testing, soft launch, fieldwork, cleaning, analysis, reporting), the checkpoints, what waits for a person,
and a log of who did what and when.

**Checkpoints.** A checkpoint reads the current stage's exit test.

| Stage | Exit test |
| --- | --- |
| Design | An objective, hypotheses and an analysis plan |
| Programming | No critical review finding |
| Testing | Path coverage at 95% and no pre-test warning |
| Soft launch | Live, with its completes |
| Fieldwork | The planned sample size |
| Cleaning | No flagged response left undecided |
| Analysis | Analyses saved |
| Reporting | A deliverable |

The checkpoint records the result with a hash of the definition it read. A fact nobody supplied is a gate that does
not pass. Fieldwork with no planned sample size always needs a person.

**Four autonomy levels:**
- **Ask me everything:** every step that changes anything waits for a person.
- **Ask at each stage:** steps inside a stage run; moving to the next stage waits.
- **Run until fieldwork:** design, programming and testing run through; moving into the soft launch, and each stage
  after it, waits.
- **Run until spend or publish:** everything runs except spending, publishing, deleting data for good and sending
  data outside.

**Those four always ask, at every level.** `decideStep` answers "ask" for them whatever the level, and changing the
level does not lift it.

**Resume and compare.** `resumePoint` says where to pick up. `compareRuns` puts two runs side by side, stage by stage:
hours taken, tries the gate needed, and who approved.

`/api/surveys/[id]/study-run` (migration 0119, `study_runs`, one active run per survey) does the following:
- starts a run, changes the level, takes a checkpoint, approves what waits, and closes the run;
- reads the gate on the survey as saved, with facts counted from the database (live, completes, flagged responses,
  saved analyses, deliverables), and runs the pre-test and path coverage itself at the testing stage;
- writes only if the run is unchanged since it was read;
- requires deploy.manage to change anything;
- puts starting a run, changing the level and each approval in the activity log.

**Not done:**
- No screen or Intelligent Mode sentence drives it yet.
- Nothing yet performs a stage's steps on its own; the agent loop (A4) and a fieldwork agent would. Today the run is
  the record and the rules those agents must obey.
- "Analyses run" is counted as analyses saved, which is close but not the same.

### A12, method agents (0324)

`packages/templates/src/methodAgent.ts` plans seven project types end to end: conjoint, MaxDiff, concept test, brand
tracker, pricing, segmentation and NPS drivers. The parts existed (the methodology registry, the design calculators,
the analysis plan, the study run). The agent puts them in order for a project type and checks its own work before
offering it.

- **Design:** records the objective, the method, and the sample the method needs with the reason (per cell where the
  method says so). A smaller sample that was given is kept and said to be short.
- **Programming:**
  - the registry's own build of the method's block;
  - demographics for the banner when the survey has none;
  - the method's analysis in the plan (HB and part-worths for conjoint, scores for MaxDiff, factor then cluster for a
    segmentation, NPS and drivers);
  - the framework's crosstabs.
- **Testing, run on the survey the plan would produce:** every action applies, the engine's review has no critical
  finding, the interview length fits, the pre-test, path coverage, and the method's analysis is in the plan. A check
  that does not pass is reported as not passed.
- **Soft launch to reporting:** the registry tools each stage calls, each marked as running or asking at the
  autonomy level chosen. Publishing, ordering sample and exporting data ask at every level.

**It never invents the study's content.** A required input that was not given (attributes, concepts, brands, items) is
asked for, and nothing is built from the registry's example values. Quota targets are a question to the researcher,
not a guess.

In Intelligent Mode:
- "Plan a concept test project. Concepts: A; B; C. Objective: …" answers with the whole plan and names the sentence
  that builds it.
- "Build the concept test project. …" opens the plan's actions in the Changes review, with any failed check as a
  warning.
- Inputs are read only from "key: value" parts of the sentence.

**Not done:**
- The question wording is the registry's standard wording; no model rewords it for the brand or category.
- Nothing runs the later stages on its own; they are listed with their approvals for the study run (A11).
- A brand tracker's path coverage reads 77% with example brands (two funnel stages are never hidden by the simulated
  respondents). The plan reports that as a check not passed rather than hiding it.

### A14, briefs from several inputs (0324)

`packages/engine/src/multiBrief.ts` reads documents, a past questionnaire, stimuli and a past dataset together into
one plan. Every line carries its citations: the source, and the words, question or variable it was read from.

- **Documents:** the brief reader's facts (population, sample size, markets, quota dimensions, languages, length,
  timeline, methods) and the objective from a line that states it.
- **A past questionnaire:** the questions that can be carried over for what the documents ask (a quota dimension, a
  method such as NPS), wording unchanged.
- **Stimuli:** become the concepts to test.
- **A past dataset:** the composition of variables matching the quota dimensions, offered as targets with the caution
  that they are what the earlier sample achieved, not the population.

**Conflicts and gaps are not resolved.** Two sources that disagree (1,000 completes in the brief, 800 in an email) are
a conflict with both citations, and that fact is not recorded. What no source states is a gap, asked of the
researcher. Lists from several documents add up. Quota offers are never applied.

`/api/surveys/[id]/brief-plan` takes up to 20 sources and returns the brief. With `plan: true` it also plans the
method project the sources point to, with the stimuli as its concepts. A questionnaire source can be another project
the caller can read. Read-only.

**Not done:**
- No screen to attach files; the route takes text that has already been read from them.
- Summarising a dataset into variable counts is left to the caller.
- The objective is found only where a line states it ("the objective is…", "we want to understand…").

### F7, adaptive challenges (0325)

A quick check shown only to a respondent whose session gives reason to doubt, between two pages. It is off unless the
survey switches it on (Quality settings → Adaptive challenges, or `quality.challenges`).

- **When:** `sessionDoubt` (`packages/quality/src/adaptiveChallenge.ts`) reads the telemetry so far into a score from
  0 to 100, with the reasons.

  | Sign | Points |
  | --- | --- |
  | Pages answered in under 1.5 seconds a question | 35 to 45 |
  | Answers with no pointer or key event at all | 50 |
  | Typing under 50 ms a key | 50 |
  | A large paste into an answer | 25 |
  | Mostly out of focus | 15 |

  A category the survey does not measure is never counted. At the threshold (default 50) and under the limit per
  interview (default 2), the next page turn shows one challenge.
- **What:** three kinds.
  - A re-ask of an earlier single-choice answer, with its answers in another order.
  - A word to type.
  - A picture to pick: four small pictures drawn inline, "which shows exactly three circles?". Nothing is fetched.

  A kind not yet shown comes first. A respondent who passed is not asked again unless the doubt has grown.
- **Result:** recorded in the telemetry (kind, why, passed, time taken) and kept by the server in that shape only. The
  interview continues whatever is answered. The rule `challenge.failed` flags a failed one for a reviewer; it is
  informational and never removes a response.

**Measured.**
- On the recorded automation, every scripted-browser session reaches the default threshold (24 of 24: dom_script,
  both Playwright styles, the scripted mouse and the fast-typing agent).
- The patient, pasting, slow and careful agents score 0 and would not be challenged (12 of 12).
- None of the red-team corpus's 240 synthetic genuine respondents reaches it. Those are a simulation, not people.
- In a real browser (`scripts/adaptive-challenge-browser.mjs`, 5 checks against the runtime preview):
  - a survey answered in a quarter of a second a page gets a re-ask and then a word to type;
  - a wrong answer and a right one are both recorded, and the interview goes on;
  - at two seconds a page, or with challenges off, none is shown.

**Not done, and limits:**
- These checks stop scripts. A language-model agent driving a real browser can pass all three, and nothing here claims
  otherwise.
- The points and the threshold are working values. With no recordings of people, how often an honest respondent
  would be challenged is not measured.
- The wording is English only; it is not in the survey's translation tables yet.
- Pages inside loops do not show a challenge.
- The decision is made in the browser. A client that strips the collector shows no challenge; its empty telemetry is
  what the other rules then see.

### F9, F10, F12 and F8: groups, supplier scorecards, reconciliation files, learning (0326)

All four read the same rows: each live response with its stored assessment, the reviewer's decision, and the source
(panel) it arrived through. `packages/quality/src/sourceQuality.ts` holds F9, F10 and F12.
`packages/quality/src/learnedWeights.ts` holds F8. Nothing is recomputed and nothing is applied.

**What existed before.** Pairs of responses were already linked by similar answers plus a shared signal, and the
hourly pass already found rings of identities across the organisation. What was new for F9 is one graph per survey.

**F9, coordinated groups.** The graph has typed edges: the same device, the same network, the same path through
the survey in the same time, or near-identical answers.

- A shared signal is weighted by how rare it is, and dropped when it is infrastructure (shared by more than 20% of
  the survey, or by more than 50 responses).
- Two responses are linked by a device or by answers, or by any two kinds together.
- A shared network alone (an office) or the same timing alone (a short linear survey) links nobody.
- Each group reports its members, the pairs per kind of link, devices, the largest burst of completes inside an hour,
  its sources, what reviewers have decided, a score, and a sentence saying why.

**F10, supplier scorecards.** Per source:

- flagged share (the machine's reading) and removed share (people's decisions), each with a 95% interval;
- the count awaiting review, the share in coordinated groups, failed challenges among those shown one, and the rules
  that fired most.

A source is called worse (or better) than the others together only when its interval lies wholly above (below)
theirs and it has at least 30 assessed completes. Below that it is "too few to judge".

**F12, reconciliation file.** Per source, a CSV of the completes a reviewer rejected, each with reasons in words a
supplier can act on ("Completed too fast (speeding)", "Failed an attention check").

- The reasons never quote a rule's thresholds.
- Completes held for review are listed apart as "not rejected".
- A classification alone rejects nobody.
- Informational rules are not reasons.
- Rows without a participant id are counted, not listed.
- Values a spreadsheet would run as formulas are neutralised.

**F8, learning thresholds.**

- `proposeWeights`: for each rule with 30 or more KEEP/REMOVE decisions, the share reviewers removed, with an
  interval.
  - Confidently overruled (at most 25% removed): a lower weight is proposed.
  - Almost always overruled (at most 10%): informational is proposed.
  - Confidently predictive (at least 75% removed): a higher weight is proposed.
  - Each proposal is one bounded step, returned as the settings change a person would make.
- `ruleDrift`: rules whose firing rate moved between the last 7 days and the 7 before. It is reported only with 50
  assessed completes in each window and intervals that do not overlap.

Routes:
- `/api/surveys/[id]/quality/sources`: groups and scorecards. With `?file=<source>` it returns the reconciliation
  CSV, which needs responses.export and is logged.
- `/api/surveys/[id]/quality/learning`: weight proposals and drift.

**Measured.** On the red-team corpus, the coordinated attacks are grouped (90 of the 270 fraudulent responses, in 7
groups, including five device farms of 6 responses on one device that share no answers). None of the 240 synthetic
genuine respondents is in a group. The source carrying the attacks is scored worse than the others.

**Not done, and limits:**
- **No real data behind F8, F10 or F12.** The live database has 0 reviewer decisions and 0 panel entries (checked
  2 December). The arithmetic is tested on the simulated corpus and constructed rows only.
- No screen: all four are reachable through the routes only.
- Weight proposals are not applied anywhere, by design. There is no one-click accept yet either.
- The scorecard does not feed sample allocation. Allocation still reads the organisation-wide vendor metrics of the
  hourly pass; joining a survey's panel key to a vendor integration is the missing link.
- Reviewers mostly see what the rules flagged, so a rule's removal share partly reflects its own opinion. The
  proposal note says so.

### R9, the wave-on-wave narrative (0327)

"What changed, and is it real?", written out. The tracker already judged each KPI between two waves; it did not
write that up, and it did not account for testing many KPIs at once.

`packages/analytics/src/waveNarrative.ts`, `waveNarrative(report, { against, alpha, minBase })`:

- Takes the tracker's report and writes the latest wave against the one before, or against the baseline.
- Sorts every KPI into one of: changed and real; changed, to confirm; changed only because the sample did; not
  comparable; steady. Then trends across three or more waves, then caveats.
- Corrects for the number of KPIs tested (Holm), on the matched p-value when composition checks are chosen. A change
  that is significant alone but does not survive is "to confirm", and the text says how many were tested.
- A change hidden as fielded and found once the samples are matched is written as that, with both p-values.
- Caveats: a shifted sample, no composition checks chosen, bases under 50, KPIs with no data, and how many
  "significant" results chance alone would give.
- Every sentence carries the figures it used; all come from the report. The wording is fixed, not model-written.

Where it shows:

- Results → Wave tracker: a "What changed, and is it real?" block above the KPI charts, with a previous/baseline
  switch (three or more waves) and Copy text.
- Intelligent Mode and the panel's Ask box: the same sentences as the first section of a tracking answer; the
  summary line says when some changes do not hold after correction.

Not done:

- The narrative is not yet placed into the PowerPoint or Word report exports.
- No model rewording; the fixed wording uses the KPI's label as written, which reads oddly when the label is a
  whole question.
- Composition caveats compare the latest wave with the baseline only, not with the wave before.
- Segment-level changes are not narrated.

### R8, ask the dashboard (0328)

A viewer of a shared report asks in words and gets a sentence, a chart, a table, the base and the test.

What it can answer. A share link reaches a published snapshot and nothing else. This does not change that: the
answer is found in the snapshot, not computed. A cut nobody published cannot be asked for; the answer says so and
lists what the report covers.

- `packages/analytics/src/askSnapshot.ts`, `askSnapshot(question, frozenAnswers, { titles })`:
  - matches the question to one analysis by its block title, name, table titles, and column and row labels; rare
    words count for more;
  - a viewer filter or drill-down value named in the question ("in north stores") answers from that frozen part;
  - reads the row and column the question names, else the three largest rows; gives the base and each test with
    whether it is significant at 5%;
  - every number comes from the snapshot. No model is called.
- `apps/studio/lib/shareResolve.ts`: the share link's gate (`resolveShare`) and what a viewer may receive
  (`permittedView`: minimum base, then viewer rules), moved out of the share route so the new route uses the same
  code and not a copy. The share route's behaviour is unchanged.
- `POST /api/share/<token>/ask`: through that gate, answers only from the permitted view. Analysis ids stay on the
  server. Nothing is stored.
- The shared report page has an ask box above the report (not printed).

Not done:

- No new cuts: "satisfaction by age" is refused unless the report published it. Computing on request would need a
  server-side path from a share to responses with its own rules, which does not exist.
- Matching is by words, not meaning: a synonym the report does not use ("happy" for "satisfied") is not found.
- The route was type-checked and its two functions are tested, but it was not run against a database here.
- Stories (the player) have no ask box.
- Questions are not logged, so the owner cannot see what viewers asked.

### R7, the client portal (0329, migration 0120)

A place for a client's reports, with comments and approvals, built on sharing as it already is: a report is
published as a frozen version and shared by a link, and a link addressed to named people is the client's copy.

- `/client`: every report shared with the person signed in by name (user id or email), grouped by project, with
  each report's theme colour and logo, its version, and where it stands in review. A public link is not listed
  (it is addressed to nobody); a members-only one is not either (members have the Studio). A report opens through
  its own share link, so the version, viewer rules and download permission that link enforces still apply.
- On the shared report page, a review section: comments; and, for a report shared by name, Approve and Request
  changes (which needs a reason).
- A review is about one published version. An approval of version 2 does not approve version 3; it is shown as
  earlier. Each reviewer's latest decision on the version counts, and one request for changes outweighs approvals.
- The team sees it under Analytics → Sharing → Client review: the state per report, the thread, Reply and Resolve.
  The team cannot approve; the table refuses a team row that is not a comment.
- A decision is written to the audit log and notifies the project's members (`analytics.report_reviewed`).

Code:

- `packages/analytics/src/clientPortal.ts`: `portalShelf`, `checkReview`, `reviewState`, `reviewThread`.
- `GET /api/client-portal`; `GET|POST /api/share/<token>/reviews` (through the share link's gate; writing needs a
  signed-in viewer; 30 an hour per person and report); `GET|POST|PATCH /api/surveys/[id]/report-reviews`.
- Migration `0120_report_reviews.sql`: `analytics_report_reviews`. Not applied by me. Without it the pages say
  reviews are not available yet and the reports still open.

Not done:

- The routes were type-checked and pass the access audits, but were not run against a database. The browser test
  answers them with the same functions over rows held in the test.
- The team's Client review section was type-checked only, not opened in a browser.
- Branding is the report theme's logo and colour. There is no client-specific domain, sign-in page or email.
- Comments are on the report as a whole. `block_id` is stored, but the page has no way to pin a comment to a chart.
- A client is not emailed when the team replies; they see it when they open the report.
- Link viewers who are signed in can comment; anonymous viewers cannot, and are asked to sign in.
- No link to `/client` in the app header yet; it is reached by its address.

### R10, the research repository (0330)

One search across the projects a person can open, with a citation on every hit. Built without the vector index
the roadmap lists as its dependency, so it searches by words, not by meaning, and says so on the page.

What is searched (things a team has published or curated, never raw data):

- Findings: the insight sentences of each analysis in a report's current published version, and the report's
  written text (text blocks, executive summary).
- Stories: the main scenes of a story report (findings, conclusions, recommendations), not the appendix.
- Quotes: the excerpts in highlight reels, redacted with the project's own names list, e-mails and numbers unless
  the reader has contact-detail access, as the highlights screen shows them.

How it works:

- `packages/analytics/src/repository.ts`: `docsFromReport`, `docsFromStory`, `docsFromHighlights`, `buildRepoIndex`,
  `searchRepo`, `citeRepo`. Ranking is BM25 over stemmed words; a title counts double; a phrase in quotes must
  appear as written; the same sentence in two versions is one document.
- A citation names the project, the report, story or reel and its version, where in it (chart, scene, speaker and
  time), and the base where there is one.
- `GET /api/repository?q=&kind=&project=`: each project goes through its own access check (`analytics.read`;
  quotes also `responses.read`) before anything of it is read. A project a person cannot open contributes nothing.
- `/repository`: the search box, filters by kind and project, the hits.

Not done:

- No vector index, so no meaning-based search: "cost" does not find "price". Adding one needs an embedding model,
  a stored index (pgvector) and re-indexing on publish; none of that exists.
- No stored index at all. Each search reads the projects' documents (kept in memory five minutes per reader and
  project). It reads at most the 30 most recently updated projects, and per project 8 published reports, 6
  stories and 20 reels; the answer says when there was more.
- The route was type-checked and passes the access audit, but was not run against a database.
- Not searched: unpublished reports, interview transcripts outside highlight reels, qual synthesis themes, open
  ends, uploaded documents.
- A hit links to its project, not to the exact chart or scene.
- No link to `/repository` in the app header yet; it is reached by its address.

### R11, two people in one report (0331, migration 0121)

Before: a report was saved whole, and a save made on an older copy was refused ("someone else saved this,
reload"). Reloading lost your own edits.

Now:

- Merging. A save on an older copy is merged with what is saved, block by block (widget by widget on a
  dashboard). Changes to different blocks or different settings both survive, and the person saving is told what
  the other person changed.
- Conflicts. A change to the same block or the same setting is a conflict. Nothing is saved; each conflict is
  named ("You both edited chart “Satisfaction”") and the person chooses Keep mine or Keep theirs. Everything that
  does not conflict is still merged.
- Save history. Every save of a draft is kept with what changed, who and when (newest 200 per report). An earlier
  save can be restored; the restore is itself a new entry, so it can be undone.
- Notes. The report editor has notes for the team, on the report or on the selected block, with Resolve. They use
  the project's existing notes, anchored to the report.

Code:

- `packages/analytics/src/reportMerge.ts`: `diffReport`, `mergeReport(base, mine, theirs, prefer)`, `stableText`.
- `apps/studio/lib/reportRevisions.ts`: `recordSave`, `revisionAt`. The copy two people started from is found by
  the row stamp the client sends with its save.
- The analytics route's report save: merge when the history holds the copy the client opened; 409 with
  `code: "conflict"` and the list otherwise; the old refusal when the history does not reach that copy.
- `GET|POST /api/surveys/[id]/report-history`.
- `components/analytics/ReportCollab.tsx`: the conflict dialog, the history with Restore, the notes.
- Migration `0121_report_revisions.sql`: `analytics_report_revisions`. Not applied by me. Without it a save still
  saves, the History says it is not available, and a save on an older copy is refused as before.

Not done:

- This is not live co-editing. Nobody sees the other's cursor or their changes until they save.
- The unit is the block. Two people editing different words of the same text block conflict.
- No per-report presence: the project shows who is in it, not who has this report open.
- A conflict is settled all one way (mine or theirs), not per block.
- Stories (the story studio) are not merged; they keep their own version table.
- The history shows what changed in words; there is no side-by-side view of two revisions.
- The save handler and the history route were type-checked; their logic is tested through `recordSave` and
  `mergeReport` over an in-memory database and through the browser test's backend, not against Postgres.

### R12, the short narrated summary (0332)

A story report already renders as a narrated video, as long as its scenes. This adds the short one: a cut that
fits a length (two minutes by default), with respondent quotes where consent allows.

- Which scenes: the title and the close; then the summary, the recommendations and conclusions, the limitations,
  and the findings, strongest evidence first, until the length is used. Method, sample and objective scenes are
  left out. Everything left out is listed with its reason.
- The narration: each scene's own words, cut at a sentence end. Nothing is reworded, so no number is said that the
  story does not already show.
- The length: `summaryCut` budgets by what is said. `summaryCutFitted` then lays the cut out as the video will be
  and counts the time each scene needs to be read as well, cutting again until it fits. (On the test story the cut
  by ear kept 11 scenes and ran 136 seconds on screen for a 120 second target; the fitted cut keeps 8 and measures
  111.)
- Quotes come from a highlight reel. A quote is planned as footage only when the participant's recording consent
  is recorded as given and the quote is timed in an available recording. Otherwise it is a text card with the
  speaker shown as "Participant N", or left out on request. At most three quotes, a quarter of the length, 40
  words each. The same consent rule as the highlight reel.
- The summary is saved as its own story report (video only), so it is edited, checked, narrated and rendered like
  any other. The story it was cut from is not changed.

Code:

- `packages/analytics/src/story/summaryCut.ts`: `summaryCut`, `summaryCutFitted`, `trimNarration`.
- `apps/studio/lib/storySummary.ts` (`reelOffers`, `planSummary`, `createSummary`) and `insertSummary` in
  `storyEngine.ts`. `POST stories/<id>/summary` with `{ seconds, reelId, withoutConsent, preview }`.
- Story studio: a "Short summary" button, with the plan shown before anything is created.

Not done:

- Footage is not spliced into the summary video. The story renderer draws scenes, not recordings, so a consented
  clip appears as a text card here and its footage is cut by the highlight reel. Joining the two into one file is
  not built. This is the main gap against "respondent clips".
- No narrated video was produced end to end here: narration needs a speech provider and its key, which you set.
  One quote card was rendered to video through the real renderer; the rest is planned and laid out.
- The spoken length is estimated at 150 words a minute until the narration exists.
- A quote is placed after the first finding unless the caller names its scene; quotes are not matched to findings.
- The summary of a report that is not a story (the report builder's reports) is not offered.
- `lib/storySummary.ts` (reel consent, redaction) was type-checked, not run against a database.

### Q12, delivery signals (0333)

Pace, pauses and hesitation from a transcript's word timings, reported as observations. No emotion and no
truthfulness claims.

- What is measured per participant turn: words per minute; silences of 0.7 seconds or more inside the turn; the
  silence before the turn began; filler words ("um", "uh": a short list for eight languages) and immediate
  repeats.
- Each turn is compared with the same participant's other turns, never with other people. A speaker who is always
  slow produces no observation; a turn at 70% of their own usual pace does.
- An observation is a sentence of measurements, for example "Slower than this participant's usual pace: 80 words
  a minute against 150" or "A 3.2 second silence inside the turn, at 0:41".
- It never says what a pause means. A list of words that name a feeling or judge honesty (`DELIVERY_FORBIDDEN`) is
  checked against every sentence the module writes.
- What it will not measure, and says so: turns with stale or no word timings, turns under 8 timed words (pace),
  interpolated words (pauses), a participant with fewer than 5 measured turns (no usual), overlapping turns
  (silence before).

Code: `packages/analytics/src/qual/delivery.ts` (`deliverySignals`); `GET /api/surveys/[id]/qual/delivery`; a
Delivery signals card on an open transcript. With contact-detail access it is measured in the browser from the
workspace; without it the server measures and sends numbers only, under the speaker labels that member sees.

Not done:

- Only transcripts made by transcribing a recording here have word timings. An imported transcript has none and
  is not measured.
- The thresholds (70%, 135%, 2 seconds, 2.5 seconds) are my choices, not calibrated on real interviews.
- Filler lists are short and exist for eight languages; other languages get pace and silences only.
- The observations table was type-checked. The browser check covers the card and the no-timings case, because the
  sandbox cannot make a transcript with word timings.
- The route was not run against a database.
- Observations are not attached to excerpts, reels or the report.

### Q8, the live synthesis board (0334)

The running picture between interviews: where each theme stands, the evidence against it, the open questions,
and what each interview added. Qualitative → Board.

- Each theme has a standing: established (3 interviews, or at least half of them and 2 or more), emerging (2),
  one interview only, contested (its counter-evidence comes from at least half as many interviews as its
  support), or not reviewed. A theme the model suggested and nobody has reviewed is shown as not reviewed
  whatever its counts.
- Counter-evidence: the excerpts marked as negative cases or coded to a contradicting code, with the interview
  they come from.
- Open questions: objectives no theme speaks to, one-interview themes to probe or drop, contested themes,
  unreviewed themes, sources not yet coded, codes in no theme.
- After each interview: a row per interview in date order with the codes and themes it added, and "no new code in
  the last N interviews", called a sign of saturation and not proof.
- It is computed in the browser from the workspace's coding, so it changes as soon as an interview is coded. With
  "Code new sources" on, that is as each transcript arrives. The last change to the board is listed at the top.
- No model writes any of it, and the note on the board says the counts are of interviews in a purposive sample.

Code: `packages/analytics/src/qual/board.ts` (`synthesisBoard`, `boardChanges`);
`components/studio/qual/BoardTab.tsx`.

Not done:

- Objectives are matched to themes by shared words. An objective coded under different words is listed as open.
  The evidence-checked judgement from Study insights can replace this (`judged`), but the tab does not pass it yet.
- The board is not pushed to other people's screens. Each browser recomputes it when the workspace loads or
  changes there; there is no realtime channel for the qualitative workspace.
- "The last change" is kept per browser, not per project.
- The thresholds for the standings are my choices.
- Interviews are ordered by session date, then by when the transcript was added. A session with no date is
  ordered by its transcript's date.
- Not in the Word report or Intelligent Mode.

### Q9, quant to qual (0335)

From the survey's results to interviews and back. Qualitative → From the survey.

- Groups worth interviewing are found in the live completes, each with its numbers: the low scorers on a rating;
  the high scorers as the contrast; the profile group that scores lowest, only when that gap holds up in a test
  (Welch's t at 5%); and people whose two ratings pull apart. A group under 8 people is not proposed.
- Who can be invited: only people who said yes to a question asking permission to be contacted again. If the
  survey has no such question, nobody is invitable and the screen says so.
- A draft interview guide for the chosen group, from the rating and the survey's own scale questions. Fixed
  wording, no model. It is shown first; "Use this guide" puts it in the editor as an unsaved change.
- Invite hands the respondent ids of the invitable people to the existing scheduling route, which emails each a
  personal booking link. Ids only leave this route; no names or addresses.
- Back to the cases: a session participant can carry the respondent code of their survey response ("P1:
  Detractors #LIVE_42"). For linked people, each reviewed theme becomes a 0/1 column on their case
  (`QUAL_<THEME>`, plus `QUAL_INTERVIEWED`), available in tables and exports the same way coded open-ended answers
  are. People not interviewed are missing, never 0.

Code: `packages/analytics/src/qual/quantToQual.ts` (`proposeSegments`, `segmentMembers`, `draftSegmentGuide`,
`themesToCases`, `participantLinks`, `mergeCodedVariables`); `GET|POST /api/surveys/[id]/qual/quant-to-qual`;
`lib/codedAnswers.ts` (`loadInterviewThemes`, merged into the coded variables every dataset already loads);
`components/studio/qual/FromSurveyTab.tsx`.

Not done:

- It is a screen a researcher drives, not an agent that runs the four steps by itself. Nothing is chosen, saved or
  sent without a click, and it is not in Intelligent Mode or the study run (A11).
- The link from an interview back to a survey response is typed by hand (the respondent code). A person who books
  from an invitation is not linked to a session automatically.
- The guide is a template. It does not read open-ended answers or the brief.
- The route and the join were not run against a database. The join's matching of speakers to participants is
  tested; reading the sessions and responses is not.
- Interview columns are 0/1 per reviewed theme only: no codes, no counts, no quotes.
- With few interviews these columns are for reading beside the answers, not for testing. Nothing on the screen
  stops a table from running a test on them.
- Segments come from live completes only, on ratings and single-choice profile questions with at most 8 options.

### Q11, live translation (0336)

Captions for observers in their own language, and themes set beside each language.

Captions:

- An observer chooses "Captions in" and each turn of the transcript shows a translation under it. The original is
  always shown; a caption is a reading aid, and coding and quotes still use the participant's own words.
- Where: the transcript of an AI interview that observers watch live; the rolling transcript of a live moderated
  session, which Studio observers can now read as well as the moderator (a new read-only `transcript` action on
  the room route; it starts no transcription); and any stored transcript, to read it in your language.
- What is sent: only turns not yet translated, in batches of 20, with e-mails, phone numbers and the project's
  names list removed first. Captions made are kept for the page's life, so a tab switch does not translate or bill
  them twice.
- What is shown: a caption is checked before it appears. An empty one, one far longer than what was said, or one
  whose numbers differ from the original is not shown; the row says why.
- Translation is the Studio's existing route: cache first, the project's own provider, metered to the project.

Across languages:

- A transcript's language can be set ("Spoken in"); transcribed recordings already carry one.
- Themes → Across languages: each theme beside the sources in each language, shown when the coded sources are in
  two or more languages, with a note that a difference between columns can come from the people, the moderators
  or the guide's wording and not only the market.

Code: `packages/analytics/src/qual/liveTranslation.ts` (`captionQueue`, `checkCaption`, `captionLines`,
`themesByLanguage`, `glossQueue`, `glossOf`); `components/studio/qual/Captions.tsx` (`useCaptions`,
`CaptionPicker`, `CaptionUnder`).

Not done:

- Captions are text under the transcript. They are not subtitles on the video and not translated audio.
- They are as live as the transcript: an AI interview's turns arrive within seconds; a moderated session's arrive
  as the moderator's console transcribes each recorded chunk.
- Observers who join through the participant app's link have no transcript and so no captions. Only observers
  signed in to the Studio do.
- Tested with the stand-in translation provider. No real provider was called, so translation quality and speed
  are not measured.
- The two live placements were type-checked. The browser check runs the same hook and route on a stored
  transcript, because a live session here needs the Studio and the runtime running together.
- Quote glosses (`glossQueue`, `glossOf`) are built and tested but not yet shown on the Board, Themes or the report.
- Nothing aligns codes across languages: a theme spans languages because one codebook is used for all of them.
- Twenty languages in the picker.

### Q10, diaries and missions (0337)

Multi-day tasks done on a phone, from the respondent portal.

What a diary is here:

- One entry is one completion of the survey. The survey's own questions take the words, photos (upload question)
  and video; no new entries table is added. A diary adds the plan, kept in the survey's portal settings
  (`portal.diary`): the number of days (1 to 90), the time zone, the hour a diary day begins, how many hours a
  missed day can still be made up, and the tasks with the days each falls on and what each asks for.
- The diary starts for each participant with their first entry, so people invited on different dates each get
  their own day 1.
- Which day an entry counts for is decided by when it was completed, in the plan's time zone, never by the link.
  An entry takes its own day; if that day already has one it makes up the most recent earlier day still inside
  the grace period and is marked late; otherwise it is extra and counts for nothing.

For the participant (portal dashboard, sized for a phone):

- The days as a row of marks (entered, entered late, missed, open, can still be made up, to come), each also said
  in words for a screen reader; a sentence ("Day 3 of 5. Today's entry is waiting. 1 made so far, 1 missed.");
  what the next entry asks for; and a button that makes today's entry or makes up a day.
- When today's entry is made the portal offers no second one and says when the next opens. After the last day
  (and its grace period) the diary is closed.
- The start link carries `DIARY_DAY` and `DIARY_TASKS`, which the survey reads as URL embedded data to show that
  day's questions.

For the researcher (Qualitative → Diary):

- The plan editor, with a day-by-day list of what is asked.
- What would stop the diary running, named in sentences, with a button for the two common ones: the portal is
  off; the survey can be completed only once.
- Whether the survey declares `DIARY_DAY` and `DIARY_TASKS`.
- The grid: every participant by day, entries per day, who has kept up, and who has an entry waiting now.
  Participants appear as P1, P2 … with their respondent id; no name or address is sent to this screen.

Code: `packages/engine/src/diary.ts` (`diaryDay`, `diaryState`, `diaryStartParams`, `checkDiaryPlan`,
`diaryGrid`, `diaryReminders`); `packages/schema/src/portal.ts` (`PortalDiary`); the runtime's
`lib/portal/service.ts` (the diary gates `canStart`, fills the card and the start link); `app/portal/page.tsx`;
Studio `lib/qual/diaryLoad.ts`, `api/surveys/[id]/qual/diary`, `components/studio/qual/DiaryTab.tsx`.

Not done:

- No reminders are sent. `diaryReminders` works out who is due (after 18:00 in the plan's zone, once per day) and
  the Studio lists them; nothing is scheduled or emailed.
- The one-entry-a-day rule is the portal's. Someone who keeps their personal survey link can complete the survey
  again the same day outside the portal; that entry is stored as a response and counted as extra, not as a day.
- `DIARY_DAY` in the link chooses which questions are shown and can be edited by the participant. It cannot move
  an entry to another day.
- The Diary tab does not add the embedded-data element or any questions to the survey; it says what to declare.
  "Asks for a photo" on a task is a label the participant sees; the survey must contain the upload or video
  question itself, and nothing checks that an entry included one.
- No offline capture: an entry needs a connection, like any survey.
- An entry begun before midnight and finished after counts for the day it was finished.
- The grid reads the survey's current saved version, which can differ from the deployed one until it is
  published. It shows up to 2,000 participants.
- The grid route was tested against an in-memory database, not a real one. The portal was tested in a browser
  with the sandbox store.
- Time zones rely on the server's zone data. Days were tested across one clock change (New York, March 2026).
- The default grace period (12 hours) and reminder hour (18:00) are my choices.

### I7, tracker continuity (0338)

The roadmap's text for the import items was not to hand, so each is built from its name; this section says how I
read it. I7: when a tracker's questionnaire is moved here, say which trends continue against the earlier wave.

- **The earlier wave** is whatever the tracker's owner has: its data file (CSV or Excel, with a codebook sheet when
  there is one), its questionnaire in any format the importer reads, or a survey JSON from this platform.
- **The report** matches each earlier variable to this survey's (same name; same name ignoring case and
  punctuation; or an identical label when exactly one fits) and gives a verdict:
  - *continues*: nothing that changes the numbers;
  - *look at*: a reworded question or answer, an answer added or dropped, a different or reversed order, a
    different variable name;
  - *breaks*: an answer has a different code, a code means a different answer, a rating scale has a different
    number of points, a different kind of question, wording with under 60% of its words in common, a code in the
    earlier data that the question does not have, or the variable is not in the survey.
- **Fixes.** A different variable name and moved codes are mechanical. They are applied by the server through the
  engine's own rename and recode, so logic, quotas, pipes and translations follow, and they reach the editor as one
  undoable edit. The server applies only fixes its own comparison proposes. A fix the engine refuses is listed
  with the reason.
- **The crosswalk** (earlier variable and code to this survey's) downloads as a CSV for stacking waves.
- Where: Tracker tab, "Continuity with an earlier wave". Nothing is stored and no database is read.

Code: `packages/import/src/trackerContinuity.ts` (`waveBookOfDefinition`, `waveBookOfTable`, `continuityReport`,
`applyContinuityFixes`, `continuityCrosswalk`, `wordSimilarity`); Studio `lib/import/continuity.ts`,
`api/import/continuity`, `components/studio/ContinuityCheck.tsx`.

Not done:

- Only names and codes are fixed. Wording, answers added or dropped, order and scale length are reported for a
  person to decide; nothing restores the earlier wording.
- Codes in a grid's columns are reported but not recoded here (the fix covers a question's own options).
- It compares questionnaires, not routing: a filter that changes who is asked a question (its base) is not
  detected.
- The crosswalk is a file. It is not yet fed into the wave tracker's own variable mapping or into legacy data
  migration (I4), which each match variables their own way.
- "Is a rating scale" is judged from the answers (numeric codes and scale words such as agree, satisfied, likely),
  because this platform has no separate scale type. A scale with unusual labels is treated as a list.
- A data file's labels are often shortened, so wording against a data file is only ever "check", never a break.
- An SPSS .sav file's rows are not read (as for I4): export it as CSV or Excel with a codebook.
- The thresholds (60% for wording, 80% for an answer label) are my choices and are not validated against real
  trackers. All test files are synthetic.

### I8, portfolio migration (0339)

My reading: a team changing platform moves a folder of surveys, and needs to see the whole folder before importing
any of it.

- **Assess.** At `/migrate` (linked from the new-project dialog) up to 80 files are read with the importer itself,
  a few per request. For each: the platform, the questions, logic and custom logic, how the questions came across,
  and a tier: *ready* (nothing to review), *review* (imports, with items to check), *rebuild* (over a quarter of
  the questions have no equivalent, or no survey could be built), *unreadable*.
- **Plan.** The files together: exact copies set aside (same bytes); families (files sharing 60% or more of their
  question texts: versions or waves of one questionnaire); questions asked in three or more unrelated surveys; the
  hours of checking; and an order (ready, then review, then rebuild; the later members of a family after its
  first, with a pointer to tracker continuity).
- **Import.** The chosen files are imported one at a time through the ordinary import (`/api/import/analyze`, then
  `/api/surveys`), so each is charged, recorded in the import history and validated exactly as a single import
  is. An import is charged to a project, so the page asks which project to charge. Each file becomes its own
  draft project; nothing is published.
- Assessing and planning create, store and charge nothing, and read no database.

Code: `packages/import/src/portfolio.ts` (`assessFile`, `planPortfolio`, `PORTFOLIO_RATES`); Studio
`lib/import/portfolio.ts`, `api/import/portfolio`, `app/migrate/page.tsx`.

Not done:

- The hours are a planning estimate from rates I chose (0.5 min for a question that came across, 4 to review, 8
  ambiguous, 20 with no equivalent, 30 per piece of custom logic, 30 per survey). They are shown on the page as an
  estimate and are not measured against real migrations.
- Imports run one after another in the browser. Closing the page stops the rest; what was imported stays. There is
  no background job, no resume and no single report file of the whole run.
- Clarifications and review are not done in bulk: each draft is opened and reviewed in its own project as usual.
- Recurring questions are listed. Nothing merges them into a shared library.
- Families are found by identical question text after removing case and punctuation. A wave whose questions were
  reworded falls out of its family.
- Legacy data, quotas sheets and translations are not moved in bulk (I4 and I5 remain per survey).
- The browser check answers the two portfolio calls with the real `assessFile` and `planPortfolio` and stubs the
  import and create calls, because those need an account and a database. The route itself was type-checked and
  its helpers unit-tested; it was not called over HTTP.
- Found while linking the page: `/repository` (R10) has no link from the app either. It is reachable by address
  only.

### I9, script migration with tests (0340)

My reading: a migrated survey should arrive with tests, so that the equivalence the import checked on day one
keeps being checked after every edit.

- **What a test is.** The import's equivalence check already builds scenarios from the source's own logic: for
  each display rule, skip and branch, the answers that make its condition hold and the answers that do not, and
  what the source says must then happen. Each scenario that passes is replayed to the end of the interview and
  becomes a case in the project's existing test suite (Tests tab): the full set of answers, the seed, and a
  declared expectation (this question is asked, this one is not, the interview ends this way).
- **What does not become a test**, each counted in the summary: a scenario that failed (it is in the import
  report; a test that starts red teaches people to ignore red); one that could not be driven by answers; one whose
  only expectation is "does not end as X"; and one the suite's own runner does not reproduce.
- **Every test is run before it is offered**, with the suite's runner, on the survey it was generated from. No
  baseline is stored: the declared expectation is the test, so rewording a question does not turn the suite amber.
- **Storing.** `create_many` on the tests route runs each case against the project's own questionnaire first. A
  case that names a question the project does not have, that no longer passes, or whose name the suite already
  has, is not stored and is listed with the reason.
- Where: on the import card in Intelligent mode, "Generate regression tests" (for an import that creates a
  survey), then "Add N to the test suite" once the project exists.
- On the five-file QSF corpus: 31 tests from 36 equivalent scenarios (0, 4, 2, 23, 2). The 121-question file takes
  about 5 s.

Code: `packages/import/src/equivalence.ts` (`runScenarios` with `replay`); Studio `lib/import/importTests.ts`
(`importTestCases`, `readImportedCases`, `addImportedCases`), `api/import/sessions/[id]/tests`, the `create_many`
action of `api/surveys/[id]/tests`, `components/intelligent/ImportTests.tsx`.

Not done:

- Tests cover routing only: display logic, skips and branches. Nothing is generated for quotas, validation rules,
  piping, randomisation, loops, scoring or custom JavaScript.
- Imported JavaScript gets no tests. A migrated script is still analysed and switched off until reviewed (I3).
- Only imports that create a survey. For an import merged into an existing survey the route refuses, because the
  merged question ids depend on the survey it went into.
- Tests are generated from the session's stored model with the saved decisions. An import that left blocks out
  generates tests for the whole file; the ones about missing questions are then refused at storing.
- At most 80 tests per import; the rest are counted as over the limit.
- Conditions the scenario builder cannot drive (counts over grids, text matches, embedded data set by the flow)
  give no test. On the corpus that is 10 of 47 scenarios.
- Generating was run over HTTP on a sandbox session (`scripts/import-phase3-http.mjs`, added with I11). Storing
  was not: "Add to the test suite" and `create_many` need a project and a database. `addImportedCases` is
  unit-tested over an in-memory database. In this container the dev server stops when the import route is
  compiled beside the sandbox page (seen before this work touched that route), so the browser check answers the
  two calls with the same functions the routes call.
- The corpus is synthetic.

### I10, export adapters (0341)

My reading: a survey built or migrated here can be taken out again in another platform's format, with an exact
list of what did not go.

- **Formats:** a Qualtrics survey file (QSF), a Decipher survey XML, and a Triple-S definition (the interchange
  standard for the data's variables; it has no routing).
- **What is written:** single and multiple choice, drop-downs, grids of single or multiple choice, numbers and
  text with their common checks, text shown to the respondent, required answers, shuffled answers, exclusive and
  "other, specify" answers, pages and blocks, embedded data (QSF), pipes of a question's answer, and logic that is
  a comparison of answers joined by AND or OR: display logic, screen-out branches, simple skips. Decipher also
  takes nested conditions and number comparisons. Answer codes are kept (QSF recode values, Decipher row values,
  Triple-S codes).
- **The loss list.** Everything else is named with where it is: a question type with no counterpart becomes a text
  placeholder that says so; quotas, scripts, calculations, translations, other loops and randomizers are listed.
- **Nothing is approximated.** A condition that cannot be written exactly is left off and reported as lost. A
  screen-out branch whose condition cannot be written is left out whole, and the report says nobody is screened
  out by it in the file.
- **Read back.** Each file is read with this platform's own importer and compared with the survey: questions
  found, and how many are identical in type, answers, codes and required setting. A loss already named is not
  reported twice.
- Where: Export → "For another platform". The loss list and the read-back are shown before the download. The
  export is recorded in the audit log.

Code: `packages/import/src/exportAdapters.ts` (`exportSurvey`, `exportQsf`, `exportDecipher`, `exportTripleS`,
`verifyExport`, `EXPORT_FORMATS`); Studio `api/surveys/[id]/export/platform`, `components/studio/ExportDialog.tsx`.

Not done:

- **No file has been loaded into Qualtrics or Decipher.** The files follow the structure this platform's importer
  reads from those platforms' exports, and the read-back proves only that round trip. A real import there may
  reject or reinterpret something. This is the main gap.
- QSF logic is one level only (all-AND or all-OR of answers and embedded fields). Nested conditions, number
  comparisons and "answered" tests are left off in QSF and reported.
- Not written in any format: quotas, custom scripts, calculations, translations, timers, validation beyond
  min/max, whole number, email and minimum selections, media, list fills, carry-forward and masking.
- Grids keep their scale codes but not their row codes. Loops are written only as "over the chosen answers of one
  question" (QSF); other loops and all Decipher loops are written once, without the loop.
- A branch's "otherwise" part is written unconditionally.
- Forsta, SurveyMonkey and Alchemer, which the importer reads, have no export adapter.
- The route was not called over HTTP against a database (it needs a project, as the Word export does). The
  browser check answers it with the functions it calls.

### I11, learning from corrections (0342, migration 0122)

My reading: what a workspace decides and corrects on its imports should make its next import need less of both.

- **What is learned, and when.**
  - *When an import is applied:* each open question the person answered with a general choice (how to shuffle,
    where a field's value comes from, "leave it as it is", repeat or carry forward) is tallied by the kind of
    question and the source platform. Both ways of answering count: the classic review's decisions and the guided
    import's answers. An answer that only means something in its own survey (this question is shown when that one
    is Yes) is not kept. An import can be applied once, so it is counted once.
  - *Later, from the project:* "Learn from my corrections" on the import's row in Recent imports compares the
    project's first version (the survey exactly as the import made it) with the survey now. Each question whose
    type was changed is tallied by platform, the source's own question type and the type it was imported as; the
    questions left alone are tallied beside them, so one correction does not become a rule. Once per import.
- **How it is used on the next import.** A choice counts as usual after at least 2 observations with at least
  three quarters of them the same.
  - The guided import marks the usual answer on the question ("your usual answer, 2 of 2 earlier imports"). It
    stays where it was and is not pre-selected, and the importer's own suggestion stays the suggestion.
  - The classic review puts the usual answer first, with the importer's own recommendation kept as the first
    alternative.
  - The import card lists the questions of a kind the workspace has usually re-typed, by code.
- **Nothing is decided or changed for the person.**
- **What is kept:** a key (kind of question, platform, source type) and counts of choices, per workspace
  (`import_lessons`, migration 0122). No question text, no answers, no file name. A workspace reads and writes
  only its own rows. Without the migration nothing is learned or offered, the import goes on, and the answer says
  why.

Code: `packages/import/src/learning.ts` (`lessonsFromDecisions`, `decisionsFromAnswers`, `lessonsFromEdits`,
`mergeLessons`, `settled`, `applyLessons`, `usualFor`, `typeHints`); `intelligence/pipeline.ts` (`lessons` on the
session state); Studio `lib/import/lessons.ts`, `lessonsServer.ts`, `api/import/sessions/[id]/learn`, and changes
to `api/import/analyze`, `api/import/sessions/[id]` and `.../intelligent`.

Not done:

- Type corrections are pointed out, not applied: there is no "change these five to numeric" button.
- Only a question's type is learned from edits. Rewording, option changes, logic fixes and required settings made
  after an import teach nothing.
- Learning from edits is a button a person presses, in the project, once. It is not picked up automatically when
  the survey is saved or published.
- Corrections to an import merged into an existing survey are not learned (there is no "first version" to compare
  with). Its answered questions are.
- The tallies cannot be seen, edited or reset from the app. Resetting is a database delete.
- A rolled-back import's choices stay in the tallies.
- Tallies are per workspace and per platform. Nothing is shared between workspaces, and a habit on Qualtrics files
  is not applied to Decipher files.
- The thresholds (2 observations, three quarters) are my choices.
- Migration 0122 was run on a scratch PostgreSQL 16 here (applied twice; the function adds tallies per workspace):
  `scripts/import-lessons-sql-test.sql`. It has not been applied to your database, and the database path of the
  store was exercised only through an in-memory stand-in. The learn route (it needs a project) was not called
  over HTTP.

### P8, semantic diff and merge (0343)

As for the import items, the roadmap's own text for the programming items was not to hand; each is built from its
name and this section says how I read it. P8 comes first because P6 and P7 build on it.

- **Diff.** The engine already compared two questionnaires in a programmer's terms (`diffSurveys`, used to review
  an AI proposal). The Versions tab did not use it: it compared the two definitions as lines of JSON. It now shows
  the difference as lines by question: added, removed, moved, and each changed field with before and after.
  Either side can be the draft in the editor.
- **Merge.** "Bring changes into the draft" takes what changed between two versions and merges it into the
  editor's survey. It is a three-way merge at the level a person edits at:
  - a question field by field (wording, type, logic, validation …);
  - its answers and rows one by one, by code, with the order merged as a list;
  - the flow node by node, by id; each list of children and each page's questions merged as a list, so an
    insertion keeps its neighbour and a move is followed;
  - quotas, calculations, scripts, named expressions and embedded fields by id or name; other settings whole.
- **Conflicts** (the same thing changed two ways, or changed by one side and removed by the other) are never
  settled silently. Each is listed with both values; the draft's is kept unless the other side is chosen.
- **The result is checked** before it is offered: it must parse as a survey, every question on a page must exist,
  and no question may be on two pages. A merge that fails is refused with the reason.
- Nothing reaches the draft until Apply, and Apply is one undoable edit.

Code: `packages/engine/src/surveyMerge.ts` (`mergeSurveys`, `merge3List`, `diffLines`);
`apps/studio/components/studio/VersionCompare.tsx`.

Not done:

- Conflicts are settled for the whole merge (keep the draft's, or keep the other's). There is no choice per
  conflict.
- A value is merged whole below the levels listed: a display condition, a skip rule or a validation rule changed
  by both sides is one conflict, not a merge inside the rule.
- Translations are merged as one setting, not string by string.
- The check is structural. The merged survey is not run through the logic lint or the test suite before it is
  offered; run them after applying.
- Flow elements without ids are taken whole from one side (the merge says so). The importer and the editor give
  every element an id, so this is rare.
- Merging between two different projects (a clone back into its original) has no screen: the engine takes any
  three definitions, the Versions tab only this project's versions.
- The browser check answers the two version calls with fixed definitions, because the sandbox stores no versions.
  The merge runs in the browser with the engine, so no new route is involved.

### P6, wave manager (0344)

My reading: a tracker is one questionnaire fielded again and again, and the questionnaire should itself know its
waves, which questions are tracked across them, and whether they are still asked the same way.

- **Waves.** "Start tracking waves" makes the first wave; "Start the next wave" makes each later one. A wave has
  an id, a label, a period, when it started and the survey version it started from. The id is also the value of
  an embedded field, `WAVE`, set at the start of the flow, so every response says which wave it belongs to.
- **Tracked questions** are the ones whose trend matters. When the next wave is started, how each tracked question
  is asked at that moment (variable names, wording, answers and codes) is recorded in the survey as the baseline
  for the wave that is ending.
- **The check.** In every later wave the tracked questions are compared with that baseline by the same continuity
  check an imported tracker gets (I7): continues, look at, or breaks, with the reason. There is one set of rules
  for "this breaks a trend", not two. Changed names and codes can be put back in one edit.
- **Asked only in some waves.** A question (an ad hoc module, a seasonal block) can be limited to named waves. It
  is written as ordinary display logic on `WAVE` beside the question's own logic, so the runtime needed no new
  rule and an export shows why it was or was not asked. Starting the next wave stops asking it with nothing
  edited. A tracked question cannot be limited.
- Where: Tracker tab, "Waves of this questionnaire". Every action is an ordinary, undoable edit to the survey;
  the plan (`def.waves`) is saved, versioned and published with it. No migration.

Code: `packages/schema/src/waves.ts` (`WavePlan`); `packages/engine/src/waves.ts` (`startTracking`, `startWave`,
`setTracked`, `setWaveOnly`, `waveOnlyOf`, `waveOverview`, `waveVariablesOf`); the import package's continuity
check now reads a questionnaire through `waveVariablesOf` and is exported at `@rescript/import/continuity`;
`apps/studio/components/studio/WaveManager.tsx`.

Not done:

- A tracked question is checked, not locked: it can still be edited, and the check then says what that does to
  the trend. Nothing stops a break from being saved or published.
- Starting a wave changes the survey in the editor. It takes effect in the field when the survey is saved and
  published, like any edit; the screen says so. Nothing closes the earlier wave's fieldwork or opens the new one.
- It is one project across waves. A tracker run as a new project per wave is not joined by this (tracker
  continuity, I7, compares such projects by file).
- The baseline is the wave before the current one. Comparing with an earlier wave than that needs its version
  (Versions → Compare).
- Quotas, sample and fieldwork dates are not managed per wave.
- The wave tracker's analysis (the uploaded waves and KPIs lower on the same tab) does not yet read `WAVE` to
  split this survey's own responses into waves.
- `WAVE` is set by a fixed embedded field, so a response is marked with the wave published when it was started.

### P7, live co-editing (0345)

My reading: two people can change one questionnaire at the same time without one overwriting the other.

What was there: one editor at a time. The edit lock belongs to one session, everyone else is read-only, and a save
names the revision it was made on; the database refuses a stale save, and the editor then stopped with "this
survey changed elsewhere".

What is added:

- **A stale save is reconciled, not refused for good.** The editor keeps the survey as it last had it in step
  with the server. When a save is refused as stale, that copy, the editor's survey and the server's are merged
  three ways (P8): the other person's changes come into the editor, this editor's stay, and the merged survey is
  saved on the server's revision. A clash keeps this editor's value and is shown with both values. If the merge
  would not give a survey that runs, the old refusal stands.
- **Undo stays personal.** The undo history is carried across the merge, so Undo takes back this editor's own
  edits and never the other person's.
- **A second editor.** The project's owner can switch on "Co-editing" (Project → collaboration rules). Then a
  second person whose membership allows editing is no longer read-only while somebody holds the lock: they save
  the draft beside the holder. With nobody holding the lock they take it in the ordinary way.
- **Following.** In a co-edited project the collaboration poll carries the draft's revision. An editor that is
  behind fetches the draft and reconciles straight away; one with nothing of its own pending simply shows the
  newer survey and stays clean.
- **The lock still means something.** Only the draft save is opened to a co-editor
  (`requireDraftRight`). Publishing, cutting a version, discarding the draft and every other write still need the
  lock itself. The auth audit now fails any other route that uses the co-editor guard.

Code: `packages/engine/src/coedit.ts` (`reconcileStale`, `draftWriteVerdict`); Studio `lib/guard.ts`
(`requireDraftRight`, `coeditEnabled`), `api/surveys/[id]/draft` (PUT), `api/surveys/[id]/collab`,
`api/surveys/[id]/config`, `components/studio/store.tsx` (`syncFromServer`, the reconcile on a stale save),
`Studio.tsx`, `ProjectPanel.tsx`.

Not done:

- **It was not run with two real sessions against a database.** The engine logic is unit-tested, including a
  chain of saves by two editors that converges. The editor's reconcile, the notice and Undo were run in a browser
  with the sandbox's save seam playing the server. The guard, the collab changes and the poll-and-follow path were
  type-checked only. Try it with two accounts on a test project before relying on it.
- It is as live as saving: changes travel when a save lands (autosave, under a second after typing stops) and when
  the poll notices a newer draft (every few seconds). There are no cursors, no character-by-character typing, and
  no marker on the question the other person is in.
- Two people typing in the same field at once is a clash: each keeps their own and is shown the other's. Nothing
  merges inside a piece of text.
- A co-editor's presence still shows as viewing: "editing" in the presence list is derived from the lock.
- A co-editor's saves are not marked as such in the audit log (they are ordinary draft saves by that user).
- The notice keeps the last reconcile only, and clashes are not kept anywhere after it is closed.
- The undo history carried across a merge is the last 30 steps.
- Co-editing is off unless the owner switches it on, per project.

### P10 — The debugger (3 December)

The roadmap text for P10 is not in the repository, so this is my reading of "debugger": one respondent walked through the draft by the real engine, a page at a time, with the reason for everything.

What exists now:

- `packages/templates/src/debugRun.ts`: `debugRun(def, input)` walks one respondent with `simulateRespondent` (the same walk the test suite and the production-like test use; it gained an `observe` hook, nothing else changed) and records for every page: each question on it, shown or not, what decided that, the question's condition in words and its trace with the value at every step, the answer and where it came from (given, filled in by the tool, or already set); every variable, calculation and embedded field that changed since the page before; where the respondent went next and why (the skip rule that fired, a full quota, the end); and the pages passed over on the way with the reason for each (the block or branch condition that kept it out, with its trace; the earlier branch arm that was taken instead; a skip jump; the end).
- Stops: on a question being shown, on a page, on a variable changing or reaching a value. Watches: named variables carried on every step.
- `whyNotShown(def, run, questionId)`: the first thing that kept a question from being asked on this walk, in a sentence, with the step to look at.
- `compareRuns(before, after)`: the walk is seeded, so the same answers give the same steps; after an edit, this names the step where the path changed.
- Studio: Tests → Debugger (`DebuggerPanel.tsx`). Answers typed as `Q1=34, Q2=Yes`, or started from a saved test case; seed, embedded data, watches, stops; Run, Run to the end, Step back, Step forward, a chip per step, "Why was this question not asked?" with "Go to that step", and the comparison with the run before. It runs in the browser against the draft on screen. Nothing is saved and no response is created.

Not done:

- It is a recorded walk that is stepped through, not a paused engine: the answers are given before the run, and an answer cannot be changed halfway and the walk continued from that page. Changing an answer means running again (the comparison then shows what moved).
- It does not replay a real stored response. A collected respondent's answers have to be typed in or saved as a test case first.
- Custom scripts are run and their errors listed, but there is no stepping inside a script and no script-level stop.
- Quota counts and list-fill counts are taken as empty; there is no field in the panel to set them, so "quota full" paths cannot be reproduced from the panel (`debugRun` accepts the counts; the panel does not pass them).
- Inside a loop, the step shows the loop pass and the answers for it, but stops and "why not asked" work per question, not per pass.
- Option-level reasons (why one answer option was hidden) are not in the step view; the existing page inspector still holds those.
- "Passed over" lists at most 60 pages per step, and on a page whose questions were all hidden by their own conditions it says so without listing each question's condition.
- Tested in the browser on a three-page seeded survey only; not tried on a large production questionnaire.

### P9 — The custom question kit (3 December)

The roadmap text for P9 is not in the repository, so this is my reading of "custom question kit". Before this, a Custom Component was markup, a script and an answer that could be anything: the data file got one text column of whatever the script stored, the component could not be configured without editing its code, and using it twice meant pasting it twice. (Reusing a whole question across surveys already exists through libraries, P5.)

What exists now:

- A kit file format (`packages/schema/src/componentKit.ts`, `"format": "rescript.component-kit"`): the component's markup, script and style; **properties** a programmer sets per question without touching the code (text, number, yes/no, choice; defaults, ranges); a **declared answer** (a number in a range, text, one code, several codes, or a record of named fields); and sample answers.
- `packages/engine/src/componentKit.ts`:
  - `parseKit`, `checkKit`: the same code check a Custom Component's script passes before it runs; properties the script reads against the ones declared (and the other way round); the answer declaration; every sample against it; a `<script>` tag or inline handler in the markup.
  - `installKit`: puts the kit in a Custom Component question with the property values; a limit bound to a property (`"max": "prop:count"`) becomes a number. The script is the kit's, unchanged; it reads its properties as `api.props`.
  - The engine's write channel refuses a stored value that does not fit the declaration (`scriptValueFor`), so a kit question holds only what it declared.
  - Data: the variable dictionary declares, and the flattened response fills, real columns: a numeric column, a coded column with value labels, one 0/1 column per code, one column per record field. In analysis these have ordinary roles (numeric, categorical) instead of "complex". A component with no kit is unchanged: one text column.
  - `kitInstallState`: whether the code was edited after the kit was put in. `kitFromQuestion`: any Custom Component as a kit file.
- Four starter kits that work as they are (`componentKitStarters.ts`): star rating, stepper, thumbs up or down, before and after. Each passes its own check with nothing to report.
- Studio: a "Custom question kit" card at the top of a Custom Component's "Component code" section: choose a starter or load a kit file, see the check's findings, fill in the properties, see what it will store, put it in; the question then shows the kit, its version, whether the code was edited since, what it stores and its data columns; "Detach from the kit"; "Save as a kit file".

Not done:

- There is no kit library in the workspace. A kit travels as a file (or inside a library survey through P5); nothing lists "the kits our organisation has", nothing notifies a survey that a newer version of a kit exists, and updating means loading the newer file into each question.
- Properties can be changed only while the kit is at hand (a starter, or its file loaded in this session). A question whose kit file is not loaded shows the kit and what it stores, and its properties cannot be edited until the file is loaded again.
- "Save as a kit file" for a hand-written component offers only text or a number as the declared answer, and declares no properties. Codes, record fields and properties have to be written into the file by hand. There is no kit editor.
- A kit cannot use the question's own answer options, rows or piped text: its properties are fixed values, not survey content, and they are not translated. A kit with labels shows the same labels in every language.
- The declared answer is enforced when the component writes it. Required/validation rules specific to a kit (for example "both fields of the record must be filled") are not there: "required" treats any stored value as answered, so a record with one field filled passes.
- Three places still leave every Custom Component out, kit or not: the analysis plan's automatic roles (`planBridge.ts`), questions asked of the data in words (`dataQuestion.ts`), and the analysis framework's "asked" list. A kit question's columns are in the data file and can be tabulated by hand; they are not suggested automatically.
- Intelligent mode has no action for kits; it can still write component code as before.
- The quality check does not flag a kit question whose code was edited; only the properties panel shows it.
- The edited-after-install notice and "Detach" were tested in unit tests and by hand-reading, not in the browser check. The browser checks cover: putting in, a refused property, replacing, saving and reloading a file, refused files (Studio); and all four starters plus a refused out-of-range write on a respondent's preview page (runtime). The saved-response row for a kit question on a launched test link was not checked end to end.
- Answers collected before a kit's declared answer changed are not converted.

### M6 — The analysis agent (3 December)

The roadmap text for M6 is not in the repository, so this is my reading of "analysis agent". What existed: the planner turns one sentence into one analysis; the plan run computes what the plan lists; the synthesis screens every outcome against every demographic. None of them follows a result. The agent takes one question and follows it, each step chosen from what the step before found, and keeps the trail.

What exists now:

- `packages/analytics/src/analysisAgent.ts`, `investigate(dataset, { question | outcome }, options)`:
  - **understand**: which variable the question is about (a variable name or question code in the sentence, else the labels sharing most words). When it is none or several, it asks back with candidates and does nothing else.
  - **describe**: base, mean, spread, shape. Under 30 answers, or an outcome that does not vary, stops the investigation. An outcome bunched at the top of its scale or strongly skewed switches the later comparisons to rank tests, and the step says so.
  - **screen**: the outcome across every single-choice cut with 2 to 12 groups, corrected together as one family (Holm by default). It reports what holds and what looked different alone and did not survive.
  - **pairwise**: for each of the three strongest cuts with more than two groups, which pairs differ (corrected within the pairs).
  - **adjust**: the strongest cuts two at a time: does each difference remain with the other held constant, and does the gap depend on the other (interaction).
  - **drivers**: relative importance (Shapley shares of R²) and a linear model on up to 12 measured variables. A near-copy of the outcome (|r| ≥ .90) is set aside. Ranking and allocation columns and system columns are not candidates. Strong overlap and thin data per driver are cautions on the step.
  - **account**: for the largest group gap, how much remains once the leading drivers are held constant, on the same respondents.
  - Every step names the step that led to it, and carries an ordinary analysis definition. It stops when nothing leads further or at the step budget (12), and says which. `investigationText` gives the trail as text.
  - Every number comes from this package's statistics on the dataset given. No model writes a number or a sentence. It says association, never cause, and flags that a model cannot tell a driver from a consequence (a recommendation score among the drivers is named).
- `POST /api/surveys/<id>/analytics/investigate` (`analytics.read`): builds the dataset the way an analysis run does and returns the investigation. It writes nothing.
- Studio: Ask → "Investigate this question". The answer first, each point linked to its steps; every step with why, what was done, the numbers, the conclusion; cautions; what was not examined; why it stopped. "Save the analyses behind this" saves them through the ordinary analyses route, marked as coming from the investigation.

Not done:

- It is rule-driven. There is no language model in it: it cannot take a free-form instruction ("ignore the under-25s", "use the March wave only"), cannot be redirected halfway, and the sentences are assembled from fixed wording. A model that proposes the next step, with the engine still computing every number, is not built.
- One outcome per investigation, and a rating or a number is followed fully. A single-choice outcome gets the description and the screen (chi-square) and stops; a multiple-choice, open-text, ranking or task question is refused.
- The tests are unweighted. On a weighted dataset the agent says so; its numbers can differ slightly from a weighted table of the same cut.
- Filters and segments from the question are not read. The dataset choice (live, test, clean) is the only scoping.
- Cuts are single-choice variables only. Multiple-choice answers, numeric bands (age groups) and plan segments that are not already variables are not used as cuts.
- The adjust step compares means (two-way analysis of variance) even when the earlier steps used rank tests; the step says its p-values are approximate then. It takes cuts two at a time, never three together.
- The driver step is a linear model. It does not test non-linear or threshold effects, does not use the survey's own analysis plan or hypotheses, and its "accounts for the gap" step is a regression adjustment, not a mediation test with a confidence interval for the indirect part.
- No memory between investigations, and an investigation is not saved: the trail lives on the screen (it can be copied as text). Only the analyses are saved.
- The route was type-checked and passes the auth audit. It was not called over HTTP against a database: the browser check answers the call with the same engine function over the fixture rows.
- Not tried on a large dataset; the pairwise step on many groups and Shapley on 12 drivers are the slow parts and were not measured.

### M7 — More models (3 December)

The roadmap text for M7 is not in the repository. Already there: linear, logistic and multinomial regression, mediation, clustering, factor analysis, reliability, hierarchical Bayes, latent class (and latent-class choice, 0305), SEM. Three models a survey analyst reaches for and could not run here were added. Each was checked against something independent of this code.

What exists now:

- **Ordinal logistic regression** (proportional odds), `stats/ordinal.ts`, run as a regression with the model "Ordinal logistic (rating scale)". For a rating outcome: odds ratios of a higher answer, the cut points between the levels, model fit, and a per-cut check of the proportional-odds assumption (a separate binary model at each cut; a predictor whose estimate at a cut is more than two standard errors from the pooled one is flagged, with a warning to read the per-cut estimates or use a multinomial model). A level nobody chose is left out and said.
  - Checked against statsmodels 0.15 `OrderedModel` on a fixed 300-row dataset (`stats/ordinalFixture.ts`): coefficients to 2e-4, standard errors to 1e-3, cut points to 3e-4, log-likelihood to 1e-4.
- **Correspondence analysis**, `stats/correspondence.ts`, a new analysis "Correspondence map": the rows and columns of a table as points (brands × attributes, segments × reasons), with each dimension's share of the association, how well the map places each point, and what shapes each dimension. Takes two single-choice variables, or a multiple-choice one (each option chosen counted once, said, and then no independence test is given). The chart is drawn on equal axes through the origin.
  - Checked against Greenacre's smoking data with an SVD in numpy: total inertia 0.08519, 87.76% and 11.76% on the first two dimensions, every coordinate to 1e-5; and the identities (inertia = χ²/n, contributions and cos² sum to 1, weighted mean at the origin).
- **Segmentation tree**, CHAID-style, `stats/tree.ts`, a new analysis "Segmentation tree": the rules that best separate an outcome (a single choice by chi-square, a rating or number by F). Categories are merged where they do not differ (neighbours only for ordered predictors; "no answer" may join any group), small groups are merged, and each split's p is multiplied by the number of ways its categories could have been merged (Kass's multiplier). Output: the segments ordered by the outcome with an index, the splits in order, and why each segment was not split further.
  - Checked by planting a structure and recovering it (membership first, then age among members with five bands merged into the two that differ, nothing on region or noise), by an unrelated outcome growing no tree, by the multipliers against their known values (Stirling numbers, binomials), and by each split's statistic equalling the chi-square of its own merged table.
- Studio: the two new analyses are in the builder's list with their options; "Ordinal logistic" is in the regression model list in the builder and in Architect.

Not done:

- **No mixed (multilevel) model**: looped ratings (each respondent rating several brands) are still analysed as if independent. No Poisson or negative-binomial regression for counts, no discriminant analysis, no survival model, no multidimensional scaling, no random-forest importance.
- All three are **unweighted** and say so on a weighted dataset.
- Ordinal model: the proportional-odds check is a per-cut comparison, not the Brant test, and gives no single p-value. No interaction terms were tested with it. It is not connected to the analysis plan's methods or to the analysis agent (the agent's driver step is still linear).
- Correspondence analysis is simple CA of one two-way table. No multiple correspondence analysis, no supplementary points, no confidence regions. The exported chart (PowerPoint, PDF) uses the ordinary scatter drawing and is not forced to equal axes; only the on-screen chart is. That one unit is the same length on both axes on screen follows from the drawing code and was not measured in the browser check (the check confirms the origin is centred and the points are labelled).
- Tree: Kass's algorithm without the re-split step; numeric predictors are cut into five fixed bands of about equal size before merging, not searched for the best cut; no pruning, no hold-out or cross-validation (the result says the fit to new respondents is not measured); the tree's rules cannot yet be saved as a segment variable or applied to new responses; drawn as a treemap, not as a node-and-branch diagram.
- The tree had no external software to compare against here (no CHAID implementation was available), so its check is recovery of planted structure and internal identities, not a published reference.
- None of the three produces findings for the overview or hypothesis verdicts, and the data-advice chart rules do not know them beyond the charts they recommend.

### M8 — The reproducible export (3 December)

The roadmap text for M8 is not in the repository. Before this, a number could be traced inside the tool (provenance, lineage, "why this number") but not checked outside it. This exports one analysis as a folder a statistician can run without the tool.

What exists now:

- `packages/analytics/src/export/reproducible.ts`, `buildReproducible(definition, dataset, result)` and `zipReproducible`:
  - `data.csv`: the cases the analysis was computed on (its filter applied), one column per variable it used, as codes and numbers. No respondent ids, only a row number. A weight column on a weighted dataset.
  - `codebook.json`, `analysis.json` (the analysis as run, with its hashes, data and survey version, engine version), `expected.json` (the numbers the tool showed, each with its tolerance, and the result's tables), `spec.json`, `README.md`.
  - `reproduce.py`: one fixed Python script, the same in every export (no code is generated per analysis). It recomputes each number from `data.csv` with scipy and statsmodels, compares with what the tool showed, prints PASS or FAIL per number, and exits 1 on any failure.
  - Recomputed: descriptives (n, mean, standard deviation, counts); Welch and equal-variance t, one-way ANOVA, Kruskal–Wallis, Mann–Whitney, chi-square; a crosstab of one row by one column variable (every cell count and the chi-square); Pearson and Spearman correlations; linear, logistic and ordinal regression (every coefficient and standard error, and the model test).
  - An analysis the script does not cover still exports its data, codebook and numbers; the script then says nothing was recomputed and exits 2. It never prints a pass for something it did not compute.
- `POST /api/surveys/<id>/analytics/reproduce`: needs the right to export reports **and** the right to export responses (the file holds respondent-level answers), respects read-only, computes the result on the same dataset it writes out (saved filters resolved as in an ordinary run), and is recorded in the audit log as a response export.
- Studio: Analysis → Export → "Reproducible folder".

The tests run the script: 14 analyses on the fixture are exported, written to a folder and run with python3; every number is reproduced. A changed expected value and a changed answer in the data each make the script fail.

Not done:

- **Python only.** No R script and no SPSS syntax. R was not available here to run one, and an unrun script would not be a reproducible export.
- **One analysis at a time.** A report or a whole analysis plan cannot be exported as one reproducible package.
- **Weighted analyses are not recomputed** (the data carries the weight; the script does not use it). Nor are: analyses with derived variables (the file holds them as the tool computed them), regressions with interaction terms, mediation and multinomial models, paired and one-sample tests, Fisher's exact test, a crosstab with a banner, a layer or a multiple-choice variable, and every other kind (NPS, top box, clustering, factor, conjoint, MaxDiff, the correspondence map, the tree, and so on).
- Within what is recomputed: confidence intervals, effect sizes, post-hoc pairs, R² and the chart values are exported but not compared.
- Displayed values are compared at their displayed precision (a coefficient to three decimals), so a difference below that is not detected.
- The Python libraries are not pinned. It was run here with scipy 1.18 and statsmodels 0.15; the README names the libraries, not versions.
- The export contains answers of individual respondents for the variables used. It has no ids, but open-ended or rare combinations can still identify a person; there is no disclosure check on it beyond the permission and the audit record.
- The route was type-checked and passes the auth audit; it was not called over HTTP against a database, so the permission refusal, the read-only block and the audit record were not exercised. The browser check answers the call with the same two engine functions.

### M9 — Open text to numbers (3 December)

The roadmap text for M9 is not in the repository. What existed: an open-ended answer became a variable only by going through the qualitative workspace (added as a source, coded by a person or a model, then exposed as columns, 0300), or as a keyword count inside one Text analysis that no table could use. For the everyday cases that is a long road, and every new response had to walk it again.

What exists now:

- A **text frame**: a rule on the analysis plan (`AnalysisPlan.textFrames`, schema `TextFrame`) that turns one open-ended question into variables. Four kinds:
  - **Code frame**: words and phrases per code, optional nets. Gives `<NAME>_<CODE>` (1/0), `<NAME>_NET_<NET>`, `<NAME>_UNCODED`, and `<NAME>_CODES` as one multiple-choice variable.
  - **List of names** (unaided awareness): names with their spellings. Gives a 1/0 per item, `<NAME>_FIRST` (named first), `<NAME>_N` (how many), `<NAME>_UNCODED`.
  - **A number** typed as text: `<NAME>_NUM`.
  - **Sentiment**: `<NAME>_SENT` (−1, 0, 1), by the engine's existing word lists.
- `packages/analytics/src/textToNumbers.ts`:
  - The variables are computed whenever a dataset is built (`withTextVariables`, called where every analysis builds its dataset). Nothing is stored, so a new response is coded the moment it is in the data and nothing can go stale. No text is missing, never 0.
  - Matching: a word matches a whole word ("art" is not in "smart"); `cost*` matches by prefix; a phrase matches its words in order; a code can be withheld when negated ("not good quality") and blocked by other words. A list also takes a name written as one word and, unless turned off, a near-miss spelling (one edit for a name of 5 to 8 letters, two for longer, never for shorter).
  - Numbers: digits with separators ("1,200", "£5.50", "5k"), number words ("a hundred and twenty"), "twice", "a couple", "half a dozen", "none" as 0; a range ("2-3", "between 10 and 20", "3 or 4") as its midpoint, low or high end; a lowest and highest accepted value. Vague amounts ("a few", "lots") are not numbers.
  - **A report per frame**: how many wrote something, how many were coded, the uncoded answers to read (most common first), the words most common in them, near-miss spellings accepted, ranges, answers outside the accepted range.
  - `checkFrame`: a code frame scored against answers a person coded: precision and recall per code, with the answers it got wrong.
- Engine actions `set_text_frame` and `remove_text_frame`, so a frame is saved through the plan's own path (validation, revision guard) and is available to Intelligent mode.
- Studio: Analytics → Explore → **Open text**. Write a frame as lines (`CODE | Label | words | NET`), preview it on the data before saving, save it to the plan, edit, remove. The frame's variables appear in the variable list and work in any analysis.

Not done:

- **These are rules, not understanding.** A code frame finds the words it was given. It does not read sarcasm, a misspelt keyword (only a list tolerates misspelling), or an idea put in other words. There is no model in this path: no suggested code frame from the answers, no model-coded answers (the qualitative workspace still does that, separately). The uncoded list and its common words are the only help in building a frame.
- English only in practice: the negation words, number words and sentiment lists are English. Accents are folded, so other Latin-script languages match on keywords, but number words and negation do not work there, and scripts without spaces between words are not handled.
- Numbers: no decimal comma ("5,5"), no negative numbers, no fractions ("one and a half"), no units or conversion (it takes "3" from "3 km" and from "3 miles" alike), no dates or times. "one" is read as 1 even where it is a pronoun. With several unrelated numbers the first is taken and counted in the report.
- Sentiment is the existing word-list scorer, three classes, with no measure of how often it is right.
- `checkFrame` has no screen: scoring a frame against a person's coding (for example the qualitative workspace's reviewed codes) has to be done in code. There is no link between a text frame's codes and the qualitative codebook.
- The frame's variables are **not in the response data exports** (CSV, SPSS, Excel) and not in the reproducible export's script; they exist in analysis datasets only. They are also not offered to the analysis agent as cuts beyond being ordinary single-choice variables.
- A frame reads one open-ended question. "Other, please specify" boxes and the text fields of a grid are not offered as sources.
- Removing or renaming a frame leaves analyses that used its variables pointing at names that no longer exist; they say so when run, and nothing warns at the moment of removal beyond the confirmation.
- Computed on every dataset build with no cache of its own: not measured on a large study (a 120-code frame over tens of thousands of answers).
- The two routes were type-checked and pass the auth audit; they and the save through `PUT plan` were not called over HTTP against a database. The browser check answers them with the same engine functions and the engine's own actions.

### Staging: the HTTP suite (2026-12-03)

`scripts/staging-http.mjs` and `docs/STAGING-HTTP-SUITE.md`. A suite that seeds six accounts, two
surveys and 60 TEST responses through the product's own routes on the staging database, then checks
sessions, tenant isolation, the role table, escalation, revision conflicts, the Phase 3 data routes,
batch idempotence and the audit trail over HTTP.

Not done:
- It has not been run. No Studio has been pointed at staging yet, so no check has passed or failed.
- Responses are migrated in, not answered through the runtime: admission, quotas, quality and the
  Trust ID resolver are not exercised.
- P7 co-editing, portal, report collaboration, P5, custom and expiring roles, locked projects,
  throttling: not in the suite.

### Staging: the HTTP suite, first run (2026-12-03)

Run against staging by the user: 88 of 98 checks passed. Passed: no session (4), tenant isolation
by an ordinary account (15 of 16), the role table (53), no escalation (3 of 4). The ten failures
were the suite's, from three facts it had not allowed for: the first account on a database is a
platform administrator; an empty wallet refuses even a free TEST migration; a session without a
heartbeat goes stale. The suite now has a separate admin, credits the survey through the admin
route, and heartbeats.

Not done:
- The changed suite has not been run. Revision conflicts, the data routes, batch idempotence and
  the audit trail have therefore still not been exercised against a real database.
- Staging holds 0 responses.

### QSF import against 134 real exports (2026-12-08)

`docs/QSF-CORPUS-2026-12-08.md`, `scripts/qsf-corpus.mjs`, `packages/import/src/adapters/qsf.ts`.
A census of 134 Qualtrics exports (14,741 questions) and the import measured on all of them. Four
locator forms were read wrongly or not at all and are fixed: a grid cell (row, answer), the recode
of a row's answer, a count of rows with one answer for any number, and "this is loop iteration K".
A grid whose scale points are carried from another question is now reported. High findings
6,122 → 2,644; publish-check errors 1,066 → 130; files passing the publish check 87 → 95.

Not done:
- No side-by-side run against Qualtrics. The automatic engine walks reach 5,068 of 10,605 placed
  questions; the other half has not been exercised.
- 1,075 question scripts are still kept switched off. Survey options (860), assets to re-host
  (262), piping (226), validation (154), carried scale points (510 conditions) are measured and
  unchanged.
- 39 of the 134 files still fail the publish check.
- The 10 Word questionnaires in the archives were not read.
- The repository's own QSF corpus has drifted from expected.json (predates this change); not fixed.

### Qualtrics question JavaScript that runs (2026-12-08)

`packages/import/src/qualtricsRuntime.ts`, `map.ts`, `docs/QSF-CORPUS-2026-12-08.md` §6. A
Qualtrics script that uses only the engine hooks, embedded data and the Next button is wrapped in
a small Qualtrics object written on the `rs` api and attached to its question as a UX behaviour,
switched on. On the 134 real exports: 417 of 1,057 live question scripts now run (41 → 455
reproduced, counting native conversions); high findings 2,644 → 2,227.

Not done:
- 579 scripts still switched off: they use the question's container, jQuery, the document, the
  choices api, a video element, or `clickNextButton`. Each says which.
- None of the 417 real scripts was run in a browser; the browser test uses a file written for it.
- Header scripts and custom CSS untouched. 23 wrapped scripts are refused by the script check.

### Qualtrics scripts: the page, jQuery, video holds and answers (8 December, patch 0358)

Detail and numbers: `docs/QSF-CORPUS-2026-12-08.md` section 7.

- The Qualtrics layer is engine source (`qualtricsCompat.ts`); a behaviour carries `compat` and its script is
  the author's code alone.
- Scripts get the question's container, translated Qualtrics selectors and a jQuery subset over the sandbox's
  copy of the page.
- "Hold Next until the video ends" scripts become `requireComplete` on the question; the renderer now holds
  Next for clips inside question text. Question text is memoised, which stops a playing clip being rebuilt.
- Answer calls (`getSelectedChoices`, `setChoiceValue` and the rest) and `clickNextButton`, through a new
  script call `next` that presses the survey's real Next.
- On the 134 files: 705 of 1,057 scripts reproduced (577 running, 90 video settings, 38 native), from 455;
  high findings 2,227 to 1,912.

Not done:

- No script from a real export was run in a browser; behaviour is shown only on files written for the tests.
- 322 scripts stay off and 30 are refused by the script check; reasons and counts are in the report.
- Untranslated Qualtrics selectors find nothing, silently.
- A clip restarted on pause is imported as a plain hold.
- Whether the Studio's behaviour editor keeps `compat` on save was not checked.
- Header scripts and custom CSS untouched.

### Qualtrics import: settings, pipes, math, validation, logic, quota cells (9 December, patch 0359)

Detail and numbers: `docs/QSF-CORPUS-2026-12-08.md` section 8.

- Qualtrics math (`$e{…}`) is read: a counter counts, text with pipes is filled in where the flow sets the field.
- Pipes for a choice's typed text, a form field, a grid row's recode, a quota's count, a random number, a score.
- A comparison against a piped value is resolved when the condition is read.
- Custom validation is a condition rule; `MinChar` and `TotalChar` are length rules.
- A quota that became a cell of a group is read as that cell, in a condition and in a pipe (engine).
- "Was displayed" uses the survey's own operator; conditions on a rank, an allocation, a form field, a typed number.
- Choices carried from a grid by scale point; a grid's scale carried from another question.
- Survey options are carried, recognised as defaults, or reported with what they did; custom CSS is translated.
- Engine faults fixed: a condition rule on a grid judged once per row; a system value inside an inline expression;
  the publish check judging a piped fixed value against its type.
- On the 134 files: high findings 1,912 to 1,380; files passing the publish check 95 to 105.

Not done:

- Question JavaScript (316 off), header scripts, web service elements, advanced question types and the
  script-built conjoint were not touched in this pass.
- Auto-advance is not carried: nothing in the runtime reads that setting.
- "Was displayed" does not know whether the flow reached the question's page.
- A grid carrying both rows and scale; conditions on timing questions and side-by-side columns; question order
  inside a page.
- A custom rule's message is not in the file; a general one is shown.
- No real export was run in a browser; the engine-level walk was not run again.
- The Studio's visual rule builder was not checked for a quota cell.

### Qualtrics scripts on Qualtrics' own names, "was displayed", auto-advance, grid columns (9 December, patch 0360)

Detail and numbers: `docs/QSF-CORPUS-2026-12-08.md` section 9.

- The page a kept Qualtrics script sees carries Qualtrics' names (`#QR~QID1~2`, `.QuestionText`, `input:checked`
  with the choice id as value); what the script does to a field becomes the answer request the survey checks.
- Paste and the like can be stopped; typing limits, computed styles and small svg drawings reach the page;
  `window`, `location`, `sessionStorage` are the layer's stand-ins.
- 891 of 1,057 scripts run as written (577 before); none is refused by the script check; 38 stay off.
- "Was displayed" reads a record of the questions the flow walk actually showed.
- Auto-advance is carried (it was wrongly reported as not existing here).
- Multi-column text and constant-sum matrices keep their columns; side-by-side columns in conditions; a captcha
  is the link's bot challenge.
- High findings on the 134 files: 1,380 to 1,029.

Not done:

- No script from a real export was run in a browser.
- Drill down, hot spot, heat map, highlight and the order inside a pick-group-rank group.
- Conditions on timing questions; loop-and-merge pipes inside script code.
- The bot challenge needs the runtime's challenge keys and is not reCAPTCHA.
- No browser check of auto-advance or "was displayed" in this pass.

### Respondent verification: fraud fields, a verification question, AI text analysis, attention checks (10 December, patch 0361)

Detail and numbers: `docs/QSF-CORPUS-2026-12-08.md` section 10.

- Conditions on Qualtrics' own respondent fields (`Q_RecaptchaScore`, `Q_RelevantIDFraudScore`,
  `Q_RelevantIDDuplicate`, `Q_RelevantIDDuplicateScore`, `Q_BallotBoxStuffing`, `Q_TotalDuration`, `Q_CHL`,
  `Q_Language`) read new behaviour values the Runner fills during the interview: `human_score`, `fraud_score`,
  `duplicate`, `duplicate_score`, `elapsed`, `channel`, `language`. 372 conditions in 72 of the 134 files; before,
  every one compared an empty field and never acted.
- A verification question: an open-text question that shows a word (or shapes) as a picture and, when set to,
  holds the page until the answer is right. Checked on the page and on the server. A switch in Studio. A Qualtrics
  captcha question imports as one, in place.
- "AI text analysis" on a text answer switches on the survey's open-end quality rules (27 questions, 9 files).
- An instructed-response question is marked as an attention check on import (4 questions, 3 files).
- Intelligent Mode: `set_verification`, `set_attention_check`, `botChallenge` on `set_deployment`, and a guide.
- The scenario walker can hold a measured value for a walk and answers a verification question as a person would.

Not done:

- None of the values is the Qualtrics number, and none was compared with it on real respondents.
- `human_score` has little evidence on the first pages, where most reCAPTCHA branches sit: nearly everyone passes.
- `duplicate` recognises one browser only; storage cleared, a private window or another device is not seen.
- The duplicate marker was not exercised in a browser (it is live-only); it is covered in the engine test.
- The verification question does not stop a person or an AI agent in a real browser. In "hold the page" mode
  only the passing answer is recorded with the challenges; wrong attempts before it are not counted.
- The open-end checks flag after the interview; they do not ask the respondent to rewrite an answer on the page.
- Attention-check rows inside a grid are not recognised.
- `Q_TotalDuration` piped into text (103 uses, 3 files) and `Q_CHL` values other than preview are still empty.
- No recorded run of a real bot against any of this.

### Qualtrics import: "Or If", counts on carried grids, parked blocks (10 December, patch 0362)

Detail and numbers: `docs/QSF-CORPUS-2026-12-08.md` section 11.

- Condition sets joined by "Or If" were read as AND (652 sets in 48 of the 134 files). Fixed.
- "N or more rows answered A" on a grid whose rows are carried converts; every carry-forward locator is read;
  "unselected choices for answer" is a new carry-forward setting (`notColumns`).
- Engine: a grid with carried rows is a grid of rows to the question that carries on from it.
- Questions in a block that is not in the source's flow are reported once, on the block, not once each as high.
- High findings on the 134 files: 1,029 to 431 (492 of the difference was the duplicate report).

Not done:

- No comparison with Qualtrics on real respondents.
- A grid carrying both rows and scale; loop-iteration conditions on a block that does not loop; conditions on
  questions missing from the file; zero-limit quota cells; the Web Service step.
- Mixed "And If" / "Or If" order was not checked against Qualtrics.

### Voice input everywhere, the live session's stage, the transcript while live (10 December, patch 0363)

Audit, storage map and detail: `docs/VOICE-LIVE-QUAL-2026-12-10.md`.

- One shared microphone (`VoiceDock`) on whichever text field has the focus, in the Studio and on the participant
  pages: the group session's answer box, booking forms, the observer's chat, AI generators, every describe box.
  Typing is unchanged; screens with their own microphone keep it; a survey question keeps its own dictation.
- The live session's video stage is one component for participants, observers and the moderator: large tiles,
  gallery or speaker view, pin, minimise, hide own picture, follow the speaker, full screen; a muted mark, a
  camera-off card and a speaking ring on every tile; icon controls for microphone and camera.
- A transcript panel for everyone in the room: each person's browser captions their own speech and the room stores
  each phrase at once (migration 0124); the recording's transcription replaces it as each chunk is transcribed.
- Finalize: captions fill what the recording could not give; a session with no speech-to-text still gets a
  transcript; two Finalize requests at once cannot write two transcripts.

Not done:

- The automatic analysis after a session (participant-wise analysis, themes, summary, findings, quotes,
  recommendations) — part 6 of the brief — is not built.
- Migration 0124 is not applied anywhere: the staging apply waited for an approval that did not come. Without it
  no captions are kept and the transcript comes from the recordings, as before.
- The four-browser live session test (`scripts/live-session-test.mjs`) could not run here: the Studio's dev server
  is killed for memory when it runs beside the runtime and four browsers. Other people's video tiles, the
  moderator's console with the new stage, and captions through the real database are therefore unverified in a
  browser. The participant's page was checked with the room's API answered by the test.
- Live captions need Chrome, Edge or Safari; Firefox users are transcribed from the recording, later.
- The session's consent text does not yet say that the browser's speech service hears the microphone.
- No caption-language setting for participants; the moderator cannot hide the transcript from participants.
- No server speech-to-text fallback for the microphone on participant pages; no microphone on rich-text editors.
- Sessions are still finalized by hand.

### Session analysis: participant by participant, themes, summary, findings, quotes, recommendations (10 December, patch 0364)

Detail: `docs/VOICE-LIVE-QUAL-2026-12-10.md` section 5.

- Qualitative → Session analysis. Written by AI from one session's transcript and checked against it in code: a
  statement with no participant turn behind it, a quote whose words are not in the turn, one person's opinion
  resting on another's turn, a head-count the evidence does not bear out — each is held back and listed with the
  reason. Every kept statement shows the turns it rests on; pressing one shows the words.
- Written automatically when a live session is finalized; on request for any other transcript. Kept with the
  transcript (no migration). Redacted before it is sent; metered; a long session is read in parts.
- Phone numbers such as "07700 900123" were not redacted anywhere; fixed in both redaction rules.
- Migration 0124 now records itself and its table is classified for tenancy (the audit caught both).

Not done:

- Not run with a real AI model (none is configured here): the quality of a real analysis is unseen.
- The saved-project path (stored in the transcript's row) was not run against a database; the sandbox path was.
- Automatic only on Finalize with the panel open; not for closed text groups or unattended transcripts.
- The analysis cannot be edited on the page, and is not in the report builder.

### Session analysis: automatic for every transcript, editable, in reports (10 December, patch 0365)

Detail: `docs/VOICE-LIVE-QUAL-2026-12-10.md` section 6.

- Every new transcript is marked as wanting an analysis; the page writes it when someone opens the tab, and the
  qualitative scheduler writes it when nobody does (and marks transcripts that arrived with nobody there). Three
  attempts at most are ever paid for. A setting turns it off.
- Edit on the page: reword (evidence kept, marked), remove (a recommendation resting only on a removed finding
  goes with it), add the researcher's own (marked). A quote can be removed, not changed. Versioned.
- In reports: the report builder lists analysed sessions and adds each as a section of text blocks; an existing
  report can add one; the qualitative Word report has a "Session analyses" section.

Not done:

- AI-moderated interviews are not analysed automatically (hundreds per study, a metered call each); on request only.
- The scheduler's marking and writing were not run (no database or AI key here); the mark's rules are unit-tested.
- The report builder's session list and "Add a qualitative session" were not opened in a browser (no saved project).
- Blocks in a report are a copy: later edits to the analysis do not reach a report that already has them.
- A long session may not finish inside one scheduler run. Not in the PowerPoint deck or the highlight reel.
- Evidence for an added statement cannot be picked on the page.

## Quota-cell condition in the survey source text (10 December, 0366)

Found by the platform audit of 10 December (benchmark `source_round_trip`, 100% to 89.7%). A branch on one cell of
a quota (`quota.<quota>.<cell> >= n`, added in 0359) was written to the survey source text correctly and read back
as a quota whose id contains a dot. The engine finds no such quota, so the branch never fired after a survey had
passed through source text. The reader parsed conditions against a draft with no quotas, so it could not see that
the cell exists. It now gets the quota and cell ids read from the same text.

Not done:

- Surveys already saved after passing through source text are not repaired. A condition whose quota reference
  holds a dot and names no quota has to be re-entered, or the survey re-imported. No stored survey was inspected.
- The benchmark is still the only check that runs the imported corpus through the round trip; the unit test added
  here covers the cell form on a hand-written survey.
- Not opened in a browser (the Studio's code view was not driven).


## Audit phase 0: the multi-select base, one password minimum, a search path (11 December, 0367)

The remaining immediate items of the platform audit of 10 December.

- **Multi-select base (STAT-1).** A multi-select the respondent was shown and left empty left no trace in the
  answers, so tables based it on the people who ticked something (75.5% where 61.0% of those asked had chosen the
  answer, on the audit's data). The interview now records an empty list for it when the page is left
  (`recordEmptySelections`: multi-select, multi-select dropdown, image select with more than one answer). An empty
  list is still no answer to the logic. Crosstabs, frequencies, the base captions and the data questions count an
  empty list in the base; a respondent who was never asked stays out. A crosstab says so in its note, with the
  count, and `multiBase: "answered"` gives the earlier base. The 0/1 variable of each option and the exports
  already worked this way (0 for shown and not ticked, blank for never asked).
- **One password minimum (SEC-5).** Sign-up and the profile page asked for 10 characters and the reset link
  accepted 8. All four places read `lib/passwordRule.ts` (10).
- **Search path (SEC-6).** Migration 0125 gives `rescript_import_lesson_add` a fixed search path.

Not done:

- Responses collected before this change have no record of "shown, nothing ticked" (unless the respondent ticked
  and unticked). For them the base is, as before, those who ticked something; a study fielded across the change
  mixes the two. Nothing is back-filled.
- A multi-select grid (`matrix_multi`) is not recorded this way; its rows are as before.
- Top-box, item tables, the analysis layer's derived variables and nested banners still read an empty list as no
  answer. Only the crosstab row variable, frequencies, base captions and data questions changed.
- There is no control in the Studio for `multiBase`; it is an option of the analysis definition.
- Not run in a browser: the interview writing the empty list in the respondent app (the engine step is unit-tested
  and the app calls the engine's `advance`), and the reset page with the new minimum.
- An account whose password is 8 or 9 characters keeps it until it is next changed.
- The audit's advice to revoke EXECUTE on six security-definer functions was wrong and is not done: about 250
  row-level-security policies of the signed-in role call them, so that role must be able to execute them. Four of
  them take an id and so let a signed-in database role ask about an id that is not its own; that is still open
  (the migration file says how it could be closed).
- Leaked-password protection is a setting in the Supabase dashboard, not code. Migrations 0124 and 0125 are not
  applied on any database.


## Egress: the draft a test session runs is read once per change (11 December, 0368)

Production went over the hosting plan's egress allowance (6.9 of 5 GB). Its query statistics (31 August to 11
December) show one read behind it: every save, list-fill, balance and assessment call of a TEST session fetched the
survey's whole draft definition (`select draft_definition, revision`), 249,412 times at 107 KB on average — about
27 GB, roughly 8 GB a month. `loadDraftDefinition` (quality `server.ts`) now keeps the parsed draft per survey and
asks only for `revision` and `draft_updated_at`; the draft is downloaded again when either has moved. A row with
no `draft_updated_at`, a cleared draft and a draft that does not parse are read in full every time.

Not done:

- The memory is per server process. On serverless hosting a new instance downloads the draft once; a test session
  that is spread over many cold instances saves less. The saving was not measured on a deployment.
- The 8 GB a month is an estimate: the average draft size is over all 75 surveys, not weighted by which were tested.
- Each call still makes one small request for the two values.
- The editor's background polling (presence, locks, comments: about 117,000 rounds since August) is unchanged.
- Usage already counted in the current billing cycle stays until the cycle resets.
- Not run against a database or in a browser.


## Security plan P0, part 1: dependencies and repository hygiene (12 December, 0369)

The security assessment of 12 December found 43 known advisories in production dependencies (`pnpm audit --prod`:
3 critical, 20 high, 18 moderate, 2 low) and no dependency scanning, update configuration, code owners or
disclosure policy.

- Patched by version overrides (root `package.json`, `pnpm.overrides`): brace-expansion 1.1.22 / 2.1.8, postcss
  8.5.35, source-map-js 1.3.0, uuid 11.1.1. 43 advisories become 31.
- `scripts/dependency-audit.mjs` (`pnpm audit:deps`, a step of `verify.yml`): a high or critical advisory fails the
  build unless `security/accepted-advisories.json` accepts its package with a reason and a date that has not passed.
- `.github/dependabot.yml` (weekly, grouped minor and patch; GitHub Actions too), `.github/CODEOWNERS`,
  `SECURITY.md` (how to report, the fix deadlines by severity, what guards the code, what is not in place).

Not done:

- Next.js is still 14.2.35: 26 advisories, 3 critical. Accepted until 31 January 2027; the upgrade to the patched
  15.5 line is the next patch. Whether the critical ones can be reached on the current hosting was not verified.
- zod stays on 3.x (one high advisory, fixed only in 4.6.6): a migration of the schema package, accepted until 31
  March 2027. Nothing in the code caps a request body.
- unzipper (one high, a zip-slip in its Extract) stays at 0.10.14 under exceljs. Forcing the patched 0.12.5 was
  tried and taken back: it requires `@aws-sdk/client-s3` for an S3 helper, and the Studio's bundler then failed
  every route that imports the spreadsheet library (500). The unit suites did not show this; starting the Studio
  did. exceljs reads workbooks with unzipper's Parse stream only, so the advisory is not reached. Accepted until
  30 June 2027.
- image-size (two high) stays: pptxgenjs pins 1.x. The slide exports pass data: URIs with sizes, and pptxgenjs
  measures only file paths, so the parsers are not reached. glob (one moderate, under archiver) stays.
- Branch protection, required review, secret scanning and private vulnerability reporting are GitHub settings; none
  was switched on or checked from here. CODEOWNERS does nothing until review from code owners is required.
- There is no security contact address and no `/.well-known/security.txt`.
- The CI workflow was not run on GitHub; the gate was run locally. A production build of the apps was not made:
  the respondent app was started in development mode and served a page and its stylesheet with the new postcss.


## Security plan P0, part 2: the Studio's security headers and origin check (12 December, 0370)

The Studio sent no browser security header, and its API took a state-changing request from any origin that could
make a browser send the session cookie. `apps/studio/lib/securityHeaders.ts`, applied in the middleware to pages,
redirects and API answers:

- Headers: `X-Content-Type-Options`, `Referrer-Policy`, `Strict-Transport-Security` (https only),
  `Permissions-Policy` (camera, microphone, location and screen capture for the Studio and the apps it frames),
  `X-Frame-Options` and `frame-ancestors 'self'` everywhere except `/share` and `/book`.
- Content-Security-Policy in two parts: `object-src`, `base-uri`, `form-action` and `frame-ancestors` enforced now;
  the full policy sent as Report-Only, with violations logged as `[rescript:csp]` by `/api/csp-report`.
  `STUDIO_CSP=enforce` enforces all of it.
- Origin check: POST, PUT, PATCH and DELETE to `/api` from a page of another site are answered 403
  (`cross_origin`) before any handler. No Origin header (a server, a script, the public API) passes.
  `STUDIO_ORIGIN_CHECK=report|off` relaxes it.

Also in this patch, found while making `pnpm audit:code` pass from end to end (it did not, so the `verify` workflow
could not have been green):

- `surveys/[id]/design-reviews` read `?id=`, which on Vercel is replaced by the path's survey id; it reads
  `?review=` now. No client used it yet.
- Two exports nothing used (`deliveryLanguages`, `wavePlanOf`) are removed.

Not done:

- The full policy is NOT enforced. `script-src` keeps `'unsafe-inline'` and `'unsafe-eval'` (Next.js 14 writes
  inline scripts without a nonce), so the policy does not stop an injected inline script.
- The editor, analytics and admin pages were not opened under the policy: the Studio sandbox could not be driven
  in a browser here (the dev server is killed for memory once a browser runs beside it; `session-analysis-browser-
  test.mjs` did not complete). What the report-only policy would block on those pages is unknown until it runs on
  staging or production for a week.
- The check trusts the Host the request names. Behind a proxy that rewrites Host, set `STUDIO_PUBLIC_URL`.
- A sign-in or other request with no Origin header is not checked; a cross-site GET is not checked.
- The respondent and interviews apps are unchanged (the respondent app already has its own policy).
- `/api/csp-report` logs to the server log only; nothing collects or summarises the lines.
- Sign-in was not completed in the browser test: there is no database here, so the handler answered 500 after the
  check let the request through.


## Security plan P0, part 3: Next.js 15.5 and React 19 (13 December, 0371)

The three apps move from Next.js 14.2.35 to 15.5.29 and from React 18.3 to 19.3. `pnpm audit --prod` goes from 31
advisories (3 critical, 13 high) to 5 (0 critical, 4 high); the four high are the accepted `image-size`, `unzipper`
and `zod` entries, and `next` is no longer in `security/accepted-advisories.json`.

What changed in the code:

- Next.js 15 hands a route and a page their path and search parameters as a Promise. 279 route handlers in 173
  files now begin `const params = await paramsPromise;` — their bodies are untouched. 20 pages were converted: server
  pages await `params`, `searchParams`, `cookies()` and `headers()`; the four client pages (`/g`, `/portal/
  assessments`, `/book`, `/share`) read `params` with `React.use`.
- Studio `next.config.mjs`: `serverComponentsExternalPackages` and `outputFileTracingIncludes` left `experimental`
  (the old names are ignored, which would have bundled the native modules and dropped the report fonts and the
  docs from the deployment); `optimizeFonts` no longer exists.
- React 19 types: a ref made with `useRef(null)` is `RefObject<T | null>` (four prop types in the renderer), and
  the global `JSX` namespace is `React.JSX` (three places).
- The authorization audit and one Studio test read "the guard is the first statement"; both now pass over the one
  line that awaits the parameters, and nothing else.
- `apps/interviews/tsconfig.json` gains `allowImportingTsExtensions` — its type check was failing before this
  patch (five errors in `test/lib.test.ts`), so `pnpm -r typecheck` could not have been green either.

Not done:

- Nothing was deployed. The apps were built for production here (`next build`): the respondent and interviews
  apps whole; the Studio's bundle, page data and static pages built, with its type step run separately (`tsc` with
  the 302 route type files the build generates: 0 errors) because the build's own type step is killed for memory
  in this container. A Vercel build was not run.
- No database here: sign-in, and every page and route that needs data, answered "not configured". The Studio was
  exercised through its sandbox.
- Of about 290 browser scripts, 13 were run on the production servers (below). The rest were not.
- `copilot-test.mjs` and `analytics-test.mjs` fail on a list of menu entries / tabs that later features lengthened
  ("People list" is one). They were not run on Next.js 14 for comparison and were not corrected.
- `live-session-test.mjs` (four browsers) did not complete: the browser closed during its first step.
- React 19 behaviour changes that types do not show (effects timing in strict mode, error boundaries' reporting)
  were not reviewed beyond what the suites exercise.
- `zod`, `image-size` and `unzipper` advisories remain, accepted with dates.


## Security plan P1: the audit log as a workspace security log (13 December, 0372)

The audit trail already existed (143 events, 149 call sites, a project Activity tab). It could not answer a
customer's security review. This patch makes it a record of one workspace that its own administrator can read,
export and check.

What was wrong, and what changed:

- **Most rows named no workspace.** Migration 0126 gives every new row its workspace in the database (the
  project's, else the actor's), and does the same for the rows already there.
- **Deleting a project deleted its history.** `audit_logs.survey_id` was `on delete cascade`. The foreign keys to
  `surveys` and `customers` are dropped; the ids stay as facts about the past. The log shows "(deleted project)".
- **A row could be changed or removed.** `audit_logs` is append-only: UPDATE, DELETE and TRUNCATE are refused by
  triggers. The one way round is a setting the migration's backfill, `rescript_audit_purge` and the test scripts
  set; it cannot be set through the REST API.
- **A change would not have shown.** Each row carries its position in its workspace's chain, the hash of the row
  before it and a SHA-256 of its own fields. `rescript_audit_verify` recomputes them and names the first row that
  does not add up.
- **Nobody at the customer could be allowed to read it.** `profiles.workspace_admin` (a flag, not a sixth role):
  a platform administrator grants it on the Administration page. It lets a person read their own workspace's
  security log and nothing else.
- **Any member could read their workspace's rows through the database API.** The policy `audit_read` from 0001
  allowed it and nothing had removed it. It mattered little while few rows named a workspace; with every row
  naming one it would have exposed the whole log to every member. 0126 drops it. Found by the new SQL test.
- **A password reset left nothing in the log.** Two new events: a reset link sent, a reset link used.
- **Thirteen events had no sentence** (eleven billing events, two support events) and read as
  "<name> — billing.rate_changed". They have one now.

What exists now:

- `GET /api/security/audit`: one page of the caller's workspace, newest first. Filters: security events only
  (default) or everything, kind, event, actor, project, dates. `?format=csv` downloads up to 10,000 rows and writes
  `audit.exported` to the log. `?verify=1` checks the chain. A platform administrator may name another workspace,
  or `none` for rows that belong to no workspace.
- `/security/audit`: the page. Linked from Security for anyone the server will show it to.
- `rescript_audit_purge(workspace, before, actor)`: retention. Refuses any date inside the last 365 days and
  writes `audit.purged` to the same log.
- `scripts/audit-log-sql-test.sql`: 29 assertions against a real Postgres; now a step of the `migrations` job.

Not done:

- **Migration 0126 is not applied anywhere but the local test database.** Until it is, the route answers 503
  "needs migration 0126" and the page says so. Nothing else changes behaviour before then.
- **The route was not run against a database.** This workspace has Postgres but no PostgREST, which is how the
  Studio talks to it. The SQL was tested in Postgres, the rules in unit tests, and the page in a browser with the
  API answers written by the test. The route's own queries (filters, paging, the export loop) are covered by none
  of the three.
- **Tamper-evident, not tamper-proof.** The database owner can drop a trigger. A changed row and a row removed
  from the middle are found; rows removed from the end of a chain are not, because the newest hash is not kept
  anywhere outside the database.
- **Rows that existed before 0126 are sealed by 0126.** Their hashes say nothing about what happened to them
  earlier. Rows of projects already deleted are already gone.
- **The log has no source address a person can read.** `ip_hash` is stored on sign-in and reset events only, as
  a hash; no country, no device, no user agent. Most of the 149 call sites pass no address at all.
- **Ten events of the vocabulary are never written** (`session.started`, `session.expired`, `project.opened`,
  `lock.expired`, `script.removed`, `script.enabled`, `responses.modified`, `analytics.share_accessed`,
  `study_run.autonomy`, `study_run.approve`). Not changed. `session.expired` and `analytics.share_accessed` are the
  two a security reviewer would miss.
- **A failed audit write is still only logged to the console.** The action it describes goes ahead.
- **No retention schedule and no screen for it.** `rescript_audit_purge` is called by nothing.
- **No streaming to a customer's SIEM**, no webhook on "attention" events, no e-mail alert.
- **A workspace administrator can do nothing but read this log.** Managing members, sessions or the access
  policy of a workspace is still platform-administrator only.
- **A transaction at REPEATABLE READ or SERIALIZABLE** that inserts while another insert for the same workspace
  commits fails on the unique index (and the event is lost, as any failed audit write is). The application writes
  at READ COMMITTED.
- `scripts/lock-concurrency-test.mjs` and `scripts/auth-collaboration-test.mjs` were edited to set the maintenance
  switch before they reset their tables and were not run: they import `pg` from a path this workspace lacks. The
  statement they run was run by hand in psql.
- The database linter will list one more security-definer function executable by a signed-in role
  (`rescript_is_workspace_admin()`, no argument, answers only about the caller): the policy needs it.


## Security log: three sentences corrected after the first export from production (13 December, 0373)

Patch 0372 was merged and deployed, migration 0126 applied on staging and production, and the security log was
opened and exported on production: the first run of the route against a real database. The file had 426 rows,
well-formed, newest first, every row sealed and named. Three things in it were wrong:

- 111 rows read "exported response data as JSON ([object Object])". The Studio stores the dataset as an object;
  the sentence now says "all responses", "the clean dataset" or "all but N quality classes".
- 96 of those 111 were not files taken by a person: opening the Data tab loads the dataset as JSON and was
  recorded as an export. The Data tab now says so (`via=tab`), the row is still written, and it reads "opened
  the response data in the Data tab".
- 20 rows read "deleted this project" with no project named. The sentence now names the project from the row's
  own detail: "deleted the project “…” (code)".

Not done:

- The 96 rows already written keep reading as JSON exports: rows cannot be changed, and nothing in them says
  which screen asked.
- `via=tab` is the browser's word. A script that sends it is still recorded as having read the data, under the
  Data tab's sentence.
- "Check the log" was not confirmed on production by a person; the same function was called read-only on
  production and reported 3,185 rows in 11 chains with nothing broken.
- "as API" is how a read through the public API is worded ("exported response data as API"); not changed.
- Not run in a browser.


## Security log, second part: where a request came from, two events never written, failed writes (13 December, 0374)

Three gaps a customer's reviewer would meet first. No migration.

- **A failed audit write was silent.** `audit()` awaited the insert and never read its answer; the database
  client returns `{ error }` and does not throw, so a refused row was lost without a line anywhere. The answer is
  read now, the insert is tried once more after 150 ms, and a row that still could not be written is reported on
  the server as `[rescript:audit] NOT RECORDED` with the event, the actor and the database's words.
- **No row said where the request came from.** 144 audit calls in 86 route files now pass the request, so their
  rows carry the browser and system ("Chrome on macOS"), the country the hosting platform reports, and the salted
  hash of the address. The address itself is still never stored. The log page has a "From" column and the export
  two more columns (`device`, `reported_country`).
- **A session that ran out was never recorded.** `session.expired` is written once, the first time the expired
  session is presented again.
- **A shared report being opened was never recorded.** `analytics.share_accessed` is written for the first view
  from a viewer in 24 hours, and for a refusal (a wrong password, an account the report is not shared with).

Not done:

- **A row that could not be written is still lost.** It is reported on the server's output and nowhere a
  customer can see; there is no second store, no counter on a screen and no alert. Someone has to set a log
  alert on the tag in the hosting platform.
- **The country is the hosting platform's guess** from the address (`x-vercel-ip-country`): right to the country,
  wrong behind a VPN, and absent on any host that does not set that header. No city, no network name.
- **Rows written before this patch have no source**, except sign-ins, which already stored the device.
- **A session whose browser never comes back is never recorded as expired**: nothing marks the moment a session
  runs out, only the next request that carries it. Two requests arriving together can write the row twice.
- **Audit calls outside route files do not pass the request** (about a dozen, in `lib/`), and three calls inside
  helper functions of route files do not either. Their rows have no source.
- **Share views**: a visitor with no account and no address is recorded on every view. Downloads were already
  audited and are unchanged.
- Device, country and address hash are personal data about staff and about visitors to shared reports. Nothing
  yet states this in a privacy notice or sets how long it is kept (the log is kept at least 365 days).
- Not run against a database: this workspace still cannot connect the Studio to one. The page was run in a
  browser with the API answers written by the test.
- The other eight events of the vocabulary that nothing writes are unchanged.


## An e-mail when an audit row is lost; the quality sweep stops re-reading rows it will not assess (13 December, 0375)

Two things from the production server's own output.

- **A lost audit row now reaches a person.** 0374 made the failure visible in the server's output, which the
  hosting platform keeps for about a day and tells nobody about. If `OPS_ALERT_EMAIL` is set, the app mails that
  address: the event, the account and project ids, the database's words, and where to look. One message an hour.
- **The quality sweep read the same 99 full responses every five minutes** and assessed none: they belong to
  surveys whose quality checks are off. Each run took 4 to 6 seconds, and 100 such rows would have filled the
  sweep's window and kept every other row from being reached. The sweep now reads a light head of up to 1,000
  waiting rows (no answers), reads in full only the rows it will assess, and remembers for an hour that a
  deployed version has checks off, so that version's definition is not downloaded again each run.

Not done:

- **`OPS_ALERT_EMAIL` has to be set** in the hosting platform's environment, and mail has to be configured.
  Unset, nothing is mailed.
- **The alert was not sent for real.** The limit, the address check and the message are unit-tested; the path
  through the mail provider was not run.
- **One an hour is per running instance.** Several instances can each send one in the same hour: the limit is
  kept in memory, because a limit kept in the database would fail together with the database.
- **If mail is what is broken, there is no alert.**
- **The sweep was not run against a database.** The choice of rows is unit-tested; the two queries were not.
- **The sweep still looks at the switched-off rows' heads on every run** (ids only). They are not marked as
  looked at: `quality` stays null, so they are assessed if the survey is redeployed with checks on.
- **Beyond 1,000 waiting switched-off rows** the window fills again and rows behind them are not reached.
- The memory of switched-off versions is per instance; a cold start reads those definitions once more.


## The browser matrix never ran on Firefox or WebKit (14 December, 0376)

The `browser matrix` workflow walks one respondent interview on Chromium, Firefox and WebKit. The Firefox and
WebKit jobs have been red on every pull request. The log of one says "Playwright is not installed": the suites'
loader (`scripts/lib/playwright.mjs`) accepted the Playwright package only if **Chromium** was installed, and each
job installs only its own browser. So the walk has only ever run on Chromium; the two red jobs failed before
opening a page.

The loader now accepts the package when any of the three browsers is installed.

Not done:

- **Not run on Firefox or WebKit.** This workspace has Chromium only. The loader was checked with a browsers
  folder holding only a WebKit build (accepted) and an empty one (refused, naming what it looked for). Whether the
  interview itself passes on those two engines is unknown until the workflow runs; it has never been observed.
- If the walk then fails on either engine, that is a first real finding about respondents on Safari or Firefox,
  or a fault in the test, and is not fixed here.
- The workflow is not a required check.


## A failed two-step sign-in says who, why and from where (14 December, 0377)

Patches 0374 and 0375 are deployed. On production a sign-in now shows "Chrome on macOS" and "IN" in the security
log's From column: the first sight of the request source on a real database. The row before it was wrong in
three ways. It read "A failed sign-in attempt for an account", marked for review, with nothing under From. It was
a wrong two-step code typed after a correct password.

- The two-step step writes its rows from a library, not from the route, so it did not carry the request. It does
  now, and its rows have a source.
- The row names the account (its e-mail address, as a wrong-password row names what was typed).
- The sentence says why: no such account, wrong password, right password and wrong two-step code, wrong recovery
  code, or a two-step code already used. A reviewer can tell a mistyped code from a guessed password.

Not done:

- The row already on production keeps no account and no source; it now reads "... for an account (right
  password, wrong two-step code)".
- Not run against a database or in a browser; the sentences are unit-tested.
- The other audit calls made from libraries (about a dozen) still carry no source.


## Single sign-on, patch 1 of 6: domains, tables, nothing visible (14 December, 0378)

The design is in `docs/SSO-DESIGN-2026-12-14.md`, approved on 14 December. This patch is its foundation. Nobody
can sign in through a provider yet.

- **Migration 0127**: `sso_domains` (which workspace has proved which e-mail domain), `sso_connections` (a
  workspace's provider and whether SSO is off, allowed or required) and `sso_identities` (which provider user is
  which account). The database itself refuses: a domain verified for two workspaces, two providers for one
  workspace, a connection switched on half-configured, and "required" before a test sign-in has passed. The API
  roles can read none of it.
- **Claiming a domain**: `GET / POST / DELETE /api/security/sso/domains`, for a workspace administrator (their
  own workspace) or a platform administrator. A claim answers with the TXT record to publish at
  `_reslens-verify.<domain>`; "check" reads DNS and verifies it.
- **A daily job** (`/api/cron/sso-domains`, 04:23 UTC) looks every pending and verified claim up again. A verified
  domain whose record is gone has seven days, then lapses. A lookup that does not answer changes nothing.
- **Four security log events**: domain claimed, verified, lost, removed.

Not done:

- **Migration 0127 is not applied to staging or production.** Until it is, the routes answer 503 "needs
  migration 0127" and the daily job reports that it skipped.
- **No screen.** The setup page comes with patch 2; today the routes can only be called directly.
- **Not run against real DNS.** The lookup is tested with a resolver written by the test (found, absent, wrong
  value, failing). No real TXT record was read.
- **Not run against a database through the application**: the tables and their rules are tested in Postgres
  (21 assertions), the routes' own queries are not.
- **Nobody is told when a domain lapses**, beyond the security log row. The e-mail to the workspace's
  administrators is not built.
- **A lapsed claim is not rechecked by the daily job**; its administrator has to press check.
- **A pending claim is never cleaned up**, however old.
- Whether a host other than Vercel lets the app make DNS lookups was not checked.


## Single sign-on, patch 2 of 6: OpenID Connect sign-in, the test button and the setup page (14 December, 0379)

A workspace administrator can now connect an OpenID Connect provider, test it, and switch single sign-on on
beside passwords. A person whose address is in a verified domain of such a workspace can sign in through it.

- **The exchange** (`lib/sso/oidc.ts`): authorization code with PKCE, a state and a nonce per attempt, the
  library `openid-client` 6.9.1 (passes the dependency gate). The ID token's signature is checked against the
  provider's keys: the library leaves that off for this flow, and the first run of the test showed a token signed
  with a stranger's key being accepted. It is on now.
- **Who may be signed in** (`lib/sso/decide.ts`): the address must be in a domain the connection's own workspace
  has verified; the account must exist, be in that workspace and be active; after the first sign-in a person is
  matched by the provider's id. Disabling an account in ResLens wins over the provider.
- **Routes**: `/api/security/sso/connection` (the provider's details, the switch, the test), `/api/auth/sso/start`
  (which provider an address signs in at) and `/api/auth/sso/callback` (the provider's answer). The client secret
  is sealed with the server key and never returned. Every request to a provider goes through the guarded fetch,
  which refuses private addresses. An attempt travels in a sealed cookie for ten minutes; nothing about it is
  stored.
- **Pages**: `/security/sso` (domains, provider, test, switch) and `/login/sso` (the address, then the provider),
  with a link on the sign-in page. A redirect back carries a short code, never a sentence.
- **Security log**: provider saved, mode changed, test passed, test failed, sign-in refused (with its reason),
  and "signed in through single sign-on".
- An SSO sign-in creates the ordinary session through `rescript_login`. Two-step codes are not asked.

Not done:

- **Not tried with a real provider.** No Okta, Entra or Google account was available. The exchange was run for
  real against a provider the test starts on localhost (16 cases, including forged, expired and replayed
  answers). Each provider's own quirks are untested until the owner connects one.
- **The routes were not run against a database.** The decision, the exchange and the tables are tested; the
  routes' own queries and the session creation after an SSO sign-in are not. The pages were run in a browser
  with the API answers and the provider written by the test.
- **Needs** migration 0127, `STUDIO_PUBLIC_URL` (the app's https address) and `INTEGRATIONS_SECRET_KEY` on the
  server. Without them the setup page says what is missing.
- **"Required" is refused** (patch 3). **New people are not created** on first sign-in (patch 4): they need an
  invitation first. **SAML** is patch 5.
- **An SSO sign-in always replaces an existing session.** The password form asks first; a redirect from the
  provider has nobody to ask.
- **`/api/auth/sso/start` is not rate-limited**, and it answers faster for an unknown domain than for a known
  one (it contacts the provider), so timing can tell them apart.
- **The provider's name and address are not copied to the account.** A changed address at the provider is kept on
  the identity row only; the account's own e-mail is unchanged.
- **Entra** sends the sign-in name, not a verified e-mail claim; it is accepted when it is shaped like an address
  and its domain is verified for the workspace. Within one workspace its own identity administrator can therefore
  sign in as any of that workspace's accounts, as with any SSO.
- The session-creation code is a second copy of what the password route does, not shared with it.
- `openid-client` adds `jose` and `oauth4webapi` to the Studio's dependencies.


## Single sign-on: the first test against a real Okta account, and the client secret's encoding (14 December, 0380)

Patches 0378 and 0379 are deployed and migration 0127 is applied on production. The owner set single sign-on up
on the live site against an Okta account. What that showed:

- **Worked on production, for the first time against a real database and real DNS:** claiming a domain, the TXT
  record, the lookup ("No TXT record was found" until it was there), verification of the domain, saving the
  provider, and the trip to Okta's sign-in page.
- **Failed:** the test sign-in came back "The identity provider's answer could not be verified". The security
  log's row for it says the token request was answered 401 with a `WWW-Authenticate` challenge: Okta did not
  accept the client's id and secret.

The likely cause, fixed here: the library's own way of putting the secret in the `Authorization` header
percent-encodes `-`, `_` and `.` (`%2D`, `%5F`, `%2E`). The standard allows it; a provider that does not decode
the header reads a different secret. Okta's secrets are made of letters, digits, `-` and `_`. The header is now
built here, encoding only what has to be encoded.

Also: a 401 challenge at the token request is reported as "did not accept ResLens's client ID or secret", not as
an answer that could not be verified.

Not done:

- **Not confirmed against Okta.** A mistyped secret produces the same refusal, so the encoding is the likely
  cause, not a proven one. The new test shows the old header failing, and the new one passing, against a provider
  that does not decode. The owner's next test sign-in is the confirmation.
- Whether Okta's sign-in then passes the remaining checks (the address's domain, a matching account) is still to
  be seen.


## Single sign-on, patch 3 of 6: e-mail-first sign-in, "required", and break-glass accounts (14 December, 0381)

Since 0380 the owner's test sign-in against Okta passed on production and single sign-on is switched on for one
workspace ("allowed"). The owner reports that a real sign-in through Okta works. This patch adds the third state.

**The three states.** Off: passwords only. Allowed: both. Required: for accounts whose address is in one of the
workspace's verified domains, a ResLens password no longer signs in, cannot be reset by e-mail, cannot be redeemed
from a reset link mailed earlier, and cannot be changed in the profile. The rule is about the account's OWN
workspace, decided in `lib/sso/required.ts` and read from the database in `lib/sso/requiredServer.ts`.

**Break-glass accounts** (migration 0128, one column: `profiles.sso_break_glass`). A workspace administrator who
keeps a password for the day the identity provider cannot be reached. Its password sign-in always asks for
ResLens's own two-step sign-in, from the day it is chosen, whatever the workspace's two-step policy says; that is
also how it SETS two-step UP (the first password sign-in after being chosen walks through it), because there is
no page for setting two-step up outside sign-in. Under "required", each such sign-in writes its own row in the
security log (`sso.break_glass_login`, marked for attention).

**Before "required" is accepted** the server checks: a verified domain, a test that passed with the settings as
they are, and at least one break-glass account that would work (active, workspace administrator, two-step set
up). Each refusal names the one thing to do. The last break-glass account that would work cannot be removed while
single sign-on is required. Going back to "allowed" is never refused.

**Accounts outside the verified domains** (an outside consultant) keep their password under "required" unless the
workspace unticks that on the setup page; then they are refused, and told so only after their password proved
right, so that a stranger cannot learn the account exists.

**When the password is refused.** For an address in a verified domain: before the password is looked at, with
"Your organisation signs in to ResLens through single sign-on". An address in that domain with no account gets
the same answer. It is not counted as a failed attempt.

**The sign-in page, e-mail first.** When an e-mail address is in the first box the page asks the server where it
signs in (a new `probe` on `/api/auth/sso/start`: no request to the provider, no attempt). Allowed: a "Continue
with single sign-on" button appears beside the password, and the address plus Enter with no password goes to the
provider. Required: the password box goes away, the main button goes to the provider, and a small link brings the
password box back for break-glass accounts. A password typed first is sent without asking; if the server refuses
it the page switches over. A User ID is never asked about. The three field ids the older browser scripts use are
unchanged.

**The setup page** has a fourth step: the workspace's administrators, who is a break-glass account and whether
each would work, the choice for outside accounts, and the switch (with a confirmation).

**The security log** gains `sso.break_glass_changed`, `sso.break_glass_login`, `sso.guests_changed`; a refused
password reads "a password was tried, but the organisation signs in through single sign-on only"; "switched
single sign-on from allowed (passwords also work) to required (passwords off)". Also corrected: a reset link that
was asked for and NOT mailed used to read "was sent".

Not done:

- **Not run against a database or a provider.** The decision is unit-tested and the pages are tested in a browser
  with written API answers. The sign-in route, the reset route, the profile route, the connection route's switch
  and the break-glass route have not been run: there is no PostgREST here. Nothing in this patch has been seen
  working on staging or production.
- **Migration 0128 is not applied anywhere.** Until it is, the break-glass list answers "needs migration 0128"
  and "required" cannot be switched on; sign-in is unaffected.
- **The sign-up hole is still open and matters more now.** Anyone who knows an organisation's name can still
  create an account inside its workspace as an editor (found 14 December, not fixed). Under "required", such an
  account with an outside address counts as an outside account and keeps its password, unless the workspace
  unticks that choice. Until sign-up is fixed, a workspace that requires single sign-on should untick it.
- **A break-glass account can stop working without anyone being stopped.** A platform administrator can remove
  the workspace-administrator role from, or disable, the last break-glass account, and two-step sign-in can be
  reset for it; none of those is refused. The setup page then shows a red warning, and a platform administrator
  can switch the workspace back. Nobody is e-mailed.
- **A User ID gives a little away.** Typing the User ID of an account held to single sign-on answers "use single
  sign-on" without a password, which confirms that User ID exists. User IDs are sequential, so this is small; it
  is not closed.
- **Sessions are not ended when "required" is switched on.** Someone signed in with a password stays signed in
  until that session ends in the usual way.
- **Saving changed provider details still switches single sign-on off**, from "required" as from "allowed", so
  passwords work again until it is tested and switched back. That is deliberate (untested settings must not be
  the only way in) and it is written to the log.
- **No separate page for the e-mail step.** Both boxes are still on one page; the password box is hidden only
  after the server has said the organisation requires single sign-on. `/login/sso` remains.
- **Accounts are still not created on first sign-in** (patch 4), SAML is patch 5, and the expiry warnings, setup
  guide and Security Overview are patch 6.
- **API keys are untouched.** "Required" is about people signing in; a workspace's API keys keep working.

## Sign-up no longer joins a workspace by its name; workspace members and invitations (14 December, 0382)

**The hole** (found 14 December while setting single sign-on up, in place since migration 0008). The sign-up
trigger put a new account into an EXISTING workspace when the "Organization" typed on the sign-up form matched
that workspace's name, in any case. Sign-up does not verify the e-mail address, and a workspace's baseline role
lets its members edit its projects. Anyone who knew or guessed an organisation's name could create an account
inside its workspace.

**Closed** (migration 0129). The trigger no longer looks a workspace up by name. An organisation typed at sign-up
names a NEW workspace, always; two workspaces may carry the same name. A new account joins an existing workspace
only with an invitation: the SHA-256 of the mailed link's token in its sign-up metadata, naming an open, unexpired
invitation addressed to that account's own e-mail. Anything else in that field is ignored and the account gets
its own workspace.

**Invitations.** Table `workspace_invitations` (token stored as a hash only, seven days, one open invitation per
address per workspace, no access for the API roles). A workspace administrator invites an address from the new
Members page (Security, "Workspace members"); a link is mailed. Sending again replaces the link. If the e-mail
cannot be sent the invitation is withdrawn and the administrator is told.

- **Someone with no account** opens the link (`/join`, reachable without a session), is told which workspace
  invited which address, and creates an account with that address fixed and no organisation to type. A link that
  is no longer good is said before the form is filled in.
- **Someone with an account** signs in and accepts. The database moves the account in one transaction
  (`rescript_accept_workspace_invitation`) and refuses when the invitation is for another address, is no longer
  open, or when the account owns projects in the workspace it would leave (they would be left without their
  owner). The workspace left behind is never deleted. The account's administrator and break-glass standing in
  the old workspace do not come with it.

**Somebody to send them.** Whoever founds a workspace is now its workspace administrator. On existing data, a
workspace with exactly one member and no administrator gets that member as administrator; a workspace with
several members and none is left for a person to decide.

**The security log** gains `workspace.member_invited`, `workspace.invitation_withdrawn`, `workspace.member_joined`
(written by the database in the transaction that creates or moves the account) and `workspace.join_refused`.

Not done:

- **Nobody already inside a workspace is moved or removed.** Accounts that joined by typing a name before today
  stay where they are; a migration cannot know which of them belong. The Members page asks its reader to look
  down the list. On production (read-only, 14 December): 12 accounts in 10 workspaces; two workspaces have more
  than one member (three and two); eight have one.
- **A workspace with several members and no administrator cannot invite** until the platform's administrator
  makes one (Administration, "Make workspace admin"). On production that is one workspace, of three members.
- **No way to remove a member from a workspace** on the Members page. The platform's administrator can disable
  an account; that is all there is.
- **Not run against a database through the application.** The trigger, the accept function and the table are
  proved in Postgres (`workspace-invite-sql-test.sql`). The pages are tested in a browser with written API
  answers. The four routes between them (members, the invitation lookup, join, sign-up's new check) and the
  e-mail itself have not been run: there is no PostgREST here. Nothing here has been seen on staging or
  production.
- **`scripts/auth-collaboration-test.mjs` was changed and not run.** Its blocks made colleagues by giving them
  the same organisation; they are now invited. It needs the `pg` module, which is not installed here, and it is
  not part of CI.
- **Migration 0129 is not applied anywhere.** Until it is, sign-up still joins by name: the code change alone
  does not close the hole, because the joining happens in the database trigger.
- **Sign-up still does not verify the e-mail address.** An invitation's link proves the address for invited
  accounts. An uninvited account can still be created for an address its creator does not own; it lands in a
  workspace of its own.
- **Project invitations are unchanged** (an outside person invited to one project is not a workspace member).
- **The invitation lookup is not rate-limited.** It answers only to a 32-byte random token.
- **Single sign-on does not yet create accounts** (patch 4). With "required" switched on, an invited colleague
  creates an account with a password they then cannot use, and signs in through the provider.

## Single sign-on, patch 4: accounts created on first sign-in, and a member's own role (22 December, 0383)

Since 0382: patches 0381 and 0382 are merged and migrations 0128 and 0129 are applied on staging and production
(read 22 December). The owner's brief of 22 December asks for patches 4, 5 and 6 and a redesign of the Security
section, in that order. This is patch 4.

**The problem with creating accounts as things stood.** Every member of a workspace held the same role on its
projects, the workspace's baseline (an editor unless changed). Creating an account for everyone a company's
directory lets in would have made each of them an editor of every study.

**A member's own role** (migration 0130, `profiles.workspace_role`). When set, it stands in place of the baseline
for that member: none (only what is shared with them project by project), viewer, reviewer or editor. Null is the
baseline, which is what every existing account has: nothing changes for anyone. A share on a project, a
revocation and ownership still outrank it. One database function decides project access and it is the only one
changed. The role is cleared when an account moves to another workspace.

**Accounts created on first sign-in.** When the workspace's connection has "create accounts" on, someone its
provider vouches for, whose address is in a domain the workspace has verified and who has no ResLens account, gets
one in the sign-in itself and is signed in. It starts with the role the workspace chose for new accounts: viewer
unless changed (`sso_connections.new_account_role`). It has no password. If a person had already invited that
address from Workspace members, the account is what they invited instead. An address that already has an account
anywhere is never created again: the existing rules apply (used, refused as another workspace's, or refused as
disabled). A test sign-in creates nothing.

**How it lands in the workspace.** Through the one door 0129 left: the server writes an invitation for that
address, five minutes long, and names it in the new account's metadata. If the account does not end up in the
workspace, or its role cannot be set, the account is removed again and the sign-in is refused
("account_not_created"), so that nobody is left holding more than was chosen.

**The setup page** has "People who are new to ResLens": the switch and the starting role. The Members page shows
each member's role on the workspace's projects. The security log gains `sso.account_created` and
`sso.provisioning_changed`.

Not done:

- **Not run against a provider or through the application.** The decision is unit-tested (15), the database's
  part is proved in Postgres (access with each role, the account landing in the workspace as a viewer), and the
  pages are tested in a browser with written API answers. The callback's new branch, `provision.ts` (which calls
  the account service) and the connection route's new setting have not been run. Nothing here has been seen on
  staging or production.
- **"Create accounts" is already ON for existing connections.** The column was added in patch 1 with a default of
  on, as the approved design said. On production one connection exists; once this is deployed and 0130 applied,
  anyone its provider lets in with an address in its verified domain gets an account, as a viewer. Before 0130 is
  applied, such a first sign-in is refused and nothing is left behind.
- **A member's role cannot be changed from the page yet.** It is set at creation and shown; changing it, and
  removing a member, is the next patch (the brief's patch 5).
- **The role is not shown in the project's own sharing panel.** There a member's access still reads "workspace";
  the role they get is right, the label does not say it is their own.
- **Accounts are not removed when the directory removes someone.** No SCIM, as the approved design says. A
  person removed at the provider can no longer sign in through it; under "allowed" a password they had set
  earlier would still work until the account is disabled.
- **Signing out of ResLens does not sign out of the provider.** With a live provider session, "Continue with
  single sign-on" signs straight back in.
- **Groups and roles from the provider are not read.** Every created account gets the one role the workspace
  chose.
- **The brief's order differs from the approved design's.** The design had patch 5 as SAML and patch 6 as expiry
  warnings and a setup guide. The brief makes patch 5 member management and roles, and patch 6 validation and
  hardening, followed by the Security section's redesign. The brief is followed; SAML and the expiry warnings
  move after it and are not built.

## Single sign-on, patch 5: managing a workspace's members (22 December, 0384)

The brief's patch 5: member management and roles, enforced on the server. Patch 0383 is on a branch; migration
0130 is applied on production (read 22 December).

**What an administrator can now do to a member**, from Workspace members:

- **Give them a role of their own** on the workspace's projects: the baseline, no access unless shared, viewer,
  reviewer or editor (0130's column). It takes effect on the member's next request, because project access is
  read from the database every time.
- **Make or unmake them a workspace administrator.** Someone who stops administering also stops being a
  break-glass account.
- **Deactivate or reactivate their account.** Deactivating ends every live session at once.
- **Remove them from the workspace** (migration 0131, `rescript_remove_workspace_member`, one transaction). They
  lose membership, every project in this workspace that was shared with them one by one (marked revoked, not
  deleted), their role, administrator and break-glass standing, and every live session. The account is not
  deleted or deactivated: it moves to an empty workspace of its own, so no account exists without one.

**What is refused, and by what.** The rules are one function (`lib/workspace/memberRules.ts`) asked by the server
before every change: nobody changes their own membership; a workspace's administrator cannot change a platform
administrator; the workspace's only active administrator cannot be removed, deactivated or demoted, by anyone;
where single sign-on is required, neither can the one break-glass account that would work; a role outside the
five is refused. The database refuses a removal again for what only it can see in one transaction: the member
owns projects here, or is the last administrator. The member is looked up inside the caller's workspace, so an
id from another workspace is not found.

**Also:** `sso_connections.create_accounts` now defaults to off, as the owner asked on 22 December. Existing
connections are not changed by the migration.

The security log gains `workspace.member_role_changed` and `workspace.member_removed` (written by the database).

Not done:

- **Not run against a database through the application.** The rules are unit-tested (9), the removal is proved
  in Postgres (16 checks), and the page is tested in a browser with written API answers (22). The route itself
  has not been run. Nothing here has been seen on staging or production.
- **Projects a member owns cannot be transferred from this page.** A removal is refused until they are; the
  transfer is done on each project, or by the platform's administrator.
- **Production's one connection still has "create accounts" on** (read 22 December). The new default applies
  to new connections; the owner was given the statement to switch the existing one off.
- **A deactivated member's project shares and API keys are untouched.** Deactivation stops sign-in; it does not
  revoke what the account holds.
- **A removed member keeps their sign-in.** With a password (where the workspace they came from allowed one)
  they reach their own empty workspace. Through the old workspace's provider they are refused.
- **The platform's Administration page can still demote or disable the last workspace administrator or the last
  break-glass account.** The rules here guard the Members page only. That is the next patch (the brief's 6).
- **Permissions inside a project** (who may export, publish, see data) are unchanged: they follow the role.
  There are no custom per-member permission sets at workspace level.
- **No bulk actions**, and no search or paging on the list.

## Single sign-on, patch 6: hardening and a regression pass (22 December, 0385)

The brief's patch 6: validation and hardening of what patches 1 to 5 built. Patches 0383 and 0384 are merged or
on a branch; migration 0130 is applied on production.

**The platform's Administration page could undo the workspace's safeguards.** Since patch 5 the Members page
refuses to remove, deactivate or demote a workspace's only administrator, or (where single sign-on is required)
its only working break-glass account. The Administration page could still do all of it. It now asks the same
rules (`lib/workspace/memberRules.ts`) before "disable", "remove as workspace admin" and "reset two-step
sign-in". Resetting two-step sign-in is included because that is what makes a break-glass account usable.
Demoting a workspace administrator there also clears their break-glass flag, as the Members page does.

**"Required" takes effect at once.** Switching a workspace to "required" used to leave everyone signed in until
their session ran out. It now ends the sessions of the people the switch holds to single sign-on: active
members with an address in a verified domain who are not break-glass accounts. The administrator making the
switch stays signed in. The number is in the security log's line for the switch, and the confirmation says so.

**A rate limit for requests made before sign-in** (migration 0132, `request_rate_events`,
`rescript_rate_hit`). Counted in the database, per hashed caller, because a counter in a short-lived server's
memory limits nothing. Sixty look-ups of "where does this address sign in" in five minutes per network address;
thirty invitation look-ups; ten attempts to accept an invitation per account. Over the limit, the sign-in
look-up answers what it answers for any address with no single sign-on; the other two answer 429 with a wait.
If the count cannot be taken (no migration, a database error) the request is allowed: these are sign-in paths.
The password form's own throttle is untouched and not shared.

**Refused changes are logged** (`workspace.member_change_refused`): an attempt at one's own standing, at a
platform administrator, at the only administrator or the last break-glass account, from either page.

**Regression pass.** The suites listed under Tests were run on this commit. No test was removed or loosened.
One browser check on the Members page failed once in six runs: the page showed "done" a moment before the row
showed the new state. The page now reads the list again before it shows the message; five runs then passed.

Not done:

- **Still not run against a provider, or through the application against a database.** That is true of every
  route added in patches 3 to 6. What has run for real, on production, by the owner: domain verification, the
  provider's details, the test sign-in and a real sign-in through Okta (patches 1 and 2, 14 December). The
  first sign-in by someone new, "required", break-glass, invitations, member changes and the rate limit have
  not been seen working anywhere but in these tests.
- **No end-to-end test with a real identity provider in CI.** `sso/oidc.test.ts` runs a real exchange against a
  provider the test starts; the callback route around it is not exercised.
- **The rate limit is per network address.** An attacker with many addresses is slowed per address only. It
  does not cover the password form (which has its own), the callback, or sign-up.
- **Sign-up is not rate-limited and does not verify the e-mail address.** An uninvited account lands in a
  workspace of its own and reaches nobody's data, but accounts can be created freely.
- **Sessions are not ended when a member's role is lowered.** They do not need to be: access is read from the
  database on every request, so the lower role applies to the next one.
- **Tokens.** There is no long-lived token in the browser to manage: the session is an id in a cookie the
  browser cannot read, checked against the database on every request. The provider's own tokens are used once
  at sign-in and not stored.
- **SAML, and warnings before a provider's secret expires**, were patches 5 and 6 of the design approved on
  14 December. The brief of 22 December put member management and this hardening in their place. They are not
  built.
- **The Security section's redesign** (navigation cards in place of the plain links) is the brief's next step
  and is not in this patch.

## The Security section's redesign: navigation cards and an overview (22 December, 0386)

The last step of the owner's brief of 22 December. The four Security pages were reached by three plain text
links on the first of them, and each of the others had a "Back to sessions" link.

**Navigation.** Every Security page now has the same four cards across the top (`components/security/SecurityNav`):
Workspace security, Security log, Workspace members, Single sign-on. Each is a link with an icon, a title, a
subtitle and one line of state; the card for the page you are on is marked by a border, a tint and a bar, and by
`aria-current` for a screen reader. Four across on a desktop, two on a tablet, one on a phone. The cards keep the
test ids of the links they replace.

**The state on each card is read, not written.** A new route, `/api/security/overview`, returns counts and
states for a workspace's administrator: single sign-on (mode, set up, tested, domains verified, pending or
failing), members (total, active administrators, deactivated, open invitations), break-glass accounts that
would work, and events the security log has marked for attention in the last seven days. What the cards and the
overview say is built from that in `lib/securityOverview.ts`. A part that cannot be read comes back empty and
its card says "Open", not a number.

**The first page is now an overview.** For a workspace's administrator: "what needs attention", a list in words
with the page that fixes each (required single sign-on with no working break-glass account; single sign-on on
with no verified domain; a verified domain's DNS record missing; no active administrator, or only one; events
flagged in the log), or a line saying nothing does and what was checked. For everyone: the sign-in rules that
apply to their account, from the policy's own numbers, read-only, with who sets them. The reader's sessions and
API keys follow as before.

**Someone who administers no workspace** sees no navigation (there is one page for them and nowhere else to go),
their own sign-in rules and sessions, and nothing about the workspace, not its name.

The account header's title for these pages is now "Security" (it was "Sign-in & sessions").

Not done:

- **The overview route has not been run against a database.** What it is turned into is unit-tested (6) and the
  pages are tested in a browser with written API answers (13). The numbers a real workspace will show have not
  been seen.
- **The sign-in rules cannot be edited here.** Session timeouts, lockout, two-step and the baseline role are set
  by the platform's administrator on the Administration page, as before; the panel says so. There is no
  workspace-level editor for them.
- **No "Workspace settings" page of its own.** The brief's "Workspace" card is the overview: rules, what needs
  attention, the reader's sessions. Nothing new can be configured from it.
- **The pages below the cards are as they were.** The security log, members and single sign-on pages got the
  navigation and lost their back links; their own layouts (tables, numbered steps) were not redesigned.
- **Dark theme and right-to-left were not looked at.** The cards use the design system's tokens, which have dark
  values; no screenshot of them was taken.
- **Checked in Chromium only**, at 1360, 820 and 390 pixels wide.
- **Not yet built from the earlier design:** SAML, and warnings before a provider's secret expires.

## A workspace sets its own sign-in rules: stricter than the platform, never looser (22 December, 0387)

The owner was offered three things on 22 December (SAML, warnings before a provider's secret expires, an editor
for the sign-in rules) and asked for whichever gives the deepest security. The editor was chosen: it is the only
one of the three that lets a workspace raise its own protection. SAML adds a way in for more providers, and the
warnings prevent an outage; neither makes any sign-in harder to abuse.

**What a workspace's administrator can now set**, on Workspace security, "Edit rules": when a session goes idle,
when a quiet session is released, the longest a session may last, whether two-step sign-in is required of
administrators or of everyone, how many wrong passwords lock an account and for how long, and the members'
baseline role. Until now only the platform's administrator could change these, and only for their own workspace.

**The one rule** (`lib/workspace/signInRules.ts`): a workspace may be stricter than the platform, never looser.
Shorter sessions, fewer attempts, a longer lock, two-step for everyone are accepted. Longer sessions, more
attempts, a shorter lock, or less two-step than the platform requires are refused, each against its own field,
with the platform's figure in the message. Two-step sign-in cannot be switched off. The check is made in
minutes for the message and again in exact seconds for what is stored, so a platform figure that is not a whole
number of minutes cannot be rounded past. Values strict enough to lock the workspace out (idle under two
minutes, a session under an hour, fewer than three attempts) are refused too. The baseline role has no floor:
which of its own projects a workspace shows its own members is its own decision.

**Stored correctly under the platform's document.** The database lays a workspace's document over the
platform's, section by section. The document written here always carries every value of a section that
differs from the built-in default, including the ones the page does not show (heartbeat, the attempt window,
the per-source limit, session takeover), and writes a section out in full where the platform overrides it, so
the platform's value does not show through.

**The page** shows the platform's limit beside each field before it is hit, asks for confirmation before
requiring two-step sign-in of everyone, says what changed after a save, and then shows the rules the server
says are in force. Someone who administers no workspace sees the rules read-only. Each change is in the
security log as "changed the workspace access policy", with what changed and what it was.

No migration: the table (`access_settings`) and the function that merges it have existed since 0008.

Not done:

- **Not run against a database.** The rules are unit-tested (12) and the page is tested in a browser with
  written API answers (three new checks). The route has not been run; no workspace's rules have been changed
  with it anywhere.
- **The platform's own rules are still edited on the Administration page**, by the platform's administrator,
  for the platform administrator's own workspace as before. If the platform later tightens a rule, a workspace
  whose stored value is now looser than the new limit keeps its stored value until it is next saved: nothing
  re-checks stored documents.
- **Two-step for everyone does not sign anyone out.** It is asked at each person's next password sign-in.
  People who sign in through single sign-on are not asked for ResLens's own second step, as before.
- **No password rules here** (length, reuse, expiry). Password length is a platform constant.
- **No per-network or per-country sign-in restriction**, and no list of trusted devices.
- **SAML, and warnings before a provider's secret expires, are not built.**

## Sign-up proves the e-mail address, and is rate-limited (22 December, 0388)

The last open item from the sign-up work of 14 December: an account was usable the moment the form was sent, in
anyone's name, as often as anyone liked. Since 0129 such an account reaches nobody's data, but it could pose as a
real person to whoever was later asked to share a project with "that address", and it held the address so that
its real owner could not sign up.

**Now** (migration 0133). Where mail is really delivered (production, with a mail provider configured), a new
account is created 'pending', a third status beside active and disabled. No session is started. A link is mailed
to the address (24 hours, token stored as a hash); opening the link's page and pressing its button makes the
account usable (`rescript_verify_email`). It signs nobody in: the person then signs in with their password.

- **A pending account cannot sign in.** Everything that checks an account checks for 'active'. With the right
  password it is told to confirm its address and offered the link again; the resend needs that password, sends
  at most three in a quarter of an hour, and answers the same sentence whatever happened.
- **The link's page does nothing on opening.** Mail scanners follow every link in a message; the confirmation is
  a POST made by a button.
- **A link never re-enables a disabled account.**
- **Not asked of:** an account that arrives by a workspace invitation (its link was mailed to that address) or
  by single sign-on (the provider vouches for it), and the first account on an installation.
- **An unconfirmed account does not hold its address.** The same address signing up again, being invited, or
  arriving by single sign-on removes it first: it never signed in and owns nothing (checked: no session, no
  project). Against another UNINVITED sign-up it holds for ten minutes, so a person's address cannot be signed
  up over and over to kill their link and fill their inbox.
- **Where mail is not delivered** (no provider, or not production) the account is active at once, as before,
  and the server's log says so on each such sign-up. Asking for a link nobody can receive would make sign-up
  impossible there.

**Rate limits** (0132's counter): ten sign-ups an hour per network address; twenty confirmations or resends in
five minutes.

The security log gains `user.verification_sent` and `user.email_verified` (written by the database).

Not done:

- **Not run against a database or a mail provider through the application.** The database's part is proved in
  Postgres (15 checks: pending, invited, links good, old, used and unknown, disabled accounts), the rules are
  unit-tested, and the three pages are tested in a browser with written API answers (9). The sign-up route's new
  branches, the verify route and the e-mail itself have not been run. No confirmation e-mail has been sent.
- **Migration 0133 is not applied anywhere, and until it is, nothing is confirmed.** The code asks for a pending
  account through the sign-up's metadata. A database without 0133 ignores that and creates the account active;
  the route checks the status the database actually gave and signs the person in as before. So the order of
  deploying does not break sign-up, but the address is only confirmed once 0133 is applied.
- **Existing accounts are not asked to confirm anything.** All of them stay active.
- **A project invitation does not count as proof.** Someone invited to one project who signs up from that link
  is still asked to confirm their address.
- **A password reset does not confirm the address**, although its link proves the same thing. A pending account
  that resets its password is still pending.
- **Unconfirmed accounts are not cleaned up on a schedule.** They are removed when the address is used again;
  one whose address never returns stays, pending, with an empty workspace.
- **Direct sign-ups to the account service**, if it accepts them without this application, are not covered: the
  request for a pending account is made by this application's own sign-up route.
- **"An account with that e-mail address already exists" still tells a stranger the address is registered.**
  That was so before and is unchanged.

## Four loose ends of e-mail confirmation (22 December, 0389)

The four things 0388 listed as not done, as the owner asked. No migration.

**1. A project invitation is proof of the address.** Someone invited to one project who signs up from that
invitation's link, with the address it was sent to, is no longer asked to confirm the address a second time. The
invitation is looked up by its token's hash before the account exists and must be open (not used, withdrawn or
out of time) and addressed to the address typed; the token with any other address typed proves nothing.

**2. A password reset confirms the address.** A reset link is mailed to the account's address; using it proves
the mailbox exactly as a confirmation link does. An account still waiting to be confirmed becomes usable when its
reset is completed, and the security log says by which route. A disabled account is not touched.

**3. Unconfirmed accounts are removed on a schedule.** A nightly job (`/api/cron/unverified-accounts`, 03:41 UTC)
removes accounts that asked to be confirmed more than seven days ago and never were, a hundred a night. Each is
checked again (still waiting, no session ever, owns no project) before it is removed. One line in the security
log per run that removed anything, with the count and no addresses.

**4. Sign-up no longer says whether an address is registered.** Where the address is confirmed by e-mail, a
sign-up for an address that already has an account is answered exactly as a new one: "We sent a message to …".
What differs is said only in that address's own inbox. A new account gets its link. An existing, active account
gets a note that someone tried to create an account with its address, that nothing changed, and where to sign in
or reset the password (once in ten minutes). A disabled one gets nothing. The attempt is in the security log of
the existing account's workspace.

**And the second half of 4, found while doing it.** Hiding it on the sign-up form was not enough. 0388 made
sign-in tell an unconfirmed account "confirm your e-mail address first" once the password proved right. That
was a two-step test for the same thing: sign up with an address, then sign in with the password just chosen. A
new account said "confirm"; an address that already had an account said "do not match". So sign-in now answers
an unconfirmed account exactly as it answers a wrong password: the same words, counted and locked the same. The
person who really is waiting is not left guessing: under every refused password for an e-mail address the
sign-in page asks "Just created your account?" and offers to send the confirmation link again, which needs the
password and answers one sentence whatever happened. The security log keeps the true reason.

Not done:

- **Not run against a database or a mail provider.** The rules are unit-tested (9 in this file, four new), the
  note's wording is tested, and the pages are tested in a browser with written API answers. The sign-up route's
  new branches, the reset route's confirmation, the nightly job and both e-mails have not been run. The job
  answers 401 without its secret (checked on the built server); it has not been run with it.
- **The one answer holds only where the address is confirmed by e-mail** (production, with mail). Elsewhere a
  sign-up ends in a signed-in session, which cannot be made to look like "check your e-mail"; there "an account
  with that e-mail address already exists" is still said. The same is true for a sign-up that carries a
  workspace or project invitation: its holder was told about the address by the invitation.
- **When the confirmation e-mail cannot be sent**, a new account's sign-up says so ("could not be sent just
  now"), and an existing address's does not. That difference needs the mail provider to fail and cannot be
  caused by the person asking.
- **Timing.** A sign-up that creates an account does more work than one that finds the address taken. The
  answers are the same; how long they take was not measured or equalised.
- **The nightly job leaves the removed accounts' empty workspaces in place**, as removal on re-use does.
- **CRON_SECRET must be set** on the deployment for the nightly job to run; without it the job refuses
  everything, like the other scheduled jobs.
- **Not seen working on production.** Migrations 0132 and 0133 are applied there (read 22 December, after this
  was written), so once this code is deployed it is in effect; no sign-up, confirmation or reset has been
  watched going through it.

## A visual quota builder beside the existing one (22 December, 0390)

The owner's brief asked for two things: a visual way to build quotas, and a visual way to set up conditional list
fields. This patch is the first. The second is not in it (see "Not done").

**How quotas worked, and still work.** A quota is a list of cells. Each cell has a condition, a limit and its own
counter, kept under the cell's id. The runtime evaluates every cell's condition against a respondent and counts,
stops or marks them. None of that is changed, and no second quota engine was added.

**What is new.** Each quota in the Quota Logic Builder has two views of the same cells: **Visual builder** and
**Advanced logic**. Advanced logic is the editor that was there before, unchanged. The Visual builder has a panel
of questions on the left and a tree of cells on the right:

- drag a question onto **Add cells**, tick options, and each becomes a cell (or tick several and make them one cell);
- drag a question onto a cell to **nest** it there: "Female", then "25–34" under Female, then "Employed" under that,
  is one cell whose condition is Gender is Female AND Age is 25–34 AND Employment is Employed;
- drag a question onto **Cross with every cell** to split every cell by it: two genders by three age groups is six
  cells, and any one combination can then be removed;
- every cell shows its limit, its count, and the condition it will be counted on, in words; a table under the tree
  lists the whole generated logic.

Every drag has a button or menu that does the same thing ("Add", "Cross with all", "split by…"), so it works from
a keyboard.

**Why the two views cannot disagree.** The Visual builder stores nothing of its own. The tree is worked out from
the quota's cells each time it is drawn, and every action writes ordinary cells with the same operators the
existing editor writes ("is selected" for one option; "is one of" for several options of a single-select;
"chose any of" for several of a multi-select). A cell added or renamed in Advanced logic is in the Visual
builder, and the reverse.

**Cells it cannot draw are kept untouched.** A condition with an OR across questions, a NOT, a number, a date, a
grid row, a comparison with another question, or a cell that overlaps another, is listed under "Written in
Advanced logic" with its count and its condition in words, and a button that opens it in the existing editor. No
action in the Visual builder reads into, rewrites or reorders such a cell; crossing a quota says how many such
cells were left as they are. A quota that holds one opens in Advanced logic by default.

**Counts.** Counters are kept per cell id. When a cell's meaning changes (it is split, or its options change) the
result is a new cell with a new id, so it never shows the count of the cell it replaced; the screen says so and
points to "Recount from data", which fills the new cells from the responses already collected. A cell that is
only renamed or given another limit keeps its id and its count.

**What it says before fieldwork.** An option that is in two cells side by side (one respondent counted twice),
cells side by side on a multi-select question (someone who ticks two counts in both), and options of a split that
are in no cell (those respondents count towards nothing in this quota). The last is not said when the quota also
holds cells written in Advanced logic, because one of them may count those respondents.

**What is refused, with the reason:** a question already on the branch; a second question beside a branch's
existing split; the same option twice in one place; a typed-answer, grid or ranking question (listed in the panel
as not usable here, with why); a cross that would make more than 400 cells.

Files: `packages/engine/src/quotaVisual.ts` (the translation between cells and tree, and the edits),
`apps/studio/components/studio/QuotaVisualBuilder.tsx`, the mode switch in `QuotasPanel.tsx`, styles in
`globals.css`, `scripts/quota-visual-test.mjs`. No migration, no route, no change to the runtime.

**Not done**

- **The visual builder for conditional list fields.** The second half of the brief. List Fill is a separate
  feature with its own panel (source list, per-item priority, target and limits, "eligible only when" conditions,
  destination questions). Nothing in it was changed by this patch.
- **Not tested with real respondents.** The engine tests run the real quota functions (which cells a respondent
  falls in, when a cell is full and stops them) on cells the builder wrote. The browser test drives the real
  screen on the sandbox with the counts request answered by the test. Nobody has taken a deployed survey whose
  quota was built this way, and no count was written to a database through it.
- **Touch screens.** Dragging uses the browser's mouse drag. On a tablet or phone the buttons and menus do the
  same job; dragging by finger was not built and not tested.
- **Narrow screens** were not looked at in a browser (the layout has a one-column rule under 900 px, unverified).
- **Percent limits** are editable per cell as before; the builder does not spread a target total across cells.
- **Number, date and text questions** cannot be used in the Visual builder (an age typed as a number needs a
  range, which is written in Advanced logic).
- **Reordering** cells by dragging, and moving a branch elsewhere in the tree, are not built.
- **Negative choices** ("not Female") and "all of these" on a multi-select are Advanced logic only.
- **The mode chosen per quota is not remembered** after leaving the Quotas screen; it reopens by the rule above.
- **Undo** uses the Studio's ordinary undo, which was not exercised by the test.
- The "in no cell" note appears for every deliberate gap (a quota on women only will always say men are in no
  cell); it cannot be dismissed.

## A visual builder for list fills, and the seven things 0390 left out (23 December, 0391)

The owner asked for every item on 0390's "Not done" list. All seven are in this patch. No migration, no route, no
change to the runtime or to how a quota or a List Fill is stored.

**1. The visual builder for conditional list fields (List Fill).** Each List Fill has two views of the same
object, **Visual builder** and **Advanced** (the editor that was there, unchanged). The visual builder is a
picture read left to right:

- **1 · Reads from**: drag a question onto it (or press "Read from"); its answers become the items.
- **2 · Items, in the order they are tried**: drag an item, or use ↑ ↓, to change the order. Each item can be
  switched off, and given an **only when** condition by dragging a question onto it or from a menu (for example
  "only when Gender: Female", or an age from 18 to 34). How many items each respondent is given is set here.
- **3 · Fills these questions**: drag questions in; the first receives the first item, and so on; drag to reorder.
- **What this list does**, in words (the existing summary), and **Try one respondent**: tick what they chose and
  what they answered to the questions the conditions use, and see which item goes to which question, and why
  each other item was not given. This calls the real allocation engine with the real counters; it is not a model
  of it.

What it writes is the existing fields: `source`, each item's `priority`, `eligible` and `eligibleWhen`,
`selection.count`, `destinations`. Dragging items writes priority 1, 2, 3… in the new order and changes nothing
else on any item. Targets, maximums, the picking method and the live counts table stay in Advanced.

Kept as they are, and said on screen: a list that picks by something other than priority order (the picture says
the order does not decide, with a button to switch); items that share a priority number (marked "shares a place";
moving any item ends the sharing, and the screen says so when it happens); an "only when" written in Advanced
that is not one plain sentence (shown in words, edited there); destination positions set by hand to anything
other than 1, 2, 3… (shown as set, not draggable).

A new list opens in the visual builder. A list that is already set up opens in Advanced, where its counts are,
until someone chooses otherwise; the choice is remembered (item 6).

**2. Dragging by finger.** Both builders now drag by pointer events, so a mouse, a pen and a finger use the same
code (the browser's own drag-and-drop, which 0390 used, does not start from a touch on most phones and tablets).
With a finger a drag starts from the grip (⋮⋮) only, so the rest of a card still scrolls the page; a tap is still
a tap. Escape cancels; near the top or bottom edge the page scrolls.

**3. Narrow screens.** Looked at in a browser at 820 px and 390 px. Under 900 px the quota builder is one column
and its question list becomes one row that scrolls sideways, so the cells are not pushed a screen down; the list
fill's three steps stack top to bottom under 1,100 px. The quota's own header row (name, mode, target) now wraps;
before, it squeezed the name box to nothing on a phone.

**4. Numbers, dates, text, "none of these", "all of these" in the quota builder.**

- a number question: one or more ranges, each a cell ("from 18 to 24", "25 or more", "up to 17"); both ends are
  included, as "between" always was;
- a date question: the same with days;
- a text question: "contains" or "is exactly";
- on a question with options: "is none of the ticked options", and on a multi-select "includes all the ticked
  options".

Each is written with an operator the existing editor already offers for that kind of question (between, at
least, at most, contains, equals, is not selected, is not one of, chose none of, chose all of), and the linter
accepts every one. Refused, in words: a range that runs backwards, something that is not a number or a day,
"all of" on a question that takes one answer, "none of" every option. Two ranges side by side that share a value
are pointed out. "None of" says, in the picker, that it is also true for someone who was never asked the question.

**5. Reordering cells.** A cell or a branch is dragged by its grip onto the top or bottom half of a cell beside
it, or moved with ↑ ↓. Order only: no cell's condition, id, limit or count changes. A cell cannot be dragged
under another branch (that would change what it means); the screen says to remove it and add it there.

**6. The chosen editor is remembered**, per quota and per list, on this browser, and survives leaving the screen.
It is kept in the browser's own storage, not in the survey: another person, or another browser, starts from the
default. While a screen is open a quota or list also stays in the editor it opened in (before, fixing a cell in
Advanced could flip the quota to the visual builder under the person's hands).

**7. Notes can be set aside.** Each "worth checking" note has **This is intended**; a line underneath says how
many are set aside and brings them back. A note is remembered by its words, so if the situation changes the new
note is shown. Also remembered on this browser only.

Files: engine `quotaVisual.ts` (extended), `listFillVisual.ts` (new); Studio `visualBuilderKit.tsx` (pointer
drag, the shared picker, remembered choices), `ListFillVisualBuilder.tsx`, `QuotaVisualBuilder.tsx`,
`lib/visual/prefs.ts`, the mode switch in `ListFillPanel.tsx`, `QuotasPanel.tsx`, styles;
`scripts/quota-visual-test.mjs`, `scripts/listfill-visual-test.mjs`.

**Not done**

- **Not tested with real respondents or a database.** The engine tests run the real quota and allocation
  functions on what the builders write. The browser tests drive the real screens on the sandbox with the counts
  requests answered by the test. Nobody has taken a deployed survey built this way.
- **Not tested on a real phone or tablet.** Touch was tested by sending touch events to desktop Chromium, at
  desktop and narrow window sizes. Safari on iPhone/iPad and Chrome on Android were not run (no such browser
  here). A finger drag was not tried inside a sideways-scrolling question row.
- **Remembered choices are per browser**, not per account and not shared with colleagues. A note set aside by one
  person is still shown to another.
- **List fill visual builder does not cover**: targets, minimums, maximums, weights, the picking method (beyond
  switching to priority order), what happens at a target or cap, a source that is not a question (a fixed list,
  a calculation, another List Fill, a script), "repeat a block per item", and the piping-only setting of a field.
  All remain in Advanced and are shown, not hidden, where they affect the picture.
- **List fill preview**: a list that reads the rows of a grid cannot be tried in the visual builder (it says so
  and points to Advanced). The preview shows one respondent; for a random method it says another respondent may
  differ, and the "many respondents" simulation is still only in Advanced.
- **An "only when" is one sentence about one question.** Two conditions joined by AND or OR are written in Advanced.
- **Quota builder**: a time-of-day question, grids, rankings and multi-field questions are still Advanced only;
  so are strict "greater than" / "less than", "not between", and text patterns. A cell cannot be dragged to
  another branch. Percent limits are still not spread across cells automatically.
- **Screen readers** were not tested. Every drag has a button or menu equivalent with a label, but the reading
  order and announcements were not checked with assistive software.
- Browser tests not re-run for this patch: the runtime halves of the existing list-fill tests (they need the
  respondent app running, which it was not); `listfill-test.mjs` and `s4c-randomization-test.mjs`.

## The Visual Quota Builder, reworked as a table of combinations (24 December, 0392)

The owner's brief: the visual builder of 0390/0391 still made people add questions and build relationships by
hand. It is replaced. The new one is a spreadsheet: pick questions, every combination of their answers is a row,
tick the rows that are wanted, type a count in each. Nobody writes a condition.

**What is on the screen** (Quotas → Logic Builder → each quota; mode "Visual Quota Builder (recommended)")

- **Which question is this quota on?** One menu, grouped Questions / Hidden values / Calculated values. Choosing a
  question with answers lists every answer as a row at once, ticked, with a count.
- **Cross with another question…** Every ticked row is split by every answer of the new question: Gender (2) × Age
  (4) is 8 rows; with Region (5), 40. Each new row starts with the count of the row it came from.
- **Each row:** an Include tick, the answers, an editable quota name, an editable count, completed, remaining, a
  progress bar with percent, and a status (Open, Nearly full, Full, No limit). A footer totals them.
- **Each question's answers** are shown as chips with **−** (take the answer out of the table: all its rows go)
  and **+** (put it back).
- **Find rows, then act on them:** search, show ticked / unticked, one filter per question, sort by name, count,
  completed, remaining or progress. "Tick all", "Untick all" and "Set count … Apply" act on the rows shown, so
  "filter to Female, set 75" is three clicks. More than 50 rows are shown 50 to a page.
- **Cross-tab view** for a table with two axes: the first question down, the second across, a tick and a count in
  every box, row totals.
- **A grid question** is recognised: its rows × its answer columns are the cells (3 × 4 = 12), shown as the grid
  itself in the cross-tab view.
- **A number question** is not forced into a list of answers. Its rows are conditions the researcher adds: equal
  to, greater than, at least, less than, at most, between. A condition can be edited or removed. **A question with
  several number fields** asks which field first. Dates work the same way; text is "is exactly" or "contains".
- **Hidden fields and calculated values** can be picked like questions. Their values are typed (the survey does
  not declare a list of them): text values, or number conditions.
- **When a cell of this quota is full:** end the survey, send to a link (with the link, and a warning while it is
  missing), or continue marked. The screen says whether the quota is actually enforced, and where; if it is not,
  one button puts the check in the survey after the last question the quota reads (the existing placement rule).
  The quota's own setting and the check that carries it out are changed together.
- **Cells that are not a combination of answers** (an OR across questions, a NOT around a group, the same
  combination twice) are listed under "Written in Advanced Logic" with their count and condition in words, and a
  button that opens them there. Nothing here rewrites them.

**How it is stored: only as cells, as before.** There is no second quota model and no second engine. The table
is worked out from the quota's cells every time: a row is ticked exactly when a cell with that condition exists,
and a tick writes an ordinary cell ("Gender is Female AND Age is 25–34"). Advanced Logic, the dashboard and the
runtime read the same cells. A quota made before this (by hand, by the Copilot, by import) is read as a table
without being changed; an edit that changes nothing rewrites nothing.

**A cell's id is made from its combination.** The same combination of the same quota is always the same id, so a
row unticked and ticked again is the same cell with the same counter. A different combination is a different id
and starts its own count; the screen says so and points to "Recount from data" when that happens.

**What the browser remembers, and the survey does not:** which answers are kept in a table although none of their
rows is ticked, and conditions that were written. Without it (another browser, another person) such an answer is
shown as taken out, with its + beside it; which rows are in the quota is never affected. While the screen is open
an unticked row also keeps its name and count, so ticking it again restores them.

**What it warns about:** number ranges that share a value (an end that is "greater than" or "less than" is not
counted as shared); an answer that is in two values of a column; a multi-select column (one person in several
rows); a grid column (a respondent answers every row of the grid, so counts once per grid row). Each can be set
aside with "This is intended".

**Refused, in words:** a question already in the table; a question that cannot be used (a ranking, a time of
day, text in several boxes), named with the reason; a backwards range; a value that is not a number or a day; a
condition already in the table; a table of more than 5,000 rows or a quota of more than 1,000 cells.

**Changed from 0390/0391.** The tree-and-drag builder for quotas is gone from the screen (the brief asked for
this model instead). A quota built with it opens in the table: evenly crossed cells as one table, uneven ones
(Male alone beside Female × Age) as separate tables of the same quota. Its engine functions remain and are still
tested, but no screen calls them. The List Fill visual builder is unchanged.

Also fixed on the way: a cell on one grid row was written in a form the Studio rewrites on save (answer as value);
it is now written in the form the Studio keeps (row + answer column), and both forms are read.

Files: engine `quotaMatrix.ts` (new), `quotaVisual.ts` (grid rows, hidden and calculated values, strict
greater/less than, "equals" on a one-answer question), `quotaActions.ts` (one function exported); Studio
`QuotaMatrixBuilder.tsx` (new), `QuotaVisualBuilder.tsx` (removed), `QuotasPanel.tsx`, `lib/visual/prefs.ts`,
styles; `scripts/quota-visual-test.mjs` (rewritten). No migration, no route, no change to the runtime.

**Not done**

- **A different action per cell.** One action applies to every cell of a quota, as the runtime has always worked:
  the check in the flow carries one action for the quotas it reads. Per-cell actions need a change to the survey
  definition and to the respondent app; not in this patch.
- **A custom quota-full message per quota.** The respondent app shows one "quota full" message for the whole
  survey (the survey's own text setting). The quota has a message field in the definition that nothing reads, so
  the screen does not offer it: a box that did nothing would be worse than none.
- **"Disable" as a state separate from "not included".** Unticking a row removes its cell. There is no cell that
  is kept but switched off; that would need the runtime to skip it.
- **Selecting rows one by one for a bulk action.** Bulk actions apply to the rows shown by the filter and search,
  not to a hand-picked set (the table has one tick column, Include).
- **A virtualised table.** Large tables are paged (50 rows) and filtered. The whole table (up to 5,000 rows) is
  computed in the browser on each change; it was tried at 120 rows in a browser and at 144 in the tests, not at
  thousands.
- **Pasting counts from Excel**, and moving between count boxes with the arrow keys (Tab works).
- **Combined answers as one row** ("25–34 or 35–44"), **"none of"** and **"all of"**: existing cells of that kind
  are shown as rows, but new ones are made in Advanced Logic. (0391's tree builder could make them.)
- **Changing a cell between count and percent** is in Advanced Logic; the table shows a % cell as %.
- **Gaps in number ranges** are not pointed out (18–24 and 26–34 leaves 25 in no row), only overlaps.
- **Hidden and calculated values:** the list of possible values is typed by hand; a yes/no value is compared as
  text ("true"). The value used is the one held when the quota check runs. The automatic placement of the check
  looks at the questions a quota reads, not at where a calculation happens: for a quota on a calculated value,
  the position of the check in the Survey Flow has to be looked at by a person.
- **Question types still not usable:** rankings, time of day, text typed into several boxes, allocation.
- **Not tested with real respondents or a database.** The engine tests run the real quota functions on what the
  table writes (who falls in which cell on option, grid, number, multi-field, hidden and calculated values; when a
  cell is full and stops someone). The browser test drives the real screen on the sandbox with counts answered by
  the test. Nobody has taken a deployed survey built this way. The runtime suite was not re-run (the runtime does
  not import anything changed).
- **Narrow screens:** looked at 390 px only (the table scrolls sideways inside its card). Touch was not re-tested
  for this screen; it has no dragging.
- **Screen readers** not tested.

## Several answers per question in the quota table, and redirect rules at the end of the survey (25 December, 0393)

Two things the owner asked for after trying 0392.

### 1. Quota Builder: every answer is its own checkbox

In 0392 an answer was taken out of the table with a − and put back with a +, and the row filter above the table was
a drop-down that took one value per question. Both read as "pick one". Now:

- **Each answer of each question is a real checkbox.** Any number can be ticked; ticking one never unticks another;
  ticking answers of one question leaves the ticks on the other questions as they are.
- **Select all** and **Clear all** on each question. Clearing leaves the table and the other questions' ticks in
  place, ready for the answers that are wanted to be ticked.
- The rows are the combinations of the ticked answers, as before, each with its own Include tick and its own count.
- **The row filter takes several answers per question** (a list of checkboxes with Select all / Clear). It only
  narrows what is shown; it changes nothing in the quota.

Nothing about how a quota is stored, counted or enforced changed. The ticks are still remembered on the browser.

### 2. Exit Redirects: who goes to which link when the survey ends

**What was already there, and is kept.** A study's sample vendors each have their own four end links, and a
vendor's respondent already left by that vendor's link (since November). A quota already had its own full-action.
What was missing: any way to say "respondents like THIS go to THIS link" for anything other than a vendor's own
links, one place that shows the order things are decided in, and (on the quota screen) any sign that the "send to
a link" action does not apply to vendor respondents.

**What is new: a list of rules on the survey** (Programming → Exit Redirects). Each rule reads as a sentence:

    If the respondent [comes from the vendor ☑ Acme ☐ Bravo]  and leaves as [☑ Completed ☐ Screened out ☐ Quota full ☐ Terminated]
    send them to [ https://… ]

- **Who:** a vendor (ticked from the study's vendors), a hidden value passed on the link (one value or several), or
  an answer to a single-answer question. Several values can be ticked. For anything else, "custom condition…"
  opens the ordinary condition editor for that one rule.
- **Leaves as:** one or more ways of leaving; none ticked means every one. With "Quota full", the quotas it is for
  can be ticked (none ticked: any quota).
- **Link:** checked as it is typed (must be a full https:// or http:// address); can carry values
  (`{{ed.rid}}`, `{{response.id}}`).
- **Priority:** the list is the order. ↑ ↓ or drag. **A default for everyone else** is a rule with no condition,
  added with one click; the screen says so if it sits above a rule it would hide.
- **Checks** before fieldwork: no link, not a web address, a quota that no longer exists, a hidden value the survey
  does not have, a vendor not on the study, a vendor that signs its links (a rule would skip the signature), a
  rule that can never be reached.
- **Try it:** pick a vendor, a way of leaving and the hidden values the rules use, and see the link and the reason.

**The order, which is all of the conflict handling** (one function, `resolveExit`, called by the respondent app at
every end and by "Try it"):

1. the redirect rules, top to bottom: the first that is on, is for this way of leaving, whose condition holds, and
   whose link is a usable web address;
2. the respondent's vendor's own link for this way of leaving;
3. what the end itself says: the quota's over-quota link, or the link on the end of the survey;
4. nothing: the end message.

**Vendor redirects and quota redirects are separate.** A rule for "Completed" never touches a full quota. A full
quota does what the quota says unless a rule is written for "Quota full", and then that rule wins because it is the
more specific instruction. The quota screen now lists who its full-action applies to: rules for quota-full first,
each vendor's own quota-full link, then everyone else.

**No unintended redirects.** A survey with no rules routes exactly as before (the definition does not even gain a
field). A Redirect element in the Survey Flow and a skip rule that jumps to an address are the survey's own routing
and are never rerouted. A respondent with no vendor and no matching value matches no rule and gets the default.

**Link safety.** A rule's link is followed only if, after its values are filled in, it is an absolute http(s)
address with a host and no embedded credentials. `javascript:`, `data:`, a bare path, or an address taken from a
value that turns out empty or hostile is treated as "this rule has no usable link": the next rule is tried, and
"Try it" shows the reason.

Also: the preview of the respondent app can now be told how full the quotas are (it already could for List Fill
counts), so a full quota can be walked through without a database. Nothing else in the respondent app changed; the
routing itself is in the engine, which it already called.

Files: schema `ExitRule`, `SurveyDefinition.exitRules` (optional); engine `exitRules.ts` (new), `flow.ts` (the
exit hook), `quotaMatrix.ts` (`setValuesOn`, multi-value filter); Studio `ExitRulesPanel.tsx` (new) and its tab,
`QuotaMatrixBuilder.tsx`; runtime `preview/page.tsx`; `scripts/exit-rules-test.mjs` (new),
`scripts/quota-visual-test.mjs`. No migration.

**Not done**

- **Not run against a deployed survey or a database.** The journeys were walked in the respondent app's preview
  (the real runner, the definition the Studio produced, links shown as "would redirect to" and not followed), and
  through the flow engine in tests. No live link was followed, no response was saved, no vendor received a
  respondent. A signed vendor exit (`/api/panel/exit`) was not exercised with rules.
- **"Authenticated respondents".** A rule reads what the survey knows about a respondent at the end: values from
  the link and answers. Respondents who sign in to take a survey (the portal) were not walked through; nothing in
  the routing depends on being signed in, but that path was not run.
- **Server-side enforcement.** The redirect is decided in the respondent app by the engine, as every existing
  redirect is. A link is validated before it is followed; there is no separate allow-list of domains.
- **Sample filters as a named thing.** The product has vendors and hidden values; a rule can read either, or any
  condition through "custom condition…". There is no separate "sample filter" object to pick from.
- **Rules cannot change the outcome** (turn a screen-out into a complete, or end a respondent who was not ending):
  they only choose the link at an end. "If the respondent does not qualify, do X" is the survey's screening
  (skip rules, quotas), and a rule can then be written for "Screened out".
- **"Try it" does not set answers**: a rule that depends on an answer is shown as not applying there.
- **Multi-select and number questions** cannot be picked as a rule's "who" in the simple choice (use the custom
  condition).
- **Per-cell quota actions and a per-quota message** are still not built (0392's list); a rule can now name the
  quota, not the cell.
- **Quota Builder:** everything on 0392's "Not done" list still stands except the one-value filter.
- The Help text that describes where things are was not checked for the new tab beyond the menu list it reads.

## Quota counts from a total, a cross-tab you can type totals into, and paste from Excel (26 December, 0394)

The owner asked how the quota screen could be easier, and to build what would matter most. Three things, all about
the same step: getting the counts in. Before this a quota of forty cells was forty numbers typed one by one.

**1. Fill the counts from a total.** Above each table: "Total completes" and, per question, the share of each
ticked answer in percent. "Fill N counts" works every count out so that they add up to the total exactly (a row's
part is the product of its answers' shares; the units rounding leaves over go to the rows that lost most). 500
completes, 40 / 60 by gender and 10 / 20 / 30 / 40 by age gives 20, 40, 60, 80, 30, 60, 90, 120. The shares shown
at first are the ones the table's counts already imply, so an existing quota reads back as its own split. "Equal"
sets a question's answers to equal shares. Shares that do not add to 100 are used as proportions, and the panel
says so. Only ticked rows counted in completes are filled; unticked rows, percent cells and cells written in
Advanced Logic are left alone.

**2. The cross-tab is the first view, and its totals can be typed.** A table with two questions (or one grid
question) now opens as the cross-tab: one question down, one across, a tick and a count in every box. Each row
total, each column total and the grand total is a box: type a number and press Enter, and the counts in that row,
column or table are rescaled to add up to it, keeping their proportions (100 / 50 retyped as 300 becomes
200 / 100; counts that were all zero share it equally). "Rows" is one click away and is still the view for one
question or three and more.

**3. Paste from a spreadsheet.** A block of numbers copied from Excel or Google Sheets and pasted onto any count
box lands from that box, right and down, in the cross-tab; in the row view a column lands down the rows. A number
that falls on an unticked box or past the edge is not used, and the screen says how many were not: a paste never
ticks a row or adds a cell. A cell that is not a whole number changes nothing. Pasting a single number is an
ordinary paste.

**Also:** one sentence above each table says what the quota is ("500 completes across 8 of 8 combinations of
Gender × Age group", with what has been collected and how many cells are full); and search, the show filter and
the per-question filters are hidden for a table of six rows or fewer, where there is nothing to find.

Nothing is stored for any of this: all three write the count of existing cells and nothing else. No cell's id,
name or condition changes, so counters are untouched.

Files: engine `quotaMatrix.ts` (`distribute`, `sharesOf`, `spreadTotal`, `spreadOver`, `parseCountBlock`,
`applyCountBlock`); Studio `QuotaMatrixBuilder.tsx`, styles; `scripts/quota-visual-test.mjs`. No migration, no
route, no runtime change.

**Not done** (the rest of the list given to the owner)

- **Ready-made starting points** ("Gender × Age" in one click).
- **Fix-it buttons on warnings**, and adding the quota check automatically when the first cell is made.
- **Number ranges typed in one go** ("18-24, 25-34, 45+").
- **Pace** ("fills in about two days").
- **Pasting names or whole rows**: a paste carries counts only. Row and column headings copied along with the
  numbers are skipped as non-numbers, which shifts nothing but also matches nothing by name: the block lands by
  position.
- **Copying the table out** to a spreadsheet.
- **A split that differs by row** (40 % of men are 18–24 but 20 % of women): the panel's split is one per
  question. Different rows are set by typing the row totals, or by pasting.
- **Percent cells** are not filled by the total; they keep reading the quota's target total.
- **The paste was tested by sending a paste event** with tab- and line-separated text to the box in Chromium. A
  real copy from Excel or Google Sheets on Windows or a Mac was not tried here; they put the same plain text on
  the clipboard, but that was not verified with those programs.
- Not tested with real respondents or a database; this patch changes how counts are typed, not how they are
  counted.

## The place survives a refresh, a survey opens straight into the workspace, and vendors are set up on a form (27 December, 0395)

Three things from the owner's brief. No migration.

### 1. Navigation: the place is kept

**Root cause.** The Studio read `?tab=` once when it loaded and kept the current tool in memory only. Nothing
wrote the tool back to the address, so a refresh re-read the address the survey had been opened with, which was
Programming → Questions. Views inside a tool (the Quota Logic Builder, the Data manager, a Translation tab) were
never in the address at all.

**Now the address is the place** (`lib/nav/place.ts`, `usePlace.ts`):

- Choosing a tool writes `?tab=<tool>` as a new history entry. Refresh, a copied link, Back and Forward all land
  on it. Back steps through the tools visited.
- The view inside a tool is `?sub=<view>`, written without a history entry (Back leaves the tool; it does not
  replay every view looked at). Choosing another tool drops it, so one tool's view never leaks into the next.
  Wired for: Quotas (dashboard / Logic Builder), Data (responses / manage / quality), Variables, Translation (its
  eight views), Recruitment, Branding. Qualitative keeps its own `?qual=` and now writes it.
- Outside a survey: the Admin tabs, Admin → Billing tabs, the Security log's view and the Data Analytics tab are
  written to the address the same way.
- The working mode (`?mode=`) was already in the address and is kept when the tool changes.
- An address that names a tool or view that does not exist opens the default, without an error.

### 2. Opening a survey goes straight to work

A bare project address (`/studio/<id>`: the project list, a link in an e-mail, a breadcrumb) used to stop at the
Project Overview, where "Open programming" had to be pressed. It now opens the workspace directly: at the place
that person last worked in that survey (remembered in a cookie, the last twenty surveys), or at Programming →
Questions the first time. The Project Overview is still there, one click from the workspace's header
("Overview", `?overview=1`), and its own buttons are unchanged. Links that name a tool behave as before.

### 3. Vendors are set up on a form, with previews and a test

**What existed.** A vendor record (`def.panels`), the rule that a vendor's respondent leaves by that vendor's own
link, and (since 0393) redirect rules. A vendor could be ADDED only by pasting its four links into Intelligent
mode; there was no form, no way to edit one, and nothing that showed what a link becomes.

**The tab is now "Vendors & Redirects"**: Vendors on top, Redirect rules under them.

- **Add a vendor** by typing its name. It gets an identifier, unique on the study (editable).
- **The survey link to give the vendor** is shown with what to add (`?rp=acme&rid=[RID]`), with Copy.
- **Return links**, one per way of leaving (Completed, Screened out, Quota full, Terminated), each with its own
  address: vendors do not share a URL shape. Under each box: what it becomes for a test respondent, or what is
  wrong with it (not https, not a public address, a value the vendor does not send). Or paste all the vendor's
  links at once and they are told apart and filed (the existing reader).
- **Values in a link:** `{{pid}}` the respondent's id, `{{vendor}}` the vendor's own identifier (new),
  `{{outcome}}`, and any extra value mapped under "Values on the link" (for example `{{wave}}`), which is then
  captured from the survey link and carried back. The id parameter's name is editable there too.
- **Edit, switch off, remove.** Changing an identifier moves the redirect rules written for it and says that a
  link already handed out carries the old one. Removing a vendor changes no other vendor.
- **Test table:** every vendor, a respondent from no vendor, and a link carrying an identifier nobody has, by every
  way of leaving: where each goes (vendor's link / redirect rule / survey's own link / no redirect) and the
  address. One line above it says whether every vendor's respondents have somewhere to go, and names the cases
  that do not. It calls the function the respondent app calls; nothing is sent and nothing is recorded.
- **One dynamic rule for several vendors** is a redirect rule whose link carries `{{ed.rp}}` (the identifier) and
  any other value from the survey link: `https://hub.example/out?vendor_id={{ed.rp}}&resp={{ed.pid}}`.

**How a value reaches a link, exactly.** In a vendor's own link, a value from the survey link is first cleaned of
characters no id carries (spaces, `&`, `/`, accents: the entry rule that was already there), then URL-encoded. In
a redirect rule's link, a piped value is URL-encoded as it is. In neither can a value on a survey link change the
host or add a parameter. A vendor link that is not usable sends nobody anywhere; it is never replaced by another
vendor's.

**Missing and unknown identifiers.** A known vendor without the respondent's id: the vendor's link, with the id
empty. An identifier no vendor has, or none: nobody's respondent, the fallback (a default rule, the end's own
link, or the end message). A respondent whose link carries a vendor's id parameter but a wrong identifier is still
taken as that vendor's (the existing rule).

Files: engine `vendorEdit.ts` (new), `panels.ts` (`{{vendor}}`); Studio `VendorsPanel.tsx` (new),
`ExitRulesPanel.tsx`, `lib/nav/place.ts` (new), `usePlace.ts` (new), `Studio.tsx`, `app/studio/[id]/page.tsx`,
the panels and pages listed above; `scripts/vendors-test.mjs`, `scripts/nav-persistence-test.mjs` (new).

**Not done / limits**

- **The straight-to-work opening and the remembered place were not run in a browser.** They are decided on the
  server for a real project, which needs a database and a signed-in session, neither of which exists here. The
  rule is unit-tested (`place.test.ts`: named tool, overview by name, last place, first time, a malformed or
  hostile cookie). The refresh / Back / Forward behaviour WAS run in a browser, on the sandbox.
- **The remembered place is per browser** (a cookie), not per account: another device starts at Questions.
- **Views not yet in the address:** the collaborators dialog's tabs, the flow canvas's zoom, the response detail's
  tabs, sub-views inside Qualitative's tabs, which quota or list is expanded, scroll position, and unsaved text in
  a box. A refresh keeps the tool and its main view, not every pixel.
- **Unsaved changes on refresh** are handled as before (the autosaved draft); this patch does not change that.
- **Signed vendor links** (a vendor whose links carry a signature) are still set up in Intelligent mode or the
  panel settings; the form shows the links but not the signing options, and was not tested with one.
- **Completion codes** shown to respondents instead of a redirect are not on the form.
- **The published survey link** is not shown in full on the vendor card (it says what to add to it); the sandbox
  has no published link and the real one was not available here.
- **Journeys were walked in the respondent app's preview**, where a redirect is shown and not followed. No live
  link was followed, no response saved, no vendor received anyone.
- **Responsive:** the Vendors form has a single-column rule under 700 px that was not looked at in a browser.
- **A pre-existing failure, not from this patch:** `dashboard-overview-test.mjs` stops at an assertion about the
  order of two chips in the menubar (the theme switch now sits between them). Everything before that line passes,
  including the overview link this patch changed for real projects.

## The question library is trimmed to what is used, and the address question suggests as you type (28 December, 0396)

The brief: "simplify and clean up the question type library while retaining all other existing functionality"
and "implement Google Maps-style address autocomplete and search". Three things were asked of the product owner
before starting, and answered: "Icon List" under Multi Select means both Icon Multi-Select and List Multi-Select;
Numeric, Text and Dropdown Matrix stay when the Mixed-Type card goes; address data comes from OpenStreetMap-based
services, not Google.

### 1. Seventeen types withdrawn from the library

| family | withdrawn |
|---|---|
| Single Select | Button Select, List Select, Statement Choice, Respondent-Specific Options (it sat under Radio Button) |
| Multi Select | Button Multi-Select, Image Multi-Select / Image Grid, Icon Multi-Select, List Multi-Select, Multi-Item Carousel |
| List / Form Fields | the whole family: Open Text List, Numeric List, Dynamic List, Editable Table |
| Grid / Matrix | Mixed-Type Matrix (Composite), Matrix with Randomized Rows |
| Slider Matrix | Multi-Attribute Slider (it sat under Slider Matrix) |
| Carousel | Single-Item Carousel |

**How.** One new flag on a registered type, `withdrawn`. A withdrawn type cannot be chosen: the picker, the type
list on a question, the bulk "Change type" list in the grid view and the generated reference page leave it out
or mark it. Nothing is deleted and nothing is redirected: the type stays registered, so a question that has it
keeps its renderer, its answer shape, its editor, its export columns and its import mapping. This is different
from the earlier "retired" types, whose stored id is rewritten to a survivor when a survey opens; a withdrawn
type has no survivor, so its id is left alone.

**What a programmer sees on an existing question of a withdrawn type.** The type list names the question's own
type (it is not replaced by the first type in the list), the family list still names List / Form Fields for a
list question, and a note says the type is no longer offered for new questions and that changing away from it
cannot be undone by choosing it again.

**What was kept because it was not named.**

- Numeric Matrix, Text Matrix and Dropdown Matrix were starting points under the Mixed-Type card. They are now
  cards of their own under Grid / Matrix.
- Contact Form and Conditional Form were starting points of Open Text List, shown in the form family as
  "creates a Open Text List". They are now plain cards there.
- **Custom Form is offered again.** It had been folded into Open Text List as a duplicate. With the list family
  withdrawn there would have been no way to start a plain form, and the brief says form fields remain available
  separately, so the form family now offers Custom Form, Contact Form, Repeating / Nested Form and Conditional
  Form. Custom Form is the same question as Open Text List (same base type, renderer and answer shape).
- Matrix randomisation itself is untouched: "Matrix with Randomized Rows" was Single-Select Matrix with the
  randomise-rows setting on, and that setting is still on every grid.
- Option show-when logic is untouched: "Respondent-Specific Options" was Radio Button with an instruction line.

**Also corrected while there.** The grid view's bulk "Change type" list offered every registered type, including
the ones retired months ago. It now offers what the picker offers.

### 2. Address Search: suggestions while typing

**Why it "was not working".** The address question only looked anything up when the respondent pressed Search,
and only when an address service is set up on the respondent app (`GEOCODE_API_URL`). With none set up it keeps
the typed text and says the lookup is not available. Whether production has one set up cannot be seen from
here; the behaviour described matches none being set.

**What it does now.**

- Suggestions appear under the field when the respondent pauses (350 ms), from three characters: the start of
  a street, a place, or a postal code on its own. Each suggestion shows the address and, on a second line, its
  postal code, city, region and country.
- Choosing one (click, tap, or ↓ ↑ then Enter) stores the full address, its parts (street line, city, region,
  country, postal code) and the coordinates, and shows the pin. Esc closes the list. The field is a combobox for
  screen readers and the number of matches is announced.
- The typed text is always the answer, chosen or not, so an address the service does not know is still
  collected. Suggestions stay quiet when nothing matches; pressing Search says so.
- **Countries.** A new setting on the question, "Limit address suggestions to countries" (two-letter codes).
  Suggestions stay inside them. With exactly one country, a postal code typed on its own is asked as that
  country's ZIP / PIN code first, then as free text. The limit is read from the question on the server, never
  from the respondent's page.
- **Fewer requests.** One request per pause, not per key; a reply for text the respondent has since changed is
  discarded; text already looked up in the question is not asked again; the server remembers recent lookups for
  ten minutes; a session is capped at 120 lookups in ten minutes on a server instance.
- **A defect fixed on the way.** Retyping an address after choosing one dropped the coordinates but kept the
  earlier city, region and postal code beside the new text, so an export could pair a new street with the old
  postal code. Retyping now keeps only the text.

**Two request styles, both OpenStreetMap data** (`packages/engine/src/addressSearch.ts`, tested there): Nominatim
style (the existing one, which the hosted search-as-you-type endpoints also answer in) and Photon style. Two new
optional settings on the respondent app: `GEOCODE_API_STYLE` (`nominatim` / `photon`; read from the address when
blank) and `GEOCODE_SUGGEST` (`on` / `off`). Against the public `nominatim.openstreetmap.org` suggestions are off
unless forced on, because its usage policy forbids search-as-you-type; there the respondent presses Search.

**Cost.** Every lookup that reaches the service is metered as one address lookup, as before. Suggestions mean
several lookups per address instead of one.

Files: schema `variants.ts` (`withdrawn`, `offeredParentOf`, `pickerFamilyOf`), `question.ts`
(`addressCountries`); engine `addressSearch.ts` (new), `surveyActions.ts`, `questionShape.ts`, `capabilities.ts`;
renderer `variants/geo.tsx`, `styles/questions.css`; runtime `lib/geocode.ts`, `app/api/geocode/route.ts`;
Studio `VariantPicker.tsx`, `variantConfig.tsx`, `PropertiesPanel.tsx`, `grid/GridView.tsx`; `.env.example`;
`scripts/library-review-test.mjs` (new).

**Not done / limits**

- **No real address service was called.** There is no network to one here. Everything in a browser ran against
  the built-in test provider (six fixed places). The requests built for the two styles and the reading of their
  answers are unit-tested against the shapes those services document; whether a particular host answers
  exactly so, how good its suggestions are for house numbers, and how well it knows a given country's postal
  codes are **Not Tested**. Photon in particular: the country limit is applied to its answers after the fact,
  and only English, German and French are sent as a language.
- **Not "Google Maps-style" in quality.** By decision the data is OpenStreetMap's. Suggestion quality for
  house-number addresses and for postal codes varies by country and is below Google's in many.
- **Nothing was set up on production.** An address service address (and key, if the host needs one) has to be
  added to the respondent app's settings by the owner before suggestions appear for real respondents.
- **The Studio preview does not suggest.** A preview may only use the test provider, as before; a test link
  uses the real one.
- **The assistant can still make a withdrawn type when asked for it by name** (for example "numeric list",
  "editable table", "mixed matrix"). Those names are also how an import or an outline of an existing survey
  names such questions, and the base types have no other variant. "text list" and "form fields" now make a
  Custom Form. Importing a Qualtrics or Word file still produces Open Text List questions where the source has
  one.
- **Survey templates and saved library items** that contain a withdrawn type still insert it; they were not
  searched for.
- **The grid view's "Change type" list** was changed but not exercised in a browser; it is type-checked.
- **Text / Open End says 5 in the family list and shows 4 cards.** Found while testing, there before this
  change, left as found.
- **Older browser suites.** `picker-taxonomy-test.mjs` and `variants-g1-test.mjs` stop at checks about the Text
  family's picker that predate this change (Email, Rich Text). `oct07-review-test.mjs` stops at a label-spacing
  measurement on the open text list (44 px against a 40 px limit); whether it stopped there before this change
  was not established. Their later sections did not run.
- **Not run:** a real phone; a screen reader; any deployed survey; any database; the metering of a suggestion
  against a real wallet (the route's metering call is the existing one, with the mode recorded).

## Results for the interactive question types, and quality checks written for a type (29 December, 0397)

The question-type audit of 28 December found that Image Hotspot, Video Hotspot / Annotation and card sorts
collected data no analysis could read (the dataset classed them "complex", which every general analysis skips),
and that no quality rule looked inside a ranking, a constant sum, a choice task, a click or a recording. This is
the first part of its P0 list. The Text Highlighter is the second part and is not in this patch.

### 1. Image Hotspot: areas of interest and the click map

- **Areas of interest.** In the question's settings, named rectangles are drawn on the image by dragging
  (`settings.areas`, percentages of the image: the units the clicks are stored in). Up to 30. They read the
  stored clicks and are not part of the answer, so they can be drawn, moved or renamed after fieldwork.
- **Variables.** Each area gives `VAR_A_<code>` (1 clicked inside / 0 not) and the question gives `VAR_FIRST` (the
  area of the first click, or "outside"). They are ordinary coded variables: crosstabs, significance tests,
  filters and exports read them with nothing new. Where areas overlap, a click belongs to the smallest one.
- **Click map** (a new analysis). Per area: respondents who clicked there and their share, clicks, share of all
  clicks, share of first clicks; then "outside every area". The chart draws the image with a density layer, every
  click (first clicks ringed) and each area outlined with its share. Without areas the picture and the density
  are still produced. Above 4,000 clicks the picture draws a sample and says so; the table counts them all.

### 2. Video Hotspot / Annotation: the reaction timeline

A new analysis. The video is cut into steps (about 30 by default, or a number of seconds); per step and reaction,
the taps and the share of respondents who reacted (a respondent counts once per step however often they tapped).
Then the peak moment per reaction. Reactions timed after the end of the video, and reactions whose code the
question no longer has, are left out and counted in a warning. The reaction counts (`VAR_N`, `VAR_<code>_N`) are
now numeric variables that general analyses read.

### 3. Card sort: which cards go together

A new analysis for any question that sorts items into named piles (Sortable Cards, Drag into Buckets, a swipe
deck, a categorisation). Three views of the same answers: cards by pile, the similarity matrix (for each pair,
the share of respondents who put both in the same pile), and average-linkage clustering of it, shown as a
dendrogram with the cards named and as a suggested grouping, each group labelled with its most common pile.

### 4. Eight quality rules written for a question type

| Rule | Fires when |
|---|---|
| `ranking.display_order` | rankings are handed back in exactly the listed order (questions with a shuffled list are not checked) |
| `allocation.lazy` | every constant sum is all on one item, or an exact even split |
| `choice.same_position` | the same screen position is chosen in nearly every conjoint or MaxDiff task |
| `choice.always_none` | "none" in every conjoint task (shown, does not move the verdict) |
| `click.repeated_point` | every click of an image on one spot, or the same spot first on several images |
| `click.dead_centre` | a click on the exact centre of an image |
| `media.rapid_taps` | a burst of video reactions inside one second |
| `recording.empty` | a recorded answer too small to hold one, or transcribed to nothing |

Where one occurrence can be a real opinion (one ranking in listed order, one allocation on one item, one centred
click) the flag is shown and costs quality but does not move the verdict; it counts when it is the habit across
questions. Each rule has thresholds per strictness, can be switched off, and can be limited to questions, like
every other rule. Card sorts and swipe decks are grid questions and were already read by the straight-lining
rules; nothing was added for them.

**Also changed.** The simulated test answer for an Image Hotspot was the exact centre of the image; it is now off
centre, since the centre is what the new rule reads as a script.

Files: engine `clickAreas.ts` (new: areas, typed readers for clicks and reactions), `flatten.ts`, `variables.ts`;
schema `question.ts` (`areas`), `quality.ts`; analytics `analyses/interaction.ts` (new), `types.ts`, `dataset.ts`,
`recommend.ts`, `questionChart.ts`; quality `rules/interactive.ts` (new), `catalogue.ts`, `engine.ts`; Studio
`variantConfig/hotspot.tsx` (areas editor), `charts/Chart.tsx` (click map, named dendrogram leaves),
`AnalysisBuilder.tsx`; `scripts/interactive-results-test.mjs`, `scripts/click-areas-test.mjs`,
`scripts/lib/fakeAnalytics.mjs` (new).

**Not done / limits**

- **The Text Highlighter is not in this patch.** It is the remaining P0 item.
- **Nothing was run against a database or a deployed survey.** The analyses were run in a browser through the
  real builder over an in-memory backend that uses the real engine; the SQL routes were not exercised.
- **The click map in PowerPoint, Word and PDF reports was not checked.** Those exports turn charts into pictures
  or tables by their own code, which was not changed; a click map there is expected to fall back to its table.
- **Time to first click is not measured.** Clicks are stored without a time. First-click *area* is reported.
- **Areas are rectangles.** No polygons or circles.
- **The video's length is not stored on the question.** The timeline takes the latest reaction as the end unless
  the length is given in the analysis options, and says so.
- **Draw-on-Image has no report yet** (P1 in the audit); its pin and stroke counts are now numeric variables.
- **Card sort is for closed sorts.** Open and hybrid sorts (respondent-named piles) are P1.
- **MaxDiff position is checked only when the design has one version.** With several, which item sat where
  depends on the version shown, and the rule does not guess.
- **The quality rules were tested on constructed answers, not on fielded data.** Their thresholds are starting
  points; how often they fire on real respondents is unknown. No rule was added for video duration because the
  stored answer carries a file size, not a length.
- **The new rules have no entry in the Studio's quality settings beyond the generic rule list**, which is built
  from the catalogue; that screen was not opened.
- **The analysis picker lists every "complex" variable** for the three new analyses, including conjoint and
  MaxDiff questions; choosing the wrong one is refused with a sentence saying what the analysis needs.

## Text Highlighter: a new question type, through every stage (29 December, 0398)

The second part of the question-type audit's P0 list, and with it the list is complete. The audit's rule was that
a type is offered in the library only when every stage knows it; this section follows that list.

**What it is.** The researcher gives a passage (a concept, a claim, ad copy). The respondent marks the words or
sentences that stand out, optionally saying what each mark means (Like / Dislike, or the researcher's own tags)
and why. It is ONE type for what other tools list as five (text highlighter, tagging, annotation, clickable
text, sentiment selection): they store the same thing and differ in three settings.

| Stage | What exists |
|---|---|
| Library | "Text Highlighter" under Text / Open End; arrives with a placeholder passage and Like / Dislike |
| Programming | Settings: the passage (with a live count of words and sentences), a tap marks a word or a sentence, a comment per mark off / optional / required, the "nothing stands out" choice and its wording, each tag's direction (liked / disliked / neither). Tags are the question's options, up to eight |
| Respondent | Each word is a control. Tap to mark, tap again to unmark, tap with another tag chosen to re-tag; with a mouse, press and drag across words. Enter / Space and ← → on a keyboard; each word announces its state. Comment boxes quote the words they are about. Clear all. Tested at phone width by touch |
| Validation | Required means something marked or "nothing stands out"; minimum and maximum marks; a comment on every mark when comments are required. Display logic, piping into the question text and randomisation of tags work as for any question |
| Storage | `{ h, marks: [{ s, e, tag?, note? }], none? }`: word positions in the passage (never characters or pixels), and a hash of the passage as shown |
| Variables and export | `_N`, `_WORDS`, `_TEXT` (the marked words), `_NOTES` (words: comment), `_JSON`, `_STALE`, `_<tag>_N` per tag, `_S1`… a 0/1 per sentence (first 60). The dictionary and the data file are tested to name the same columns; every export format reads them from there |
| Testing and preview | Renders in the preview; the simulated respondent gives a valid answer |
| Cleaning | Marks outside the passage, with an unknown tag, or overlapping an earlier mark are dropped on read. New quality rule `highlight.everything` (nearly the whole passage marked) |
| Statistics | New analysis "Highlighted text": per sentence and per word, the share of respondents who marked it, in all and per tag; net = liked minus disliked; the most highlighted words; the comments with their words |
| Crosstabs | The sentence flags are ordinary coded variables; the marked words and the comments are text variables a theme analysis reads |
| Reporting | New chart: the passage itself, each word shaded: green where liked more than disliked, red the other way, grey where as often both, deeper the more respondents marked it. Also bars by sentence |
| Assistant | The type has a name the assistant's actions accept ("text highlighter", "text tagging", "text annotation"); the analysis returns its findings as insight sentences, which is what the assistant reads |

**Two decisions worth knowing.**

- **"Nothing stands out" is an answer.** Without it, somebody who read the passage and marked nothing looks the
  same as somebody who skipped the question, and every percentage would be of people who marked something. With
  it they are in the base. It is on by default and can be removed.
- **An edited passage does not move old answers.** Each answer carries the hash of the text it was given against.
  If the passage is changed after fieldwork starts, earlier answers are flagged (`_STALE`), left out of the
  word-level results and counted in a warning, instead of landing on different words. The Studio says so beside
  the passage.

Files: engine `textHighlight.ts` (new: the cut into words and sentences, the hash, the answer's rules, the
columns), `validate.ts`, `flatten.ts`, `variables.ts`, `questionTypes.ts`, `questionShape.ts`, `pipeCatalog.ts`,
`surveyActions.ts`; schema `question.ts`, `variants.ts`, `quality.ts`; renderer `variants/highlight.tsx` (new),
`styles/questions.css`; Studio `variantConfig/highlight.tsx` (new), `charts/Chart.tsx` (shaded passage),
`AnalysisBuilder.tsx`, `lib/copilot/review.ts`; analytics `analyses/interaction.ts`, `dataset.ts`, `types.ts`,
`recommend.ts`, `questionChart.ts`; quality `rules/interactive.ts`, `catalogue.ts`; templates `simulate.ts`;
`scripts/text-highlighter-test.mjs` (new).

**Not done / limits**

- **Not run against a database or a deployed survey.** The respondent screen ran in the respondent app's preview
  and the analysis in the workspace over an in-memory backend with the real engine.
- **Touch was tested as taps in an emulated phone, not on a real phone.** Marking a run of words by dragging is
  mouse-only by design (a finger drag scrolls); on touch each word is tapped. A real screen reader was not used;
  the roles, labels and announcements are in place and were read from the page.
- **Languages without spaces.** Chinese, Japanese and Thai are cut into words by the browser's own word
  segmenter. The respondent's browser and the server must cut the same way for positions to agree; that was
  tested on one Japanese sentence in Node only. Treat such passages as **Not Tested** until tried in the
  browsers respondents use.
- **Right-to-left text** (Arabic, Hebrew) was not tried.
- **The passage is plain text.** Markup is removed; bold, images or links inside the passage are not shown.
- **Free ranges inside a word, and overlapping marks, are not possible.** A word carries one tag.
- **Import.** No import adapter maps a highlight question from Qualtrics or a Word file to this type.
- **Report exports.** The shaded passage in PowerPoint, Word and PDF was not checked; as with the click map it is
  expected to fall back to its tables there.
- **The shaded passage wraps by estimated letter widths**, not measured ones, so that it is the same in the
  browser and in an exported picture; long passages shrink to fit and may become small. Not tried beyond a short
  passage.
- **Co-highlighting** (which phrases are marked together) from the audit's list is not computed.
- **Translation of the passage.** The passage is a setting, not a translated text field: in a multi-language
  survey every language shows the same passage. This needs the localisation module to carry the passage per
  language, with a hash per language, and is not done.
- **The quality rule was tested on constructed answers**, as the others in 0397.

## The audit's P1 list: first-click and five-second tests, tagged clicks, image marks, open card sorts, ranking agreement, the interactions file (29 December, 0399)

Six items, all on top of what 0397 and 0398 put in place. No new question type: each is a setting, an analysis
or an export of a type that exists.

### 1. Image Hotspot: time, tags, and a first-click test

- **Time.** Each click now stores the seconds from the image first being shown to the click (the respondent's
  own clock). `VAR_<i>_T` per click and `VAR_FIRST_T`. Answers collected before this have no time and are left
  out of the medians, with the count of timed answers shown.
- **Tags** (the audit's "image attribute mapping"). The question's options, when it has any, are what a click can
  mean: the respondent chooses Like / Dislike / … and then clicks; pins take the tag's colour. `VAR_<i>_TAG` and
  `VAR_TAG_<code>_N`. The click map gains "What the clicks mean, by area". Up to eight; none is a plain click.
- **First-click test.** One of the areas of interest can be named the right place to click. `VAR_HIT` is 1 when
  the first click fell in it. The click map gains success rate and the median time to first click, overall,
  when right and when wrong.
- **Keyboard clicks** are marked (`k`), because the keyboard's marker starts at the centre of the image and the
  quality rule `click.dead_centre` (0397) would otherwise read a keyboard user as a script. It now ignores them.

### 2. Timed stimulus (a five-second test)

A setting on any question, in its Timer section: show the question's pictures and videos for N seconds. They are
then hidden and the respondent is told they were shown; the question stays. It covers media inserted in the
question text and the older media field. The clock is kept for the page session, so going to another page and
back neither restarts it nor shows the media again.

### 3. Draw-on-Image: the image marks analysis

Draw-on-Image gets the same areas-of-interest editor as a click question, and a new analysis: per area, the
respondents who marked it, pins, strokes and comments; the comments listed by area; and the picture with every
pin and stroke drawn on it. A pin belongs to the smallest area containing it; a stroke to each area it passes
through.

### 4. Card sort: open and hybrid

"Who makes the piles" on a card sort: closed (as before), open (the respondent makes and names the piles) or
hybrid (the researcher's piles, plus the respondent's own, up to 15).

- **Respondent.** Open and hybrid sorts use a different screen from the swipe deck: tap a card, then tap a pile
  or "New pile"; each own pile has a name box; a card is tapped again to move it; a pile can be removed, which
  sends its cards back. Nothing depends on dragging.
- **Stored** as before, one pile per card. A pile the respondent made is `own:` and the name they gave it, so the
  data file reads as what was done. An unnamed pile cannot be submitted.
- **Analysis.** The similarity matrix and dendrogram need nothing new (they ask only whether two cards share a
  pile). Piles respondents made are grouped by name with capitals, accents, punctuation and a plural s ignored;
  a new table lists them with how many respondents made each, the cards most often put there and the spellings
  merged. The suggested grouping is cut at the number of piles a typical respondent made.
- **A defect found and fixed on the way.** The page's tidy-up of selections that are no longer offered deleted
  every own pile the moment it was made, because an own pile is on no option list. It now leaves open and hybrid
  sorts alone; validation says in words when a card sits in a pile that does not exist.

### 5. Ranking: preference share and agreement

The ranking analysis gains a preference share per item (its part of all rank points, summing to 100) and
Kendall's W with Friedman's chi-square: how far respondents agree on the order, among those who ranked every
item.

### 6. The interactions file

A new download on the Data screen, shown when the survey has an interactive question: one row per image click,
video reaction, text highlight, image pin or stroke, and card placement, in one layout (respondent, question,
kind, sequence, position, seconds, code and label, area, word positions, the text, the comment).

Files: engine `clickAreas.ts`, `cardSort.ts` (new), `visibility.ts`, `validate.ts`, `flatten.ts`,
`variables.ts`, `questionShape.ts`, `questionTypes.ts`; schema `question.ts`, `variants.ts`; renderer
`QuestionRenderer.tsx` (click tags and time, the stimulus clock), `variants/card.tsx` (open sort),
`styles/questions.css`; Studio `variantConfig/hotspot.tsx`, `image.tsx`, `card.tsx`, `PropertiesPanel.tsx`,
`DataPanel.tsx`, `charts/Chart.tsx`, the responses route; analytics `analyses/interaction.ts`, `basics.ts`;
exporters `interactionLong.ts` (new); quality `rules/interactive.ts`; `scripts/p1-interactive-test.mjs` (new).

**Not done / limits**

- **The interactions download was not run through its route.** The file's content is unit-tested and the route
  and the button are type-checked; the route needs a database, which does not exist here.
- **Open sort: no dragging, and no screen for merging categories by hand.** Names are merged automatically by
  the rule above only: "Fruit" and "Fruits" become one pile, "Fruit" and "Sweet things" do not. A researcher who
  wants to merge those has to recode in the data file. Synonym merging is not attempted.
- **Open and hybrid sort variables are text**, not coded, since respondents' pile names have no fixed list;
  crosstabs of a single card's pile are therefore limited to the analysis's own tables.
- **Time to click is the respondent's device clock** from the image appearing in the page, not from it finishing
  loading; on a slow connection the two differ.
- **The timed stimulus hides media; it does not stop a screenshot**, and it restarts if the respondent reloads
  the whole page. It was tested with a picture in the question text; a video was not tried.
- **Tagged clicks and first-click results were tested on constructed answers and in the preview**, not on
  fielded data.
- **Image marks: a stroke is reduced to at most 60 points for drawing**, and at most 1,500 strokes are drawn.
- **Kendall's W uses complete rankings only and is unweighted.** Partial rankings are left out of it.
- **Preference share is a share of rank points** (a Borda share), not a choice-model estimate.
- **Not done from the audit's P1 line on first click: a "five-second test" template** that adds the stimulus
  question and the recall questions together; the setting exists, the template does not.
- **Not run:** any database or deployed survey; a real phone; report exports of the new tables and pictures.

## The audit's P2 list: tree testing, dial rating, Q-sort, projective templates, MANOVA (29 December, 0400)

The third build from the question-type audit. Five of the P2 items are built; two are not, and are named at the end with the reason.

### 1. Tree Test — a new question type

A task and a text-only menu; the respondent clicks down to where they would look. It is its own base type (`tree_test`, variant `experimental.tree_test`, under Experimental / Behavioral) because its answer — a path through a tree — is stored by nothing else.

- **Set-up.** The tree is typed as indented lines (two spaces or a tab per level; Tab in the box indents). The Studio parses it as it is typed, counts the items, and lists them with a tick-box each for the right destinations. A give-up choice ("I can't find it") is on by default and its wording can be changed. A ticked destination that is no longer in the tree, a tree of fewer than three lines, and a tree with nothing indented are each named as a problem.
- **Respondent.** Only the top level shows. Opening an item shows what is under it and closes its siblings. "I'd find it here" on the open item is the answer; opening anything afterwards withdraws it. Every item is a button (44 px tall), so mouse, touch and keyboard work alike, and the open branch carries `aria-expanded`.
- **Answer.** `{h, path, chosen, gaveUp?, t}`: the tree's hash, every item opened in order, where the respondent stopped, and the seconds from the tree being shown.
- **Data file.** `_OUTCOME` (direct success, indirect success, direct failure, indirect failure, gave up), `_SUCCESS`, `_DIRECT`, `_FIRST` and `_FIRST_OK` (the top-level item opened first, and whether it leads to a right place), `_CHOSEN` (the place as "Help > Returns"), `_CLICKS`, `_SECONDS`, `_PATH`, `_STALE`. With no destination ticked there are no success columns, in the dictionary or the file.
- **Analysis `tree_test`.** Success, directness and give-up rates with Wilson 95% intervals and median seconds; the five outcomes; the first-click table; the destinations table, each marked right or wrong. Answers given against an earlier version of the tree are left out and counted.
- **Quality rule `tree.gave_up_unopened`**: gave up without opening a single item. **Interactions file**: a row per item opened and one for the answer.

### 2. Dial rating on a video

A third mode of Video Hotspot / Annotation (`timelineMode: "dial"`), beside Options and Tap.

- A 0–100 slider under the video, starting at 50, with the two ends worded by the researcher. Its position is recorded once per step of video time (1 second by default; 0.5, 2 or 5) **only while the video is playing** — moving it while paused records nothing. Watching a moment again replaces what was recorded for it. The respondent sees their own trace drawn under the dial.
- A sample is `{t, d, v?}` in the same list a reaction is; reactions and samples are read apart everywhere (reaction counts, the minimum / maximum reaction rules and the rapid-taps rule do not count samples).
- **Data file**: `_DIAL_N`, `_DIAL_MEAN`, `_DIAL_MIN`, `_DIAL_MAX`, `_DIAL_MOVES`, and the whole trace in `_JSON`. Only a question in dial mode has these columns.
- **Analysis**: the existing Reaction timeline, on a dial question, draws the mean position per step as a line with a 95% interval, names the highest and lowest moments, and says how many respondents have no trace and how many never moved the dial. Options: seconds per step, video length, clip.
- **Quality rule `media.flat_dial`**: a trace of at least 20 recorded moments (standard level) on one position.

### 3. Q-sort

- Drag into Buckets now has a **capacity per bucket** in its settings (the engine always read `meta.capacity`; nothing in the Studio set it) and a **Q-sort** tick: every bucket must be filled exactly to its capacity before the respondent can go on. A button sets the conventional flattened bell for the number of items and buckets there are (1 2 3 4 5 4 3 2 1 for 25 statements over 9 piles); the numbers stay editable, and the Studio says when they do not add up to the number of statements.
- A Q-sort's pile is a score in Analytics (a rating scale), whatever the end piles are called.
- Template `q_sort` (below) builds the whole thing.

### 4. Three method templates

`add_method_template` — through Intelligent Mode — gains `q_sort` (statements required, 5–60; piles odd 5–13, default by list length; `lowLabel` / `highLabel`), `sentence_completion` (stems required, 2–15: an open end per stem, one to a page, pages in random order) and `word_association` (stimuli required, 2–12: the first three words, the first required). Each adds its analysis-plan item (the mean pile score per statement; text themes). None invents its content: without the statements, stems or stimuli the action is refused with a request for them.

### 5. MANOVA

Analysis kind `manova` (Statistics): two to twelve numeric or rating outcomes and a grouping variable. Wilks' lambda, Pillai's trace, the Hotelling–Lawley trace and Roy's largest root, each with its F approximation, degrees of freedom, p and a multivariate η²; then a one-way ANOVA per outcome at the Bonferroni level, and the group means. Complete cases only, and the number left out is said. It refuses in words: one outcome, no grouping variable, a group with one case, too few cases, or outcomes that are linear combinations of each other. The statistics are checked against an independent implementation (numpy's general eigen-solver and scipy's F distribution) on three data sets.

**Not done / limits**
- **Marking up a respondent's own upload** (P2) was not built in this patch. (This entry first said the path to serve an upload back to its respondent "does not exist". That was wrong: the respondent app already serves a respondent's own file to the session that uploaded it. It is built in 0401, below.)
- **Consolidating the library** (P2) was not done, by the user's choice ("None for now").
- Tree test: one task per question (several tasks are several questions; there is no combined score). No path diagram ("pietree"). The tree's labels are not in the translation export — a multi-language survey shows the tree as typed. Changing the tree after fieldwork has begun sets the earlier answers aside (by design); the Studio warns but does not stop it. Not in any import format. Time is measured in the respondent's browser.
- Dial: records only where the browser plays the file itself. A YouTube or Vimeo embed, or a clip that fails to load, records nothing (the analysis counts those respondents). The trace is not overlaid on the video. Groups are compared by filtering and running it per group, not on one chart. On several clips the analysis shows one clip at a time. The step is the video's clock, so a respondent who scrubs forward leaves gaps.
- Q-sort: the by-person factor analysis and factor arrays of a Q-methodology study are not in Analytics — the data file has what they need. The respondent screen is the bucket sorter, not a pyramid grid: piles sit at most five to a row (nine piles are two rows), and on a phone they stack vertically. The bell button needs an odd number of buckets from 3 to 13.
- Templates: no picture-completion (speech bubble), brand personification or collage templates. The three templates are reached through Intelligent Mode's action; they were not added to the "New survey" starter picker.
- MANOVA: one grouping variable (no factorial MANOVA, no covariates). Box's M and multivariate normality are not tested, and the result says so. Tests are unweighted. It is not an analysis-plan method, so a plan cannot name it; it is run from the builder.
- The four capability entries are on the public capabilities page but not in the short brief the assistant reads every turn, which has a size cap; the assistant learns of the templates from the methods guide (its cap was raised from 10,450 to 10,750 characters) and of the tree test from the question-type catalogue.

## P0, P1 and P2 completed: the tree builder in every mode, the analyses, and the recorded limits (29 December, 0401)

The brief: go back over everything the three builds (0397–0400) recorded as not done or limited, remove what can be removed, and say exactly why for what cannot. "Region Mode" in the brief is read as the Studio's other modes; the tree builder was made to work in all of them.

### 1. The tree builder, in every mode

A tree test's menu was a text box. It is now built as a tree, and the same tree is reachable from every place a survey is programmed.

- **Studio.** `TreeBuilder.tsx`: one row per item — its label, a tick for "right destination", and move up, move down, out a level, in a level, add inside, remove. From the keyboard: Enter adds an item below, Tab / Shift+Tab moves it in / out, Alt+↑ / Alt+↓ moves it, Backspace on an empty label removes it. A second tab shows the same tree as indented text.
- **The ticks follow their items.** A destination's id is its position, so adding a line above one used to move the tick to its neighbour without a word. Every edit now goes through the engine's `editTree` (structure edits) or `retargetTree` (text edits), which carry the destinations along; a destination that was renamed or removed in the text is named as lost.
- **Architect** opens the same question editor, so it has the builder. **Grid**: the Options column reads "Tree · 8 items · 2 right destinations" and its cell editor is the builder, written in one undo step on Done. **Flow** shows routing only and has no question editor of its own; it opens the Studio's.
- **Intelligent Mode.** `create_question` / `update_question` take the tree as indented text or as a nested list, and the right destinations by id, by path ("Help > Returns") or by a label only one place has. A destination that names no place is refused by name. Two faults found and fixed on the way: a setting longer than 200 characters was dropped silently (so a real tree, or a highlighter passage, never arrived and the question kept its starting text); and the give-up choice, the dial's step and end labels, the Q-sort rule, the card-sort mode and the first-click target could not be set by action at all.
- **Study design** (the Builder's method library) now offers Tree test, Q-sort, Sentence completion and Word association, each with its research guide. The tree is entered as paths, one place per line ("Help > Returns"). They build through the same templates Intelligent Mode uses, so the two produce the same questions.
- **Translation.** Every item of the menu and the give-up choice is a string in the translation inventory. A translated copy of the question carries the hash of the tree as written, so an answer given in any language is read against the same tree.

### 2. The analyses

- **Tree test.** Several tree tests picked together give one line per task (success with its interval, directness, give-up, median time), the mean of the task rates, and how many tasks each respondent got right; then each task's own tables. Every task now also has a table of every item of the tree (share who opened it, share who chose it, indented) and the most common paths. A new column `_CHOSEN_ID` holds the chosen place's position.
- **Dial.** One line per group on one chart (option "One line per group"), with the groups' means side by side. Every clip that has positions gets its own trace table and a line in a summary. The clip's length is now stored on the question — the Studio reads it from the file — and the dial trace and the reaction timeline end there; an analysis option still overrides it.
- **Q-method** (new analysis `q_method`): the by-person factor analysis of a Q-sort. Correlations between sorts, principal components, varimax, the sorts that define each viewpoint, each viewpoint's statement scores (z) and the pile each statement would sit in, the statements that distinguish a viewpoint and the ones all share, and each respondent's loadings.
- **MANOVA.** Box's M test of equal covariance matrices is reported with its reading, replacing the note that it was not tested. `manova` is an analysis-plan method, with a sample-size rule.
- **Card sort.** Piles respondents made can be merged by hand in the analysis options ("Fruit = Sweet things, Snacks"), into a pile of the respondents' or one of the researcher's. Each card's pile is also written as a coded variable (`VAR_<card>_PILE`, spellings folded), so a crosstab, a filter or a test can read it.
- **Report exports.** PowerPoint and PDF draw a click map or a highlighted passage as bars and say so on the slide or page; with no bars to draw the PDF says where the picture is. Both are now built in a test.

### 3. Limits removed

- **Marking up a respondent's own upload** (the unbuilt P2 item). Draw-on-Image can take "the respondent's own picture, uploaded at <question>". The respondent app serves a respondent's own file back to the session that uploaded it, and that is what the screen uses. The marks analysis says each person marked their own picture and gives counts and comments, not a shared map.
- **Areas of interest can be ovals**, tested point by point (the corners of the box are outside).
- **Time to click** starts when the image has loaded, not when the question appears.
- **A timed stimulus stays hidden after a reload** (kept per response session in the tab's session storage, with a fallback when storage is unavailable).
- **A Q-sort's piles stay in one row**, in order, however many there are (the general layout stops at five to a row and broke nine piles into two rows); on a phone they stack.
- **MaxDiff position** is read with several design versions too, from the version stored on the response.
- **Dial mode on an embedded clip** is flagged in the Studio before fieldwork.
- **The Text Highlighter in Japanese and Arabic** was run in the browser: the browser and the server cut both passages into the same words, the word clicked is the word stored, and Arabic lays out right to left.
- **The Qualtrics import note for Highlight questions** said there was no such question type here; it now says to rebuild it as a Text Highlighter.

**Not done / limits**
- **Not run against a database or a deployed survey — still.** There is no database in this workspace, and production is read-only for this work. So these remain Not Tested: the interactions download through its route; a respondent's upload served back from storage for marking up (the preview, which keeps the file in the browser, was tested; the storage path is the existing one for a respondent's own recordings); the timed stimulus surviving a reload of a real session (the code was not run in a browser at all: the preview starts a new session on reload).
- **A real phone and a screen reader** were not used. Touch was emulated; roles and labels were read from the page.
- **Quality-rule thresholds** are still starting points. They can only be tuned on fielded data, which does not exist here.
- **Polygon areas of interest** are not built. Rectangles and ovals are stored as a box; a polygon needs a list of vertices per area and a vertex editor in the Studio, and neither the stored shape nor the editor was started.
- **Dial on a YouTube or Vimeo embed cannot be recorded.** The clip plays inside another site's frame, which does not report its playback position to this page without loading that site's own player script and its tracking; the Studio now says so. The trace is not overlaid on the video.
- **Highlighter:** the passage stays plain text, a word carries one tag, and marks cannot overlap — positions are word numbers in the plain passage, which is what makes two respondents' marks comparable. A translated passage is not supported: word positions do not correspond between languages, so each language would need its own analysis. Thai and Chinese were not tried (Japanese and Arabic were).
- **Qualtrics Highlight questions are still not converted.** None of the 134 corpus files contains one, so there is no real export to learn its structure from, and writing a converter from memory of the format would be a guess.
- **Tree test:** no drawn path diagram (the item table and the path table carry its numbers). When the tree is edited after translation, translations are keyed by position and must be reviewed. Not in any import format (no source format has one).
- **Q-method:** principal components with varimax only (no centroid extraction, no hand rotation); at most 400 sorts and 7 viewpoints; viewpoints are numbered, not named; it is not an analysis-plan method. The bell button still needs an odd number of piles, because a symmetric distribution needs a middle pile.
- **MANOVA:** one grouping variable (no factorial design, no covariates); multivariate normality is not tested.
- **Card sort:** open sorts still have no dragging (tap a card, then a pile); merging is by typed rules, not a screen. Kendall's W uses complete rankings and is unweighted, by definition of the statistic.
- **Templates:** picture completion, brand personification and collage were not added. The four methods are in Study design and Intelligent Mode; they are still not in the "New survey" starter picker.
- **Report exports:** the Word report was not built in a test; PowerPoint and PDF were. A click map leaves as bars, not as the picture.
- **Open card sort, own upload, the oval and the Q-sort row were tested on constructed answers and in the preview**, like everything before them.
- **Q-sort on screen:** the statements to place sit above the piles, so with 25 or more statements the respondent scrolls between the two; nine piles are wider than the page and scroll sideways.
- **A clip's length** is read by the Studio when the file can be reached from the researcher's browser; a host that refuses the request, or another site's player, needs the length typed. Changing a clip's file clears the stored length (found in the browser test: the first clip's length was being kept for a different clip).
- **`scripts/architect-mode-test.mjs` stops** at a check of which block Q9 of the demo survey sits in ("Block 3" expected, "Block 4" found). Nothing under `components/architect` or the demo survey was changed here, and the test was last edited several phases ago; it was not repaired in this patch. The tree builder in Architect is checked in `p012-complete-test.mjs`.
- **Library consolidation** stays as the user chose ("None for now").

## The audit's P3 list: journey map, prototype test, website task, screen recording (29 December, 0402)

The audit's P3 rows were "Prototype Testing, live-site Navigation Testing", "Screen Recording Feedback" and "Journey Mapping". Each is built as a question type with its settings in the Studio, its columns in the data file, its analysis and its quality check. One of them cannot be what its name suggests, and it says so itself: a survey page cannot watch another website.

### 1. Journey Map — a new question type (`experimental.journey_map`)
- **What the respondent does.** The stages of an experience are listed in order (the question's rows). For each: a score from negative to positive (5 points, −2…+2, or 7 points, −3…+3), the touchpoints used there (the question's options, several allowed, optional), a few words, and "I didn't go through this stage". A line across the top draws the scores given so far.
- **The comment rule** is a setting: asked and required only where a stage is scored negative (the starting value), offered everywhere, required everywhere, or not asked.
- **Data file.** Per stage: the score, a skipped flag, a 0/1 flag per touchpoint, the comment; then the mean of the scored stages and the lowest and highest stage (the earlier one on a tie). The dictionary declares exactly these columns (tested).
- **Analysis `journey_map`.** Per stage: n, mean with a 95% interval (t, on the unweighted scores), share negative and positive, share who did not go through it. Touchpoints by stage; each respondent's lowest stage; the comments written at negative stages, lowest score first (40 shown, all in the data file). The insight names the low point and says whether its interval is clear of the next stage's. Drawn as a line, because stages are in order.
- **Quality rule `journey.flat`:** every stage of a long journey given the same score (from 6 stages at the standard level). Low severity.

### 2. Prototype Test — a new question type (`experimental.prototype_test`)
- **Set up in the Studio.** Screens are pictures (URL, asset library or upload). A link is a rectangle dragged on a screen's picture, with the screen it leads to. One screen is the start; any others can be goals. The panel states the shortest way to a goal and lists what is wrong: a screen with no picture, a link to nowhere, a goal that cannot be reached, a screen that cannot be reached.
- **What the respondent does.** Clicks in the picture. A click on a link moves to its screen; a click anywhere else is recorded as a misclick and changes nothing. Reaching a goal ends the task; "I'm done" ends it wherever they believe they have finished; the give-up choice ends it as given up. The first attempt is the answer and cannot be run again. Links are buttons, so the keyboard reaches them.
- **Data file.** Outcome (direct success, indirect success, stopped elsewhere, gave up), success, direct, last screen, where the first click led, screens seen, clicks, misclicks, seconds, the path, and misclicks by screen. Every click with its position is a row in the interactions file (`proto_click`, `proto_end`).
- **Analysis `prototype_test`.** Success and direct success with Wilson intervals and median seconds; outcomes; clicks and misclicks; screen by screen (saw it, ended on it, misclicks on it); first click and whether it was towards the goal; the most common paths. Several tasks side by side, each on its own base.
- **An answer given against an earlier prototype is set aside**, as with the tree test: the answer carries a hash of screens, links, start and goals.
- **Quality rule `proto.gave_up_unclicked`:** given up without a single click.

### 3. Website Task — a new question type (`experimental.site_task`), the buildable form of "live-site navigation testing"
- **What it is.** The website opens in its own tab (with no handle back on the survey). The respondent does the task there, returns, and says "I finished the task" or "I couldn't do it". "Finished" is unavailable until the site has been opened. Optionally they paste the address they ended on, which is checked against a piece of text that marks success.
- **What is recorded.** Opens, seconds the survey tab was in the background after the site was opened, the outcome, the pasted address and whether it confirms the task.
- **What is not, and why.** Clicks, pages visited and real success on the site. A browser keeps one site's pages closed to another site's scripts, and most sites refuse to be shown inside a frame; the only ways round are a browser extension, a proxy that rewrites the site, or a script installed on the site itself. None of those was built. The Studio panel, the analysis notes and the capability list all say that success is self-reported.
- **Analysis `site_task`** and **quality rule `site.finished_instantly`** (reported finished after a few seconds away).

### 4. Screen Recording — a new question type (`media.screen_recording`)
- The Video Recording's recorder with the screen as its picture: after the consent box the browser asks which tab, window or screen to share; the microphone is asked for separately (refused → a silent recording, and the respondent is told). "Stop sharing" in the browser's own bar ends the take. Storage, limits (10 minutes, 50 MB), playback, transcript and the empty-recording quality rule are the Video Recording's, unchanged.
- Where the browser cannot share a screen (phones and tablets), the respondent is told why and offered a file upload.

### 5. In every mode
- **Intelligent Mode:** `create_question` takes `journey_map`, `prototype_test` (its `screens` with their links pass the settings filter, which used to drop nested lists), `website_task` and `screen_recording`; a setting that is not the type's is refused by name.
- **Grid mode:** the summary cell describes a prototype (screens, links, goals) and a website task (its host); the website's address is edited in the cell; a prototype's cell lists its screens and leads to the Studio, because links are drawn on pictures.
- **Translation:** stages and touchpoints are rows and options, so they are translated as any others; the give-up wording of a prototype test or website task is a string of its own. A translated prototype is the same prototype (its hash does not include wording).
- **Test data:** the generator produces a journey that dips in the middle, the shortest way through a prototype, and a finished website task.
- **Charts:** an axis that runs below zero (a journey's −2…+2, any net score) now has round steps that land on zero. Five equal parts of −2…2 were 0.8 apart and were labelled "2, 1, 0, −0, −1, −2".

**Not done / limits**
- **Not run against a database or a deployed survey.** There is no database in this workspace and production is read-only for this work. Not Tested: a screen recording stored, played back in Data and transcribed; the interactions download through its route with prototype rows; any of the four in a published survey.
- **Website task: success is what the respondent says.** See 3 above. This is a limit of browsers, not of the time available. Time away includes anything else the respondent did in that time.
- **Screen recording: desktop browsers only.** Tested in Chromium with the browser told to pick a screen by itself, so the share picker a person sees was not operated. Not tested in Safari or Firefox. No blurring of private content, no click tracking inside a recording, no notes or clips on a recording. A 50 MB cap is roughly 7 minutes of screen at the recorder's bitrate.
- **Prototype test: pictures and rectangles only.** No import from Figma, Sketch or XD; no scrolling screens taller than the picture shown (a picture is scaled to fit); no text entry, hover states or animation; no click heat map drawn per screen (the clicks are in the interactions file, and misclicks are counted per screen). At most 40 screens and 20 links a screen.
- **Journey map:** stages are fixed by the researcher; a respondent cannot add their own. One group at a time in the analysis (use a filter, or analyse the per-stage score columns by group with the ordinary analyses). No designed journey poster for a report; the PowerPoint and PDF carry the line chart and tables.
- **Not in the analysis plan or Study design:** none of the four is a planned method or a method template yet; they are created from the library, the grid or Intelligent Mode.
- **The words on the respondent's buttons** ("I'm done", "Open the website", "I didn't go through this stage", the score names) are English in the renderer, like the tree test's; only the researcher's own wording is translated.
- **Quality-rule thresholds** are starting points, untuned on fielded data.
- **A real phone and a screen reader** were not used. Touch was emulated; roles and labels were read from the page.
- **Architect and Flow modes** were not exercised for the new types in a browser; they use the same settings panel as Studio.

## The task types in the respondent's language, in Study design and in the analysis plan (29 December, 0404)

Two limits recorded under 0402 are removed: the words on the respondent's screen for the new types were English, and the types were not in Study design or the analysis plan.

### 1. The respondent's screen is translatable
- **83 interface strings** now exist for the tree test, the journey map, the prototype test, the website task and the recorder (camera and screen): buttons, status lines, notes, the names screen readers announce, the journey's score names, and every validation message of these types. They are in `packages/engine/src/taskWords.ts` and are part of the interface-string catalogue (`ui:<id>`), so they go through the same translation screens, machine translation and review as "This question is required."
- **Listed only where they apply.** A survey is asked to translate a type's words only when it has a question of that type, as the popup's words are listed only when there is a popup. A survey with none of the five gains no strings.
- **Validation messages are whole sentences.** The journey's "please say how … felt" was assembled from fragments; it is now one sentence per case, with the stage names inserted, so a translation is never built from halves. Its English wording changed slightly as a result.
- **The researcher's own words are untouched**: stages, touchpoints, menu items, give-up wording and consent text were already translated as content.
- The camera recorder's words are included, so Video Recording gains the same.

### 2. Study design
Four methods, each with its research guide: **Journey map**, **Prototype test**, **Website task** and **Think-aloud screen recording**. Each builds its question from what is typed (stages and touchpoints; screens as "name | picture address"; a site address and a task; a task), and is recommended for objectives that name it.

### 3. The analysis plan
- **Four plan methods:** `tree_test`, `prototype_test`, `site_task`, `journey_map`. The plan adds them from the question type: tasks of one kind are planned together, task by task; each journey map on its own. Each maps to the analysis of the same name and passes the readiness rule the server applies before it creates a planned analysis.
- **A task question is planned as its own analysis and nothing else.** Its role is always descriptive and its one primary analysis is its own, so it is never an outcome across the banner or a variable in a test, where its head variable has nothing to tabulate. Its columns (a task's success, a stage's score) are ordinary variables and can still be added to a crosstab or a test by name.
- **Base sizes** (50 per task; 50 scoring each stage), the plan's explanation in words, and a check that refuses a task analysis planned on a question of another kind. A planned website task carries a reminder that its success is self-reported.
- The tree test is included because it had the same gap; it was not in the request.

**Not done / limits**
- **No translations are supplied.** The strings are translatable; the Hindi in the tests was written for the tests, covers 24 of the 83, and is not shipped. Each survey's languages are translated through its own translation screens.
- **Not translated:** the message when an uploaded video is the wrong type or too large (it comes from the media package, shared with other uploads), and the page banner, which is an existing string a survey translates like any other.
- **Prototype test from Study design creates the screens, not the links.** Links are drawn on each picture in Studio; until then the task cannot be completed, and the method and the Studio both say so.
- **The four methods are not in the "New survey" starter picker**, and none is a method template of Intelligent Mode's `add_method_template`; Intelligent Mode creates the questions by type.
- **Intelligent Mode's prompt still lists the plan methods it may write by hand without these four.** The plan adds them by itself from the question type, so nothing is lost, but the model cannot add one by name.
- **The Question panel's list of primary analyses to choose from** does not offer the four; they are shown where inferred.
- **"Create the planned analyses" was not pressed in a browser** for these methods: that route needs a database. The plan → analysis mapping, the readiness rule and the analyses themselves are tested.
- **Not run:** any database or deployed survey; the translation screens themselves with these strings (the catalogue they read is tested); a live model.

## Operational safety: phase 1 of the audit's roadmap (30 December, 0406)

The platform audit of 30 December put five things in phase 1. Two of its findings were wrong as written, and this
entry says so before saying what was built.

**Corrections to the audit.**
- "Migrations have no ledger" was half right. `schema_marks` has recorded every migration since 0091. What was
  missing: 0001–0090, any record of which text of a file ran, a way to list what a database lacks, and a command to
  apply it. Production had 0124's table and no row for 0124.
- "No error tracking" was half right. A reporter with scrubbing, incident ids and a webhook alert has existed since
  17 November, but only four routes used it. Every other uncaught error reached only the host's log.
- "Revoke EXECUTE on seven owner-rights functions from the signed-in role" was wrong. All seven are called by
  row-level policies written for that role (between 1 and 111 policies each in production), and a policy calls a function as
  the role running the query. Revoking would have turned those policies into errors. Nothing was revoked.

**Built.**
1. Migration 0134: `schema_marks` gains `checksum`, `applied_by`, `backfilled`; 0001–0090 are recorded as
   back-filled (an inference from the order of the chain, flagged as such).
2. `scripts/migrate.mjs` (`pnpm db:status`, `pnpm db:apply`): lists applied / pending / changed / unknown, applies
   pending files in order, one transaction each, stops at the first failure, records checksums. Does nothing
   without `--yes`. The password goes to psql in its environment and is never printed.
3. `scripts/migration-audit.mjs` M6: a migration from 0134 on that does not record itself fails the build.
4. The pipeline's `migrations` job checks that the ledger lists every file after the chain, and runs the command's
   tests against throw-away databases.
5. `instrumentation.ts` in the three apps: every uncaught server error is reported through the existing reporter,
   by route pattern.
6. `supabase/maintenance/leftovers_review_and_drop.sql`: look-then-drop for the pre-partition copy of `responses`
   and the hand-made `pre0031` billing copies. Not a migration.
7. `docs/OPERATIONS-RUNBOOK.md`: the settings a person has to switch on, and how to prove each.

**Not done / limits.**
- Nothing was applied to production or staging. 0134 has run only on local Postgres 16.
- Three of phase 1's five items need a person: repository rules so a red check blocks a merge, `ERROR_WEBHOOK_URL`
  in the three hosting projects, and the synthetic check's secrets. The runbook gives the steps; none is done.
- The error hook does not see a handler that catches its own error and answers 500 (about 150 places), nor the
  browser. There is still no error-tracking service with history.
- The alert was proved on the respondent app only (a page that throws without a database). Studio and Interviews
  build with the hook and were not made to throw.
- `migrate.mjs` takes no lock against two people applying at once, makes no backup, and rolls nothing back after a
  file has succeeded. It needs `psql` on the machine that runs it.
- A database first built by `migrate.mjs --to 0133` and finished later shows 0001–0090 as inferred although the
  command applied them; a single full run records them with checksums.
- The leftover tables are not dropped. In production the old `responses` copy holds 283 rows, all of them also in
  the live table (read on 30 December); the billing copies hold about 170 rows across three tables.
- The seven functions remain callable through the API by the signed-in role. Moving them to a schema the API does
  not expose, and rewriting the policies that name them, is a separate change.
- Only the checks listed under Tests were run; the full unit suites of the other packages were not, because none
  of their code changed.

## Capacity, first part: the respondent app against a real database on one machine (30 December, 0407)

Phase 2 of the audit's roadmap. No staging deployment exists yet, so the first step ran everything locally:
Postgres 16 with the whole chain, a stand-in for the REST layer, the respondent app's production build and a load
generator that verifies the stored data. Results and method: `docs/LOAD-TEST-2026-12-30.md`. Kit:
`scripts/perf/fullstack/`.

**Found.** (1) Data stayed correct in every run, overload included. (2) A hard quota of 40 ended at 54: respondents
already inside still complete. (3) The first thing to give way is quality scoring on completion — a final save costs
448 ms against 60 ms when it reads 3,000 earlier responses instead of 50, on the app's one thread.

**Not done / limits.**
- This is not the capacity test. One 2-CPU machine ran the database, the stand-in, the app and the generator.
- The REST layer was a stand-in written for this test, not PostgREST; Supabase's pooler, the network and the host's
  scaling were absent. No Studio load ran beside it.
- No product code changed. The completion cost and the quota overshoot are reported, not fixed.
- The kit needs the `pg` package, which the workspace does not depend on; it is run from a copy outside it.
- Nothing ran against staging or production. The staged test and the restore rehearsal are still to do.

## Completion cost: earlier responses remembered between completions (30 December, 0408)

The load test's first bottleneck (0407). `loadPeersCached` in `packages/quality/src/server.ts`; `comparablePeer`
in `similarity.ts`; `assessAndStore` uses both. The runbook gains the staging capacity test and the restore
rehearsal (sections 6 and 7). Measurements: `docs/LOAD-TEST-2026-12-30.md`, "The fix".

**Not done / limits.**
- Throughput on the test machine roughly doubled; the machine is still overloaded at 250 virtual respondents.
  The comparison itself (about 90 ms against 3,000 responses) is still on the respondent's request.
- For up to 60 seconds an instance can compare against a response that was just binned, or miss one that left
  "in progress" without a completion time or was stamped by a server clock more than five seconds behind.
  Instances do not share what they remember.
- The fraud benchmark calls the scoring function directly, so "detection unchanged" shows the comparison is the
  same given the same responses; the equivalence of the remembered set to a full read is shown by the unit tests,
  not by the benchmark.
- The hard-quota overshoot is unchanged: no decision has been made on what a hard quota should mean.
- The staging capacity test and the restore rehearsal are written as steps; neither has been run. No staging
  deployment of the respondent app exists.
- Phase 1 items that need a person, checked on 30 December: production's ledger is complete (134 of 134). Not
  verifiable from here: the alert address, the synthetic check's secrets, the repository rules. The two leftover
  copies of old data are still in production.

## Security: phase 3 of the audit's roadmap (30 December, 0409)

**Built.** (1) A ceiling on request bodies in all three apps' middleware (`@rescript/storage/bodyLimit`): 10 MB,
200 MB on routes that receive files, by the declared length. (2) Expensive requests counted per signed-in account
in the one guard every signed-in route passes (`requireUser`): model calls, imports, exports, analysis runs, in
the database-backed limiter that already guarded sign-in. (3) An end-to-end security test against a real
Postgres (`scripts/perf/fullstack/security-e2e.mjs`). (4) The runbook's section 8.

**A defect found by the end-to-end test and fixed.** Erasing a respondent never deleted their quota hold.
`quota_holds` has no `survey_id` column; the delete filtered on one, the database refused it with "column … does
not exist", and the route's error test read that as "this table is not in this database" and reported 0 removed.
For a respondent who arrived through the recruitment exchange the hold stayed and the erasure could never
verify. The hold is now scoped through the survey's recruitment projects, and only a missing table — never a
missing column — is passed over.

**Not done / limits.**
- No penetration test. Nothing here was attacked by anyone independent, and nothing was certified.
- The Studio's full content security policy is still report-only by default. With it enforced, three browser
  suites (134 checks) passed with no violation; that is not a week of real use, so the switch is left to a person.
- The body ceiling reads the declared length. A request with no declared length passes, and a host's own limit
  may be lower.
- The work limits are per account, generous, and allow the request when the count cannot be taken. They do not
  cover the public API's keys (those have their own limits) or routes outside the four groups.
- The end-to-end test ran against a stand-in for the REST layer, not PostgREST. It planted rows in quota_holds,
  listfill_allocations, response_reviews, response_edits and mail_deliveries; not in balance_claims or
  participation_ledger (the test's rows did not satisfy their constraints), and it uploaded no media, so the
  storage side of an erasure is still unproven.
- The seven policy-helper functions callable through the API, the dependency advisories and the security
  contact address are unchanged.

## AI quality: phase 4 of the audit's roadmap (30 December, 0410)

**Corrections to the audit.** It said prompt versions were not tracked and that narratives were not checked
against the numbers in an evaluation. Both existed: the narrative and interpretation prompts carry a version
hash recorded with every call, and `claims.test.ts` is an evaluation set with release criteria for the sentence
check. What was missing is narrower, and is what this patch adds.

**Built.**
1. A benchmark of the narrative's number gate (`analytics.narrative_gate`): 12 true sentences about five claims
   and the same sentences falsified by rule in nine ways. It found five kinds of false sentence that passed the
   gate — a difference asserted without the word "significant", significance denied of a significant result,
   "very large" on a moderate effect, two groups' sample sizes swapped, and "longer … go with higher …" on a
   negative relationship — 5 of 66 falsified sentences. All five are closed in `claims.ts`; the benchmark now
   reads 66 of 66 refused and 12 of 12 true sentences kept, and the hand-written evaluation set still passes.
2. A prompt fingerprint for the assistant's evaluation: a hash of the guides, the prompt builder and the
   capability brief, printed by every run and stored with a baseline; a real-model baseline recorded against
   another prompt is reported on every run, and `--strict-prompt` fails on it.
3. The four task methods of December (tree test, prototype test, website task, journey map) are in the capability
   registry as methodologies, so the brief the assistant reads names them and the public capabilities page
   lists them.
4. The benchmark baseline and scorecard are regenerated: 13 of 15 benchmarks measured.

**Not done / limits.**
- The real-model evaluation has still not been run. It needs a provider key as a repository secret; the steps
  are in the runbook, section 9. Until then there is no figure for the assistant's quality with a model, and no
  real-model baseline for the fingerprint to guard.
- The gate benchmark is five claims of one invented run, in English, falsified in nine ways. A falsehood of
  another kind (an omission, a misleading emphasis, a subgroup named in words the claim does not hold) is not
  measured, and nothing here measures how often a model offers a false sentence.
- The fingerprint is coarse: any edit to a guide file changes it, including a comment.
- The four methods' registry entries describe what the question types and plan methods do; no model has been
  asked to use them, so whether the assistant proposes them well is unmeasured.
- The research guide's size cap went from 8,100 to 8,200 characters and the brief's from 2,200 to 2,300 to make
  room for the four names.
- Updating the benchmark baseline also takes today's better import and timing figures as the new reference;
  timings are from this machine.

## Import and data quality: phase 5 of the audit's roadmap, first part (30 December, 0411)

Phase 5 is four to six weeks of work by the roadmap's own estimate. This is what one sitting could establish and
fix; it is not the phase.

**Fraud: one attack closed.** The red-team "device farm" (many completes from a few phones behind one or two
addresses, each with its own answers and human timing) scored 15 of 100 and passed: the device rule alone is a
medium signal and the address rule alone is informational. A new rule, `device.same_device_same_network`, fires
when several other completes share BOTH the device signature and the address (two or more at the standard
setting), and sends the response to review. Device farm: 3 of 30 detected before, 30 of 30 now. Attacks detected
overall: 63.3% to 73.3%. Real people wrongly excluded stays 0%; real people sent to review stays 8.8%.

**Import: the behaviour figure was understating, because the test was.** In the weakest file 19 of 65 scenarios
"differed". Eighteen were the same thing: a scenario checking that one termination does NOT fire, whose simulated
respondent was screened out by a different termination, and which was counted as the first one firing wrongly.
The walk now reports which end element stopped it; when it is not the rule under test, the scenario is not
testable. That file reads 46 of 47; the corpus 99.6% (was 93.6%). No importer code changed: the imported
terminations were right all along.

**Not done / limits.**
- Fraud detection is 73%, against a target of 90%. Click-farm workers (0 of 30), a location spoof alone (4 of 30),
  typed language-model agents (16 of 30) and the human-paced agent in the recorded suite (0%) are untouched.
  Nothing uses a datacenter or VPN list, a browser fingerprint beyond the coarse signature, or identity across
  surveys in this benchmark.
- The new rule will also send to review a household or classroom where three or more people answer on one
  shared device. It excludes nobody on its own. It has been run on synthetic responses only.
- 138 of the 419 import scenarios cannot be tested by the walk, a third of them. "99.6% identical" is of the 281
  that can. Reaching the others needs a walk that steers around unrelated terminations, which was not built.
- The corpus is still ten files with no Word, PDF or Excel source. Randomisers (5 of 6), survey options (88.6%),
  piped text (93.8%), four unresolved references and one file that does not pass the publish check are unchanged.
- No unit test was added for the walk's end element or the new verdict; the corpus measurement is the evidence.

## What could still be done from here in phases 3, 4 and 5 (31 December, 0412)

**Import scenarios (phase 5).** Terminations are now judged by WHICH rule ended the interview and where it sits.
A scenario that a termination must not fire passes when the walk went past it and was ended by a LATER rule; a
scenario that a termination must fire is no longer a pass merely because the interview ended that way — when an
earlier rule ended it, the scenario is not testable, and when a later one did, it is a difference. Each such
scenario is also given the answers that keep the earlier terminations from firing, where one set of answers can.
On the corpus: 279 identical, 1 different, 139 not testable (0411: 280, 1, 138). The totals barely move and the
contents do: thirteen scenarios in one file became real passes, and fourteen in another, which had been passing
only because some termination fired, are no longer counted as proven.

**Erasure, end to end (phase 3).** The test now plants a row in every table the erasure clears — quota_holds,
balance_claims, participation_ledger, listfill_allocations, response_reviews, response_edits, mail_deliveries —
and all seven are removed, with nothing left anywhere in the database. The Interviews app's request ceiling is
exercised too (413 to 11 MB).

**Not done / limits — and why each stops here.**
- Penetration test (phase 3): needs an independent tester.
- The Studio's content policy switch (phase 3): needs a period of real use on staging, then a person's decision.
- Real-model evaluation (phase 4): needs a provider key as a repository secret.
- A larger import corpus with Word, PDF and Excel sources (phase 5): needs files that may be used. None were added.
- The remaining import gaps are limits of the product, not slips of the importer, and each needs its own design:
  question order randomised inside a page; a source's fraud-service option; a "consecutive" validation; a
  reference to a question the source file no longer has. The one corpus file that fails the publish check does so
  because its own quota has cells with a limit of zero.
- 139 of 419 scenarios are still not testable. The largest groups: conditions that are not an answer chosen or
  not chosen (22), values the survey works out again on later pages (20), rules whose two parts need different
  answers to one question (20), constant conditions (14).
- Fraud detection is unchanged from 0411 at 73%; the target is 90%.
- The storage side of an erasure (uploaded media) is still unproven: the test uploads none.
- The seven policy-helper functions, the four accepted dependency advisories and the security contact address
  are unchanged.

## Controlled learning: phase 6 of the audit's roadmap, first slice (31 December, 0413)

The roadmap gives phase 6 four to six weeks and three stores. This is one of them, for one kind of knowledge, end
to end: patterns of how import questions are settled, shared between workspaces through a gate.

**Built.** `packages/import/src/platformKnowledge.ts` (the gate: what may be shared, who votes, when a pattern may
be approved, what is offered). Migration 0135 (`platform_patterns`, `platform_pattern_votes`,
`customers.share_import_patterns`, four functions; the approval rule is enforced in the database as well).
`apps/studio/lib/import/platformPatterns.ts` and the lesson store's wiring (a workspace votes when it adds to its
own lessons and has opted in). `/api/workspace/knowledge` and `/api/platform/patterns`. The import analysis
offers an approved pattern first where the workspace has no history. Two audit-log actions.

**Not done / limits.**
- No screens. A workspace administrator and a platform administrator use two API addresses; nobody will find
  this without being told. Until someone opts in and someone approves, it changes nothing.
- "A promoted pattern measurably improves an evaluation score" — the phase's own test — is not shown. No
  benchmark measures whether the offered choice is the one a person then takes.
- One kind of knowledge only: import clarifications and type changes. Cleaning thresholds, analysis plans, code
  frames, logic templates and known errors are not stored anywhere new. There is no evaluation-set store, no
  retrieval over documents, no vector index.
- The approved pattern is applied in the classic import analysis route only, not in the guided ("intelligent")
  import's own question flow.
- An approval stays when support for it falls (a workspace opts out or changes its mind); an administrator has
  to look and retire it. The tally shows the change.
- Votes are hashed with a key derived from INTEGRATIONS_SECRET_KEY; rotating that key breaks the link between a
  workspace and its earlier votes.
- The workspace's own lessons can still hold a key built from a source file's question-type name; such a key is
  never shared when it is not tokens, but it is not removed from the workspace's own table either.
- Migration 0135 has run on local Postgres 16 only. It is not applied to staging or production.

## UI/UX brief, phase 1: lists that fold, samples that reach the study, scrolling, the qualitative lifecycle (31 December, 0414)

The brief ("UI/UX Enhancement, Feature Improvements & Intelligent Mode Integration") sets four phases. This is its phase 1, UI/UX and navigation. Phases 2 (website analysis for Branding; Vendors & Redirects), 3 (Intelligent Mode) and 4 (QA) are not started.

What was already there, found by reading the code first: Design Generators already had a sample, a guided set-up and "describe it" for every choice design, and a worked sample for every study method; Study design already built a study from a method in one undoable step; Qualitative already had all nineteen tools and a tab that brings the survey's results into the qualitative plan. None of that was rebuilt.

### 1. Design Generators: the method list folds
- **One group open at a time.** The list showed all 20 groups and 105 methods open at once. Each group is now a heading with a plus and its count; opening one closes the one that was open, and clicking the open one closes it. The first group is open when the screen opens.
- **The group of the chosen method opens by itself**, also when the choice comes from Intelligent Mode. **A search shows every group that has a match**, open; clearing it returns to the one open group.
- Headings are buttons (keyboard, `aria-expanded`, `aria-controls`). The same component still draws Study design's list, unfolded, as before.

### 2. From a sample to the study
- **A study method's sample can be added to the survey as it stands.** The button first builds it on a copy and shows a confirmation: how many questions, their codes, how many design files, any warning from the builder, and that the product, brands and prices are the sample's. Only the second click adds it, as one undoable edit. Cancel adds nothing. If the sample cannot be added to this survey, the reason is shown and nothing is added.
- **A study method's sample can be carried into Study design** with its values in the boxes, and Study design says so, opens at the set-up, and offers "Start empty instead". The old button, which opens Study design empty, is kept.
- **A choice design's sample can be carried into the study built around that design** (CBC, MaxDiff, ACBC, menu-based, rating-based): its attributes or items arrive in that study method's boxes.
- **The guided set-up says where its values came from** — the sample, or what was described — with "Start empty instead", and the sample lists the four steps from sample to study.

### 3. Study design scrolls from anywhere
- **Cause, measured:** both columns carried `overscroll-behavior: contain`. A column is a scroll container even when it has nothing left to scroll, so the wheel over either column never reached the page; the only place it worked was the strip to the right of them. With the old rule, at 1500×900, 1280×720 and 1920×1080 the page moved 0 px from over either column; without it the page moves.
- The rule is removed. Each column still scrolls by itself first.

### 4. Qualitative as a study's lifecycle
- The nineteen tools, unchanged, in five stages in order: **Planning** (Plan, From the survey, Board), **Discussion guides** (Guide), **Participants & booking** (Booking, Alerts & panels), **Interviews & sessions** (AI interviews, Live sessions, Group sessions, Diary, Sessions), **Transcripts & analysis** (Transcripts, Coding, Double coding, Themes, Highlights, Session analysis, Synthesis, Report). The stage in use is marked and described in one line.
- Tool keys are unchanged, so `?qual=` links, alert links and existing tests still reach each tool.

### 5. Research Tools holds research methods only
- **Survey Tools** is a new menu group: Branding, Assets, Translation, Scripts, All code, Tests. Research Tools is now Study design, Design Generators and Qualitative. Keys, labels and order are unchanged; Help answers follow the menu because they read the same list. Help articles, docs pages and messages that named the old path are updated (28 files).

**Not done / limits**
- **Phases 2, 3 and 4 of the brief are not started.** Nothing in Branding's website analysis, Vendors & Redirects or Intelligent Mode was changed here. "Couldn't reach that site." is still what Branding says.
- **Intelligent Mode cannot yet do the two new things by request** (add a method's sample as it is; carry a sample into Study design). It can already build a method's study in its own way. This belongs to the brief's phase 3.
- **Study design's own method list does not fold.** It is the same component and could; suites that click a method there would need the same change the Design Generators suites got. With that list open, the wheel over it scrolls the list to its end (about 3,400 px) before the page moves. That is how two scrolling columns behave; it is not the "nothing moves" fault, but it is still a long list.
- **All nineteen qualitative tools are still on screen at once**, grouped, not hidden behind their stage. That keeps every tool one click away and every existing link and test working; it is less compact than showing one stage at a time.
- **Which tool belongs to which stage is my reading**, as is the split between Research Tools and Survey Tools; the brief's words were short on both. "Alerts & panels" is under Participants & booking because panels are where participants come from; alerts are also about sessions.
- **Mixed-method support was not extended.** "From the survey" already existed and is now under Planning.
- **Adding a sample twice** is not blocked: the builder gives the second copy its own question codes (tested for all methods), so the survey would hold the method twice.
- **Touch and trackpad scrolling were not tested**, only the mouse wheel in headless Chromium at three window sizes. No other browser was used.
- **A comma inside a level is dropped** when a design sample is carried into Study design ("$1,099" becomes "$1099"), because the boxes separate levels with commas.
- **Three suites fail for reasons that predate this patch and were left:** `platform-audit-nov10-test` stops at Survey Settings (a group added since, "Adaptive challenges"; its Study design layout checks pass), `test-cases-test` expects Tests right after Scripts (All code sits between), and `qual-synthesis-test` passes its nine qualitative steps and then fails in Intelligent Mode, where "summarise the themes" is answered as a settings request once the study has data. The last one is a real fault in Intelligent Mode's reading, not in this patch; it is for phase 3.
- **`menubar-test` had been failing since 25 December** (Vendors & Redirects was added without updating it). Its expectations are brought up to date here along with the new group.
- **Not run:** the other qualitative suites that need a database, a media server or a live model; a deployed Studio; any real survey.

## Two P0 faults: a website could never be read, and a long answer was cut at 180 seconds (31 December, 0415)

Brief: "Critical Fixes: Website URL Analysis & Theme Generation + Intelligent Mode Execution Engine", with the correction that Intelligent Mode stopped after about 180 seconds, not one or two.

### 1. Website analysis — root cause
- **Every request to a host name failed before a byte was sent.** The safe fetch pins the connection to the address it has already checked, by answering Node's address lookup itself. Node 20 and later ask that function for all addresses and expect a list; it answered with one address in the older form, Node read the address as undefined, and the request ended with `ERR_INVALID_IP_ADDRESS`. The route turned any failure it did not recognise into "Couldn't reach that site." Reproduced here: the same fixture answers at `127.0.0.1` and fails at `localhost`. The tests had only ever used `127.0.0.1`, which does not call the lookup.
- **A failure was then remembered for an hour** per workspace and address, so pressing Analyze again answered from memory.

### 1. Website analysis — what changed
- **The lookup answers in both forms.** IPv4 addresses are tried first and the next address is tried when one cannot be connected to (a serverless function usually has no IPv6 route out).
- **One reusable function, `analyzeWebsite`**, in five stages: check the address, reach the site, read the page, read its styles, work out the design. The route is now the gate, the throttle and the cache around it.
- **Other ways round a failure, once each:** the `www.` or bare form of the name; plain http when https cannot be reached; a second request with a browser's full set of headers after 403, 406, 429 or a 5xx; one more try after a cut connection. Each attempt is recorded and shown.
- **What stopped it is said as what it is:** no such name, certificate not accepted, refused, timed out, sign-in needed, page not found, rate limited, the site's own error, a file and not a page, too large, too many redirects, a private address, a bot check, a page drawn by JavaScript with no colours in its files, or no brand colour in its styles. Each comes with the three other ways to bring a brand in (logo, hex code, guidelines PDF).
- **A bot check, a sign-in or a paywall is never worked around.** A challenge page is recognised by its headers or its words (also when served with 200) and is not retried.
- **More than colours:** the typefaces the site loads and sets its text in, the corner radius of its buttons, its name, and its web app manifest's theme colour. Compressed pages (gzip, deflate, brotli) are read, with the size limit applied to the unpacked text. Up to six stylesheets, and styles the page only preloads.
- **In Branding:** the stages with what each found, the attempts when more than one was made, the reason and the alternatives when it could not be read, and two choices beside the palette — use its typeface, use its corner radius — both shown in the live preview before anything changes.
- **Only a success is remembered** now.

### 2. Intelligent Mode — root cause
- **One clock covered waiting for the model and reading everything it wrote.** An "edit" was given 180 seconds for the whole answer, continuations included. Production, 31 December (read-only): four AI requests in a row ended at exactly 180 s and were released unpaid; the fifth, the same operation, finished in 177 s with 13,137 output tokens. At about 75 tokens a second, an answer that size fits 180 s only by luck. "Resume" sent the same call on the same clock.
- **The message was untrue.** It said the service "did not answer in time" about a call that had been writing for three minutes.
- **A study asked for in parts was one model call.** "Develop the framework, the hypotheses and the analysis plan, then design the questionnaire" matched none of the rules that turn a request into a planned task (no count, no "every question", often not a long brief), so it ran as a single turn — the kind of turn that hit the clock.
- **Not the cause:** the route's own limit (800 s since November) and the task engine, which already plans, saves each step, resumes and retries. In the last 21 days production recorded one planned task; the failing requests never reached it.

### 2. Intelligent Mode — what changed
- **An answer that is still being written is not cut.** For a streamed call the time limit is now how long the provider may be silent; every piece that arrives starts it again. The whole call is bounded by the request's own deadline (780 s). Every Intelligent Mode call, and every task step, is now asked to stream, also when its text is not shown.
- **The failure says what happened:** never answered; went silent for N seconds after writing for M; or was still writing when the request's time ended — and for the last one the advice is to plan first, not to press Resume.
- **A research study asked for in parts is planned and run step by step.** Two or more of framework, hypotheses, sampling plan and analysis plan — or one of them with a questionnaire to build — becomes a task on the existing engine: one step per part, in the order they depend on each other, each seeing what the earlier ones wrote, each checked for what it must leave behind (an objective and constructs; a new hypothesis; the population and sampling approach; new questions; a planned test).
- **A coverage check closes the plan.** Every hypothesis measured by a question, every hypothesis with a planned test, every construct measured, every planned analysis reading variables that exist. What is missing goes to one repair step and is checked again, two rounds at most; after that the task ends listing what is still missing, not as complete.
- **Unchanged on purpose:** one part on its own ("add a hypothesis about price") is still a single turn; a request with a large question count still goes to the generation task; the plan, progress, pause, resume, retry and reload behaviour are the existing task engine's.

**Not done / limits**
- **No real public website was fetched.** This workspace has no route to the internet. The fault is reproduced and fixed against fixture sites reached by host name, and the real route was exercised signed in against a real Postgres for the refusals and a name that does not exist. **Not tested: google.com or any other live site.** Please press Analyze on a few after deploying.
- **No page's JavaScript is run.** There is no browser on the server; adding one (a headless Chromium of about 50 MB, or an outside rendering service) is a deployment decision and was not made here. A site drawn in the browser is read through the files it ships — stylesheets, manifest, theme colour, icons. When those hold no colours it says so. The brief asked for browser rendering; this is the part not delivered.
- **No AI vision.** Layout, spacing, hierarchy, imagery and "design language" are not analysed; nothing looks at a picture of the page. What is read is what the files state: colours, typefaces, button corners, name, logo address. The theme is the existing palette generator fed with the site's colours; it adjusts them for contrast, so the survey's primary is the site's colour family, not always its exact hex (the fixture's #0b6e4f became #0f946b).
- **robots.txt is not read.** One page and its own stylesheets are fetched once at a person's request; a site that refuses is not retried past the one second attempt.
- **A typeface is applied by name only.** The font files are not copied (they are the site's), so a respondent sees it only where their device has it; the panel says so.
- **Progress is shown when the analysis ends, not while it runs.** It is one request of a few seconds; the stages are what happened, not a live bar.
- **The site's logo is not set as the survey's logo**, and the analysis is not yet callable from Intelligent Mode ("make the theme like example.com"); the function is ready for it.
- **Intelligent Mode was not run against a real model.** Everything here ran against the stand-in provider; the clock was tested against a slow stand-in over a stubbed network. Whether the configured model plans and writes each part well is untested. The 67 evaluation cases pass on the stand-in.
- **A call that is not streamed still has one clock**, capped at 300 s. A provider that refuses streaming is in that case.
- **One answer still cannot run past the request's 780 s.** Past that it ends, says it was still writing, and recommends planning first. A single turn is not converted into a task automatically.
- **The research plan's parts are fixed** (six, in one order). It is not a plan written by the model for any request, and it covers research design and questionnaire — not data cleaning, analysis runs or reporting, which have their own existing task planners. A request outside these rules is still a single turn or the existing plan-first build.
- **The coverage check reads structure, not quality.** It knows a hypothesis has a question and a test; it does not judge whether the question is a good measure, the test the right one, or the sample large enough.
- **Deployment limit not verified:** the fix relies on the function being allowed to run past 180 s. Production has completed a 177 s call and the routes declare 800 s; a 400 s call was not observed.
- **`copilot-tasks-test`** needs a development server for its row-level seam; the development server ran out of memory beside the rest of the stack here and overwrote the build (rebuilt). Its first four checks pass on the production build, including "16 steps over 16 one-step slices; every step built exactly once, none retried". Pause, resume and reload in that suite were not re-run. **`desktop-layout-theming-test`** passes 12 checks and then fails on the live preview's fixture (3 questions expected, 2 shown), in code this patch does not touch.


## Phones and uploads: a scale that wrapped, a grid at half width, and every image upload failing (1 January, 0418)

Brief: "Comprehensive Mobile Responsiveness, Survey Rendering & Image Upload Stability Audit".

### 1. Image uploads — what was found

- **Store and route, identified first.** Files go from the browser straight to Cloudflare R2 on a signed address (`ticket` → PUT → `confirm`); the confirmation asks R2 whether the object is there. Supabase Storage holds only rows from before R2.
- **Production evidence (read-only).** `media_objects` for `survey_asset`: 28 images stored between 21 September and 22 December; then 15 of 15 failed on 1 January, each 12–16 seconds after its ticket, each recorded `the object was not found in storage`. Twelve to sixteen seconds is the uploader's six attempts with back-off: the browser never got an answer from R2.
- **Cause (inferred, not observed).** Between the last success and the first failure the Studio moved to its own domain. A bucket's CORS policy lists origins exactly, and `docs/R2-SETUP.md` shows the old kind of address in it. A browser on an origin the policy does not list refuses to send the PUT; nothing reaches R2 and nothing is logged there. Every observation fits this and none contradicts it, but the bucket's policy was not read from here: there are no storage credentials in this workspace and no route to R2. The row of the first upload after this patch will say it in the store's own words (below).
- **Why the person saw nothing.** The Assets panel re-reads the library after every upload, and re-reading cleared the error message first. A failed upload showed its reason for the length of one request. Found by the new end-to-end test, not by reading.

### 1. Image uploads — what changed

- **A file of 4 MB or less is carried by the application** when the browser gets no answer from the store (`RELAY_MAX_BYTES`; `/api/surveys/:id/media/relay`, `/api/session/media/relay`). On the first failure, not after six. The page remembers, so the next file does not ask the store first. Same authorisation as the ticket; the row decides where the file goes, the request supplies only bytes; no more bytes than the ticket declared; an image must be one by its first bytes (PNG, JPEG, GIF, WebP, AVIF, HEIC, BMP, SVG). `confirm` still decides what is stored, by asking the store. 4 MB because a serverless host refuses a larger request body.
- **A missing object is explained.** `confirm` sends the store the browser's own preflight for the page's origin. If the store does not allow it, the row reads `the object was not found in storage — the bucket's CORS policy does not list https://…` and the Studio shows a sentence naming the setting, not "Try the upload again". A respondent is told what they can do instead; the setting goes to the log.
- **Assets panel:** the error stays; "Try again" resends the same files; one failed file no longer drops the ones behind it; success is stated.
- **Respondent upload:** a progress bar, "✓ Uploaded" on the row, "Try again" that keeps the file (and the photo, for camera capture), the same file is not sent twice, a second tap while one is on its way is ignored, a thumbnail that cannot be fetched becomes an icon.

### 2. Phone rendering — what was found (measured, `scripts/mobile-survey-audit.mjs`)

127 drawn question variants × 2 contents (starter, long German labels) at 320 and 390 px before any change: 59 of 127 with a fault at each width.

- **Scales (the reported fault).** A Likelihood or NPS scale was one wrapping row with its two end labels on a row beneath. Eleven points do not fit a phone: the row wrapped onto two or three lines and the end labels sat under whichever came last, so "Not at all likely" was under 10. A labelled middle point pushed its neighbours out of line.
- **Likert grid at half width.** `.rs-likert` is also the video-rating family's wrapping flex row (media.css). The grid's wrapper shares the name, so on a phone the stacked grid sat beside its "n / n answered" line at about half the card's width. Found on the live link, not in the preview.
- **Semantic differential** kept its table and scrolled sideways; the right-hand pole was off screen.
- **Interview question buttons had no style in the respondent app** (they carry the Studio's class names): a 21-pixel-high "Start recording".
- **Outside the question box:** the radius slider (320), ranking ↑ ↓ with long labels, swipe buttons with long labels, card-sort headings. **Text on text:** icon options, comparison carousel titles, card-sort piles with long labels.
- **Controls smaller than a fingertip:** in 56 variants at 390 px (dictate buttons 29 px high, star and heart buttons 22–27 px, grid cells 38, selects 35, calendar days 35, rich-text tools 30, carousel arrows 30 wide, map zoom 30, steppers 38, the upload row's remove button 20, and others).

### 2. Phone rendering — what changed

- **A scale is measured** (`lib/scaleLayout.ts`): laid out on one line, its width compared with the room it has; when it does not fit it is drawn one point per row, in the configured order, each label beside its value (its own label, else the end label at an end, else nothing). Re-measured on rotation and resize. Never wrapped. Desktop unchanged.
- **Semantic differential on a phone:** a card per pair, the poles above, the points in one line, numbered.
- **Likert grid:** each child of the wrapper takes the whole line; the doubled cell borders are gone.
- **Touch targets of 44 px** for the controls above, in three contexts written once and emitted three times: a narrow window, a touch screen of any width, and the preview's Mobile frame.
- **Text fields are 16 px on touch screens** (an iPhone zooms the page on a smaller one and does not zoom back).
- **More room on phones:** card padding 16 px (14 at 360 and below). Long words break inside the card. Author-inserted images never exceed their box and keep their proportions.
- **Interview buttons are styled** (zero specificity, so the Studio's own rule wins where it exists).

### 3. Intelligent Mode

- `mobileReadiness(def)` (engine): read from the definition, which questions the phone rules will change and which choices will be laborious or wrong on a phone (a fixed width over 320 px in question text, a missing hotspot image, a grid over 40 cells, more than seven semantic points, long lists, option images with no label or alt text, long rankings, uploads over 4 MB).
- A request about phones or failing uploads (English, Hinglish, Hindi) carries a computed block: the rendering rules, that check's findings for this survey, and this survey's upload records for 14 days with the store's recorded reasons. It ends with what Intelligent Mode can do (change the survey) and cannot (change platform code or storage settings, open a device, run a test), and that it may not say "fixed", "verified" or "tested on a phone".

**Not done / limits**
- **The CORS policy itself is not fixed and cannot be from here.** It is a setting on the Cloudflare R2 bucket. Until an administrator adds the Studio's and the survey's addresses to it, files over 4 MB still fail (with a message that now says why). Phone photos are often 3–8 MB.
- **The cause is inferred.** See above. If the first post-deploy failure's row does not name the CORS policy, the cause is something else and this entry is wrong about it; the relay would still have carried small files.
- **No real device, no Safari, no Firefox.** Everything ran in Chromium with touch emulation at nine widths. WebKit and Firefox are not installed here; the audit takes `--browser webkit` for a machine that has them. iOS-specific behaviour (the on-screen keyboard covering a field, the camera sheet, Safari's toolbar) was not observed.
- **The audit measures geometry, not judgment:** nothing outside its box, no text on text, no clipped text, no wrapped scale, targets of 40 px (36 at 320 px; a slider 32 across). It does not judge whether a layout is pleasant. Not counted as targets: words in the highlighter's running text and a carousel's dots, which repeat the arrows beside them.
- **Starter content only, plus one long-label pass.** Questions are audited as the picker creates them. A survey's own content (twenty columns, a pasted table) can still overflow; `mobileReadiness` reports the cases it knows.
- **Interactive states are not all audited.** Static layout for every type; a real tap-through for choice, scale, Likert, semantic, text and upload only. Drag-and-drop, ranking by drag, sliders, hotspot, signature, camera, video and audio recording, MaxDiff and conjoint tasks were drawn and measured, not operated, on a phone.
- **A semantic differential with more than seven points** is cramped on a small phone (reported by `mobileReadiness`, not redesigned). **Star and emoji scales** with more points than fit still wrap; they have no per-point labels to misplace, but their end labels then sit under the last line.
- **The stored thumbnail was not seen.** The end-to-end runs use a store with no web address (that is how the fault is reproduced), so the picture could not be fetched back; the test checks that its address gives the owning session a signed address and gives others nothing.
- **Larger files through the relay are impossible on this host** (request bodies over about 4.5 MB are refused before any route runs); multipart uploads are never relayed.
- **Other Studio upload entry points** (the asset picker inside a question, the branding logo, the media dialog) use the same uploader and so get the relay; their own error displays were not reviewed.
- **The interviews product's uploader has no relay** (its routes were not changed).
- **The phone audit is in the pipeline as a reported step, not a required one,** until it has run on the pipeline's machine.
- **Intelligent Mode was not run against a real model** for this. The block it receives is tested; what a model does with it is not. It is not sent on the plan-first path for long briefs.
- **Intelligent Mode cannot "execute safe code changes" to the platform or "verify fixes through testing"**, as the brief asks. It changes surveys. The platform's code is changed by patches like this one and verified by the scripts named here.


## Grids: generic labels in place of the author's, and a Numeric Matrix with a single-select column (1 January, 0419)

Brief: "P0 Critical: Comprehensive Grid Matrix Bug Fix, Question-Type Mapping Audit & Cross-Platform Rendering Validation".

### What production held (read-only, counts only)

277 grid questions in drafts. **46** single- or multi-select grids carried two different scales: their own options, and a hidden column of type `single` holding another list — in at least 35 of them three starter options. **7** Numeric or Constant-Sum Matrices had a non-numeric column (for example `single, numeric`). **10** questions (drafts and latest versions together) were drawn by one type's component and stored as another's: 8 swipe decks and 2 star ratings on `single_select`. In the latest published versions, 4 grids carried two scales; all four are in surveys still in draft with no live answers, so no collected answer changes meaning.

### Root causes — one function and one reader

1. **A type change moved a grid's scale into a hidden column.** `migrateQuestionType` treated `columns` as an axis every per-row grid wants. A Single Select changed into a Single-Select Matrix had its options moved into one column of type `single` and `options` emptied. The author then typed the scale they wanted into the option editor.
2. **The respondent's grid read that column first.** `Matrix` took `columns[0].options` before `options` — the opposite of the engine's own rule (`gridScaleOptions`), which the option editor, the logic builder and the lint follow. So the builder showed the author's five labels and the respondent saw "Option 1 · Option 2 · Option 3". The variable dictionary (and so every export's value labels) read in the renderer's order too, as did the voice console and one methods check.
3. **The same function made every scale one `single` column, whatever the target.** A Single-Select Matrix changed to a Numeric Matrix became a numeric grid whose first column was a row of radio buttons, titled with the question's text.
4. **The Studio's column chip printed the grid's allowed type, not the column's.** With one allowed type it showed `types[0]` — "numeric" — over a single-select column. The builder said Numeric; the respondent got radios.
5. **A bare cell grid was stamped Numeric Matrix.** The registry's default variant for the base type `composite` is Numeric Matrix, so any caller that changed a type without naming a variant — and the clean-up button, on a grid from before variants existed — labelled a mixed grid "Numeric Matrix".
6. **Analysis called every cell grid nominal.** `measurementOf` asked only about `options`; a Numeric Matrix has none, so numeric and constant-sum grids were offered frequencies, never a mean.
7. **Stand-in columns replaced hidden ones.** A Constant-Sum Matrix (and the editable table) drew "Column 1 · Column 2 · Column 3" when logic hid all of its own columns, because the stand-ins were chosen on the visible count.

### What changed

- **`migrateQuestionType`:** a single- or multi-select grid keeps its scale in `options` and nothing in `columns`. A scale moving into a cell grid follows the target's `columnTypes`: one choice column where the grid allows one (dropdown for a Dropdown Matrix, multi-answer kept multi), otherwise **each scale point becomes a column of the grid's type under its own label**. Columns moved into a grid that does not take their type take the grid's, keeping label, id and stem, and the dialog says what they lose. A cell grid changed to a choice grid turns its column labels into the scale. A star or slider grid's whole-number range becomes the scale, or the one column. A cell grid with no variant named is classified by its columns.
- **One reading rule, everywhere:** the respondent's grid, the voice console, the variable dictionary and the methods check all use `options` first.
- **The Studio shows a column's own type.** A column the grid does not allow is marked ("single — not a numeric column") with "Make it numeric" beside it.
- **The existing one-click correction now covers both states.** `staleFields` (the lint and the Properties panel's button) reports the leftover column on the 46 and the misfit column on the 7, says "does not fit its type" where that is the case, and corrects them. Nothing is changed until a person clicks.
- **`questionIntegrity` / `surveyIntegrity` (engine, by rule):** per question — variant unknown; drawn as one type and stored as another; a column of a type the grid does not allow; the scale on a hidden column; a shadowing column; no scale; no columns; no rows; duplicate codes or column ids; blank labels; starter labels never replaced. Each finding carries the question, its type, expected, actual, and the correction. It feeds the survey review (so Intelligent Mode's review) and, for the identity rules, the lint.
- **Intelligent Mode:** a request about a grid's labels or a question's type carries that check's findings for the survey. It is told not to say a grid "now renders correctly".
- **Analysis:** a cell grid is read at the level its columns measure — numeric and constant-sum grids are ratio, text grids text, multi grids multi.
- **Stand-in columns** only for a grid that has none.

### Audit results beyond the two faults

- **Registry:** 185 variant ids, all unique; all 106 variants that name a renderer have a registered component; the other 79 are drawn by their base type.
- **Every selectable type as the picker creates it (133):** type matches variant; no integrity error or warning.
- **Every grid type changed into every other (182 conversions):** the right type and variant, no misfit, no label lost, no starter label introduced, nothing left to correct, and the result passes the schema.
- **Import, on the 134 client files (counts only; nothing quoted, nothing in the repository):** 10,910 questions, 1,278 grids. No grid came in with a misfit column, a shadowed or missing scale, or a type its variant does not store as. Findings were 68 blank labels in the sources and 50 starter labels in 3 files. Numeric cell grids arrive as Mixed Matrix with numeric columns, which draws and stores correctly but is not named Numeric Matrix.

**Not done / limits**
- **The 46 and the 7 are not repaired by this patch.** Production is read-only from here, and changing an author's question unasked is the behaviour being undone. After deploy the 46 display correctly at once (the reader changed); their leftover column stays until someone clicks "Remove leftover fields". The 7 keep drawing radio buttons in their first column until someone clicks "Make it numeric" or "Apply this correction" — the Studio now shows them as wrong.
- **For the 7, the correction makes the column numeric; it does not expand it into one column per old scale point.** What the author meant by that column cannot be known. Its label is the old question text and will want renaming.
- **The 10 type/variant mismatches in production are reported, not corrected.** Eight are a swipe deck on a `single_select`: a deck's cards are rows and a single select has none, so respondents see "This swipe deck has no cards yet". They come from the platform's own demo template, whose swipe question was built that way; **the template is corrected in this patch** (a per-row choice with two statement cards), existing copies are not. The other two are a star rating on a `single_select`. All get a warning in the lint and the review; there is no one-click change, because which of the two types the author meant cannot be read from the question.
- **Import was checked on Qualtrics files only.** The Forsta, Decipher, QuestionPro and SurveyMonkey adapters were not run through the integrity check; their own tests pass. No real export from those platforms is in this workspace.
- **Imported constant-sum and numeric matrices are classified Mixed Matrix.** Not changed: whether their sum rules survive import was not examined.
- **Eleven freshly created types are flagged by the older stale-field lint** (for example the rows of Ranking with buckets and of the attribute comparison, `maxSelections` on image choice). These are false positives that pre-date this patch, and the panel's button would remove configuration those types use. Found by this audit; not fixed here.
- **A Dropdown Matrix stores the chosen code as text ("1"); a single-select grid stores a number (1).** Observed in the live-link test. Left as it is: changing a stored shape is a breaking change. The dictionary and CSV label both correctly.
- **A mixed grid has no single measurement level** and stays nominal in the analysis framework.
- **Analytics was checked at the framework's level rule and the data dictionary, SPSS variable type and CSV.** No crosstab, descriptive or model was run on grid data in the Studio's analytics screens, and Excel and the other export formats were not opened.
- **The Studio lifecycle was driven in the sandbox** (type picker, dialog, column editor, Properties panel, preview). Save, refresh, duplicate and publish were tested as store-and-re-read and `duplicateQuestion` in the engine, and as a published version through a live link — not by clicking Save and reloading a signed-in Studio.
- **Chromium only, emulated touch, three widths for the grid tests.** No Safari, Firefox or real device.
- **Question types other than grids** were audited by rule (registry, creation, integrity) and by the existing every-variant browser audits, not by a per-type labelled lifecycle test like the grids'.
- **Intelligent Mode was not run against a real model.** The block it is given is tested; its answer is not.
- **`pnpm bench`, `pnpm audit:deps` and `pnpm eval:ai` were not run.**

## AI interviews: the moderator answered mid-answer, and a Hindi answer was written in English (1 January, 0420)

Brief: "Fix and Enhance AI Qualitative Interview Experience – Natural Voice Interaction, Response Timing, and Multilingual Transcription".

### Root causes found (1 was reproduced on the previous code, in a unit test and in a browser; 5 was measured after the change; the rest were read in the code, not reproduced)

1. **A transcript that arrived late ended the answer (hands-free voice).** Speech is cut into pieces at short pauses and each piece is sent to speech-to-text. Its words come back one to three seconds later — often while the respondent is already saying the next sentence. The answer-holding code cleared its "they are speaking" mark when ANY piece arrived and measured the silence from the end of THAT piece, so the wait had already "elapsed" and the unfinished answer was sent at that instant. Reproduced: the previous code, unit level, sends at 5.8 s into a scenario where the respondent is mid-sentence; the previous client in a browser with a 2.6 s speech-to-text delay sent TWO answers for two sentences, the first while the second was being spoken. Now a start of speech is counted until its own piece is back; nothing is decided meanwhile; silence is measured from the end of the last speech (`apps/runtime/lib/voice/turnHold.ts`).
2. **The same in the realtime voice, by two routes (read in the code; not run — no provider here).** A finished-looking utterance was sent with a wait of 0 after the provider's fixed 1.1 s of silence; and a transcript arriving while the respondent spoke again started a timer that fired mid-sentence. The realtime voice now uses the same answer-holding class as the hands-free voice.
3. **The realtime voice nudged a respondent who was talking (read in the code; not run).** Its "no activity" clock was reset only when the MODERATOR spoke, so an answer longer than the study's silence setting drew a "are you still there?" turn in the middle of it. The clock now follows the respondent's speech, and no mode nudges while a sentence is being spoken, read, or held, or while the moderator's voice is playing.
4. **A fixed wait regardless of the speaker.** Every wait came from the words alone (2.6 s after a complete sentence, 1.9 s after a long one). A respondent whose ordinary pause between sentences is 3 s was cut at every full stop, however often they had just gone on after such a pause. The pauses a respondent resumes from are now measured and become a floor under later waits (80th percentile + 25 %, needs two observations, bounded at 15 s); a study may set its own floor.
5. **Words lost from long answers.** The detector closes an utterance at 60 s even if the voice is still going; the controller then trimmed 0.8 s of "hang-over silence" from a piece that had ended on speech. Measured in a browser: the first piece of a 63 s answer is now 60.2 s long; the same arithmetic gave about 59.6 s before (not measured on the previous build).
6. **A Hindi answer written in English.** Speech-to-text was always told the INTERVIEW's language. A speech-to-text model told to expect English is known to write English whatever it hears (that behaviour was not observed here — there is no real service in this workspace; what was read in the code is that the hint was always the interview's language). Nothing recorded which language a turn was in. Now the hint is what the respondent says they speak, or nothing when the language is to be detected, and each answer records its language and how it is known.
7. **Pieces dropped without a word.** Tap-to-talk: a piece whose request did not get through was skipped silently, and a service error on one piece threw away every later piece. Hands-free: an unreadable piece vanished when other words were already held. A spoken answer whose turn request failed disappeared with the error message. "No speech in this audio" and "the service failed" were the same 502.
8. **A hold that could wait forever.** Pressing pause mid-word dropped the capture but left the hold waiting for its piece; the held answer stayed unsent until the respondent spoke again.
9. **A correction lost its original.** Typing over a held spoken answer sent it as a typed answer; what speech-to-text had heard was not kept.

### What changed

- **Turn-taking** — as above, plus: "I'm done" pressed while a sentence is still being read waits for that sentence; a piece that never comes back is counted as unread after a 90 s backstop; the model's "finished" verdict can no longer shorten a wait below the respondent's measured pace or the study's floor. Nothing is a fixed delay: "that's all" and "I'm done" are never held back.
- **Two transcripts** (`packages/engine/src/aiInterviewTranscript.ts`). The respondent's own words are `text`, never replaced. Each participant turn's `decision.transcript` holds: spoken or typed; the language and whether it was detected, chosen by the respondent, or assumed from the interview; whether the respondent corrected the transcript; how many pieces could not be read; the English reading and its status (final, failed, not needed, off). The English is made by a separate model call that carries only the answer (contact details masked), while the moderator's reply is being written; it waits at most 9 s and the answer is never held back for it. When the moderator's own call already translates (non-English interview, English guide), that translation is reused.
- **On the respondent's page**: held words are marked "Not sent yet" with a provisional English reading; sent turns show the words and the English; "Edit my words" before sending; a "I am speaking in" choice with "Detect automatically"; "Stop the voice" (all voice modes) and "Listen again" (tap-to-talk) that do not move the interview; a noise that cut the moderator off replays the turn from that sentence instead of counting as an interruption; an unsendable answer goes into the box; unsent words survive a reload. 12 new labels in the 20 built-in languages.
- **For the researcher**: under each answer — the English, the language and how it is known, "corrected by the respondent", "English translation not made", unread pieces; **Download transcript (CSV)** with both transcripts (formula-guarded, redacted as the screen is). Three settings: **Shortest pause before replying (voice)**, **Spoken language**, **English translation of answers**. The finished interview's transcript record keeps the English and the spoken language beside the original segments; coding and quotes read the original.
- **Backward compatibility**: no migration; no stored interview is changed; a turn recorded before has no transcript record and none is invented (its stored translation is shown as English only when the guide is in English). Studies with none of the new settings behave as before except for the corrections above and the default noted under limits.

### Not done / limits

- **No real voice was used.** The microphone is a generated tone; speech-to-text, the model and the moderator's voice are the stand-ins. Nothing here shows how a real speech-to-text service handles Hindi, mixed Hindi-English, noise, or slow speech. Not Tested: a real person, a real provider, a phone, Safari, Firefox, Android.
- **The realtime voice changes were not run at all** (no provider is configured here): the shared answer-holding, the end-of-speech and failed-transcription events, stopping the voice, the speaking language at session start, and the fall-back to tap-to-talk when the connection drops are written from the protocol the existing client already reads. Treat as Not Tested.
- **Replaying a turn after a noise** is tested in the state machine only; the controller's replay was not exercised in a browser. Background noise was not simulated.
- **The English default costs money and shows respondents something new.** From deployment, any study whose respondents answer in another language gets the English reading — one extra metered model call per answer, plus one per held piece for the live view — unless **English translation of answers** is set to team-only or none. Existing studies are included. This follows the brief; say if the default should be "none" for studies launched before.
- **Language detection depends on the provider.** Whisper-class endpoints report a language; the `gpt-4o-transcribe` models do not (the turn then says "chosen" or "interview"); the Google adapter needs a language and falls back to English when none is given, so "detect" does not work with it. Short pieces are known to be misdetected by Whisper-class models (Hindi and Urdu in particular); the respondent's own choice is the control for that.
- **One language per answer.** Code-switched speech is kept as the service wrote it; there is no per-word language, and no word-level timestamps for either transcript (turn start and length only, as before).
- **Romanised Hindi typed in an English interview** is not detected and gets no English reading.
- **The English is stored inside the turn's decision JSON**, not in a column of its own. It is a separate field from the words, but a database report over columns will not see it. No backfill of earlier interviews.
- **Translation quality is untested on a real model.** Contact details are masked before translation, so the English shows `[phone]`-style placeholders where the original has the details.
- **15 seconds is still the longest silence held**; a respondent silent longer mid-answer is taken as finished. Three unanswered nudges still close an interview as abandoned.
- **The respondent's pace needs two resumed pauses**, so the first answer of an interview is judged from its words alone.
- **Unsent words are kept in the respondent's browser** (local storage) until sent or the interview ends.
- **"Listen again" exists only in tap-to-talk voice.** "Edit my words" lets a respondent in a voice-only study type a correction.
- **Voice + camera** uses the tap-to-talk path and was not run in a browser for this change.
- **Studio's new controls and the download button were built and type-checked, not opened in a browser.** The CSV function and the redaction are unit-tested.
- **Moderator quality** (repeated questions, probing, following the guide) and **session-length limits** were not examined beyond what the turn-taking needed; `pnpm eval:ai` was not run.
- **`scripts/ai-interview-test.mjs` stops at an older step**: it expects "ok" after a rule probe to be probed again and the moderator moves on. The previous server logic gives the same reply for that exchange (compared directly), so the expectation is out of date; the suite's later steps were not reached, and it was not repaired here.
- **The new browser suite is not in the pipeline** (it needs a runtime with no database); it runs locally. `pnpm bench` and `pnpm audit:deps` were not run.


Tests:
- Qualtrics scripts: `qualtricsRuntime.test.ts` (9); `scripts/qsf-script-runtime-test.mjs` (7 checks in the real runtime preview, in a browser). Import 223 pass, Studio 1,393 pass.
- QSF corpus: `qsfGridLogic.test.ts` (6, each imported condition run in the engine). Import 214 pass, Studio 1,393 pass. 134 real files: all import; engine-level check as in docs/QSF-CORPUS-2026-12-08.md §2a.
- Staging HTTP suite, first run on staging: 88 of 98 (the 10 failures were suite assumptions, corrected, not re-run).
- Staging HTTP suite: fixtures checked against the built packages (definition parses; CSV 6/6 columns, 60 rows; frame codes 60/60; agent 3 steps; reproducible export 60 rows). The suite itself has not been run against staging.
- Analytics M6–M9, final run on 3 December: schema 20, engine 3,097, templates 205, import 208, analytics 1,088 (all folders), Studio 1,393, runtime 183, all passing; auth audit 372 handlers 0 problems, tenancy 0 problems, 122 migrations in sequence (M6–M9 add none), public docs current; `scripts/analytics-ask-test.mjs` in full: 32 checks (the 18 it had, and 14 for M6–M9).
- M9: analytics `textToNumbers.test.ts` (13: words, whole-word / prefix / phrase matching, negation and blocking, edit distance, the list with misspellings, numbers and ranges, frames as dataset variables with their bases, the reports, the variables in ordinary analyses, frames that cannot be computed, the plan and the picker's metadata, `checkFrame`); engine `textFrameActions.test.ts` (2); Studio `textFrames.test.ts` (2); `scripts/analytics-ask-test.mjs` with `ASK_ONLY=text` (4 checks).
- M8: analytics `export/reproducible.test.ts` (18: fourteen analyses exported and their `reproduce.py` run with python3, a tampered number and tampered data fail, an uncovered kind, the package's contents and provenance, what is not scripted). The run-it tests are skipped where python3 with pandas, scipy and statsmodels is missing; here they ran. `scripts/analytics-ask-test.mjs` with `ASK_ONLY=repro` (3 checks: the download through the screen, unzipped and run).
- M7: analytics `stats/moreModels.test.ts` (14: ordinal against statsmodels, parameter recovery, a flagged violation, refusals, the binary cut; correspondence against numpy on the smoking data, the identities, order and empty rows; the tree's multipliers, planted structure, split statistic, no tree on noise, numeric outcome, limits and missing answers) and `analyses/moreModels.test.ts` (7: the three as analyses on the fixture); `scripts/analytics-ask-test.mjs` with `ASK_ONLY=models` (3 checks). Analytics, all folders: 1,057 pass.
- M6: analytics `analysisAgent.test.ts` (12: the planted effects are found and the unplanted one is not, the screen's p-values equal the package's own corrected as one family, every handed-over analysis runs and gives the same statistic, drivers and the re-read gap, the switch to rank tests, the two early stops, shuffled answers report nothing, a near-copy set aside, asking back, a single-choice outcome, the budget and determinism, the weighted caution); `scripts/analytics-ask-test.mjs` with `ASK_ONLY=agent` (4 checks).
- Programming P6–P10, final run on 3 December: schema 20, engine 3,095, templates 205, import 208, analytics 531, Studio 1,391, runtime 183, all passing; auth audit 372 handlers 0 problems, tenancy 0 problems, 122 migrations in sequence (P6–P10 add none), public docs current; browser sections p6 4, p7 3, p8 4, p9 3, p9r 4, p10 4; `logic-scripts-sandbox-test.mjs` section A (9) still passes with `api.props` added to every component.
- P9: engine `componentKit.test.ts` (12: the starters pass their check, a file read back, seven kinds of finding, properties read through an alias, property values, install, refusals and notes, the answer check, the write channel, dictionary and flatten agree, `api.props`, a hand-written component as a kit); analytics `kitRoles.test.ts` (1); `scripts/programming-phase3-browser.mjs` `PRG_ONLY=p9` (3 checks, Studio) and `PRG_ONLY=p9r` (4 checks, runtime preview on :3001).
- P10: templates `debugRun.test.ts` (9: the walk matches the engine's own, shown/why/answer source, changes and watches, passed-over reasons for a block and both branch arms, a terminating skip, why-not-shown in four situations, three kinds of stop, a refused answer, determinism and compare after an edit); `scripts/programming-phase3-browser.mjs` `PRG_ONLY=p10` (4 checks). Templates: 205 pass.
- `engine/coedit.test.ts` (5): both editors' changes survive; a clash keeps this editor's; following; a chain of
  saves that converges; who may write the draft. `scripts/programming-phase3-browser.mjs`: 3 checks (a stale
  save reconciled, both people's work in the editor, Undo). The auth audit refuses the co-editor guard anywhere
  but the draft save (checked with a throwaway route).
- `engine/waves.test.ts` (4): starting; the next wave and its baseline; a question limited to waves, through the
  real runtime visibility; the overview. `scripts/programming-phase3-browser.mjs`: 4 checks on the Tracker tab.
- `engine/surveyMerge.test.ts` (9): list merge; fields, answers and questions merged without conflict; a conflict
  with both values; additions by both sides and a new page; a move with a rewording; removed against changed;
  logic and a branch arriving whole; the diff as lines; identities and every pair of five changes.
  `scripts/programming-phase3-browser.mjs`: 4 checks on the Versions tab.
- `import/learning.test.ts` (7): general choices only; what counts as usual; the usual answer first in the classic
  review; type changes with the ones left alone; hints; stored rows rebuilt; guided answers read back. Studio
  `import/lessons.test.ts` (4): both flows on apply and one workspace's rows; the guided question marked in
  place; edits through the database function and another workspace untouched; no migration. HTTP,
  `scripts/import-phase3-http.mjs`: 5 checks on the real routes (4 for I11, 1 for I9). Browser,
  `scripts/import-phase3-browser.mjs`: 2 checks. Import package suite: 208. Studio: 1,391.
- `import/exportAdapters.test.ts` (7): QSF with codes, logic and a screen-out, read back identical; Decipher;
  Triple-S; losses named and nothing approximated; a branch left out whole; an imported QSF back out; the
  read-back catching a cut file. `scripts/import-phase3-browser.mjs`: 2 checks on the Export dialog. Import
  package suite: 201.
- Studio `import/importTests.test.ts` (5): tests from a screener, all passing on it; the suite catches an edit
  that breaks a rule; nothing to test and the limit; cases rebuilt from the wire; storing with a duplicate and a
  changed survey. `scripts/import-phase3-browser.mjs`: 1 check on the import card. Import package suite: 194.
- `import/portfolio.test.ts` (6): a real export assessed; an unreadable file; duplicates; families; recurring
  questions; order and hours. Studio `import/portfolio.test.ts` (2). `scripts/import-phase3-browser.mjs`: 2 checks
  on `/migrate`.
- `import/trackerContinuity.test.ts` (9): unchanged; reversed codes and the fix through the engine; a code with
  another meaning; answers added, dropped, reworded; scale length and order; wording; rename, missing and new;
  a data file; refused fixes. Studio `import/continuity.test.ts` (3). `scripts/import-phase3-browser.mjs`: 4
  checks on the Tracker tab.
- `engine/diary.test.ts` (14): days by time zone, day start and a clock change; one entry a day; making up and
  missing; the end of a diary; the plan check; the grid; reminders. Runtime `portal/service.test.ts` (3 added):
  the card, the gate and the start link. Studio `qual/diaryLoad.test.ts` (2). `scripts/diary-browser.mjs`: 8
  checks (5 in the Studio's Diary tab, 3 in the portal at phone width).
- `qual/liveTranslation.test.ts` (4): what is sent; what counts as a translation; lines and their states; themes by
  language and glosses. `scripts/qual-phase3-browser.mjs`: 2 checks (captions through the real translate route
  with the stand-in provider; the by-language table).
- `qual/quantToQual.test.ts` (6): outcomes; segments with their numbers; who can be invited; the guide; themes to
  cases; speaker to case links. `scripts/qual-phase3-browser.mjs`: 4 checks on From the survey.
- `qual/board.test.ts` (5): standings; what each interview added and saturation; it moves with the coding; open
  questions; what is not evidence. `scripts/qual-phase3-browser.mjs`: 3 checks on the Board tab.
- `qual/delivery.test.ts` (6): an even interview; slower and faster; silences; fillers; what is not measured; no
  sentence names a feeling. `scripts/qual-phase3-browser.mjs`: the delivery card.
- `story/summaryCut.test.ts` (7): sentence cutting; the two-minute cut; nothing reworded; shorter lengths; quotes by
  consent with no names; layout with quote cards; the fitted length.
- reportvideo `summary.test.ts` (1): the cut plans inside its length and a quote card renders to video.
- `scripts/story-report-test.mjs` §1b, run with `ST_ONLY=summary`: 5 pass (two are the existing §1).
- `reportMerge.test.ts` (7): the diff in words; edits to different blocks; a conflict on one block; removed against
  edited; settings; order; a dashboard by widget.
- Studio `reportRevisions.test.ts` (4): baseline then save; two people on one copy; restore and the 200 limit; no
  migration.
- `scripts/report-builder-test.mjs` §6b, run alone with `RB_ONLY=collab`: 4 pass. The whole suite does not finish
  in this container, changed or not: the dev server and the browser run out of memory in §3.
- `repository.test.ts` (5): what a report, a story and a reel give; ranking and citations across projects; exact
  phrases, filters and the no-match sentences; one document per repeated sentence.
- `scripts/repository-browser.mjs`: 3 pass.
- `clientPortal.test.ts` (5): what the shelf lists; a decision is about a version; latest decision per reviewer;
  comments and replies; what a review must contain and who may decide.
- `scripts/client-portal-browser.mjs`: 4 pass (the shelf, comment and request changes, approve, a public link).
- `askSnapshot.test.ts` (7): tokens; the answer with table, chart, base and test; a named row and column; a question
  not covered; a filter and a drill value; a restricted viewer; block titles and an errored analysis.
- `scripts/share-ask-browser.mjs`: 4 pass (answer, refusal with what is covered, a named filter, print).
- `waveNarrative.test.ts` (7): the correction for measures tested; a single measure; not comparable, no data and small
  bases; every figure held by the report; composition and a real lift from generated waves; trend and baseline.
- Studio `trackerRequest.test.ts`: the narrative section in the answer. `scripts/wave-tracker-test.mjs`: 9 pass,
  one new for the narrative in the browser.
- `sourceQuality.test.ts` (5): the corpus groups and its genuine respondents; what does and does not link; the
  scorecard's standing rules; the reconciliation file's counts, reasons and CSV; weight proposals and drift.
- Quality: 159 pass.
- `adaptiveChallenge.test.ts` (5): doubt on the recordings; the synthetic genuine respondents; when one is chosen; the
  three kinds; the flag and the sanitising.
- Runtime `telemetrySanitize.test.ts`: one more, for challenges.
- The browser suite above.
- Quality: 154 pass. Runtime: 180 pass.
- `methodAgent.test.ts` (5): missing inputs asked for; all seven types build and their actions apply as checked; the
  approvals at every level; the sample rules; reading the type from words.
- `multiBrief.test.ts` (4): citations on every fact; questionnaire and dataset offers; a conflict; gaps and stimuli.
- Studio `methodProjectRequest.test.ts` (3): the sentence read into type, mode and inputs; sentences left alone; the
  plan answer and its build sentence.
- `studyRun.test.ts` (8): the explicit approvals at every level and stage; the four levels step by step; gates with
  and without facts; a full run on its own; held then approved; run until fieldwork stopping before the soft launch;
  a failed gate and a waiting step; autonomy changes, defensive reading, and comparison.
- `pretest.test.ts` (4);
- `specialistReview.test.ts` (3: the rubric arithmetic, a disagreement and an agreed cut, a large survey);
- Studio `pretestRequest.test.ts` (the sentences that ask for each, and those that do not).

Templates: 196 pass. Engine: 3,051 pass. Studio: 1,371 pass.
- 8 December, 0358: engine 3,097, import 228 (`qualtricsRuntime.test.ts` 14), renderer 12, schema 20, Studio 1,393, runtime 183; browser `qsf-script-page-test.mjs` 10, `qsf-script-runtime-test.mjs` 7.
- 9 December, 0359: engine 3,101 (`quotaCell.test.ts` 4), import 243 (`qsfPending.test.ts` 15), renderer 12, schema 20, Studio 1,393, runtime 183; browser `qsf-pending-page-test.mjs` 11, `qsf-script-page-test.mjs` 10, `qsf-script-runtime-test.mjs` 7.
- 9 December, 0360: engine 3,104 (`displayedReached.test.ts` 3), import 244 (`qsfPending.test.ts` 16), renderer 12, schema 20, Studio 1,393, runtime 183; browser `qsf-script-skin-test.mjs` 15, `qsf-script-page-test.mjs` 10, `qsf-script-runtime-test.mjs` 7, `qsf-pending-page-test.mjs` 11.
- 10 December, 0361: engine 3,110 (`verification.test.ts` 6), import 247 (`qsfPending.test.ts` 19), renderer 12, schema 20, Studio 1,396 (`verificationGuide.test.ts` 3), runtime 183; browser `qsf-verification-page-test.mjs` 9, `qsf-script-skin-test.mjs` 15, `qsf-script-page-test.mjs` 10, `qsf-script-runtime-test.mjs` 7, `qsf-pending-page-test.mjs` 11.
- 10 December, 0362: engine 3,113 (`carryNotColumns.test.ts` 3), import 249 (`qsfPending.test.ts` 21), renderer 12, schema 20, Studio 1,396, runtime 183; browser scripts unchanged (9, 15, 10, 7, 11).
- 10 December, 0363: engine 3,113, import 249, renderer 24 (`voiceDockCore.test.ts` 6, `liveStageCore.test.ts` 6), schema 20, Studio 1,396, runtime 183, analytics live + qual 108 (`liveCaptions.test.ts` 6); browser `voice-dock-browser-test.mjs` 7 (the real group page), `live-room-page-test.mjs` 10 (the real participant room, its API answered by the test). `live-session-test.mjs` not run (memory).
- 10 December, 0364: engine 3,113, import 249, renderer 24, schema 20, Studio 1,396, runtime 183, analytics live + qual 119 (`sessionAnalysis.test.ts` 11); browser `session-analysis-browser-test.mjs` 9 (the Studio sandbox, a written model reply with seven statements the transcript does not carry); tenancy audit 0 problems, auth guard audit 374 handlers 0 problems, migration audit in sequence.
- 10 December, 0365: engine 3,113, import 249, renderer 24, schema 20, Studio 1,399 (`sessionAnalysisMark.test.ts` 3), runtime 183, analytics live + qual + qualitative export 135 (`sessionAnalysis.test.ts` 15, `qualDocx.test.ts` 5); browser `session-analysis-browser-test.mjs` 15 (the Studio sandbox: writing, the checks, editing, the download); tenancy audit 0 problems, auth guard audit 374 handlers 0 problems.
- 10 December, 0366: engine 3,114 (`surveySource.test.ts` 5, one new), import 249, renderer 24, schema 20, Studio 1,399, runtime 183; benchmark `source_round_trip` 39 of 39 fixtures identical (35 of 39 before); the five Qualtrics fixtures compared one by one.
- 11 December, 0367: engine 3,118 (`emptySelections.test.ts` 4), analytics 1,099 in all folders (`multiBase.test.ts` 5; three existing tests moved to the new base), import 249, renderer 24, schema 20, Studio 1,401 (`passwordRule.test.ts` 2), runtime 183, templates 205, exporters 166, quality 159, interviews 184, designs 154, reportvideo 10; both apps type-check; benchmark: no regression; the audit's independent statistics check re-run on the everyone-asked base: 70 of 70; auth audit 374 handlers 0 problems, tenancy 0 problems, 125 migrations in sequence, public docs current.
- 11 December, 0368: quality 162 (`server.test.ts` 12, three new: one download then 50 small checks, the cases never served from memory, the limit), runtime 183, Studio 1,401; the respondent app type-checks.
- 12 December, 0369: `dependency-audit.mjs --self-test` 11 cases; the gate on the real audit: 31 advisories, 0 problems (4 packages accepted); schema 20, engine 3,118, import 249, renderer 24, Studio 1,401, runtime 183, exporters 166, designs 154, analytics export 54, all passing on the overridden versions; the respondent app served its home page and stylesheet in development mode.
- 12 December, 0370: Studio 1,411 (`securityHeaders.test.ts` 10); `scripts/security-headers-browser-test.mjs` 13 checks on a running Studio (headers on a page, an API answer, a redirect and a shared report; cross-site POST, PUT, PATCH, DELETE and a "null" origin refused; own origin and no-Origin callers reach the handler; the report endpoint; five public pages opened with nothing blocked by the enforced part and nothing reported by the report-only part); `pnpm audit:code` passes end to end; engine `waves.test.ts` 4, analytics `delivery.test.ts` 6; the Studio type-checks.
- 13 December, 0371 (Next.js 15.5.29, React 19.3): schema 20, engine 3,118, import 249, renderer 24, Studio 1,411, runtime 183, interviews app 4; `pnpm audit:code` passes; all three apps and the renderer type-check; production builds as described above. Browser, on the production servers (`next start`): respondent app `voice-dock-browser-test` 7, `live-room-page-test` 10, `qsf-script-runtime-test` 7, `qsf-verification-page-test` 9, `qsf-pending-page-test` 11; Studio `security-headers-browser-test` 13, `session-analysis-browser-test` 15, `builder-editor-nov13-test` 9, `canvas-test` 38, `block-actions-test` 14, `blocks-test` (all its checks), `e2e-smoke` (all its checks), `report-builder-test` 26 (the whole suite, which never finished on the development server here), `crosstab-quick-tables-test` 6. Not passing: `copilot-test`, `analytics-test` (outdated lists), `live-session-test` (browser closed).
- 13 December, 0372 (security log): Postgres 16, every migration applied (0002 onward twice), `scripts/audit-log-sql-test.sql` 29 of 29 (run twice), `scripts/access-sql-test.sql` 44 of 44; 320 rows inserted from eight sessions at once took 320 distinct chain positions and verified; backfill run on four old-style rows. Access 137, Studio 1,420 (`securityLog.test.ts` 9), schema 20, engine 3,118, import 249, renderer 24, runtime 183; Studio type-checks; `pnpm audit:code` passes (375 handlers); Studio production build; browser `scripts/security-log-page-test.mjs` 14 (the real page, API answers written by the test). The route was not run against a database.
- 13 December, 0373: access 137, Studio 1,421 (`securityLog.test.ts` 10, one new); Studio type-checks; auth audit 375 handlers, 0 problems. On production (read-only): migration 0126 recorded, 3,185 audit rows all sealed, 11 chains verified with nothing broken; the exported file (426 rows) checked for shape, order, seals and wording.
- 13 December, 0374: Studio 1,430 (`auditWrite.test.ts` 8; `securityLog.test.ts` 11, one new), access 137, schema 20, engine 3,118, import 249, renderer 24, runtime 183; Studio type-checks; `pnpm audit:code` passes; Studio production build; browser `security-log-page-test.mjs` 15 and `security-headers-browser-test.mjs` 13 on the production server.
- 13 December, 0375: Studio 1,438 (`opsAlert.test.ts` 3, `qualitySweep.test.ts` 5); Studio type-checks; `pnpm audit:code` passes. Not run in a browser or against a database.
- 14 December, 0376: the loader launches Chromium here; with only a WebKit build present it accepts the package; with none it refuses. No suite was run on Firefox or WebKit.
- 14 December, 0377: access 137, Studio 1,439 (`securityLog.test.ts` 12, one new); Studio type-checks; auth audit 375 handlers, 0 problems. On production (read-only): the sign-in row of 14 December carries `source: { device, country }`.
- 14 December, 0378: Postgres 16 with every migration applied (0127 twice), `scripts/sso-sql-test.sql` 21 of 21, `audit-log-sql-test.sql` 29 of 29; Studio 1,453 (`sso/domains.test.ts` 8, `sso/domainCheck.test.ts` 4, `workspaceScope.test.ts` 2), access 137; Studio type-checks; `pnpm audit:code` passes (378 handlers).
- 14 December, 0379: Studio 1,480 (`sso/oidc.test.ts` 16, a real exchange against a provider the test starts; `sso/decide.test.ts` 11); access 137; Studio type-checks; `pnpm audit:code` passes (381 handlers); `pnpm audit:deps` 0 problems; Studio production build; browser on the production server: `sso-setup-page-test.mjs` 15 (run three times), `security-log-page-test.mjs` 15, `security-headers-browser-test.mjs` 13.
- 14 December, 0380: Studio 1,482 (`sso/oidc.test.ts` 18, two new: a provider that does not decode the header, and a 401 challenge); the first of the two fails with the library's own header and passes with this one; Studio type-checks.
- 14 December, 0381: Postgres 16, migration 0128 applied twice, `scripts/sso-sql-test.sql` 23 of 23 (two new); access 137; Studio 1,496 (`sso/required.test.ts` 8, `sso/signInStep.test.ts` 6); Studio type-checks; `pnpm audit:code` passes; Studio production build; browser on the production server, API answers written by the test: `sso-required-page-test.mjs` 16 (run twice), `sso-setup-page-test.mjs` 15, `security-log-page-test.mjs` 15, `security-headers-browser-test.mjs` 13. No route of this patch was run against a database.
- 14 December, 0382: Postgres 16, migration 0129 applied (three times), `scripts/workspace-invite-sql-test.sql` 31 of 31 (rolled back, run several times), `access-sql-test.sql` 44 of 44, `audit-log-sql-test.sql` 29 of 29, `sso-sql-test.sql` 23 of 23; mail 34 (one new); access 137; Studio 1,500 (`workspace/invite.test.ts` 4); Studio type-checks; `pnpm audit:code` passes (387 handlers); Studio production build; browser on the production server, API answers written by the test: `workspace-members-page-test.mjs` 17, `sso-required-page-test.mjs` 16, `sso-setup-page-test.mjs` 15, `security-log-page-test.mjs` 15, `security-headers-browser-test.mjs` 13. `auth-collaboration-test.mjs` changed, not run. No route of this patch was run against a database.
- 22 December, 0383: Postgres 16, migration 0130 applied twice; `workspace-invite-sql-test.sql` 48 of 48 (17 new: a member's own role, and an account created the way single sign-on creates it), `access-sql-test.sql` 44 of 44 (unchanged, on the changed access function), `sso-sql-test.sql` 23, `audit-log-sql-test.sql` 29; access 137; Studio 1,506 (`sso/decide.test.ts` 15, four new; `sso/provisionRules.test.ts` 2); Studio type-checks; `pnpm audit:code` passes (387 handlers); Studio production build; browser on the production server, API answers written by the test: `sso-required-page-test.mjs` 17 (one new), `workspace-members-page-test.mjs` 17, `sso-setup-page-test.mjs` 15, `security-log-page-test.mjs` 15, `security-headers-browser-test.mjs` 13. No route of this patch was run against a database or a provider.
- 22 December, 0384: Postgres 16, migration 0131 applied twice; `workspace-invite-sql-test.sql` 64 of 64 (16 new: removal), `access-sql-test.sql` 44, `sso-sql-test.sql` 23, `audit-log-sql-test.sql` 29; access 137; Studio 1,515 (`workspace/memberRules.test.ts` 9); Studio type-checks; `pnpm audit:code` passes (388 handlers); Studio production build; browser on the production server, API answers written by the test: `workspace-members-page-test.mjs` 22 (five new), `sso-required-page-test.mjs` 17, `sso-setup-page-test.mjs` 15, `security-log-page-test.mjs` 15, `security-headers-browser-test.mjs` 13. The route was not run against a database.
- 22 December, 0385: Postgres 16, migration 0132 applied twice; `sso-sql-test.sql` 30 of 30 (seven new: the rate limit), `workspace-invite-sql-test.sql` 64, `access-sql-test.sql` 44, `audit-log-sql-test.sql` 29; schema 20, engine 3,118, import 249, renderer 24, runtime 183, mail 34, access 137; Studio 1,522 (`rateLimitRules.test.ts` 4; `workspace/memberRules.test.ts` 11, two new; `sso/required.test.ts` 9, one new); Studio type-checks; `pnpm audit:code` passes (388 handlers), `pnpm audit:deps` 0 problems; Studio production build; browser on the production server, API answers written by the test: `workspace-members-page-test.mjs` 22 (failed once in six runs before the page fix, then five of five), `sso-required-page-test.mjs` 17, `sso-setup-page-test.mjs` 15, `security-log-page-test.mjs` 15, `security-headers-browser-test.mjs` 13. Not run: analytics, exporters, designs, templates, quality, interviews (not touched by patches 3 to 6); `auth-collaboration-test.mjs`; anything against a provider.
- 22 December, 0386: Studio 1,528 (`securityOverview.test.ts` 6); Studio type-checks; `pnpm audit:code` passes (389 handlers); Studio production build; browser on the production server, API answers written by the test: `security-nav-page-test.mjs` 13 (run four times; screenshots at 1360, 820 and 390 pixels looked at), `security-log-page-test.mjs` 15, `workspace-members-page-test.mjs` 22, `sso-required-page-test.mjs` 17, `sso-setup-page-test.mjs` 15, `security-headers-browser-test.mjs` 13. No migration in this patch. The overview route was not run against a database.
- 22 December, 0387: Studio 1,540 (`workspace/signInRules.test.ts` 12); Studio type-checks; `pnpm audit:code` passes (391 handlers); Studio production build; browser on the production server, API answers written by the test: `security-nav-page-test.mjs` 16 (three new: the editor; run three times, one screenshot looked at), `security-log-page-test.mjs` 15, `workspace-members-page-test.mjs` 22, `sso-required-page-test.mjs` 17, `sso-setup-page-test.mjs` 15, `security-headers-browser-test.mjs` 13. No migration. The route was not run against a database.
- 22 December, 0388: Postgres 16, migration 0133 applied twice; `workspace-invite-sql-test.sql` 79 of 79 (15 new: confirming an address), `access-sql-test.sql` 44, `sso-sql-test.sql` 30, `audit-log-sql-test.sql` 29; mail 35 (one new); access 137; Studio 1,545 (`signup/verification.test.ts` 5); Studio type-checks; `pnpm audit:code` passes; Studio production build; browser on the production server, API answers written by the test: `signup-verify-page-test.mjs` 9 (run twice), `security-nav-page-test.mjs` 16, `security-log-page-test.mjs` 15, `workspace-members-page-test.mjs` 22, `sso-required-page-test.mjs` 17, `sso-setup-page-test.mjs` 15, `security-headers-browser-test.mjs` 13. Not run: `collaboration-test.mjs` (the older sign-up browser test); any route against a database or a mail provider.
- 22 December, 0389: mail 36 (one new); access 137; Studio 1,549 (`signup/verification.test.ts` 9, four new); Studio type-checks; `pnpm audit:code` passes; Studio production build (twice); the nightly job answers 401 without its secret on the built server; browser on the production server, API answers written by the test: `signup-verify-page-test.mjs` 9 (run three times), `sso-required-page-test.mjs` 17, `security-nav-page-test.mjs` 16, `security-log-page-test.mjs` 15, `workspace-members-page-test.mjs` 22, `sso-setup-page-test.mjs` 15, `security-headers-browser-test.mjs` 13. No migration; the SQL tests were not re-run (nothing they cover changed). No route was run against a database or a mail provider.
- 22 December, 0390: engine 3,138 (`quotaVisual.test.ts` 20 new, including the real quota engine counting and stopping on cells the builder wrote, and the linter accepting them); Studio 1,549; Studio type-checks; `pnpm audit:code` passes; public reference pages current; Studio production build (twice); browser on the production server's sandbox, counts answered by the test: `quota-visual-test.mjs` 19 (run three times; drag and drop, nesting, crossing, both editors in step, an OR cell left identical), `quota-dashboard-test.mjs` 16 (existing, unchanged). Not run: the runtime suite and the other packages (nothing they cover changed); any survey taken by a respondent; anything against a database.
- 23 December, 0391: engine 3,152 (`quotaVisual.test.ts` 26, six new; `listFillVisual.test.ts` 8 new, the real allocation engine deciding on what the builder wrote); Studio 1,552 (`visual/prefs.test.ts` 3 new); Studio type-checks; `pnpm audit:code` passes; public reference pages current; Studio production build (three times); browser on the production server's sandbox, counts answered by the test: `quota-visual-test.mjs` 33 (run twice on the final build; mouse drag, touch drag by CDP touch events, reorder, numbers/dates/text/none/all, notes set aside, editor remembered, 820 px and 390 px), `listfill-visual-test.mjs` 16 (run three times), `quota-dashboard-test.mjs` 16, `listfill-simple-test.mjs` 5, the Studio half of `listfill-least-test.mjs` (3; its runtime half needs the respondent app, not running). Screenshots at 1,700, 820 and 390 px were looked at. Not run: runtime suite and other packages (nothing they cover changed); any real touch device; anything against a database.
- 24 December, 0392: engine 3,168 (`quotaMatrix.test.ts` 16 new: the real quota engine counting and stopping on option, grid, number, multi-field, hidden and calculated cells; `quotaVisual.test.ts` 26, updated for ≥ / > labels); Studio 1,553 (`visual/prefs.test.ts` 4, one new); Studio type-checks; `pnpm audit:code` passes; public reference pages current; Studio production build (four times); browser on the production server's sandbox, counts answered by the test: `quota-visual-test.mjs` 17 (rewritten; run twice on the final build), `quota-dashboard-test.mjs` 16, `listfill-visual-test.mjs` 16, `listfill-simple-test.mjs` 5. Screenshots of the row view, the cross-tab, the grid, the number conditions, an existing quota and 390 px were looked at. Not run: runtime suite and other packages; anything against a database; any deployed survey.
- 25 December, 0393: full run: schema 20, engine 3,181 (`exitRules.test.ts` 12 new: every one walks a respondent through start, answer, advance; `quotaMatrix.test.ts` 17, one new), import 249, renderer 24, Studio 1,553, runtime 183; Studio and runtime type-check; `pnpm audit:code` passes; public reference pages current; Studio and runtime production builds; browser, Studio on its production server and the respondent app's preview on its own: `exit-rules-test.mjs` 11 (rules made on the screen, then 15 respondents walked through the real runner with the definition the Studio produced: three vendors, no vendor, a value on the link; completed, screened out, quota full), `vendor-setup-test.mjs` 10 (existing, unchanged), `quota-visual-test.mjs` 18 (one new section: several answers ticked per question), `quota-dashboard-test.mjs` 16, `listfill-visual-test.mjs` 16. Not run: any deployed survey, any database, a signed vendor exit with rules, the sign-in portal path.
- 26 December, 0394: engine 3,187 (`quotaMatrix.test.ts` 23, six new: exact distribution, total and split, unticked rows, row and column totals, reading a pasted block, applying it); Studio 1,553; Studio type-checks; `pnpm audit:code` passes; Studio production build (twice); browser on the production server's sandbox: `quota-visual-test.mjs` 22 (four new: cross-tab by default with the summary sentence, 500 split 40/60 × 10/20/30/40, row / column / grand totals typed, paste into the cross-tab and into the row view; run twice on the final build), `quota-dashboard-test.mjs` 16. Screenshots looked at. Not run: runtime suite and the redirect browser test (nothing they cover changed); a real copy from Excel; anything against a database.
- 27 December, 0395: full run: schema 20, engine 3,197 (`vendorEdit.test.ts` 10 new, each walking respondents through start, answer, advance), import 249, renderer 24, Studio 1,557 (`nav/place.test.ts` 4 new), runtime 183; Studio type-checks; `pnpm audit:code` passes; public reference pages current; Studio and runtime production builds; browser, Studio on its production server and the respondent app's preview on its own: `nav-persistence-test.mjs` 8 (refresh, the view inside a tool, Back / Forward, direct addresses, an unknown address, no console errors), `vendors-test.mjs` 13 (three vendors made on the form, then 15 respondents through the real runner: completed, screened out, quota full, cleaned and encoded values, a missing id, an unknown identifier, no vendor; then one vendor removed), `exit-rules-test.mjs` 11, `vendor-setup-test.mjs` 10 (existing, unchanged), `quota-visual-test.mjs` 22, `quota-dashboard-test.mjs` 16. `dashboard-overview-test.mjs` stops at a pre-existing assertion about menubar order (not from this patch). Not run: the server-side opening of a real project (no database here); any deployed survey; a signed vendor exit.
- 28 December, 0396: full run: schema 25 (five new: exactly the seventeen named, each still registered and resolving to itself, none offered anywhere, the list family gone and the form family's four cards, what was kept), engine 3,211 (`addressSearch.test.ts` 14 new), import 249, renderer 24, Studio 1,557, runtime 183; Studio and runtime type-check; `pnpm audit:code` passes; public reference pages regenerated and current; Studio and runtime production builds; browser, Studio on its production server and the respondent app started with the test address provider: `library-review-test.mjs` 29 (the picker family by family; Custom Form and Numeric Matrix picked; a survey holding all seventeen withdrawn types loaded, opened, rendered and three of them answered; countries typed in the Studio; suggestions after a pause with one request per word, a PIN and a ZIP code, the country limit, keyboard, click, Esc, the repeat that asks nobody, phone width), `geo-test.mjs` passes (one selector updated for the two-line suggestion), `variants-g6-test.mjs`, `oct06-review-test.mjs` and `october-review-test.mjs` pass (the harness now builds a withdrawn type with the engine's own factory). Stopped at older checks: `picker-taxonomy-test.mjs`, `variants-g1-test.mjs`, `oct07-review-test.mjs` (see the limits above). Not run: any real address service; any deployed survey; any database.
- 29 December, 0397: full run: schema 25, engine 3,217 (`clickAreas.test.ts` 6 new), import 249, quality 174 (`interactive.test.ts` 12 new: each rule on constructed answers, a careful respondent raising none, switches and strictness), analytics 1,110 (`interaction.test.ts` 11 new, ten respondents written out so each figure is counted by hand), renderer 24, Studio 1,557, runtime 183, templates 205; Studio and runtime type-check; `pnpm audit:code` passes; public reference pages current; Studio production build; browser, Studio on its production server: `interactive-results-test.mjs` 13 (the three analyses through the real builder: the click map on a 2:1 image with its 12 clicks, 9 ringed first clicks and three areas in the right place, the area variable crossed with gender, the timeline as lines, the dendrogram with named cards, the similarity heat map), `click-areas-test.mjs` 5 (an area drawn by dragging, recoded, deleted; the variables it gives; the respondent sees none of it; that last check ran against the previous respondent-app build). Screenshots of the click map and the dendrogram looked at. Not run: any database; report exports of the new charts; the quality settings screen.
- 29 December, 0398: full run: schema 25, engine 3,234 (`textHighlight.test.ts` 11 and `textHighlightWiring.test.ts` 6 new), import 249, quality 175 (one new), analytics 1,118 (`highlight.test.ts` 8 new, ten respondents written out), renderer 24, Studio 1,557, runtime 183, templates 205; Studio and runtime type-check; `pnpm audit:code` passes; public reference pages regenerated and current; Studio and runtime production builds; browser, both apps on their production servers: `text-highlighter-test.mjs` 16 (the library, the Studio settings, press-and-drag, tags, re-tag and unmark, comments, keyboard, "nothing stands out", the required message, a 390-pixel touch screen, sentence mode, a plain highlighter, the answer flattened to its columns), `interactive-results-test.mjs` 16 (three new: the passage drawn with liked words green, disliked red and contested grey, the tables, bars by sentence), `click-areas-test.mjs` 5 (re-run against the new respondent-app build), `library-review-test.mjs` 29 (unchanged). Screenshots of the respondent screen on desktop and phone and of the shaded passage looked at; the first version of the shaded passage stretched narrow words and was re-laid. Not run: any database; a real phone; a screen reader; report exports of the new chart; a multi-language survey.
- 29 December, 0399: full run: schema 25, engine 3,244 (`cardSort.test.ts` 6 new, `clickAreas.test.ts` 4 new), import 249, quality 175, analytics 1,126 (`interactionP1.test.ts` 8 new, answers written out so each figure is counted by hand: first-click success and medians, tags by area, image marks by area, Kendall's W, open and hybrid sorts), renderer 24, Studio 1,557, runtime 183, exporters 168 (`interactionLong.test.ts` 2 new), templates 205; Studio and runtime type-check; `pnpm audit:code` passes; public reference pages current; Studio and runtime production builds; browser, both apps on their production servers: `p1-interactive-test.mjs` 14 (tags, click time and the keyboard mark on a hotspot; the first-click target in the Studio and in the data; a picture shown for two seconds then hidden; an open sort made, named, moved and a pile removed, with the unnamed-pile message; a hybrid sort on a 390-pixel touch screen; the closed deck unchanged; Draw-on-Image's areas editor), `interactive-results-test.mjs` 17 (one new: pins and a stroke drawn on the image with the comments by area; the first-click table), and as regression `text-highlighter-test.mjs` 16, `click-areas-test.mjs` 5, `library-review-test.mjs` 29, `geo-test.mjs` 9. The open sort's first run in the browser found the page deleting own piles (fixed, with a unit test). Not run: the interactions download through its route; any database; a real phone; a video as a timed stimulus.
- 29 December, 0400: full run: schema 25, engine 3,266 (22 new: `treeTest.test.ts` 6, `dialRating.test.ts` 8 for the dial and the tree test through validation, the dictionary and the data file, `qSort.test.ts` 4, `p2MethodTemplates.test.ts` 4), import 249, quality 177 (2 new), analytics 1,137 (11 new: `stats/manova.test.ts` 4 against reference values from an independent implementation, `interactionP2.test.ts` 7 with answers written out so each figure is counted by hand), renderer 24, Studio 1,557, runtime 183, exporters 169 (1 new), templates 205; Studio and runtime type-check; `pnpm audit:code` passes; public reference pages regenerated and current; Studio and runtime production builds; browser, both apps on their production servers: `p2-interactive-test.mjs` 20 (a tree typed and its destination ticked in the Studio; the respondent's walk with mouse, keyboard and on a 390-pixel touch screen, the give-up choice, the required message; the dial recorded once a second while a real six-second clip plays, nothing recorded while paused; a five-statement Q-sort set to 1 3 1, a full pile refusing, Next held until exact; the tree test, dial trace and MANOVA run from the analysis builder), and as regression `p1-interactive-test.mjs` 14, `interactive-results-test.mjs` 17, `text-highlighter-test.mjs` 16, `click-areas-test.mjs` 5, `library-review-test.mjs` 29, `geo-test.mjs` 9, `variants-g5-test.mjs` and `variants-g3-test.mjs` (media and drag-and-drop types, all passing). Screenshots of the tree test (desktop, phone, Studio), the dial, the Q-sort and the MANOVA result looked at; that found the dial question still carrying the tap instruction and calling a clip unplayable after it had loaded (both fixed). Not run: any database or deployed survey; a real phone; a screen reader; an embedded (YouTube / Vimeo) video in dial mode; report exports of the new results; the three templates through a live model in Intelligent Mode (the action path is unit-tested); the interactions download through its route.
- 29 December, 0401: full run: schema 25, engine 3,284 (18 new: tree editing and structure 7, the action path for the tree test, dial, Q-sort and card sort 4, the translated tree 3, Study design 2, own upload and oval areas 2), import 249, quality 177 (the MaxDiff test extended to a two-version design), analytics 1,152 (15 new: `stats/qmethod.test.ts` 5 on two viewpoints written out by hand, Box's M against an independent implementation 1, tree tasks / items / paths, dial by group and stored length, Q-method, the planned MANOVA 6, card-sort merge and the coded pile 2, PowerPoint and PDF of the interactive results 1), renderer 24, Studio 1,557, runtime 183, exporters 169, templates 205; Studio and runtime type-check; `pnpm audit:code` passes; public reference pages regenerated and current; Studio and runtime production builds; browser, both apps on their production servers: `p012-complete-test.mjs` 27 (the tree builder by mouse and keyboard in Studio, the same tree in Architect and in the Grid's cell, from an action, and from Study design; a tree answered in Spanish and read against the tree as written; a clip's length read from a real six-second file, and the dial warning on an embedded clip; nine Q-sort piles in one row and stacked on a phone; an oval area in the Studio and on the click map; a click timed from an image that arrived 2.5 seconds late; a picture uploaded in the preview and marked up at the next question; the highlighter in Japanese and Arabic; two tree tasks together, the dial by group, Q-method, a merged card sort and Box's M from the analysis builder), and as regression `p2-interactive-test.mjs` 20, `p1-interactive-test.mjs` 14, `interactive-results-test.mjs` 17, `text-highlighter-test.mjs` 16, `click-areas-test.mjs` 5, `library-review-test.mjs` 29, `geo-test.mjs` 9, `variants-g5-test.mjs`, `variants-g3-test.mjs`, `grid-mode-test.mjs` 57 and `study-design-test.mjs` 4, all passing; `architect-mode-test.mjs` stops at the demo-survey check described above. Screenshots of the tree builder (Studio and Grid), the Q-sort row, the Arabic passage and the new analysis results looked at; that found the Arabic passage laid out left-aligned with its full stop on the wrong side (fixed: the passage takes its direction from its text), a flat dial trace naming a "highest moment", and a tree test's path column offered as a question to analyse (both fixed). The browser test found a clip's stored length surviving a change of file (fixed). Not run: any database or deployed survey; storage-backed uploads; a reload of a real session; a real phone; a screen reader; the Word report; the methods through a live model.

P3 (0402): schema 25, engine 3,304 (20 new: the journey map 6, the prototype test and website task 8, and `p3Tasks.test.ts` 6 — each type made by an action, validated, and its data-file columns checked against the dictionary; the give-up wording translated; a screen recording told from a camera recording), import 249, quality 178 (1 new: the three rules and their honest twins), analytics 1,157 (5 new in `analyses/tasks.test.ts`, every number worked by hand: Wilson 31.3–83.2 for 6 of 10, misclicks 6 of 22, the journey's t interval, the website task's confirmed share), renderer 24, Studio 1,557, runtime 183, exporters 170 (1 new: prototype rows of the interactions file), templates 205; Studio and runtime type-check; `pnpm audit:code` passes; public reference pages regenerated and current; Studio and runtime production builds; browser, both apps on their production servers: `p3-test.mjs` 25 (a journey set up, answered by mouse, keyboard and on a 390-pixel touch screen, and its data-file row; a prototype's pictures, a third screen and a link dragged on a picture in the Studio, then clicked through with a misclick, a detour and the goal, "I'm done" elsewhere, giving up, keyboard, phone; a website opened in its own tab and the pasted address checked; a screen shared, recorded with the microphone and saved, and the phone fallback; the three analyses from the analysis builder), and as regression `p012-complete-test.mjs` 27, `p2-interactive-test.mjs` 20, `p1-interactive-test.mjs` 14, `interactive-results-test.mjs` 17, `text-highlighter-test.mjs` 16, `click-areas-test.mjs` 5, `library-review-test.mjs` 29, `geo-test.mjs`, `variants-g5-test.mjs`, `variants-g3-test.mjs`, `grid-mode-test.mjs` 57, `study-design-test.mjs` 4 and `q7-video-transcript-browser.mjs` 3 (the camera recorder, unchanged), all passing; `architect-mode-test.mjs` stops at the same demo-survey check as before. In the screen-recording check Chromium was started with flags that make it pick a screen by itself and use a synthetic display and microphone, so the recording is of a test pattern and the share picker was not operated by hand; in the website check the survey tab was told it had been hidden for 1.6 seconds, because an automated browser does not put a tab in the background. Screenshots looked at; they found the "Open the website" button with invisible text, the shared screen shown mirrored like a selfie, the journey line's dots stretched into ovals, an axis labelled "2, 1, 0, −0, −1, −2", and the journey drawn as bars — all fixed and looked at again. The schema's own rule that no two types share a base type, renderer and response model caught the screen recording reusing the camera's renderer name (fixed: its own name, same recorder). Not run: any database or deployed survey; a stored or transcribed screen recording; Safari or Firefox; a real phone; a screen reader; Architect and Flow modes for the new types.

P3 follow-up (0403): the pull request's `programming audit / harnesses` check failed on 0402. That harness renders every selectable type as the picker creates it and requires an answerable control; a new Website Task has no address yet and showed only "There is no website to open". I had not run this harness before delivering 0402 — it is not in my local run list, and it should have been. Fixed in the product, not the harness: with no address the respondent still gets the give-up choice, so a required question is not a dead end. Run after the fix: `programming-audit.mjs` 59 of 59, `programming-audit-browser.mjs` 31 of 31 (29 of 31 before), `p3-test.mjs` 26 (1 new), renderer 24, runtime type-check and production build. Not re-run for this one-file change: the other unit suites and browser regressions.

Translatable task wording, Study design and the plan (0404): schema 25, engine 3,316 (12 new: `taskWords.test.ts` 5 — each type's words listed only in a survey that has the type, Hindi validation messages with the researcher's own names kept, English when nothing is translated; `p3Methods.test.ts` 7 — the four methods built through the real action path with their guides, the plan's four task methods, their bases, explanations and the refusal of one planned on the wrong question), import 249, quality 178, analytics 1,158 (1 new: planned task analyses become runnable definitions that pass the server's readiness rule), renderer 24, Studio 1,557, runtime 183, exporters 170, templates 205; Studio and runtime type-check; `pnpm audit:code` passes; public reference pages regenerated and current; Studio and runtime production builds; the pull-request pipeline's two harnesses run locally this time, before delivery: `programming-audit.mjs` 59 of 59 and `programming-audit-browser.mjs` 31 of 31; browser, both apps on their production servers: `p3-language-test.mjs` 9 (a survey with all five types switched to Hindi in the respondent app: buttons, status lines, screen-reader names and validation messages in Hindi, untranslated ones in English; Study design recommending and building a journey map and a website task, the questions arriving in the survey), `p3-test.mjs` 26, `q7-video-transcript-browser.mjs` 3, and as regression `p012-complete-test.mjs` 27, `p2-interactive-test.mjs` 20, `p1-interactive-test.mjs` 14, `interactive-results-test.mjs` 17, `text-highlighter-test.mjs` 16, `click-areas-test.mjs` 5, `library-review-test.mjs` 29, `geo-test.mjs`, `variants-g5-test.mjs`, `variants-g3-test.mjs`, `grid-mode-test.mjs` 57 and `study-design-test.mjs` 4, all passing; `architect-mode-test.mjs` stops at the same demo-survey check as before. Found on the way: the model's per-turn capability brief went over its 2,200-character budget when the website-task analysis was listed as partial with a long note (now listed as a complete analysis of a self-reported measure; the question type itself stays partial in the capability list); and an edit script of mine emptied `journeyMap.ts` when it failed part-way, which was restored from the last commit before anything else was written. A screenshot of the Hindi page was looked at. Not run: any database or deployed survey; the translation screens; "Create the planned analyses"; a live model.

`architect-mode-test.mjs` repaired (0405): the test stopped at one check, that the workspace places Q9 in "Block 3". The screen was right and the expectation was stale: in the demo survey as it is built today, Q9's block (Contact details) is the fourth. The repository's history is one commit at that point, so when the demo survey changed cannot be read from it. The check now takes the block's number, its title, Q9's position on its page and whether it ends the block from the engine's `listBlocks` on the definition as it stands, instead of from fixed text. Nothing under `apps/` or `packages/` changed. Run: `architect-mode-test.mjs` 48 of 48, on the 0404 builds; the six checks after the one that used to stop it had not run for several patches and all pass. Not re-run for this test-only change: the unit suites and the other browser tests.

Operational safety (0406): storage 117 pass (1 new: the request-error hook reports the route pattern, drops ids and query strings, never throws). `scripts/migrate.test.mjs` 18 pass with a local Postgres 16 (9 pure; 9 against throw-away databases: the chain to 0133 on an empty database, production's missing-0124 state read as two pending files, nothing applied without `--yes`, checksums recorded and 0001–0090 back-filled, a second apply does nothing, an edited file reported, an unknown mark refused, a failing file rolled back whole, the password not in the output). The pipeline's migration steps replayed locally: 134 files, 0002 onward twice, then `migrate.mjs status --require-current` exit 0. `migration-audit` self-test 7 planted breaks. `pnpm audit:code` exit 0; public docs current; Studio, runtime and Interviews type-check clean and build. Live: three uncaught errors on the respondent app produced three log lines and one alert at a local receiver, with the route pattern and without the query string. Against the rebuilt apps: programming-audit 59/59, programming-audit-browser 31/31, p3-test 26, architect-mode 48.

Capacity, first part (0407): no unit tests changed. Seven loaded runs on a local Postgres 16 (100, 250, 500 and 1,000 virtual respondents at the default peer read; 250, 500 and 1,000 with it at 50), each followed by the integrity checks: 0 acknowledged finals missing, 0 with a different status, 0 sessions with two rows, 0 of 5 quota cells differing from the completes, 0 duplicate finals miscounted (over 260 sent), 0 stale saves that changed a row (over 80 sent). Single-respondent timings at 50 / 500 / 3,000 peers on a survey with 3,223 finished responses: final save 60 / 109 / 448 ms. `pnpm audit:code` exit 0.

Completion cost (0408): quality 184 pass (6 new: the remembered set equals a full read at each of 30 successive completions while reading at most 2 rows; test and live never mix and the response itself is excluded but kept; a scored response's fingerprints join the set; what the short read cannot see is corrected when the time is up; 0 switches it off and a burst larger than the window forces a full read; converted answers are remembered per answers object and per definition). Runtime 183 pass; runtime and Studio type-check clean; runtime builds. Fraud benchmark unchanged (63.3 / 29.3 / 75 / 0 / 8.8). Load kit on local Postgres 16, before and after at 100 and 150 virtual respondents, integrity checks zero in all four. programming-audit 59/59, programming-audit-browser 31/31, `pnpm audit:code` exit 0, public docs current. The runbook's quota check was run against the local test database (no rows). Not run: the other packages' unit suites (no code of theirs changed), Studio's browser suites, anything on staging.

Security (0409): storage 122 pass (5 new, body ceiling). Studio 1,561 pass (4 new: three for the work limits' path rules, one for missing table against missing column); runtime 183. Type-check clean and builds for Studio, runtime and Interviews. `security-e2e.mjs` 10 checks on local Postgres 16: erasure dry run, wrong confirmation refused, erasure verified with a quota hold removed, every table searched for the ids and the address and nothing found, another respondent untouched, the request recorded without the address; 60 export requests pass and the 61st and 62nd are 429 while an ordinary request is not; Studio and the respondent app answer 413 to 11 MB. Before the fix the same run showed the database refusing the quota-hold delete. Content policy: five Studio suites in report mode and three with it enforced (48 + 57 + 29 checks), no violation reported. programming-audit 59/59, programming-audit-browser 31/31, `pnpm audit:code` exit 0, public docs current. Not run: the other packages' unit suites, the Interviews app's ceiling end to end, anything on staging.

AI quality (0410): analytics 1,159 pass (1 new: the five falsehoods refused and seven true forms kept); the claims evaluation set 11 of 11. Engine 3,316; bench 14; Studio 1,563 (2 new for the fingerprint). `pnpm bench`: 13 of 15 measured, no regression against the previous baseline, then kept as the baseline; narrative gate 66 of 66 falsified refused (61 of 66 before the fixes), 12 of 12 true kept. `pnpm eval:ai` on the scripted provider: 67 of 67, fingerprint printed. Studio type-check clean; programming-audit 59/59; `pnpm audit:code` exit 0; public docs current. Not run: any model; the browser suites (no respondent or Studio screen changed); the other packages' unit suites.

Import and data quality, first part (0411): quality 185 pass (1 new: the farm is sent to review and not excluded; a common phone model at five addresses, an office of five devices and two people on one tablet do not fire). Schema 25, import 249, bench 14, Studio 1,563; Studio type-check clean. `pnpm bench` kept as the baseline with no regression: attacks detected 73.3% (63.3%), real people wrongly excluded 0%, sent to review 8.8%; import behaviour 99.6% of 281 testable scenarios (419 built, 138 not testable). programming-audit 59/59; `pnpm audit:code` exit 0; public docs current. Not run: the browser suites, the runtime's unit tests, any real response data.

Remaining items (0412): import 250 pass (1 new: three terminations in order — "must not fire" passes when a later rule ended the walk, "must fire" passes with the earlier rule steered around, no difference reported, and the walk names its end element). Corpus through the scenario runner: 279 identical, 1 different, 139 not testable. `security-e2e.mjs` 11 checks on local Postgres 16 with all seven tables planted and cleared and the Interviews app answering 413. `pnpm bench` kept as the baseline, no regression; bench 14; `pnpm audit:code` exit 0. Not run: the other packages' unit suites, the browser suites.

Controlled learning, first slice (0413): import 255 pass (5 new, the gate); Studio 1,567 (4 new: opt-in, three workspaces, two are not enough, opting out); access 137. `platform-patterns-sql-test.sql` 12 checks on a clean database (a sentence refused as a key and as a choice, a workspace id refused as a voter, approval refused at two workspaces and at two against two, a repeated vote counted once, approval and version, opt-out, retire, row-level security on with no policy, nothing executable by a browser role, sharing off by default); 0135 applied twice. `patterns-e2e.mjs` 12 checks through the real routes on local Postgres 16, ending with the platform's tables searched for every workspace id and a planted sentence. Studio type-check clean and builds; `pnpm audit:code` exit 0; programming-audit 59/59; public docs current. Not run: the browser suites, the benchmark (nothing it measures changed), anything on staging.

UI/UX brief, phase 1 (0414): Studio 1,576 pass (9 new: every method's sample written into Study design's boxes reads back as the same inputs; every method's sample can be added to an empty survey and a second copy reuses no question code; planning changes nothing; a choice design's sample becomes its study method's inputs; the five stages hold all nineteen tools once each). New browser suite `uiux-phase1-test.mjs` 24 checks: groups fold one at a time, by mouse and keyboard, search and selection; sample → guided set-up → Start empty; sample → Study design for CBC; add a sample with confirmation, Cancel, and one Undo (6 questions for Van Westendorp); wheel scrolling at three window sizes; stages; the two menu groups; no page errors. Also run after the change: `design-generators-test` 9, `design-generators-phase2-test` 5, `study-design-test` 4, `menu-conjoint-test` 4, `acbc-test` 5, `menubar-test` 28, `nav-persistence-test` 8, `qual-phase3-browser` 10, `qual-research-test` 9, `session-analysis-browser-test` 15, `programming-audit` 59/59, `programming-audit-browser` 31/31. Studio type-check clean; `pnpm audit:code` 0; public docs current. Failing and left, with reasons above: `platform-audit-nov10-test` (11 pass, then stale), `test-cases-test` (stale at its first check), `qual-synthesis-test` (9 pass, then Intelligent Mode).

Two P0 faults (0415): AI package 164 pass (7 new: a streamed answer longer than its timeout finishes; one that goes quiet is ended and says so; one still writing at the request's deadline is ended there; no deadline keeps the old clock; never answered; not streamed keeps one clock; the log carries what was written). Engine 3,319 (3 new: study parts are a task on an empty and an existing survey, in English and Hindi; one part alone is not; a large count and a translation go where they went). Studio 1,598 (22 new: 14 on website analysis against fixture sites reached by host name — static, JavaScript shell with manifest, shell with nothing, redirects and a loop, gzip and brotli, an 8 MB gzip bomb, slow, never answers, bot check with 403 and with 200, sign-in, 404, 502, a server that answers only the second request, a name that does not exist, a closed port, a PDF, private and metadata addresses, neutrals only, IPv4 before IPv6; 6 on the research task on the real engine — plan order, only the parts asked for, run to the end in 6 model calls, a gap repaired in one extra step, an unrepairable study ended as not complete after two rounds, what each part must leave; 2 on the timeout wording). `site-analysis-e2e.mjs` 11 checks on local Postgres 16 with the real route signed in and the Branding panel on a saved survey (bot check shown; a readable site shown with five stages, applied, and the saved theme read back: primary, typeface, 8px corners). `research-study-task-test.mjs` 8 browser checks (7 named steps in order, run to done, applied, nothing re-run after a reload, a gap repaired, one part stays a single turn). Also: `uiux-phase1-test` 24, `design-generators-test` 9, `brand-url-import-test` 6, `programming-audit` 59/59, `programming-audit-browser` 31/31, `pnpm eval:ai` 67/67 on the stand-in, Studio type-check clean, `pnpm audit:code` 0, public docs current. Not passing, reasons above: `copilot-tasks-test` (4 pass, then needs a development server), `desktop-layout-theming-test` (12 pass, then the preview fixture).

0416 (tests only): the pipeline's `verify` failed on the 0415 pull request after 16 minutes. Its log could not be read from here, and every step of the job passes on this machine on the 0415 commit: build, `pnpm -r typecheck`, `pnpm -r test` (exit 0), `pnpm bench` (no regression), `pnpm audit:code`, `pnpm audit:deps`, the docs check. So the cause is not confirmed. The likeliest is the new tests that run on real timers or depend on what "localhost" names on the machine, and those are what changed: the seven clock tests have margins of seconds where they had tenths (a streamed answer of 3.5 s against a 2 s silence limit; upper bounds no tighter than 12 s), the website fixtures listen on every local address and are given 10 s, and the "closed port" case uses a port the test itself has just released where it used port 9. Run under six busy processes on two cores: 7 of 7 and 41 of 41. No product code changed. If `verify` fails again, the step "The failures, named" on the failed run names the test.

0417 (the cause of the red `verify` on 0415, now known): the failing test was "a slow site is waited for; one that never answers is a timeout, said as one". On the pipeline's machine "localhost" is both 127.0.0.1 and ::1. The fixture that never answers timed out on the first address; the fetch then tried the second, where nothing listened, and reported that address's "refused". Two faults in the product, not only in the test: (1) when every address fails, the last address's error was reported — it is now the first, the one a visitor's browser would meet; (2) the pinned lookup answered at once, so Node connected before anything listened for the socket's errors, and a connect that fails immediately (an IPv6 address on a machine with no IPv6, EAFNOSUPPORT) was an uncaught exception that would have taken the server process down — the lookup now answers on the next tick, as a real one does. Found the second while writing the test for the first: this workspace has no IPv6. One new test with two addresses given in order (the second is used when the first cannot be connected to; when both fail the first failure is reported). Studio 1,599 pass, also with four busy processes beside them; type-check clean. Not known: whether 0416's wider margins were needed at all — the one failure they were written for turned out to be this.

0418 (phones and uploads): `mobile-survey-audit` 2,286 question renderings (127 variants × starter and long labels × 320, 360, 375, 390, 414, 430, 768, 1024, 1280 px), 0 with faults, Chromium; before the change 59 of 127 had a fault at 320 and at 390. `mobile-respondent-e2e` 30 checks through a live link on local Postgres with an unreachable store (scale vertical in portrait and one line in landscape with the answer kept, Likert cards full width, semantic layout, 16 px field, a PDF refused, the photo carried by the runtime and stored once, answers read back from the database row by row). `asset-upload-e2e` 7 checks (routes with the product's uploader, and the Assets panel). Storage 131 pass (9 new: the relay in the uploader, the CORS probe). Media 190 (5 new: relay and its refusals, the image sniff, the missing-object explanation). Engine 3,324 (5 new: phone readiness). Renderer 26 (2 new). Studio 1,603 after the help page was given its how-to section (4 new: the Intelligent Mode block; one run before that fix had 1 failure, the help-page format test). Runtime app tests pass. `pnpm -r typecheck` exit 0. Every other package's tests pass (run in two batches because one command ran past this workspace's ten-minute limit). `pnpm audit:code` 0 problems after the new respondent route was declared in the guard audit. Docs check current. `programming-audit` 59/59; `programming-audit-browser` 31/31. Existing browser suites: `variants-g5-test` 22, `october-review-test` 15, `review-fixes-test` 11 pass; `qa-fixes-test` passes 13 including the scale's end-label alignment and then fails at a Studio editor check that reads option codes and row codes through one selector (a part of the Studio this patch does not touch; not re-run on the previous commit). Not run: `pnpm bench`, `pnpm audit:deps`, `pnpm eval:ai`; WebKit and Firefox; any real phone; a real R2 bucket.

0419 (grids and question identity): engine 3,336 pass (12 new in `gridIdentity.test.ts`: a choice question into a grid keeps its scale and gets no column; a single-select grid into a Numeric Matrix is all numeric under the same labels; choice-column grids; cell grid into choice grid; columns conformed; a bare cell grid classified by its columns; the two production states reported and corrected; the dictionary labels from the scale respondents see; stored, re-read and duplicated; all 182 grid-to-grid conversions; every selectable type as created; measurement levels — and 2 older tests rewritten to the corrected rule, with the reason). Studio 1,606 (3 new: the Intelligent Mode block). Templates 205 after the demo's swipe question was corrected (2 failed before that: the new identity warning had found it). `grid-type-change-test` 9 checks in the Studio sandbox and preview (type picker, dialog text, column editor, Properties correction, "Make it numeric"). `grid-identity-browser-test` 171 checks: 28 grids (14 types, 11 made by type change, the stored production state) at 1280, 768 and 390 px — every configured row label and heading present, no starter label, each type's own controls and no other's. `grid-respondent-e2e` 28 checks through a live link on local Postgres, desktop and phone: answers stored in each type's shape (a number in each of a Numeric Matrix's 15 cells), dictionary, SPSS types, CSV in label mode. `mobile-respondent-e2e` 30 and `mobile-survey-audit` at four widths (1,016 renderings, 0 faults) still pass. `programming-audit` 59/59; `programming-audit-browser` 31/31. `pnpm -r typecheck` exit 0; every package's and app's tests pass (in batches); `pnpm audit:code` 0 problems; docs check current. Import: the 134 client files re-imported and run through `surveyIntegrity` outside the repository (counts in the entry above). Production: read-only counts only. Not run: `pnpm bench`, `pnpm audit:deps`, `pnpm eval:ai`; the asset upload e2e (nothing it covers changed); WebKit, Firefox, a real device; the other import adapters on real files.

0420 (AI interviews — turn-taking and two transcripts): runtime unit tests 201 pass (18 new: the late-transcript root cause, silence measured from the last speech, a dropped capture, the unread backstop, unread speech counted, the respondent's pace, the study's floor, "I'm done" mid-read, provisional English, a cut utterance, stop-the-voice and replay in the state machine, 7 for the two transcripts on the server); engine 3,344 pass (8 new); schema 25; ai 164; Studio 1,607 pass (1 new; the Intelligent Mode interview note's size budget raised from 3,100 to 3,250 characters with the reason in the test). New browser suite `scripts/ai-interview-turns-test.mjs`, Chromium with a generated-tone microphone: 16 checks pass. Existing browser suites on the changed page: `ai-interview-natural-test` 4 pass, `ai-interview-voice-test` 8 pass; `ai-interview-test` passes 4 steps then fails at an expectation the previous server logic also fails (see the entry). The previous client, same microphone and delay: 2 answers sent for one two-sentence answer. Type-check 0 errors; `pnpm audit:code` exit 0; public docs current; `programming-audit` 59/59; browser audit 31/31. Not run: a real voice, a real speech-to-text or realtime provider, any browser but Chromium, `video-interview-test`, `pnpm bench`, `pnpm audit:deps`, `pnpm eval:ai`.
