# 134 real Qualtrics exports: what they contain, and what the import does with them

2026-12-08. Two archives of Qualtrics `.qsf` exports were supplied: 134 survey files (and 10 Word
questionnaires beside some of them, not read in this pass). This document is the census of what
those files contain, the measurement of the import engine on all of them before and after this
change, and the list of what is still not reproduced.

The files are client surveys. None of them is in this repository, no file name, question text or
quota name from them is written here, and the outputs of the scripts below were kept outside the
repository. Files are referred to by position (#1 to #134).

How to repeat it on any folder of exports:

```
node scripts/qsf-corpus.mjs census <folder> --out <dir outside the repo>
node scripts/qsf-corpus.mjs run    <folder> --out <dir outside the repo> --tag after
node scripts/qsf-fidelity.mjs --dir <flat folder>      # engine-level check, slow
```

## 1. What the files contain

134 files, all valid JSON, 14,741 question elements (20 to 367 per file, median 84). Counts are
occurrences, then the number of files that have at least one.

### Questions

| Qualtrics type | Occurrences | Files |
| --- | ---: | ---: |
| Multiple choice (MC): single 5,984 vertical / 735 horizontal / 21 column, multi 2,622 vertical / 97 column, dropdown 187, NPS 45, select box 1 | 9,692 | 134 |
| Matrix: Likert single 1,322, multi 83, dropdown 25, bipolar 27, constant sum 29, text entry 59, carousel-style SACV/MACV 39 | 1,584 | 122 |
| Descriptive text and graphics (DB) | 1,509 | 131 |
| Text entry (TE): single line 511, multi line 341, essay 216, form 123 | 1,193 | 130 |
| Timing (page timer) | 345 | 32 |
| Slider (bar, slider, stars, number scale) | 127 | 23 |
| Pick, group and rank (PGR) | 127 | 22 |
| Rank order (drag 68, radio 1, text 9) | 78 | 20 |
| Constant sum (CS) | 48 | 17 |
| Side by side (SBS) | 16 | 6 |
| Hot spot 6, heat map 3 | 9 | 3 |
| Meta info (browser) 7, Captcha 5, drill down 1 | 13 | 12 |

There is no native Qualtrics MaxDiff or Conjoint question in any of the 134 files. The surveys
that run a conjoint build it themselves, from question JavaScript, embedded data and loops (see
"Scripts" below).

### Logic

| Thing | Occurrences | Files |
| --- | ---: | ---: |
| Question display logic | 3,742 | 123 |
| Choice display logic | 6,147 | 88 |
| Answer (scale point) display logic | 25 | 6 |
| Skip logic on a question | 465 | 91 |
| Flow branches | 3,968 | 134 |
| ... of which nested three or more deep | 819 | 31 |
| Carry-forward of choices | 605 | 104 |
| Carry-forward of scale points (`DynamicAnswers`) | 21 | 12 |
| Loop & Merge blocks | 55 | 24 |
| Block randomizers in the flow | 198 | 57 |
| ... presenting a subset | 134 | 50 |
| Choice randomization | 3,831 | 130 |
| ... "advanced" (fixed positions, subsets) | 3,121 | 127 |
| Embedded data fields set in the flow | 18,135 | 134 |
| ... with a piped value | 1,899 | 33 |
| ... with arithmetic (`$e{ }`) | 337 | 24 |
| End of survey elements | 1,287 | 134 |
| ... with a redirect | 1,242 | 132 |
| Web service calls in the flow | 9 | 6 |

What conditions read, across questions, choices, branches and quotas (27,000 or so expressions):

| Locator | Occurrences |
| --- | ---: |
| A choice of a choice question is / is not selected | about 17,700 |
| A grid cell (row, answer) is / is not selected | 5,382 |
| An embedded field compared with a value | about 6,200 |
| The recode of the answer chosen in a grid row, compared with a number | 1,238 |
| The same locator on a choice question | 120 |
| "This is loop iteration K" | 834 |
| The number of grid rows given one answer, compared with a number | 509 |
| A quota is / is not met | 344 |
| A choice or cell was displayed | 400 |
| A text or numeric entry compared (with a number, a text, or another answer) | 500 |
| The number of choices selected | 106 |
| The device type | 21 |

### Quotas

2,088 quotas in 220 groups; every file has some. 1,761 simple and 327 cross quotas. Actions: end
the survey 1,446, for branching only 638, do not display 4. 78 quotas in 10 files have a limit of
zero (a cell closed on purpose).

### Validation

Force response on 9,944 questions; request response on 609. Choice ranges 354, content type
(number 101, zip 21, email 8, date 1), character limits 98, totals 61, custom validation 67
(43 files), AI text analysis 8.

### Scripts, styles, media

| Thing | Occurrences | Files |
| --- | ---: | ---: |
| Question JavaScript | 1,145 | 54 |
| ... distinct scripts once names and numbers are set aside | 192 | |
| Look and feel: custom CSS | 17 | 17 |
| Look and feel: header with a script | 4 | 4 |
| `<style>` written inside a question | 267 | 13 |
| Images in question text | 173 | 24 |
| Images as choices | 152 | 7 |
| Video, audio or iframe | 156 | 12 |
| Assets held in the Qualtrics library | 174 | 18 |
| Translations on questions | 1,243 | 23 |

What the scripts do (one script can do several):

| Behaviour | Scripts | Files |
| --- | ---: | ---: |
| Write an embedded field | 695 | 31 |
| Read an embedded field | 448 | 19 |
| Work on the page (DOM) | 412 | 33 |
| Attach a listener | 316 | 34 |
| Hide or disable Next | 257 | 27 |
| Work on a video or audio element | 198 | 18 |
| Change styling | 119 | 21 |
| Restrict or check typed input | 80 | 8 |
| Press Next | 59 | 13 |
| Wait (timer) | 57 | 15 |
| Read or set the question's own answer | 99 | 12 |
| Block paste or keys | 41 | 8 |
| Randomise | 39 | 17 |
| Call the network | 2 | 1 |

The commonest single script, in more than 400 copies, records the seconds spent on a page into a
named embedded field when Next is pressed. The second commonest keeps Next hidden until a video
has played to the end.

## 2. The import, measured

Every one of the 134 files imports (none throws, none is refused). Of the 10,910 question items
that are in a live block, 10,443 are created as they are, 461 are created in a different form
(pick-group-and-rank as a drag-into-groups grid, side by side as separate grids, and the like),
and 6 are not reproduced. The other 3,831 question elements are in the trash block of their file
and are left there.

| | Before | After |
| --- | ---: | ---: |
| Files imported | 134 | 134 |
| Findings marked high | 6,122 | 2,644 |
| ... that are not about JavaScript | 5,047 | 1,569 |
| Publish-check errors across all files | 1,066 | 130 |
| Files that pass the publish check | 87 | 95 |
| Files with no high finding | 35 | 52 |
| Files with five or fewer | 55 | 83 |
| Median high findings per file | 9 | 2 |

Per feature: items in the files, and how many were not reproduced.

| Feature | In the files | Not reproduced before | Not reproduced after |
| --- | ---: | ---: | ---: |
| Choice and row logic | 4,871 | 1,343 | 164 |
| Flow branches | 4,317 | 157 | 31 |
| Question display logic | 2,814 | 147 | 89 |
| Quotas | 3,361 | 110 | 73 |
| Carry-forward | 446 | 0 reported (14 carried scales dropped unsaid) | 14 (reported) |
| Loops | 58 | 0 | 0 |
| Block randomizers | 198 | 0 | 0 |
| Question randomizers | 264 | 63 | 63 |
| Validation rules | 984 | 154 | 154 |
| Piping | 1,661 | 226 | 226 |
| Question JavaScript | 1,057 | 677 (339 partly) | 677 (339 partly) |
| Assets (images, media) | 283 | 262 to re-host | 262 to re-host |
| Survey options | 1,184 | 860 | 860 |

### 2a. The engine-level check (after the change)

`scripts/qsf-fidelity.mjs` imports each file, compares the structure with the source, and walks
the imported survey in the engine (deepest path, first answers, last answers, five random seeds).

| | |
| --- | ---: |
| Items in the files, all features | 73,144 |
| Reproduced as they are | 68,850 (94.1%) |
| Reproduced in a different form | 1,559 (2.1%) |
| Not reproduced | 2,735 (3.7%) |
| Per file, as they are: lowest / median / highest | 78.9% / 91.9% / 99.8% |
| Files whose structure matches the source | 134 of 134, no structural error |
| Questions placed in the flow | 10,605 |
| ... reached by at least one walk | 5,068 |
| ... not reached by any walk | 4,948 |
| ... unreachable in the source as well | 589 |
| Questions a walk could not answer | 44 |
| Errors raised while walking | 0 |
| References left unresolved | 870 |
| Files where every placed question was reached | 18 |

The walks reach under half of the questions. That is not a finding that the other half is
broken: the walks supply no panel variables, no quota state and no particular answers, and these
surveys begin with screeners, quota checks and branches on embedded data that end the interview
for a respondent who is nobody in particular. But it means the behaviour of those 4,948 questions
has not been exercised here at all. Reaching them needs walks that are steered: one per quota
cell and per branch arm, with the embedded fields the flow reads set to the values it tests.

The same check was not run before the change, so there is no before column for it.

The repository's own three-file QSF corpus reports drift from its recorded expectation (four
entries, among them two questions of the loop file no longer reached by any walk). The drift is
the same with this change removed, so it predates it; it is not looked into here.

Three files have more high findings than before (one or two each). In all three the new finding
is the carried scale reported below, which used to go unsaid.

## 3. What was wrong, and is fixed

All four are in how a condition's locator is read (`packages/import/src/adapters/qsf.ts`), and all
four are general: they are about Qualtrics' own locator grammar, not about these files.

1. **A grid cell was read as a choice.** `q://QID/SelectableChoice/<row>/<answer>` means "this
   row was given this answer". Only the first part was read, so it became "choice `<row>` is
   selected". Where the grid had a scale point with the row's number the condition converted
   without complaint and was wrong (it was true whenever any row had that answer); where it did
   not, it was reported as a missing choice and the question shown to everyone. 5,382 conditions
   have this form. The older spelling with no part name (`q://QID/1/4`) is read the same way now.
2. **The recode of a row's answer could not be compared** (`SelectedAnswerRecode`, 1,238
   conditions: "rated above 2"). It is now the scale points whose recode satisfies the
   comparison. On a choice question it is that choice being selected, when its recode satisfies
   it.
3. **A count of rows was only read for "at least one", "none", "every" and "not every"**
   (`SelectedAnswerCount`, 509 conditions). Any number is now a count the engine makes itself
   (`count: { of: "matching", scope: "rows", responseIn: [...] }`).
4. **"This is loop iteration K" was converted to a rule that could never be true.** 834
   conditions. The left side names the block and the iteration's key and the right side is
   `lm://CurrentLoop`; it was read as a loop field called `BL_x,8`. It now compares the
   iteration's code with choice K of the question the block loops over. Nothing reported this
   before: it converted, silently, to something false.

And one thing that was silently dropped is now said:

5. **A grid whose scale points come from another question** (`DynamicAnswers`, 21 questions in
   12 files). The grid arrived with only the scale points written on it. It is reported on the
   question as not reproduced.

Tests: `qsfGridLogic.test.ts`, six tests on a file written for the purpose. Each imported
condition is run in the engine against answers, both ways.

## 4. What is still not reproduced

Ranked by how much of the corpus it touches. "A", "B" and "C" are the three outcomes asked for:
A can be rebuilt natively, B needs something from the user, C cannot be migrated and must say so.

| # | What | Size | Outcome today | What it would take |
| --- | --- | --- | --- | --- |
| 1 | Question JavaScript kept, switched off | 1,075 scripts, 54 files | C, reported per script with what it does | See below |
| 2 | Survey options not carried | 860 items | C | Not yet broken down; next pass |
| 3 | Images and media to re-host | 262 | B: the report lists each URL | An asset fetch step with the user's consent; library assets need the user's Qualtrics login |
| 4 | Piping with no equivalent | 226 | C, text shown as written | Break down by pipe type; several are `${e://…}` forms that can be read |
| 5 | Custom and special validation | 154 | C | Custom validation is a condition; the reader for conditions is the same one fixed above |
| 6 | Conditions that name a choice their target does not have | 510; the ones examined are scale points carried from another question (21 such grids) | C: each is reported | Carry-forward into a grid's columns (the schema allows it; the engine's carry step does not do it) |
| 7 | Conditions on a question that is not in the file | 92 | C | Nothing: the source refers to a deleted question |
| 8 | "Loop iteration K" of a block that is gone | 114 in 2 files | C | Nothing: the source refers to a deleted block |
| 9 | Question order randomized inside a block | 63 | A in part (pages shuffle) | Randomizing questions on one page |
| 10 | Side-by-side columns in a condition | 30 | C | Map `QID#n` to the grid the column became |
| 11 | Scoring categories | 55 files carry the element; 12 use it | A where a field holds a score | Already rebuilt for embedded fields; the rest is unread |
| 12 | Web service in the flow | 9 in 6 files | C | A server-side call step; a product decision |
| 13 | Zero-limit quotas fail the publish check | 78 quotas, 10 files | Imported as written | A decision: the source means "closed cell"; the publish check calls it an error |
| 14 | Captcha, heat map, hot spot, drill down | 15 questions | C | No equivalent question types |

On JavaScript. The import already sorts each script: 41 become native features, 339 are judged
compatible, 390 partly, 283 not (they work on the page). Every one of the 1,075 is still listed
as a high finding, because none is switched on. Three families cover most of the corpus and
could become native, in this order:

- record the time on a page into a named field (more than 400 scripts): needs a behaviour value
  that can be stored under a chosen name;
- keep Next hidden until the video ends (about 150): recognised today, and reported as not
  reproduced;
- block paste, limit characters, check a typed value (about 120): the last two are validation.

The self-built conjoint (attribute tables in the script, tasks written to embedded fields) is in
four files. It is not migrated, and should become a native conjoint design rather than a script.

## 5. Not done

- **No comparison against Qualtrics itself.** Nothing here ran a survey in Qualtrics and in the
  import side by side. "Reproduced" means the importer's own inventory says so, plus the six new
  behavioural tests on the four fixed locator forms.
- **Half the imported questions were not reached by the automatic walks.** See section 2a.
- The JavaScript, survey options, piping, validation, assets and carried-scale gaps in section 4
  are measured and unchanged.
- The 10 Word questionnaires in the archives were not read or compared with their QSF.
- No change to Intelligent mode's interface: the migration report it shows is the same report,
  with the corrected findings.
- 39 files still fail the publish check.
- The new tests were not run against the old code to watch them fail; the old behaviour is
  established by the before column above.

## 6. JavaScript that runs (second pass, same day)

The first pass left every question script switched off. This pass makes the largest family run.

### How

A UX behaviour's script already runs in the survey's sandboxed frame, on exactly the pages that
show its question, for as long as the page is open; it hears "submit" when Next is pressed and
writes through the engine-checked channel. So a Qualtrics script is not translated. It is wrapped
(`packages/import/src/qualtricsRuntime.ts`):

```
a small Qualtrics object, written on the survey's script api (rs)
the author's code, unchanged except for piped text
start: run the onload handlers, then the onready handlers
```

The object provides `addOnload`, `addOnReady`, `addOnUnload`, `addOnPageSubmit`,
`setEmbeddedData`, `getEmbeddedData`, `setJSEmbeddedData`, `getJSEmbeddedData`, and on the
question (`this`): `questionId`, `hideNextButton`, `showNextButton`, `disableNextButton`,
`enableNextButton`. Because `Qualtrics` is a real object and the code is the author's own,
aliases (`var E = Qualtrics.SurveyEngine`), handlers registered inside handlers, closures and
helper functions work without being recognised one by one. `${e://Field/x}` in the code is filled
in from the survey's embedded data.

A script is wrapped only when every use it makes of the page and of the Qualtrics api is one of
those. The check reads the code's tokens. Anything that reaches for the document, jQuery, the
question's container or choices, the network, or a Qualtrics call the layer lacks, stays as it
was (kept, switched off, described), and the report now says which of these stopped it. Two more
refusals are deliberate: a script that hides Next and never brings it back is not switched on
unread, and a script too long for a survey script (20,000 characters with the layer) is left
alone rather than failing the import. A wrapped script must still pass the survey-script check
against the finished survey; one that does not is attached switched off, with the reason.

Differences from Qualtrics, on purpose: `setJSEmbeddedData("x")` writes the field `__js_x`, as
Qualtrics does; values read back are text; unload handlers run on submit; `disableNextButton`
hides Next. A handler that throws puts Next back before the error is reported.

An embedded field a script writes must exist. Names written as text (or texts joined with `+`)
are declared by the import when the flow does not declare them. A name worked out as the script
runs cannot be declared ahead: the script runs, a field the survey declares is stored, one it
does not is skipped and logged, and the import says so on the question (126 scripts).

### Measured on the 134 files

| Question scripts in live questions | 1,057 |
| --- | ---: |
| Run here as written, switched on | 417 (in 13 files) |
| Reproduced by native features (as before) | 38 |
| Wrapped, but refused by the survey-script check (they use `prototype` or `window`) | 23 |
| Still kept switched off | 579 |

| | First pass | Now |
| --- | ---: | ---: |
| Scripts reproduced | 41 | 455 |
| High findings, all files | 2,644 | 2,227 |
| Files passing the publish check | 95 | 95 |

Why the 579 do not run (a script can have several reasons):

| Reason | Scripts |
| --- | ---: |
| Uses the question's container, choices or navigation (`getQuestionContainer`, `getSelectedChoices`, `setChoiceValue`, `clickNextButton`) | 455 |
| Works on the page or a library (`document`, `jQuery`) | 415 |
| Hides Next and nothing in it brings Next back | 77 |
| Works on a video element (`currentTime`) | 40 |
| Piped text other than embedded data (`${q://…}`, `${lm://…}`) | 35 |
| A Qualtrics call the layer does not have | 10 |
| Too long | 4 |

### Tested

- `qualtricsRuntime.test.ts`, 9 tests. Each wrapped script is run the way the frame runs it and
  judged by what reaches the survey: the seconds written on Next; `__js_` names; reads, writes
  and read-back on one page; piped text in a string and bare; unload order; a refused write
  logged; Next hidden, shown, and put back after a failure; eight kinds of script left alone
  with the reason; and the whole path through the import.
- `scripts/qsf-script-runtime-test.mjs`, 7 checks **in the real runtime preview**, in a browser:
  a QSF is imported, a respondent goes through three pages, and the values the scripts wrote
  (seconds on the page, a counter kept across pages, a field named by joined texts, a piped
  field) are read back from the next page's text. Next is hidden by a script and comes back on
  its timer. No script error and no refused write.
- Two existing tests were changed, because they asserted the old rule that the importer never
  switches a script on: the "hold Next for 3 s and note it was seen" script now runs whole
  instead of becoming a timer plus a switched-off write.

### Not done

- **None of the 417 was run from a real export in a browser.** The browser test uses a file
  written for it, in the corpus's shapes. The real files' scripts pass the wrap check and the
  survey-script check; that they behave as in Qualtrics is not demonstrated.
- **The 579.** Next, in order of size: the question's container and jQuery over the sandbox's
  copy of the page (most of the 455 and 415); the video gate, which needs the survey to tell a
  script when a video ends; the choices api (`getSelectedChoices`, `setChoiceValue`) on the
  survey's answer calls; `clickNextButton`; `${q://…}` pipes in code.
- The look-and-feel header scripts (4 files) and custom CSS (17 files) are untouched.
- A script that depends on being told the page-submit type ("prev", "jump") is always told
  "next".
- The older "translated logic script" path (`jsMigrate.ts` `translate`) produces code that could
  not run for nested hooks. It is no longer used for scripts that wrap; for the rest it still
  attaches its translation switched off. It should be removed or rebuilt.

## 7. The page, jQuery, video and answers (third pass, same day)

Section 6 ended with 579 scripts kept switched off. This pass takes the three largest reasons.

### How

**The layer moved into the engine.** The Qualtrics object is now source text in
`packages/engine/src/qualtricsCompat.ts`, and a behaviour that needs it carries
`compat: { kind: "qualtrics", config }` beside the author's code. The frame runs
`runnableUxScript(behaviour)`: the layer, then the author's code inside a function whose
`document`, `jQuery`, `$` and `$j` are the layer's, then the start call. The stored script is
the author's code and nothing else, so the 20,000-character limit applies to what the author
wrote and one layer serves every script.

**1. The question's container and jQuery.** A survey script already sees a copy of its page and
asks for changes rather than making them. On that:

- `getQuestionContainer`, `getQuestionTextContainer`, `getChoiceContainer` and
  `questionContainer` return the question's element on this page.
- Selectors written for Qualtrics' page are translated to this one: `#NextButton`, `#QIDn`,
  `.QuestionText`, `.InputText` / `.TextEntryBox`, `.Selection` / `.LabelWrapper`.
- A jQuery subset: finding (`find`, `closest`, `parent`, `children`, `filter`, `not`, `is`,
  `eq`, `first`, `last`), events (`on`, `bind`, `one`, `off`, `click`, `change`, `keyup`,
  `keydown`, `blur`, `focus`, `hover`), showing and hiding (with the slide and fade names),
  `css`, classes, `attr`, `prop`, `data`, reading `val`, `text`, `html`, adding and removing
  elements, `ready`, and the static `each`, `trim`, `isArray`, `inArray`, `extend`, `map`.
  A click handler put on Next becomes a submit handler.
- Elements a script builds go through the page bridge's allow list, which now includes table
  elements. `<style>` text a script adds as a fixed string is carried into the survey's own
  styles, after the same check every style gets.

**2. Hold Next until the video ends.** These scripts are not run. The importer recognises the
shape (hide Next, show it on the clip's `ended`, optionally undo seeking) and sets the
question's `requireComplete` (and `allowSeek: false` when the script undid seeking). The
renderer now honours that for a `<video>` or `<audio>` inside the question's text: Next is held
until each clip on the question has ended, seeking ahead is undone when not allowed, and a clip
that fails to load releases the hold rather than trapping the respondent. This is the survey
telling the page when a clip finished, done once in the renderer instead of per script.

A fault found on the way: the question text was handed to React as a new object on every
render, so the text's elements were rebuilt whenever anything on the page changed, and a
playing clip was thrown away with them. The text is now memoised. This affected every survey
with media in question text, not only imports.

**3. Answers and Next.** `getChoices`, `getSelectedChoices`, `getChoiceRecodeValue`,
`getChoiceValue`, `getTextValue`, `getChoiceDisplayed`, `setChoiceValue` and
`setChoiceValueByRecodeValue` work on the survey's answer calls, with Qualtrics' choice ids and
recodes mapped to this survey's option codes by the importer. `clickNextButton` waits for the
script's own writes to land, then asks the survey to go on through a new script call, `next`.
The survey presses its real Next button, so validation and required answers still apply; it
waits up to four seconds if Next is held, and refuses after three presses on one page.

A script is still switched on only when everything it uses is something the layer has. What is
refused is listed below with counts.

### Measured on the 134 files

| Question scripts in live questions | 1,057 |
| --- | ---: |
| Run here as written, switched on | 577 (in 29 files) |
| Video holds, now a setting on the question | 90 |
| Reproduced by other native features (as before) | 38 |
| Wrapped, but refused by the survey-script check | 30 |
| Still kept switched off | 322 |

| | First pass | Second | Now |
| --- | ---: | ---: | ---: |
| Scripts reproduced | 41 | 455 | 705 |
| High findings, all files | 2,644 | 2,227 | 1,912 |
| Files with no high finding | | 52 | 59 |
| Files passing the publish check | 95 | 95 | 95 |

The 30 refused by the check: `prototype` 17, `window` 9, a `for` without braces 4.

Why the rest do not run (a script can have several reasons):

| Reason | Scripts |
| --- | ---: |
| Changes a field directly (`.val(x)`, `.value =`, `.click()`, `trigger`) | 75 |
| Hides Next and nothing in it brings Next back | 71 |
| Limits typing by changing the field (`maxLength`) | 70 |
| Reads Qualtrics' own page markup, which this page does not have | 70 |
| Reads ticked choices from the page's fields (`:checked`) | 67 |
| A browser facility a survey script does not have | 55 |
| Works on a video or audio element beyond a plain hold | 54 |
| Piped text the layer does not fill in | 34 |
| Cancels an event (`preventDefault`, blocking paste) | 33 |
| Builds an element a survey script may not create | 21 |
| A Qualtrics call the layer does not have | 10 |
| Other (`<style>` worked out as it runs, `this.value`, `this.addOnPageSubmit`) | 10 |

### Tested

- `qualtricsRuntime.test.ts`, now 14 tests: the container and jQuery calls, the answer calls
  with id and recode mapping, `clickNextButton`, the video shape and its two options, and each
  refusal with its reason.
- `scripts/qsf-script-page-test.mjs`, 10 checks **in the real runtime preview**, in a browser:
  jQuery on Qualtrics selectors counting keys in a text field and writing the count; a hidden
  coding page that ticks an answer and presses Next by itself; a table built with jQuery,
  styled by CSS the script carried; Next held while a clip plays, a seek ahead undone, Next
  released at the end.
- `scripts/qsf-script-runtime-test.mjs`: the 7 checks of section 6 still pass.
- Full suites after the change: engine 3,097, import 228, renderer 12, schema 20, Studio 1,393,
  runtime 183, none failing.

### Not done

- **No script from a real export was run in a browser.** The 577 pass the wrap check and the
  survey-script check. The browser tests use files written for them in the corpus's shapes.
  That each real script behaves as in Qualtrics is not demonstrated.
- **Selectors.** Only the listed Qualtrics selectors are translated. A script that looks for
  another Qualtrics class or id runs, finds nothing, and does nothing; the import does not
  detect that case apart from the markup it knows to refuse.
- **The 322 and the 30.** Largest next steps: direct field changes and `:checked` reads could
  be mapped onto the answer calls (about 140); `maxLength` could become the question's own
  length rule (70); the check could allow `prototype` and `window` for reads the layer can
  serve (26). Blocking paste and cancelling events cannot be done from a sandboxed script at
  all and would need a native setting.
- **Video.** A script that restarts a paused clip is imported as a plain hold; the restart is
  not reproduced. The 54 that do more with a clip than hold Next stay off.
- **Studio.** Whether the Studio's behaviour editor keeps `compat` when such a behaviour is
  edited and saved was not checked. If it drops it, the script would stop running after an
  edit.
- `jQuery.trigger` only logs; `val(x)` is refused rather than routed to an answer call.
- Header scripts and custom CSS remain untouched, as in section 6.
- The repository's own small QSF fidelity corpus has an `expected.json` that drifted before
  this work; it was not corrected here.

## 8. Settings, pipes, math, validation, logic and quotas (fourth pass, 9 December)

This pass takes the pending list area by area. The rule for each was: find why it does not work,
fix that cause in the import or the engine, then prove it in the engine and on the page.

### Causes found and fixed

**Qualtrics math, `$e{ … }`, was not known to the reader at all.** A flow that sets
`n = $e{ e://Field/n + 1 }` stored that text in `n`. About 340 field assignments in the files are
of this kind (counters, sums, "limit minus quota count"). The reader now takes the form apart:
a value that is one piece of math becomes an expression; sources written bare (`e://Field/x`,
`q://QID1/ChoiceTextEntryValue`) or piped are both read; an answer typed as text is a number
inside math. Math inside a text the respondent reads becomes an inline expression.

**A value that mixes text and pipes was treated as an expression**, which cannot join text, so
it came to nothing (`${e://Field/id},CRN`, a return link with a piped id). It is now text with
pipes, which the survey fills in where the flow sets the field.

**Pipes the reader did not know.** The text typed beside one choice
(`ChoiceTextEntryValue/N`: an "other" box, a form's field, a grid row's own box), the recode
chosen in a grid row (`SelectedAnswerRecode/N`), `SelectedChoicesRecode`, a quota's count
(`qo://…/QuotaCount`), a random whole number (`rand://int/a:b`), a scoring category's Score in a
text or inside math, and field names with spaces, percent-encoding or `field` in lower case.
The survey had every one of these as a pipe already; only the reading was missing. A dollar sign
before a piped price (`$${e://Field/price}`) was also being counted as a pipe that failed.

**A comparison against a piped value compared against the pipe's text.** "The zip list of this
state contains the zip typed in Q3" was never true, so a branch per state never ran (about 240
conditions). The right-hand side is now a piped value the survey resolves when it reads the
condition.

**Custom validation was kept as a note and never enforced.** It is a condition over the same
locators display logic uses, so it is now a condition rule on the question. `MinChar` and
`TotalChar` are length rules.

**A quota in a group was read as the whole group.** A Qualtrics quota group is imported as one
quota with a cell per member. A branch on "this member is full", and a pipe of its count, read
the total of all cells. A condition's quota source and a quota pipe can now name one cell (an
engine change, `rowCode` on the source and `quota.<quota>.<cell>.count` in a pipe), and the
import names it.

**"Was displayed" was converted to "was selected"**, which is a different question: the common
use is "shown but not chosen". The survey has a displayed operator; a choice or a grid row is
now asked with it. A required question that can be answered was displayed exactly when it was
answered, and stays that way; a text block or an optional question is asked with the operator.

**Conditions on a rank, an allocated amount, a form field, or a typed number were dropped.**
`ChoiceNumericEntryValue/N` on a ranking is the rank of item N, on a constant sum the amount
given to item N. A form field or a text answer compared with "greater than" is read as a number.

**Choices carried from a grid were carried wrongly.** "The rows answered with scale point 3"
(`SelectedChoicesForAnswer/3`) was carried as "the selected choices". It is now the grid's rows
filtered by that column, which the survey supports. A condition on such a carried choice names
the grid's row.

**A grid whose scale comes from another question had no scale.** A grid's scale is its option
list, and an option list can be carried, so it now carries it. Only a grid that carries both its
rows and its scale still cannot.

**Survey options.** Seven keys were reported as "no equivalent" whenever they were present, so
Qualtrics' defaults (`PublicSurvey`, `No`, `None`) made 860 findings. Each key is now carried,
recognised as a default, or reported with what it did: one response per respondent, the link's
bot challenge, questions per page, an end-of-survey redirect, and save-and-continue are
carried.

**Custom CSS was not read.** It is translated to this survey's page rule by rule: Qualtrics'
names for parts both pages have are translated, the author's own classes are kept, and a rule
that names only Qualtrics' page is left out and listed.

**The "SC" element is not scoring.** It is the source's screen-out counter (how many
respondents each end and quota has screened out). It was reported as unsupported scoring in
55 files. Section 4 above says "55 files carry the element; 12 use it" about scoring; that was
wrong. Scoring is the `SCO` element and the grades on questions, and 10 files read a score.

Three faults in the engine came out of this and are fixed there, for every survey:

- a condition rule on a grid was checked once for the grid and once more per row, so one
  failure was shown several times;
- a system value inside an inline expression (`{{expr: 20 - {{quota.X.count}}}}`) read as
  nothing;
- the publish check judged a field's fixed value against its declared type even when the value
  was a pipe to be filled in later.

### Measured on the 134 files

| | Before this pass | Now |
| --- | ---: | ---: |
| High findings, all files | 1,912 | 1,380 |
| Medium findings | 2,804 | 1,492 |
| Files passing the publish check | 95 | 105 |
| Publish-check errors, all files | 130 | 97 |
| Files with no high finding | 59 | 62 |
| Files with five or fewer | 94 | 98 |
| Importer's inventory: items reproduced as they are | 95.0% | 97.2% |

Not reproduced, per feature (items the importer's own inventory marks unsupported or partial):

| Feature | Before | Now |
| --- | ---: | ---: |
| Piping | 226 | 9 |
| Embedded fields set from piping or math (partial) | 89 | 4 |
| Validation | 154 | 22 |
| Conditions that read a quota (partial) | 285 | 0 |
| Choice and row logic | 164 | 37 |
| Question display logic | 89 | 14 |
| Flow branches | 31 | 24 |
| Carry-forward | 14 | 5 |
| Survey options | 860 | 92, and 91 partly |
| Custom CSS (18 files have some) | not read | 3 files whole, 6 partly, 9 nothing carried |
| Question JavaScript | 316, and 36 partly | unchanged |
| Quotas whose condition cannot be read | 73 | unchanged |
| Question order randomized inside a page | 63 | unchanged |
| Web service, reference survey | 11 | unchanged |

Two files have more high findings than before (four and one more). In both the new findings
are conditions that used to be dropped without a word and are now reported.

### Tested

- `packages/import/src/qsfPending.test.ts`, 15 tests on a file written for it. Each case is
  judged in the engine: the flow's fields are set in order and the counter reads 2; texts are
  piped; a branch on a piped comparison turns with the answer; a custom validation refuses the
  wrong answer and accepts the right one; a quota-cell branch reads its own cell and not the
  other; a rank, an allocation, a form field and a zip range are compared; carried choices and
  a carried scale are the right items; survey options land where they act; the CSS translation.
- `packages/engine/src/quotaCell.test.ts`, 4 tests: a cell in a condition and in a pipe, the
  text form that the expression editor reads and writes, a system value inside an inline
  expression, one verdict for a condition rule on a grid.
- `scripts/qsf-pending-page-test.mjs`, 11 checks **in the real runtime preview**, in a browser:
  the same name in both form fields is refused with a message; a five-character answer is
  refused where eight are asked; the next page shows the "other" text, the second form field,
  the counter at 2, a field built from text and a pipe, `$50` and `40`; the author's class is
  styled by the imported CSS; the question on "Beta was displayed" appears and the one on
  "Beta was selected" does not; a grid's columns are the two choices selected earlier.
- The two earlier browser tests still pass (10 and 7 checks).
- Six existing tests asserted the old behaviour (a group read as a whole, "displayed" as
  "selected", save-and-continue as unsupported, SC as scoring, a carried scale as unsupported,
  a random number as fixed text) and were changed, each with a note of why.
- Full suites after the change: engine 3,101, import 243, renderer 12, schema 20; Studio and
  runtime as recorded in the progress document.

### Not done

Against the twelve areas asked for:

1. **JavaScript.** Not touched in this pass: 316 scripts are still off and 36 run partly.
   Section 7 lists why.
2. **Survey options.** Auto-advance (8 files) is not carried: the survey's settings have a
   field of that name and nothing in the runtime reads it. Password, expiry dates, anonymized
   responses, a response summary, RelevantID and duplicate detection are reported, not set.
   Expiry dates and library messages are not in the file.
3. **Piping.** Nine pipes remain (country from location, a response id, one "choice with the
   lowest value", some with no question behind them).
4. **Validation.** 22 remain: text analysis by AI, consecutive ranks, group choice ranges, and
   one custom rule that could not be read. A custom rule's message is in the account's message
   library, not in the file, so "Please check your answer." is shown.
5. **Choices.** A grid that carries both its rows and its scale (5). Conditions that name a
   question or a loop the file no longer has (about 200) cannot be rebuilt from the file.
6. **Display and branch logic.** "Was displayed" knows the question's own display logic, not
   whether the flow reached its page. Conditions on a timing question's seconds (44) and on a
   side-by-side column (30) are not converted. Questions are still not randomized inside a page.
7. **Quotas.** 73 quotas whose condition cannot be read are unchanged, and the zero-limit
   question from section 4 is still open. Quota behaviour was tested with counts supplied to
   the engine, not by filling a quota on a server.
8. **Advanced question types.** Not touched: captcha, heat map, hot spot, drill down,
   side-by-side, pick-group-rank order. One thing seen and not fixed: this survey's text grid
   draws one field per row, so a Qualtrics text matrix with several columns needs checking.
9. **Web service.** Not built. The nine elements post to panel and quality services, some with
   keys in the file. Running them needs a server-side request step with an allow list, time
   limits and a place for the keys that is not the survey definition. That is a decision
   before it is code.
10. **Scoring.** A Score read in a field, in a text or inside math is computed. A score nothing
    reads is not kept as a variable; `WeightedMean` (one use) is not read.
11. **Header script and CSS.** Header scripts (4 files: three of 66 characters, one analytics
    tag) are not run. CSS selectors outside the short translated list are left out; in 9 of 18
    files nothing could be carried because every rule names Qualtrics' own page.
12. **Conjoint.** Not touched. The four files with a conjoint build it in JavaScript.

And in general:

- **No real export was run in a browser.** The browser tests use files written for them, in
  the corpus's shapes.
- The engine-level walk of section 2a was not run again, so "97.2%" is the importer's own
  inventory, not a behavioural measure.
- A quota-cell rule was tested through the expression text the editor reads and writes; the
  visual rule builder in the Studio was not opened to check it shows the cell.

## 9. Scripts on Qualtrics' own names, "was displayed", auto-advance, grid columns (fifth pass, 9 December)

### A correction first

Section 8 says auto-advance is not carried because "nothing in the runtime reads that setting". That was wrong.
The survey has auto-next (engine `autoNext.ts`, the setting `branding.layout.autoAdvance`): a page whose questions
each take one answer moves on once they are answered. The option was simply not mapped. It is now.

### JavaScript: the page a script sees carries Qualtrics' names

Section 7 left 322 scripts off and 30 refused by the script check. Almost all of them find their fields by
Qualtrics' own names, which are built in the code (`'input[name="QR~' + container.id + '~' + row + '"]:checked'`),
read a ticked field's `value` as the choice id, or change a field directly. Translating selectors could never
cover that. So the page the SCRIPT sees — the frame's private mirror, never the respondent's page — is now given
those names ("the skin", engine `qualtricsCompat.ts`):

- each question's box is `#QIDn .QuestionOuter`, its text `.QuestionText`, its body `.QuestionBody`, its fields
  `.InputText`, its choices `.Selection .LabelWrapper`; Next is `#NextButton`;
- a choice's field is `#QR~QIDn~c`, named `QR~QIDn` (or `QR~QIDn~c` for a tick box), with the Qualtrics choice id
  as its value; its text box is `#QR~QIDn~c~TEXT`;
- a grid drawn without input elements gets one per cell in the mirror (`QR~QIDn~row~answer`), ticked as the cell is.

What a script then does to a field — `checked = true`, `.click()`, `value = "…"`, jQuery `.val()`, `.prop()`,
`.trigger("click")` — is heard by the layer and becomes the answer request the survey checks, the same request
`setChoiceValue` makes. The frame gained four small things for this, none of which changes a native script:
quiet changes to the mirror, a callback after each sync, a hook on field writes, and a request to block an event.

Also new:

- **Paste, copy, cut, drop, context menu.** A script cannot cancel an event. A handler registered for one of these
  is asked once, with a stand-in event, what it would do; if it calls `preventDefault`, the page stops that event
  on that element. A key press or a click still cannot be cancelled.
- **Typing limits.** `maxlength`, `placeholder`, `inputmode` and the like are attributes the page takes.
- **Styles worked out as the script runs** go through the survey's CSS gate, scoped to the script's question.
- **Small drawings.** `svg`, `path`, `circle` and six other shapes can be created; nothing that loads or runs.
- **`window`, `location`, `sessionStorage`, `localStorage`** are the layer's own stand-ins. Storage is kept in one
  embedded field (`__js_storage`), so it travels with the response. The address is empty.
- **The script check** reads three rules differently for kept Qualtrics code only: `window` (the stand-in),
  a built-in's method read off its prototype (`Object.prototype.hasOwnProperty.call`), and field writes. A loop
  without braces is counted in its condition. A script's own variable called `parent`, `top` or `frames` is renamed.
- **Piped answers in code**: the labels or codes chosen, how many, one row's value.
- A script that can take Next away with nothing to bring it back **runs**, as it does in Qualtrics, and the import
  says so on the question.
- "Audio" in a list of product attributes is no longer read as a media element (54 scripts were held back by that).

| Question scripts in live questions | 1,057 |
| --- | ---: |
| Run here as written, switched on | 891 (in 39 files) |
| Video holds, a setting on the question | 90 |
| Reproduced by other native features | 38 |
| Refused by the script check | 0 |
| Still switched off | 38 |

Why the 38 do not run: loop-and-merge pipes in the code (8) and three other pipes; an `<img>` or `<input>` the
script creates (11); longer than 20,000 characters (5); cancels a key press (3); a Qualtrics call the layer lacks
(2); Qualtrics' own page frame (1); the rest media.

### "Was displayed" knows where the respondent has been

The operator read only the question's own display logic, so a question in a branch never entered counted as
displayed. The flow walk now records the questions it puts on a page the respondent lands on (and, when the page
is left, those an answer brought into view); the operator reads that record, and the saved pages-seen trail stands
in for it after a resume. A state with no record at all (a unit test, a calculation over stored answers) keeps the
old reading. The publish check also refused the operator on a numeric or text question; it is a question about any
question, and is now accepted for all.

### Question types

- A **text matrix or constant-sum matrix with several columns** was imported as one field a row; the other columns
  were lost. It is now a mixed grid with every column (38 questions in the files).
- A **side-by-side column in a condition** ("row R of column C was answered A") is a cell of the mixed grid (30).
- A **captcha question** is the survey link's own bot challenge, with a hidden variable in its place (5 files).

### Measured on the 134 files

| | Before this pass | Now |
| --- | ---: | ---: |
| High findings, all files | 1,380 | 1,029 |
| Files with no high finding | 62 | 67 |
| Files with five or fewer | 98 | 109 |
| Files passing the publish check | 105 | 106 |
| Scripts reproduced | 705 | 1,019 |

### Tested

- `scripts/qsf-script-skin-test.mjs`, 15 checks **in the real runtime preview**: a field ticked by a script is
  ticked on the respondent's page; a tick limit counted from `input:checked` shows its message and takes Next away,
  then gives it back; `maxLength` is on the real field; a digits-only rewrite holds ("12a3" becomes "123"); a paste
  is stopped; a ticked field's value is the Qualtrics choice id, not this survey's code; a grid is read by
  `QR~QID5~row`; a value kept in `sessionStorage` is there on the next page; an svg and a computed style appear.
- `packages/engine/src/displayedReached.test.ts`, 3 tests: a branch never entered, one entered, a resume.
- `qsfPending.test.ts`, now 16 tests (side-by-side cell, three-column text matrix, auto-advance).
- `qualtricsRuntime.test.ts`: ten shapes that used to be refused are wrapped and pass the script check as kept
  Qualtrics code; the same code as a native script is still refused.
- The three earlier browser tests still pass (10, 7 and 11 checks).
- Full suites: engine 3,104, import 244, renderer 12, schema 20, Studio 1,393, runtime 183.
- Twelve existing tests asserted the old refusals or the old captcha placeholder and were changed, each with a note.

### Not done

- **No script from a real export was run in a browser.** 891 are attached and pass the check. The browser test
  uses scripts written in the corpus's shapes. A real script can still find nothing: the skin covers a question's
  box, text, choices, text fields, a dropdown, a form and a single or multiple grid, not every Qualtrics element.
- **A script that writes the text beside an "other" choice** is not applied (logged).
- **`location`** is empty, so a script that reads a URL parameter gets nothing.
- **`getComputedStyle` and sizes** are the mirror's, not the respondent's page's.
- **Drill down, hot spot, heat map, highlight**: unchanged. Pick-group-rank still loses the order inside a group.
- **Conditions on a timing question's seconds** (44) are not converted.
- **The bot challenge** a captcha becomes runs only when the runtime has its challenge keys; it is not reCAPTCHA.
- **A constant-sum matrix's column totals** are not enforced.
- Auto-advance and "was displayed" were tested in the engine and through the import; neither has a browser check
  of its own in this pass.

## 10. Respondent verification: fraud fields, a verification question, AI text analysis, attention checks (sixth pass, 10 December)

### What Qualtrics has and what stands for it here

| Qualtrics | Here, before this pass | Here, now |
|---|---|---|
| Captcha question | a hidden variable, and the link's bot challenge switched on (needs keys) | a verification question in the same place: a word drawn as a picture that the respondent types; the page holds until it matches |
| reCAPTCHA v3 score (`Q_RecaptchaScore`) | an empty field; the branch never acted | the behaviour value `human_score` (0–1), from the session-doubt measure |
| RelevantID fraud score (`Q_RelevantIDFraudScore`) | empty | `fraud_score` (0–130): the doubt measure, plus 30 when the browser is a repeat |
| RelevantID duplicate (`Q_RelevantIDDuplicate`, `…DuplicateScore`) | empty | `duplicate` (true/false), `duplicate_score` (0 or 100) |
| Ballot-box stuffing (`Q_BallotBoxStuffing`) | empty | `duplicate` |
| `Q_TotalDuration` in a condition | empty | `elapsed`, the seconds since the start |
| `Q_CHL` = preview | empty | `channel` (live, test, preview) |
| `Q_Language` in a condition | empty | `language` |
| "AI text analysis" validation on a text answer | reported as not carried | the open-end quality checks are switched on for the survey |
| Instructed-response attention check | an ordinary question | marked as an attention check with the answer that passes |

None of these is the Qualtrics number. The scale of each is matched so that a threshold written in the file
(`< 0.5`, `>= 30`, `>= 75`) keeps its meaning, and every converted condition is reported with what stands behind it.

### The behaviour values

`human_score`, `fraud_score`, `duplicate`, `duplicate_score`, `verified`, `channel` and `language` are new
behaviour sources (schema `timer.ts`), beside `elapsed`, `time_on_page` and `device`. Any condition can read them:
display logic, a branch, a skip, a quota. The Runner fills them at every page:

- `human_score` is 1 minus the session's doubt (quality `sessionDoubt`, 0–100) as a fraction; 0 in a live
  interview when the browser reports it is driven by automation (`navigator.webdriver`).
- `duplicate` is a marker in the browser's storage, written when a live interview of this survey ends and read at
  the start of the next. Never in preview or test.
- `verified` is true once a verification question was answered right, false when one was answered wrong.

The server accepts the browser's word for these, as it does for `elapsed` and `device`: it cannot measure them
itself.

### The verification question

An open-text question with `settings.verification {kind: typed | count, onFail: block | flag}` (engine
`verification.ts`). `typed` draws one of twenty words letter by letter; `count` draws three to seven shapes. The
task comes from the response seed and the question id, so a reload, a resume and the server's own validation all
see the same one. `block` holds the page (empty: "Please type the word to continue."; wrong: "That does not match
the word in the picture."), on the page and again on the server. `flag` lets the interview go on; the result is
recorded with the adaptive challenges, where the rule `challenge.failed` reads it. Studio has a "Verification
question" switch on text questions, with the task and what a wrong answer does.

### Import

- A condition on an embedded field named above becomes a behaviour condition. A comparison the measure cannot
  answer (a channel other than preview, "is empty") stays the field it was.
- A Captcha question becomes a verification question (`typed`, `block`, required). It no longer switches on the
  link's challenge; the reCAPTCHA v3 survey option still does.
- `AITextAnalysis` on a text or essay question switches on six open-end rules for the survey
  (`openend.gibberish`, `generic`, `too_short`, `repeated`, `pasted`, `machine`). On a number, an e-mail address or
  a postcode there is nothing for it to read and the content validation stands alone.
- A single-choice question with no question mark in its text, whose text tells the respondent to select exactly
  one of its own answers and is not an "if …, select …" hint, is marked `attentionCheck {kind: instruction}`.

### Intelligent Mode

Two actions, `set_verification` and `set_attention_check` (engine `securityActions.ts`), `botChallenge` on
`set_deployment`, and a guide sent when a request names a captcha, bots, fraud, duplicates or an attention check.
The guide says what the values are and that this is not reCAPTCHA.

### Measured on the 134 files

| | files | items |
|---|---|---|
| Conditions on Qualtrics' fraud, duration, channel and language fields, now behaviour conditions | 72 | 372 |
| Captcha questions, now verification questions | 5 | 5 |
| Text questions with AI text analysis, now under the open-end checks | 9 | 27 |
| Instructed-response questions marked as attention checks | 3 | 4 |

By field: `Q_CHL` 119, `Q_TotalDuration` 58, `Q_RecaptchaScore` 52, `Q_BallotBoxStuffing` 45,
`Q_RelevantIDDuplicate` 30, `Q_RelevantIDDuplicateScore` 30, `Q_RelevantIDFraudScore` 30, `Q_Language` 8.

High findings stay at 1,029 and medium at 1,690; 106 files pass the publish check, as before. These conversions
were never high findings: the fields were imported as ordinary embedded data and reported as nothing at all, which
is why the branches were silently dead.

### What changes for a respondent

These branches now act. In 72 of the files a live respondent whose session the survey doubts, or whose browser has
finished the survey before, is sent where the file sends a Qualtrics-flagged respondent, usually to a screen-out.
Before this pass nobody was. Preview and test runs are never marked as duplicates.

### Limits

- `human_score` has little to go on during the first pages: a session starts at 1 and loses score as evidence
  arrives. A reCAPTCHA branch placed before the first question, which is where most of the 52 are, will pass
  nearly everyone. Qualtrics has the score at that point; this survey does not.
- `duplicate` knows one browser. A cleared storage, a private window or another device is a new respondent to it.
  The quality checks look for duplicate devices, networks and answers after the interview, not during it.
- `fraud_score` is two measures added together to fit a scale. It has not been compared with RelevantID on real
  respondents, and cannot be without them.
- The verification question stops a script that fills fields by position. It does not stop a person, and it does
  not stop a language-model agent in a real browser; the word is also given to screen readers so that every
  respondent can pass. Nothing drawn on a page does more.
- The open-end checks flag a response for review after the interview. Qualtrics asks the respondent to rewrite the
  answer on the page; nothing here does that.
- An attention-check row inside a grid ("select Disagree for this row") is not recognised: the mark is per
  question. Four such rows were seen in the corpus.
- `Q_TotalDuration` piped into text or a field value (103 uses in 3 files) is still an empty field; only
  conditions were converted.
- `Q_CHL` values other than preview (5 conditions) stay embedded fields with nothing filling them.
- The link's bot challenge is Cloudflare Turnstile and needs the project's keys. It is not reCAPTCHA.

### Tests

Engine `verification.test.ts` (6): the task is stable per respondent, grading, block and flag, each behaviour
value in a condition, both actions. Import `qsfPending.test.ts` (19, three new): the eight field conversions judged
in the engine for a clean and a doubtful respondent, the captcha, AI text analysis and attention checks. Studio
`verificationGuide.test.ts` (3). Browser `qsf-verification-page-test.mjs` (9): the picture and its prompt, empty
and wrong refused, right accepted, the fraud branches let a first-time person through, a duration branch the
respondent meets ends the survey, the channel condition. The duplicate marker is live-only and is covered in the
engine test, not in the browser.

## 11. Condition sets, carried grids and parked blocks (seventh pass, 10 December)

Started from a review screen showing twelve high findings on one survey: "a count of rows with one answer, on a
grid whose rows come from another question". Fixing that led to two faults that mattered far more.

### "Or If" was read as AND

A Qualtrics condition is one or more SETS. How a later set joins the ones before it is its `Type`: `ElseIf` is the
builder's "Or If", `AndIf` its "And If". The reader looked for a `Conjuction` field, which a set does not carry, and
so took every later set as AND.

| Later sets in the 134 files | sets | files |
|---|---|---|
| `AndIf` (read correctly, by luck) | 1,824 | |
| `ElseIf` (read as AND, wrong) | 652 | 48 |

A branch "country A and brand X, or country B and brand Y" became one that needs both. The result was a
well-formed condition, so nothing reported it: it only showed where the review found a branch nobody could enter
(33 high findings said so, without the cause). In 48 files, logic behaved differently from Qualtrics. Fixed in
`readLogic`; AND still binds tighter than OR, as before.

This is the kind of fault section 9 and the status note warned about: the report checks structure, and a
conversion that is well-formed and wrong passes it.

### A count of rows on a grid whose rows are carried

"Five or more rows answered Extremely unfavorable" was refused whenever the grid's rows came from another question,
because the reader wanted the list of rows. The engine's own count (`count: {of: matching, scope: rows}`) does not
need it: it counts over the rows that respondent has. All such conditions now use it.

Around that:

- Every carry-forward locator gives a grid its rows for conditions: the text-entry form, a source that is itself a
  grid (its rows are carried, not its scale), a source that is itself carried.
- `UnselectedChoicesForAnswer/N` (the rows shown that were not answered N) is a new carry-forward setting,
  `notColumns`, used with `filter: displayed`. It was read as "not selected", which a grid does not have.
- Engine: a grid whose rows are carried is still a grid of rows to a question that carries on from it. It was
  treated as having no rows, so the next question received its scale points, and a carried brand could be labelled
  with a scale point's text.
- Publish check: a code that reaches a question through another grid's answered rows is accepted.

### Parked blocks were reported twice

A block that is not in the Qualtrics flow is kept at the end behind a branch that never applies, and said once, on
the block. The questionnaire review then reported every question in it as "can never be shown", high: 492 of the
988 high findings, in 7 files. Those are no longer repeated.

### Measured on the 134 files

| | before this pass | after |
|---|---|---|
| High findings | 1,029 | 431 |
| Files with no high finding | 67 | 69 |
| Files with five or fewer | 109 | 117 |
| Most in one file | 186 | 73 |
| Files passing the publish check | 106 | 108 |

Of the 598 fewer, 492 are the duplicate report and are not a change in what is converted. The rest are conditions
that now convert or are no longer contradictions.

### What is left in the high list (431)

| | findings | files |
|---|---|---|
| A condition on a loop iteration of a block that is not in the file or does not loop | 114 | 4 |
| A condition on a question that is not in the imported survey | 92 | 5 |
| Scripts kept off | 53 | |
| Quota cells with a limit of zero | 32 | 18 |
| A grid cell a condition names that the grid does not have | 16 | 1 |
| A quota naming an answer its question does not have | 15 | 1 |
| End of survey inside a randomizer | 9 | 1 |
| Web Service step | 9 | 6 |
| A grid that carries both its rows and its scale | 7 | |
| A choice question with no choices in the file | 7 | |

### Not done

- No imported survey was compared with Qualtrics on real respondents; the "Or If" fault was found by reading the
  files, and others of its kind may remain.
- A grid that carries both its rows and its scale still carries only its rows.
- Whether Qualtrics evaluates mixed "And If" / "Or If" sets strictly left to right was not checked against
  Qualtrics; AND is taken to bind tighter.

### Tests

Import `qsfPending.test.ts` (21, two new): the count on a carried grid and on a twice-carried grid, the
"unselected for answer" rows, and the three ways sets join. Engine `carryNotColumns.test.ts` (3).

