import { NextRequest, NextResponse } from "next/server";
import { observed } from "@rescript/storage/observe";
import { assertNotReadOnly, getMeter, projectContext, recordUsage } from "@/lib/metering";
import { SurveyDefinition } from "@rescript/schema";
import { choiceDataToCSV, maxdiffChoiceCSV, interactionLongCSV, timingLongCSV, responsesToCSV, exportResponsesXlsx, responsesToSav, responsesToSavBundle, responsesToDta, responsesToDtaBundle, responsesToSasBundle, inDataset, ENVIRONMENT_COLUMNS, environmentCells, buildExportExtra, concatExtra, derivedAsExtra, VALUE_MODES, renderValue, dictionaryIndex, type DatasetFilter, type QualityExportRow, type ValueMode } from "@rescript/exporters";
import { buildVariableDictionary, flattenVariables } from "@rescript/engine";
import { audit, isFailure, requireProject } from "@/lib/guard";
import { resolveExportVersions } from "@/lib/exportVersions";
import { exportEnvironmentOf } from "@/lib/exportEnvironment";
import { codingStamp, loadCodedVariables } from "@/lib/codedAnswers";
import { codedExportColumns } from "@rescript/analytics";

export const dynamic = "force-dynamic";

/**
 * `dataset=all|clean|custom:CLS1,CLS2` — which responses form the dataset:
 * all, the clean dataset (KEEP decisions + unreviewed CLEAN; REMOVED out), or
 * everything but the listed classifications (and REMOVED). This is the
 * hand-off to analysis: the same filter drives the Data tab, CSV, JSON and
 * XLSX, so what the researcher approved is what gets analysed.
 */
function parseDataset(raw: string | null): DatasetFilter {
  if (!raw || raw === "all") return { kind: "all" };
  if (raw === "clean") return { kind: "clean" };
  if (raw.startsWith("custom:")) return { kind: "custom", exclude: raw.slice(7).split(",").map((s) => s.trim()).filter(Boolean) };
  return { kind: "all" };
}

/** Response data export (CSV / JSON / XLSX) + summary counts. */
export const GET = observed(async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  /*
   * DOC-07 (audit 2026-10-16). The summary count is a READ; a file that
   * leaves the platform is an EXPORT, and the role model keeps the two
   * apart on purpose — a viewer may look at the dashboard and may not walk
   * off with the dataset. One gate for both meant every viewer could download
   * CSV/XLSX/SPSS/SAS/Stata/JSON of every response.
   */
  const gate = await requireProject(req, params.id, (req.nextUrl.searchParams.get("format") ?? "summary") === "summary" ? "responses.read" : "responses.export");
  if (isFailure(gate)) return gate.response;
  const format = req.nextUrl.searchParams.get("format") ?? "summary";
  // DOC-09: the SYSTEM_* quality variables, last in the column order, when asked for
  const withSystem = req.nextUrl.searchParams.get("system") === "1";
  /*
   * S5b (TE-10): `timing=1` appends PAGE_<ID>_SEC / Q_<VAR>_SEC (seconds, from each response's telemetry) last in
   * the CSV / SPSS / SAS / Stata / Excel files; `format=timing` is the LONG timing file (one row per respondent ×
   * page and × question). Only then is `responses.telemetry` read at all.
   */
  const withTiming = req.nextUrl.searchParams.get("timing") === "1";
  /* Q7: the qualitative coding of open-ended answers as <VAR>_CODED / <VAR>_<CODE> columns, last (CSV / Excel / SPSS / SAS / Stata) */
  const withCoded = req.nextUrl.searchParams.get("coded") === "1";
  const needTelemetry = withTiming || format === "timing";

  const db = gate.db;
  // include=live|test|all ("test=1" kept for backwards compatibility)
  const include =
    req.nextUrl.searchParams.get("include") ??
    (req.nextUrl.searchParams.get("test") === "1" ? "all" : "live");
  const dataset = parseDataset(req.nextUrl.searchParams.get("dataset"));
  const withQuality = req.nextUrl.searchParams.get("quality") === "1";
  /*
   * `values=code|label|code_label` — whether a coded answer is written as its
   * code, its label, or both. Anything unrecognised falls back to `code`,
   * which is what every file produced before this option existed contained:
   * a mistyped parameter must not silently change what a client receives.
   *
   * It applies to the text formats only. SPSS and SAS carry codes in the
   * cells and the labels as metadata, which is the whole reason to use them.
   */
  /*
   * `dictionary=1` ships the data dictionary with the data (§44.5). For a
   * `.sav` that turns the download into a zip, which is a visible change in
   * what the researcher gets — so it only happens when asked, and a bare
   * `format=sav` returns the same single file it did in phase 1.
   */
  const withDictionary = req.nextUrl.searchParams.get("dictionary") === "1";
  const valuesParam = req.nextUrl.searchParams.get("values");
  const valueMode: ValueMode = VALUE_MODES.some((m) => m.mode === valuesParam) ? (valuesParam as ValueMode) : "code";

  /*
   * A download is recorded; the summary count on the header is not. The line
   * between them is whether rows leave the platform — that is the event a
   * data-protection question is actually about, and it was not written down
   * anywhere.
   */
  if (format !== "summary") {
    /*
     * The READ-ONLY check happens here, before any work: a project at its
     * limit should be refused before it spends a large export's worth of
     * database reads, not after.
     *
     * It asks with the environment the REQUEST implies, which is the only
     * thing known this early and is the right question for a permission
     * check — "may this project export live data at all".
     */
    const blocked = await assertNotReadOnly(
      getMeter(),
      projectContext(gate, include === "test" ? "TEST" : "LIVE"),
      "export",
    );
    if (blocked) return blocked;
    await audit({ req,
      action: "responses.exported", userId: gate.user.userId, sessionId: gate.user.sessionId,
      surveyId: params.id, customerId: gate.user.customerId,
      entity: "responses", entityId: null,
      /* `via=tab` is what the Data tab sends when it loads its table. It is recorded all the same (the whole
         dataset leaves the server either way) and only changes the sentence in the log; a caller that lies
         about it is still on record as having read the data. */
      detail: { format, dataset, include, quality: withQuality, ...(req.nextUrl.searchParams.get("via") === "tab" ? { via: "data_tab" } : {}) },
    });
  }

  /*
   * Hoisted above the summary branch, which returns early and now pages its
   * own count with the same numbers. One pair of constants, so the two
   * readers cannot drift apart on what a page is or where the ceiling sits.
   */
  const CHUNK = 1000;
  const MAX_EXPORT_ROWS = 500_000;

  if (format === "summary") {
    /* binned rows are not data — see the note on the export query below. The
       fallback is for a database from before migration 0006, which has no
       soft delete and therefore nothing to exclude. */
    /*
     * PAGED, for the same reason the export is. This was the one branch left
     * as a single unbounded `select()` — only two columns, but PostgREST's
     * `db-max-rows` truncates it exactly the same way, and this count is what
     * `codesFrozenBy` reads. An under-count here silently UNFREEZES option
     * codes on the largest studies, which are the ones that can least afford
     * it.
     */
    const countRows = async (softDelete: boolean) => {
      const out: { status: string; is_test: boolean }[] = [];
      for (let start = 0; start < MAX_EXPORT_ROWS; start += CHUNK) {
        let q = db.from("responses").select("status, is_test").eq("survey_id", params.id);
        if (softDelete) q = q.is("deleted_at", null);
        const { data, error } = (await q.order("id", { ascending: true }).range(start, start + CHUNK - 1)) as {
          data: { status: string; is_test: boolean }[] | null;
          error: { message: string } | null;
        };
        if (error) return { rows: out, error };
        const chunk = data ?? [];
        out.push(...chunk);
        if (chunk.length < CHUNK) break;
      }
      return { rows: out, error: null as { message: string } | null };
    };

    let { rows: data, error: sErr } = await countRows(true);
    if (sErr && /deleted_at|does not exist|schema cache/i.test(sErr.message)) {
      data = (await countRows(false)).rows;
    }
    const rows = data ?? [];
    const count = (s: string, t: boolean) => rows.filter((r) => r.status === s && r.is_test === t).length;
    const block = (t: boolean) => ({
      in_progress: count("in_progress", t), complete: count("complete", t),
      screened: count("screened", t), quota_full: count("quota_full", t),
      terminated: count("terminated", t),
      total: rows.filter((r) => r.is_test === t).length,
    });
    return NextResponse.json({ live: block(false), test: block(true) });
  }

  const { data: survey } = await db.from("surveys").select("current_version_id, draft_definition").eq("id", params.id).single();
  if (!survey?.current_version_id) return NextResponse.json({ error: "no version" }, { status: 404 });
  const { data: ver } = await db.from("survey_versions").select("definition, version").eq("id", survey.current_version_id).single();
  const parsed = ver ? SurveyDefinition.safeParse(ver.definition) : null;
  if (!parsed?.success) return NextResponse.json({ error: "definition invalid" }, { status: 500 });

  /*
   * A RESPONSE THE RESEARCHER BINNED MUST NOT REACH THE DELIVERED FILE.
   *
   * This query had no `deleted_at` filter, while every other reader in the
   * platform has one — `responseData.ts` ("soft-deleted rows are not data"),
   * the analytics loader, the counts on the Data tab. So the screen said
   * seven responses and the CSV handed to the client contained twelve,
   * including the five completes the researcher had just removed as
   * fraudulent. Nothing warned anybody: the file looked entirely normal.
   *
   * The Data tab's contract is that a deleted row leaves EVERY dataset. The
   * export is a dataset. Rows are recoverable from the recycle bin until they
   * are purged, so nothing is lost by excluding them here.
   */
  /*
   * PAGED, BECAUSE POSTGREST TRUNCATES SILENTLY.
   *
   * This was one unbounded `select … order by started_at`. PostgREST caps the
   * result at `db-max-rows` and answers **200 OK**, so a 4,000-complete study
   * exported 1,000 rows under the right filename, with the right header and no
   * warning anywhere — the researcher delivers a quarter of their fieldwork and
   * nothing tells them. Where the cap is NOT configured the same line instead
   * loaded every response with its full answer payload into one function's
   * memory, which is the other way to lose the export.
   *
   * Every other bulk reader here already chunks (`lib/analytics.ts`,
   * `lib/responseData.ts`, both at 1000, both stopping on a short chunk); this
   * is that pattern, and `range()` overrides the cap rather than colliding with
   * it. `MAX_EXPORT_ROWS` is a real ceiling rather than an accident of
   * configuration, and crossing it is REPORTED (see below) instead of quietly
   * shortening the file.
   */
  const COLUMNS = "id, session_id, version_id, respondent_id, status, seed, answers, calculated, embedded, flags, started_at, completed_at, is_test, quality, review_status, review_reason, reviewed_by, reviewed_at, sample_source, sample_source_respondent";
  const FALLBACK_COLUMNS = "id, session_id, version_id, respondent_id, status, seed, answers, calculated, embedded, flags, started_at, completed_at, is_test";

  const page = (columns: string, softDelete: boolean, start: number) => {
    let q = db.from("responses").select(columns).eq("survey_id", params.id);
    if (softDelete) q = q.is("deleted_at", null);
    if (include === "live") q = q.eq("is_test", false);
    else if (include === "test") q = q.eq("is_test", true);
    return q.order("started_at").order("id").range(start, start + CHUNK - 1);
  };

  const readAll = async (columns: string, softDelete: boolean): Promise<{ rows: any[]; error: { message: string } | null; capped: boolean }> => {
    const rows: any[] = [];
    for (let start = 0; start < MAX_EXPORT_ROWS; start += CHUNK) {
      const { data, error } = (await page(columns, softDelete, start)) as { data: any[] | null; error: { message: string } | null };
      if (error) return { rows, error, capped: false };
      const chunk = data ?? [];
      rows.push(...chunk);
      if (chunk.length < CHUNK) return { rows, error: null, capped: false };
    }
    return { rows, error: null, capped: true };
  };

  let { rows: resp, error: qerr, capped } = await readAll(needTelemetry ? `${COLUMNS}, telemetry` : COLUMNS, true);
  if (qerr && /quality|review_status|sample_source|deleted_at|does not exist|schema cache/i.test(qerr.message)) {
    /*
     * A column the database has not got yet — migration 0005 (quality), 0006
     * (soft delete) or 0012 (sample source). Serve the data without them
     * rather than refusing the export: a researcher who cannot download their
     * responses because a migration is pending has lost the study, not a
     * column.
     *
     * THE SOFT-DELETE FILTER IS DROPPED ONLY WHEN `deleted_at` IS THE MISSING
     * COLUMN. It used to be dropped whenever ANY of these retries fired, on
     * the reasoning that "a database without the column has no soft delete,
     * so it has no binned rows to leak" — true, but that premise only holds
     * when `deleted_at` is the column that is actually absent. A database
     * with 0006 applied and 0005 or 0012 pending matched on `quality` or
     * `sample_source` and retried with the filter gone, putting every binned
     * response back into the delivered file. The researcher bins forty
     * fraudulent completes and ships all forty.
     */
    const softDeleteMissing = /deleted_at/i.test(qerr.message);
    const fallback = await readAll(FALLBACK_COLUMNS, !softDeleteMissing);
    resp = fallback.rows;
    qerr = fallback.error;
    capped = fallback.capped;
  }
  if (qerr) return NextResponse.json({ error: qerr.message }, { status: 500 });
  /*
   * A file that is short is not a file. The old code could not even detect
   * this; now that it can, it refuses rather than handing over a plausible
   * download that is missing four fifths of the fieldwork.
   */
  if (capped) {
    return NextResponse.json(
      {
        error: `This export is larger than ${MAX_EXPORT_ROWS.toLocaleString("en")} responses. Narrow it with a date range or a dataset filter, or ask for it to be delivered in parts — a truncated file would look complete.`,
        code: "export_too_large",
      },
      { status: 413 },
    );
  }
  /*
   * R7 — EVERY ROW IS READ THROUGH THE VERSION IT WAS COLLECTED UNDER.
   *
   * Until this line existed, `parsed.data` (the CURRENT version) described
   * every row in the file. A question deleted after fieldwork took its
   * collected answers out of the delivery with it; an option relabelled
   * after fieldwork reported last month's respondents as having said the new
   * thing. `version_id` has been on the row since migration 0001 and no
   * export path read it.
   *
   * The column list is now the UNION across the versions the responses span,
   * each row is flattened against its own definition, and anything the union
   * cannot reconcile — a code that changed meaning, a type that changed —
   * comes back in `warnings` for the header of the delivery rather than
   * being silently resolved one way or the other.
   */
  /*
   * R12 — THE ENVIRONMENT OF AN EXPORT IS WHAT LEFT THE PLATFORM.
   *
   * This used to be `include === "test" ? "TEST" : "LIVE"` — the environment
   * taken from a request parameter describing which rows to ASK for, not from
   * what the file turned out to contain. `include=live` and `include=all` both
   * became LIVE, so exporting a survey that has only ever been tested recorded
   * production usage. Every one of the 22 such events in the database was
   * written against a survey with zero live responses, and three of them were
   * written after R12 was marked done.
   *
   * Nothing was mis-BILLED by it — EXPORT_GENERATION is non-billable today —
   * which is exactly why it survived: the number it corrupts is the usage
   * record, and nobody reconciles a record that costs nothing. It would have
   * started mattering at the first period close, against events by then
   * grouped and invoiced by environment.
   *
   * The honest rule is the one a data-protection question actually asks: did
   * production data leave the platform? So the answer comes from the rows.
   */
  const exportEnvironment = exportEnvironmentOf((resp ?? []) as { is_test?: boolean | null }[]);
  void recordUsage(getMeter(), projectContext(gate, exportEnvironment), {
    eventType: "EXPORT_GENERATION",
    quantity: 1,
    metadata: {
      format, dataset, include,
      /* both numbers, so a period close can be reconciled without re-deriving them */
      rows: (resp ?? []).length,
      liveRows: (resp ?? []).filter((r: any) => r.is_test === false).length,
    },
  });

  /* the working draft: only read when a row's answers are not described by the version it is stamped with (lib/exportVersions.ts) */
  const draftParsed = (survey as { draft_definition?: unknown }).draft_definition ? SurveyDefinition.safeParse((survey as { draft_definition?: unknown }).draft_definition) : null;
  const exportDraft = draftParsed?.success ? draftParsed.data : null;
  const versioned = await resolveExportVersions(db, (resp ?? []) as any[], {
    versionId: survey.current_version_id,
    version: String(ver!.version),
    def: parsed.data,
  }, undefined, exportDraft);
  if (versioned.draftRead || versioned.undefinedKeys.length) {
    console.warn("[rescript:export] answers outside the stamped version", JSON.stringify({ surveyId: params.id, readThroughDraft: versioned.draftRead, undefinedQuestionIds: versioned.undefinedKeys.length }));
  }
  if (versioned.union.mixed) {
    console.info("[rescript:export] multi-version export", JSON.stringify({
      surveyId: params.id,
      versions: versioned.union.versions,
      columns: versioned.union.variables.length,
      conflicts: versioned.union.conflicts.codes.length + versioned.union.conflicts.types.length,
      unplaced: versioned.unplaced.length,
    }));
  }

  // the dataset filter (REMOVED never in a clean dataset; raw rows untouched)
  const exportRows: QualityExportRow[] = (resp ?? []).map((r: any) => ({
    /* `seed` (MD-P1): conjoint / MaxDiff `_VERSION` and `_ORDER` are derived from it — without it the XLSX said version 1 for everyone */
    state: { sessionId: r.session_id, respondentId: r.respondent_id ?? undefined, seed: r.seed == null ? undefined : Number(r.seed), surveyVersion: versioned.forSession(r.session_id).version, startedAt: r.started_at, completedAt: r.completed_at, status: r.status, answers: r.answers ?? {}, embedded: r.embedded ?? {}, calculated: r.calculated ?? {}, isTest: !!r.is_test, sampleSource: r.sample_source ?? null, sampleSourceRespondent: r.sample_source_respondent ?? null },
    quality: r.quality ?? null,
    review: { status: r.review_status ?? null, reason: r.review_reason ?? null, by: r.reviewed_by ?? null, at: r.reviewed_at ?? null },
    ...(needTelemetry ? { telemetry: r.telemetry ?? null } : {}),
  }));
  /*
   * `include=all` runs neither `is_test` branch above, so the file carries
   * both — and until this was added nothing in it said which row was which.
   * The column goes on whenever the file CAN mix, not only when it happens to:
   * a study whose pilot has not started yet still exports the column, so the
   * client's script does not gain one halfway through fieldwork.
   */
  const withEnvironment = include === "all";
  /* the coded columns, when asked for and the study has coded open-ended answers (none → the file is unchanged) */
  const coded = withCoded && (await codingStamp(db, params.id)) ? await loadCodedVariables(db, params.id, parsed.data) : null;
  const rowIds: (string | undefined)[] = (resp ?? []).map((r: any) => (r.id == null ? undefined : String(r.id)));
  if (format === "xlsx") {
    const buf = await exportResponsesXlsx(parsed.data, exportRows, { derived: codedExportColumns(coded, (i) => rowIds[i]), dataset, timingColumns: withTiming, environmentColumn: withEnvironment, qualityColumns: withQuality || dataset.kind !== "all" || exportRows.some((r) => r.quality), valueMode, versioned: versioned.sourceFor(resp ?? []), versionNote: { versions: versioned.union.versions, warnings: versioned.warnings } });
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="${parsed.data.meta.code}_${include}_${dataset.kind}_responses.xlsx"`,
      },
    });
  }
  const kept = exportRows.filter((r) => inDataset(r, dataset));
  resp = (resp ?? []).filter((r: any) => kept.some((k) => k.state.sessionId === r.session_id));

  /*
   * Rebuilt AFTER the filter, from the filtered list. `sourceFor` indexes by
   * position into whatever list it is given, so a source built before this
   * line would point every row after the first excluded one at its
   * neighbour's questionnaire.
   */
  const versionedSource = versioned.sourceFor(resp ?? []);
  /* the delivered rows' ids, after the filter — the statistical and text formats index the coded values by them */
  const keptIds: (string | undefined)[] = (resp ?? []).map((r: any) => (r.id == null ? undefined : String(r.id)));
  const derived = codedExportColumns(coded, (i) => keptIds[i]);

  /*
   * A CSV or a .sav cannot carry a note inside it without corrupting the
   * file, so the warnings travel as a response header. It is not a
   * substitute for telling a person — the Studio reads it — but it means an
   * API consumer pulling deliveries on a schedule can notice a study that
   * has started mixing versions, instead of finding out from the client.
   */
  const versionHeaders: Record<string, string> = {
    "x-rescript-versions": versioned.union.versions.join(","),
    ...(versioned.warnings.length
      ? { "x-rescript-export-warnings": String(versioned.warnings.length) }
      : {}),
  };
  if (versioned.warnings.length) {
    console.warn("[rescript:export] delivered with warnings", JSON.stringify({
      surveyId: params.id, format, warnings: versioned.warnings,
    }));
  }

  const states = (resp ?? []).map((r) => ({
    surveyId: params.id,
    /* the row's OWN version, not the survey's current one — see R7 above */
    surveyVersion: versioned.forSession(r.session_id).version,
    sessionId: r.session_id,
    respondentId: r.respondent_id ?? undefined,
    seed: r.seed,
    startedAt: r.started_at,
    status: r.status,
    answers: r.answers ?? {},
    embedded: r.embedded ?? {},
    calculated: r.calculated ?? {},
    flags: r.flags ?? [],
    stepIndex: 0,
  }));
  /*
   * THE STATISTICAL FORMATS.
   *
   * Placed here, after the dataset filter has been applied to `states`, so
   * they export exactly the rows the CSV does. They deliberately ignore
   * `values`: in a .sav or a SAS dataset the code IS the value and the label
   * is metadata attached to it, which is what lets the recipient run a
   * frequency and see "Male 412" without the file ever containing the word.
   * Writing labels into the cells would produce a string variable and cost
   * them every analysis the format exists for.
   */
  /*
   * The STACKED CBC CHOICE FILE (conjoint audit 2026-10-17): one row per
   * respondent × task × shown alternative (None included) with version, design
   * alternative, concept id, screen position, every level and `chosen` — the
   * design joined to the choice, which is what MNL / HB software reads.
   * Responses without a seed cannot be placed in a version and are skipped;
   * the count goes in a header rather than into the data.
   */
  if (format === "cbc") {
    const out = choiceDataToCSV(parsed.data, states as any, { versioned: versionedSource, bom: req.nextUrl.searchParams.get("bom") === "1" });
    return new NextResponse(out.csv, {
      headers: {
        ...versionHeaders,
        "content-type": "text/csv; charset=utf-8",
        "x-rescript-cbc-skipped-no-seed": String(out.skippedNoSeed),
        "content-disposition": `attachment; filename="${parsed.data.meta.code}_${include}_cbc_choices.csv"`,
      },
    });
  }
  /*
   * MD-P1: the MaxDiff CHOICE FILE — one row per respondent × task × item
   * shown, with version, on-screen position and best / worst flags — the
   * long layout HB and logit tools read. Version and order are recomputed
   * from each response's seed, as the renderer computed them.
   */
  /*
   * THE INTERACTION FILE (December 2026): one row per click, video reaction, text highlight, image pin or stroke,
   * and card placement — the long layout of what the wide file holds as numbered columns or JSON.
   */
  if (format === "interactions") {
    const csv = interactionLongCSV(parsed.data, states as any, { bom: req.nextUrl.searchParams.get("bom") === "1" });
    return new NextResponse(csv, {
      headers: {
        ...versionHeaders,
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${parsed.data.meta.code}_${include}_interactions.csv"`,
      },
    });
  }
  if (format === "maxdiff") {
    const csv = maxdiffChoiceCSV(parsed.data, states as any, { bom: req.nextUrl.searchParams.get("bom") === "1" });
    return new NextResponse(csv, {
      headers: {
        ...versionHeaders,
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${parsed.data.meta.code}_${include}_maxdiff_choices.csv"`,
      },
    });
  }
  /* S5b (TE-10): the LONG timing file — one row per respondent × page and × question, the kept rows only */
  if (format === "timing") {
    const csv = timingLongCSV(parsed.data, kept.map((r) => ({ sessionId: r.state.sessionId, respondentId: (r.state as { respondentId?: string }).respondentId ?? null, status: r.state.status, telemetry: r.telemetry ?? null })), { bom: req.nextUrl.searchParams.get("bom") === "1" });
    return new NextResponse(csv, {
      headers: {
        ...versionHeaders,
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${parsed.data.meta.code}_${include}${dataset.kind !== "all" ? `_${dataset.kind}` : ""}_timing_long.csv"`,
      },
    });
  }
  if (format === "sav" || format === "sas" || format === "dta") {
    /*
     * DOC-08 / CLEAN-08. The statistical files used to carry only the
     * questionnaire's variables: nothing in a .sav said which response the
     * researcher had REMOVED (`dataset=all`), which were pilot interviews
     * (`include=all`), or what quality class any of them had. The same extra
     * columns the CSV carries now travel in every statistical file, appended
     * after the variables, and the SAS CSV and syntax get the same set so the
     * three never disagree.
     */
    const statExtra = buildExportExtra(kept, { quality: withQuality, statusWhenMarked: true, environment: withEnvironment, dataset, system: withSystem, timing: withTiming ? parsed.data : undefined });
    const fileBase = `${parsed.data.meta.code}_${include}${dataset.kind !== "all" ? `_${dataset.kind}` : ""}`;
    const mediaBaseUrl = process.env.STUDIO_PUBLIC_URL ?? null;
    if (format === "sav") {
      if (withDictionary) {
        const buf = responsesToSavBundle(parsed.data, states as any, { mediaBaseUrl, versioned: versionedSource, extra: statExtra, derived });
        return new NextResponse(new Uint8Array(buf), {
          headers: {
            ...versionHeaders,
            "content-type": "application/zip",
            "content-disposition": `attachment; filename="${fileBase}_spss.zip"`,
          },
        });
      }
      const buf = responsesToSav(parsed.data, states as any, { mediaBaseUrl, versioned: versionedSource, extra: statExtra, derived });
      return new NextResponse(new Uint8Array(buf), {
        headers: {
          ...versionHeaders,
          "content-type": "application/x-spss-sav",
          "content-disposition": `attachment; filename="${fileBase}.sav"`,
        },
      });
    }
    if (format === "dta") {
      if (withDictionary) {
        const buf = responsesToDtaBundle(parsed.data, states as any, { mediaBaseUrl, versioned: versionedSource, extra: statExtra, derived });
        return new NextResponse(new Uint8Array(buf), {
          headers: {
            ...versionHeaders,
            "content-type": "application/zip",
            "content-disposition": `attachment; filename="${fileBase}_stata.zip"`,
          },
        });
      }
      const buf = responsesToDta(parsed.data, states as any, { mediaBaseUrl, versioned: versionedSource, extra: statExtra, derived });
      return new NextResponse(new Uint8Array(buf), {
        headers: {
          ...versionHeaders,
          "content-type": "application/x-stata-dta",
          "content-disposition": `attachment; filename="${fileBase}.dta"`,
        },
      });
    }
    /*
     * SAS is a BUNDLE, not a file: the transport file truncates names to 8
     * characters and labels to 40, so on its own it silently loses part of
     * the dictionary. The zip carries the CSV and the generated syntax with
     * the full names, labels and PROC FORMAT value labels beside it.
     */
    const csvForSas = responsesToCSV(parsed.data, states as any, concatExtra(statExtra, derivedAsExtra(derived)), { mediaBaseUrl, versioned: versionedSource });
    const buf = responsesToSasBundle(parsed.data, states as any, { mediaBaseUrl, csv: csvForSas, includeDictionary: withDictionary, versioned: versionedSource, extra: statExtra, derived });
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        ...versionHeaders,
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${fileBase}_sas.zip"`,
      },
    });
  }

  if (format === "json") {
    // Ordered by the data dictionary, so columns follow questionnaire order.
    /* the union, so a consumer's column list does not change under it when a
     * version is cut — and so a question deleted after fieldwork is still here */
    const dict = versioned.union.variables.filter((v) => v.responseType !== "system");
    const columns = dict.map((v) => v.name);
    /*
     * JSON keeps a multiple response as a LIST rather than joining it — the
     * consumer is code, and a list is what code wants. `renderValue` returns
     * the array untouched in code mode and element-wise in label mode, so
     * that shape holds whichever mode is asked for.
     */
    const byName = dictionaryIndex(dict);
    const renderVars = (vars: Record<string, unknown>) => {
      if (valueMode === "code") return vars;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(vars)) out[k] = renderValue(v, byName.get(k), valueMode);
      return out;
    };
    const rows = states.map((st, i) => {
      const raw = (resp ?? [])[i];
      const started = raw?.started_at ? new Date(raw.started_at).getTime() : null;
      const done = raw?.completed_at ? new Date(raw.completed_at).getTime() : null;
      return {
        sessionId: st.sessionId,
        status: st.status,
        isTest: !!raw?.is_test,
        startedAt: raw?.started_at ?? null,
        completedAt: raw?.completed_at ?? null,
        durationSec: raw?.quality?.system?.SYSTEM_TOTAL_DURATION ?? (started && done ? Math.round((done - started) / 1000) : null),
        flags: st.flags,
        sampleSource: raw?.sample_source ?? null,
        sampleSourceRespondent: raw?.sample_source_respondent ?? null,
        /* read through the version this response was collected under */
        surveyVersion: st.surveyVersion,
        vars: renderVars(flattenVariables(versioned.forSession(st.sessionId).def, st as any, { mediaBaseUrl: process.env.STUDIO_PUBLIC_URL ?? null })),
        quality: raw?.quality ? { classification: raw.quality.classification, qualityScore: raw.quality.qualityScore, riskScore: raw.quality.riskScore, flags: raw.quality.flags?.length ?? 0 } : null,
        review: raw?.review_status ?? null,
      };
    });
    return NextResponse.json({
      version: ver!.version, columns, rows, dataset: dataset.kind,
      total: exportRows.length, included: rows.length,
      /* R7: what this file actually spans, and anything the union could not reconcile */
      versions: versioned.union.versions,
      ...(versioned.warnings.length ? { warnings: versioned.warnings } : {}),
    });
  }

  /*
   * The two optional column sets are COMPOSED, not chosen between. `extra`
   * takes one block, so a quality export used to be able to carry the quality
   * columns or nothing — adding the source columns as a second caller would
   * have silently dropped whichever came second.
   */
  /*
   * CLEAN-08: a `dataset=all` file that contains responses the researcher
   * REMOVED must say so — RESPONSE_STATUS goes on automatically whenever it
   * would otherwise hide a REMOVED row, not only when `quality=1` asks.
   */
  const csvExtra = buildExportExtra(kept, {
    quality: withQuality || (dataset.kind === "all" && kept.some((r) => r.review.status === "REMOVE")),
    environment: withEnvironment,
    dataset,
    system: withSystem,
    timing: withTiming ? parsed.data : undefined,
  });
  /*
   * DOC-10. Excel on Windows opens a BOM-less UTF-8 file as the system code
   * page, so every accented name and every non-Latin open end turns to
   * mojibake. `bom=1` prefixes the UTF-8 byte-order mark, which is what makes
   * Excel read it as UTF-8. Off by default: scripts, R, pandas and Stata that
   * read the file today must not start seeing three extra bytes.
   */
  const withBom = req.nextUrl.searchParams.get("bom") === "1";
  const csv = responsesToCSV(
    parsed.data,
    states as any,
    concatExtra(csvExtra, derivedAsExtra(derived, valueMode)),
    { mediaBaseUrl: process.env.STUDIO_PUBLIC_URL ?? null, valueMode, versioned: versionedSource, bom: withBom },
  );
  return new NextResponse(csv, {
    headers: {
      ...versionHeaders,
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${parsed.data.meta.code}_${include}${dataset.kind !== "all" ? `_${dataset.kind}` : ""}_responses.csv"`,
    },
  });
}, { app: "studio", route: "/api/surveys/[id]/responses" });
