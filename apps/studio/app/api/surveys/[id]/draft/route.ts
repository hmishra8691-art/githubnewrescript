import { NextRequest, NextResponse } from "next/server";
import { platformDb } from "@/lib/db";
import { observed } from "@rescript/storage/observe";
import { guardLiveData } from "@/lib/liveDataGuard";
import { SurveyDefinition, normalizeAsParsed } from "@rescript/schema";
import { droppedFieldPaths, ensureElementIds } from "@rescript/engine";
import { audit, isFailure, requireDraftRight, requireEditRight, requireProject } from "@/lib/guard";
import { scriptAuditRows } from "@/lib/scriptAuditLog";
import { readJsonBody } from "@/lib/compressedBody";

export const dynamic = "force-dynamic";

/**
 * The Studio's autosave endpoint.
 *
 * Every edit lands here within a second. It writes `surveys.draft_definition`
 * — never a `survey_versions` row — so the editor stops losing work without
 * turning every keystroke into a publishable version, and without making
 * versions mutable (a deployed version must never change under a respondent).
 *
 * WRITES ARE CONDITIONAL. The client sends the revision it last saw; the write
 * only lands while the row is still at that revision. An older request that
 * arrives after a newer one finds nothing to update and is REFUSED with 409,
 * carrying the server's current state so the client can reconcile. Before
 * this, the update was unconditional and the last request to reach the
 * database won — which is precisely how a slow save could bury newer work.
 *
 * PUT  save the draft            GET  read it back      DELETE  discard it
 */

/** Draft columns only exist after migration 0003. */
function migrationMissing(message: string): boolean {
  return /column .*draft_definition.* does not exist|could not find the 'draft/i.test(message);
}
/** The revision guard only exists after migration 0004. */
function guardMissing(message: string): boolean {
  return /rescript_save_draft|function .*does not exist|schema cache/i.test(message);
}

const NEEDS_MIGRATION =
  "Autosave needs supabase/migrations/0003_draft_definitions.sql applied. Your work is safe — use Save version until then.";
const NEEDS_GUARD_MIGRATION =
  "Autosave's stale-write guard needs supabase/migrations/0004_revisions.sql applied. Your work is safe — nothing was overwritten — but this save was not applied, to avoid silently disabling the protection that stops one editor's save from clobbering another's. Use Save version until then.";

export const PUT = observed(async function PUT(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  /* P7: the lock holder, or with co-editing on a second editor beside them (see requireDraftRight) */
  const gate = await requireDraftRight(req, params.id);
  if (isFailure(gate)) return gate.response;

  // plain or gzip (the editor compresses large drafts: lib/compressedBody.ts); too large once decompressed → 413
  const read = await readJsonBody(req);
  if (!read.ok && read.status !== 400) return NextResponse.json({ error: read.error }, { status: read.status });
  const body = (read.ok ? read.value : null) as { definition?: unknown; baseRevision?: number; baseVersionId?: string | null } | null;
  if (!body?.definition) {
    return NextResponse.json({ error: "definition required" }, { status: 400 });
  }

  // Validate before storing. A draft that cannot be parsed is worse than no
  // draft at all: the editor would load it, fail, and fall back to an older
  // definition — which is how newer work disappears.
  const parsed = SurveyDefinition.safeParse(body.definition);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "draft failed validation and was not saved",
        issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`),
      },
      { status: 422 },
    );
  }

  /*
   * Zod strips keys it does not know. If the client is running a newer build
   * than this server, storing the parsed copy would silently drop the fields
   * the server has not learned about yet — a save that reports success while
   * losing data. Say so instead.
   *
   * This asks the question in one direction only — did anything we were sent
   * fail to survive — because comparing the two JSON strings flags a default
   * the schema ADDED (an editor one build behind is missing exactly those
   * keys) and flags a key the editor's spread put in a different position.
   * Both were reported as data loss while the data was being stored fine.
   * See droppedFieldPaths.
   */
  /* compared with the sent copy migrated the way parsing migrates it (retired flags, customHtml, legacy row
     randomisation): those are stored, not lost — reporting them was Error.xlsx item 2 ("Save failed — Saved, but …") */
  const dropped = droppedFieldPaths(normalizeAsParsed(body.definition), parsed.data);
  const droppedFields = dropped.length > 0 ? dropped : undefined;

  /*
   * STABLE ELEMENT IDS (§31–49), backfilled here.
   *
   * This is the right boundary for three reasons. It is the only
   * high-frequency MUTABLE write — published versions are frozen by a database
   * trigger and cannot be rewritten at all — so every actively edited survey
   * backfills itself within a second of the next keystroke. It runs AFTER
   * `safeParse`, so it operates on defaulted data. And it runs AFTER
   * `droppedFieldPaths`, which matters: that check asks whether anything the
   * CLIENT sent failed to survive, and ids we add here were never sent, so
   * adding them before the comparison would be fine — but adding them after
   * keeps the check answering exactly the question it was written to answer.
   *
   * Deterministic, so an old published version backfilled on read gets the
   * same ids this draft got. Idempotent, so a survey that already has them
   * pays a walk and nothing else.
   */
  const withIds = ensureElementIds(parsed.data);

  const db = gate.db;
  /*
   * DELETION PROTECTION, SERVER SIDE (2026-11-15, lib/liveDataGuard.ts). Once the survey has a live response, a
   * question, option, row or column that holds data is never dropped by a save: it is stored hidden instead, and
   * the reply says what was kept so the editor can show it. The editor applies the same rule before it sends —
   * this is for the editor that did not (a tab older than the first response, a direct call).
   */
  const guarded = await guardLiveData(db, params.id, withIds.def, undefined, platformDb()).catch(() => null);
  const definition = guarded?.definition ?? withIds.def;
  const baseRevision = Number.isFinite(body?.baseRevision) ? Number(body.baseRevision) : null;

  if (baseRevision !== null) {
    /*
     * S1c (SE-29) — THE PRE-IMAGE for the script audit log: what the row holds before this write (the draft, or the
     * current version when there is no draft). Read only at the revision this save is based on — if the row moved
     * on, the RPC refuses the save anyway. Best effort: a failed read means no script rows for this save, never a
     * failed save.
     */
    const preImage = await (async (): Promise<SurveyDefinition | null | undefined> => {
      try {
        const { data: cur } = await db.from("surveys").select("draft_definition, current_version_id, revision").eq("id", params.id).single();
        if (!cur || (typeof cur.revision === "number" && cur.revision !== baseRevision)) return undefined;
        let raw: unknown = cur.draft_definition;
        if (!raw && cur.current_version_id) {
          const { data: v } = await db.from("survey_versions").select("definition").eq("id", cur.current_version_id).single();
          raw = v?.definition ?? null;
        }
        if (!raw) return null;
        const p = SurveyDefinition.safeParse(raw);
        return p.success ? p.data : undefined;
      } catch { return undefined; }
    })();

    const { data, error } = await db.rpc("rescript_save_draft", {
      p_survey_id: params.id,
      p_definition: definition,
      p_base_revision: baseRevision,
      p_base_version_id: body.baseVersionId ?? null,
      p_title: definition.meta.title,
    });

    if (error && !guardMissing(error.message)) {
      return NextResponse.json(
        { error: migrationMissing(error.message) ? NEEDS_MIGRATION : error.message },
        { status: migrationMissing(error.message) ? 501 : 500 },
      );
    }

    if (!error) {
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) {
        // No row matched: the survey moved on since this client last read it.
        // Hand back what the server actually holds so the editor can decide,
        // rather than letting either side guess.
        const { data: cur } = await db
          .from("surveys")
          .select("revision, draft_definition, draft_updated_at, current_version_id")
          .eq("id", params.id)
          .single();
        console.warn("[rescript:draft] REFUSED stale write", JSON.stringify({ surveyId: params.id, baseRevision, serverRevision: cur?.revision ?? null }));
        return NextResponse.json(
          {
            error:
              "This survey was changed somewhere else after your editor last loaded it, " +
              "so this save was refused rather than overwriting that work.",
            conflict: true,
            revision: cur?.revision ?? null,
            serverDraft: cur?.draft_definition ?? null,
            serverSavedAt: cur?.draft_updated_at ?? null,
            currentVersionId: cur?.current_version_id ?? null,
          },
          { status: 409 },
        );
      }
      console.info("[rescript:draft] saved", JSON.stringify({ surveyId: params.id, baseRevision, newRevision: row.revision, dropped: dropped.length }));

      /*
       * §25 wants "Survey Modified" in the activity log, and the autosave is
       * where modification actually happens — but it fires every second while
       * someone types, and a row per keystroke would bury every other event in
       * the log and make it useless for the question it exists to answer.
       *
       * So one marker per editing SESSION per project: the first save records
       * it, and subsequent saves by the same session do not. "John started
       * editing at 10:32" (the lock) plus "John modified the survey" plus
       * "John released the lock at 10:52" is the story a researcher needs;
       * eleven hundred identical rows in between is not.
       */
      void (async () => {
        const { count } = await platformDb()
          .from("audit_logs")
          .select("id", { count: "exact", head: true })
          .eq("survey_id", params.id)
          .eq("session_id", gate.user.sessionId)
          .eq("action", "survey.modified");
        if (!count) {
          await audit({ req,
            action: "survey.modified", userId: gate.user.userId, sessionId: gate.user.sessionId,
            surveyId: params.id, customerId: gate.user.customerId,
            detail: { summary: "autosaved changes", fromRevision: baseRevision },
          });
        }
      })();

      /*
       * S1c (SE-29) — ONE ROW PER CHANGED PIECE OF CODE (UX scripts, logic scripts and their on/off switch, Custom
       * Component JS/HTML, custom CSS, header/footer HTML): kind, item, author, sha-256 of the code before/after
       * (never the code) and the check's verdict. Unlike `survey.modified` above this is per change, but only a
       * save that changes code writes anything. No pre-image (the read failed or raced) → nothing is written.
       */
      if (preImage !== undefined) {
        const rows = scriptAuditRows(preImage, definition);
        if (rows.length) {
          void Promise.all(rows.map((r) => audit({ req,
            action: r.action, userId: gate.user.userId, sessionId: gate.user.sessionId,
            surveyId: params.id, customerId: gate.user.customerId,
            entity: "script", entityId: r.entityId,
            detail: { ...r.detail, revision: row.revision },
          })));
        }
      }

      return NextResponse.json({
        ok: true,
        savedAt: row.draft_updated_at ?? new Date().toISOString(),
        revision: row.revision,
        droppedFields,
        ...(guarded?.kept.length ? { dataProtected: guarded.kept } : {}),
      });
    }
    // fall through: migration 0004 is not applied yet
  }

  /*
   * Refused, not unguarded. This used to fall through to an unconditional
   * UPDATE — last write wins, no concurrency protection — whenever the client
   * had no revision to send or the guard RPC was missing, flagged to the
   * client only via a quiet `unguarded: true` field nothing forced anyone to
   * look at. That is exactly the mechanism that would make saves stop
   * reliably persisting: two edits landing out of order with nothing to
   * refuse the second one.
   *
   * Refusing loudly instead costs nothing this survey didn't already have —
   * the draft on the server is untouched, "Save version" still works — and it
   * means a database missing migration 0004 fails safe instead of silently
   * losing its safety net.
   */
  return NextResponse.json({ error: NEEDS_GUARD_MIGRATION }, { status: 501 });
}, { app: "studio", route: "/api/surveys/[id]/draft" });

export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "project.read");
  if (isFailure(gate)) return gate.response;

  const db = gate.db;
  const full = await db
    .from("surveys")
    .select("draft_definition, draft_updated_at, draft_base_version_id, current_version_id, revision")
    .eq("id", params.id)
    .single();
  if (!full.error) return NextResponse.json(full.data);

  // migration 0004 not applied: answer without the revision rather than 500
  const { data, error } = await db
    .from("surveys")
    .select("draft_definition, draft_updated_at, draft_base_version_id, current_version_id")
    .eq("id", params.id)
    .single();
  if (error) {
    return NextResponse.json(
      { error: migrationMissing(error.message) ? NEEDS_MIGRATION : error.message },
      { status: migrationMissing(error.message) ? 501 : 500 },
    );
  }
  return NextResponse.json({ ...data, revision: null });
}

/** Discard the draft and fall back to the current version. */
export async function DELETE(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireEditRight(req, params.id, "survey.edit");
  if (isFailure(gate)) return gate.response;

  const db = gate.db;
  const { error } = await db
    .from("surveys")
    .update({ draft_definition: null, draft_updated_at: null, draft_base_version_id: null })
    .eq("id", params.id);
  if (error) {
    return NextResponse.json(
      { error: migrationMissing(error.message) ? NEEDS_MIGRATION : error.message },
      { status: migrationMissing(error.message) ? 501 : 500 },
    );
  }
  return NextResponse.json({ ok: true });
}
