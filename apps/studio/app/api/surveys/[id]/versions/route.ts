import { NextRequest, NextResponse } from "next/server";
import { platformDb } from "@/lib/db";
import { SurveyDefinition } from "@rescript/schema";
import { buildVariableDictionary, nextVersion, normaliseQuestionOrder } from "@rescript/engine";
import { audit, isFailure, requireEditRight, requireProject } from "@/lib/guard";
import { publishGate, gateRefusal } from "@/lib/publishGate";
import { guardLiveData } from "@/lib/liveDataGuard";
import { decideCut, isVersionCollision } from "@/lib/versionCut";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "project.read");
  if (isFailure(gate)) return gate.response;

  const db = gate.db;
  const { data, error } = await db
    .from("survey_versions")
    .select("id, version, label, notes, created_at")
    .eq("survey_id", params.id)
    .order("created_at", { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ versions: data });
}

/** Save a new version (requirement §12). Versions are immutable snapshots. */
export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireEditRight(req, params.id, "survey.save_version");
  if (isFailure(gate)) return gate.response;

  const body = await req.json().catch(() => null);
  if (!body?.definition) return NextResponse.json({ error: "definition required" }, { status: 400 });

  const parsed = SurveyDefinition.safeParse(body.definition);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid definition", issues: parsed.error.issues.slice(0, 10) },
      { status: 422 },
    );
  }
  /* deletion protection (lib/liveDataGuard.ts): a version cut while live responses exist keeps every data-bearing
     question and code of the live version — hidden if the editor had removed it */
  const guarded = await guardLiveData(gate.db, params.id, parsed.data, undefined, platformDb()).catch(() => null);
  const def = guarded?.definition ?? parsed.data;
  /*
   * A version is what the runtime and every export read, so it is the last
   * place the two question orders can be allowed to disagree: `def.questions`
   * goes in flow order before the dictionary is built from it, and the
   * columns of the export then match the order the questions were asked in.
   */
  normaliseQuestionOrder(def);
  // regenerate the dictionary so every saved version carries its exact variables
  def.variables = buildVariableDictionary(def);
  def.meta.updatedAt = new Date().toISOString();

  /*
   * R10 — THE LINT, AS A GATE.
   *
   * A version is not a private snapshot: the line below this route points
   * `current_version_id` at it, and that is what the runtime serves and what
   * every export reads. So a version with errors in it is a broken survey
   * that respondents can reach, and until now nothing checked.
   *
   * ## Why there is a `force`, when deploy has none
   *
   * The errors include things a survey legitimately has while it is being
   * built — no deployment slug, no questions yet. A gate with no way past it
   * would stop a team checkpointing work in progress, and a gate people
   * cannot live with is one they route around by not cutting versions at
   * all, which costs more than it saves. So it can be overridden
   * deliberately, by a client that has seen the problems, and the override
   * is AUDITED with the list — an override nobody can see afterwards is the
   * same as no gate.
   *
   * Deploying is different and has no override: that is the step where a
   * respondent actually opens the link.
   */
  const gateVerdict = publishGate(def);
  const forced = body?.force === true;
  if (!gateVerdict.ok && !forced) {
    console.warn("[rescript:version] REFUSED unlinted cut", JSON.stringify({
      surveyId: params.id, errors: gateVerdict.result.errors, areas: gateVerdict.problems.map((p) => p.area),
    }));
    return NextResponse.json(gateRefusal(gateVerdict, "saved as a version"), { status: 422 });
  }

  const db = gate.db;

  /*
   * The revision the editor is working on top of, when it can tell us.
   *
   * Cutting a version is explicit intent — but intent about the state THIS
   * editor is holding. It was never meant to overwrite work the editor has
   * not seen, and forcing past the revision guard unconditionally is how an
   * hours-old tab's definition became a survey's current version. So the
   * guard is applied when the client supplies a revision, and only falls back
   * to forcing (-1) when it cannot: the sandbox, or a build that predates
   * this field.
   */
  const baseRevision = Number.isFinite(body?.baseRevision) ? Number(body.baseRevision) : null;

  // cheap pre-check, so the common stale case does not create an orphan
  // snapshot at all; the RPC below is what actually guarantees it
  if (baseRevision !== null) {
    const { data: cur } = await db.from("surveys").select("revision").eq("id", params.id).maybeSingle();
    if (cur && typeof cur.revision === "number" && cur.revision !== baseRevision) {
      console.warn("[rescript:version] REFUSED stale cut", JSON.stringify({ surveyId: params.id, baseRevision, serverRevision: cur.revision }));
      return NextResponse.json({
        error:
          "This survey was changed elsewhere after your editor loaded it, so no version was cut — " +
          "saving would have replaced that newer work with this editor's older state.",
        conflict: true,
        revision: cur.revision,
      }, { status: 409 });
    }
  }

  // The editor cannot know which versions exist (after restoring an older one
  // its number is behind), so the next version is resolved here, from storage.
  const { data: existingVersions } = await db
    .from("survey_versions")
    .select("version")
    .eq("survey_id", params.id);
  const taken = (existingVersions ?? []).map((r) => r.version as string);

  let version = nextVersion(taken, body.version ? String(body.version) : undefined);
  def.meta.version = version;

  const staleRefusal = (revision: number | null) => NextResponse.json({
    error:
      "This survey was changed elsewhere while your version was being written, so no version was cut. " +
      "Reload to pick up the newer work.",
    conflict: true,
    revision,
  }, { status: 409 });

  /*
   * ARCH-13 — ONE TRANSACTION. `rescript_cut_version` (migration 0059) locks
   * the survey, checks the revision, inserts the snapshot and points the
   * survey at it (draft cleared, title updated, revision bumped) as a unit:
   * a lost race writes nothing, so there is no orphan to delete. A version
   * number another cut took comes back as `version_taken` and the next
   * number is tried. Only when the function is missing (0059 not applied)
   * does the route fall through to the two-step path below.
   */
  let ver: { id: string; version: string } | null = null;
  let newRevision: number | null = null;
  let legacy = false;
  for (let attempt = 0; attempt < 5 && !ver && !legacy; attempt++) {
    const cut = decideCut(await db.rpc("rescript_cut_version", {
      p_survey_id: params.id,
      p_version: version,
      p_definition: def,
      p_label: body.label ?? null,
      p_notes: body.notes ?? null,
      p_created_by: gate.user.userId,
      p_base_revision: baseRevision ?? -1,
      p_title: def.meta.title,
    }));
    if (cut.kind === "legacy") { legacy = true; break; }
    if (cut.kind === "cut") {
      ver = { id: cut.versionId, version: cut.version };
      newRevision = cut.revision;
      console.info("[rescript:version] cut", JSON.stringify({ surveyId: params.id, versionId: ver.id, version, baseRevision, newRevision, questions: def.questions.length, atomic: true }));
      break;
    }
    if (cut.kind === "conflict") {
      console.warn("[rescript:version] REFUSED stale cut (race)", JSON.stringify({ surveyId: params.id, baseRevision, serverRevision: cut.revision }));
      return staleRefusal(cut.revision);
    }
    if (cut.kind === "not_found") return NextResponse.json({ error: "survey not found" }, { status: 404 });
    if (cut.kind === "error") return NextResponse.json({ error: cut.message }, { status: 500 });
    // version_taken: a concurrent cut took the number
    if (attempt === 4) return NextResponse.json({ error: "save failed: no free version number" }, { status: 500 });
    taken.push(version);
    version = nextVersion(taken);
    def.meta.version = version;
  }

  /*
   * THE TWO-STEP PATH — only for a database without 0059: insert, then
   * `rescript_finalize_version` (0004) under the revision guard, deleting the
   * orphan snapshot if the guard refuses.
   */
  for (let attempt = 0; legacy && attempt < 5 && !ver; attempt++) {
    const { data, error } = await db
      .from("survey_versions")
      .insert({
        survey_id: params.id,
        version,
        definition: def,
        label: body.label ?? null,
        notes: body.notes ?? null,
        // §27: every version names its author, so the version list can say
        // "2.1 — Sarah Lee" instead of leaving a team to guess
        created_by: gate.user.userId,
      })
      .select("id, version")
      .single();
    if (data) {
      ver = data;
      break;
    }
    if (!isVersionCollision(error?.message) || attempt === 4) {
      return NextResponse.json({ error: error?.message ?? "save failed" }, { status: 500 });
    }
    taken.push(version);
    version = nextVersion(taken);
    def.meta.version = version;
  }
  if (!ver) return NextResponse.json({ error: "save failed" }, { status: 500 });

  if (legacy) {

  /**
   * Point the survey at the version just written, and CHECK IT.
   *
   * This update used to be fire-and-forget: if it failed, the version row
   * existed but the survey still pointed at the old one, the route returned
   * 200, and the Studio said "Saved". On reload the editor loaded the stale
   * pointer and the programmer's change had apparently vanished. Reporting the
   * failure is the difference between a visible error and lost work.
   *
   * The draft is cleared in the same breath: what was unsaved is now saved, so
   * leaving it behind would make the editor reopen on a draft identical to the
   * version while still showing "unsaved changes".
   */
  /*
   * Prefer the guarded RPC (migration 0004): it points the survey at the new
   * version, clears the draft and bumps the revision in ONE statement, and
   * returns the new revision so the editor keeps writing on top of the right
   * one instead of conflicting with itself on its next keystroke.
   *
   * Cutting a version is explicit intent, so it forces past the revision
   * guard (-1) rather than failing on a draft written moments earlier.
   */
  const rpc = await db.rpc("rescript_finalize_version", {
    p_survey_id: params.id,
    p_version_id: ver.id,
    p_base_revision: baseRevision ?? -1,
  });
  if (!rpc.error) {
    const row = Array.isArray(rpc.data) ? rpc.data[0] : rpc.data;
    /*
     * The guarded call matched nothing: the revision moved between the
     * pre-check and now. The survey is NOT pointed at the row we just
     * inserted, so that row is an orphan snapshot — remove it rather than
     * leave a version in the panel that nothing ever used.
     */
    if (!row && baseRevision !== null) {
      await db.from("survey_versions").delete().eq("id", ver.id);
      const { data: cur } = await db.from("surveys").select("revision").eq("id", params.id).maybeSingle();
      console.warn("[rescript:version] REFUSED stale cut (race)", JSON.stringify({ surveyId: params.id, baseRevision, serverRevision: cur?.revision ?? null, discardedVersion: version }));
      return staleRefusal(cur?.revision ?? null);
    }
    newRevision = row?.revision ?? null;
    console.info("[rescript:version] cut", JSON.stringify({ surveyId: params.id, versionId: ver.id, version, baseRevision, newRevision, questions: def.questions.length }));
    await db.from("surveys").update({ title: def.meta.title }).eq("id", params.id);
  }

  // finalize unavailable too (pre-0004): point the survey at the version directly.
  // The pre-0003 retry without the draft columns is gone (ARCH-13) — 0003+ is required.
  const { error: pointerError } = newRevision !== null
    ? { error: null }
    : await db
      .from("surveys")
      .update({
        current_version_id: ver.id,
        title: def.meta.title,
        draft_definition: null,
        draft_updated_at: null,
        draft_base_version_id: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", params.id);

  if (pointerError) {
    return NextResponse.json(
      {
        error: `Version ${ver.version} was written but the survey could not be pointed at it: ${pointerError.message}`,
        versionId: ver.id,
        version: ver.version,
      },
      { status: 500 },
    );
  }
  }
  await audit({ req,
    action: "version.created", userId: gate.user.userId, sessionId: gate.user.sessionId,
    surveyId: params.id, customerId: gate.user.customerId,
    entity: "survey_version", entityId: ver.id,
    detail: {
      version, label: body.label ?? null,
      ...(guarded?.kept.length ? { dataProtected: guarded.kept.map((k) => `${k.kind}:${k.questionCode}${k.code ? `:${k.code}` : ""}`) } : {}),
      /*
       * An override that leaves no trace is the same as no gate at all. The
       * problems are recorded as they stood at the moment it was overridden,
       * not merely the fact that somebody did.
       */
      ...(gateVerdict.ok ? {} : {
        lintOverridden: true,
        lintErrors: gateVerdict.result.errors,
        lintProblems: gateVerdict.problems,
      }),
    },
  });
  return NextResponse.json({
    id: ver.id, version: ver.version, variables: def.variables.length, revision: newRevision,
    ...(guarded?.kept.length ? { dataProtected: guarded.kept } : {}),
    /* the client shows these whether or not they blocked: a forced cut should still say what it forced past */
    lint: {
      status: gateVerdict.result.status,
      errors: gateVerdict.result.errors,
      warnings: gateVerdict.result.warnings,
      summary: gateVerdict.summary,
      ...(gateVerdict.ok ? {} : { overridden: true, problems: gateVerdict.problems }),
    },
  });
}
