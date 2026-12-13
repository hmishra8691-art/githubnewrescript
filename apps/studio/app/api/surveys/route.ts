import { NextRequest, NextResponse } from "next/server";
import { clientDb, platformDb, registerKeyFor, type Db } from "@/lib/db";
import { newSurveyDefinition } from "@/lib/defaults";
import { loadDashboardStats } from "@/lib/dashboard";
import { SurveyDefinition } from "@rescript/schema";
import { gateSurveyScripts } from "@rescript/engine";
import { audit, isFailure, requireUser } from "@/lib/guard";

export const dynamic = "force-dynamic";

/**
 * THE SURVEY LIST.
 *
 * This used to return every survey in the database to anyone who could reach
 * the Studio, which was correct when there were no accounts and is a
 * cross-project data leak now that there are. It returns only the projects
 * the caller actually has a role on — owned, or shared with them — resolved
 * by `rescript_my_projects`, the same function the dashboard uses, so the
 * listing and the cards can never disagree about who can see what.
 *
 * A platform administrator sees only their own projects here too. Reading
 * every project in the installation is not an operational duty, and the admin
 * console is where operational work belongs.
 */
export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;

  /*
   * The project list spans workspaces (a member's shares) and joins people with surveys
   * (rescript_my_projects): it is read on the primary. With clients on their own databases this list needs a
   * per-database read and a merge — docs/TENANCY, "still open".
   */
  let db: Db;
  try {
    db = platformDb();
  } catch (e) {
    // Missing env vars: answer with a readable message instead of a 500 page.
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Supabase is not configured" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  const { data: mine, error } = await db.rpc("rescript_my_projects", {
    p_user: user.userId,
    p_lock_stale_seconds: user.policies.lock.staleAfterSeconds,
  });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: { "cache-control": "no-store" } });
  }

  const rows = (mine ?? []) as {
    survey_id: string; code: string; title: string; status: string; updated_at: string;
    owner_id: string | null; owner_name: string | null; owner_code: string | null;
    my_role: string; role_source: string; collaborators: number;
    editing_user_id: string | null; editing_name: string | null; editing_since: string | null;
    current_version: string | null;
  }[];

  /*
   * The shape the dashboard has always consumed, plus the collaboration
   * fields. Keeping `surveys` identical means the existing dashboard keeps
   * working unchanged and the new columns are additive (§22 of the request:
   * existing functionality must remain unaffected).
   */
  const surveys = rows.map((r) => ({
    id: r.survey_id,
    code: r.code,
    title: r.title,
    status: r.status,
    created_at: r.updated_at,
    updated_at: r.updated_at,
    current_version_id: null as string | null,
    created_by: r.owner_id,
    // collaboration additions
    myRole: r.my_role,
    /*
     * WHERE the role came from, which the dashboard needs in order to tell
     * "shared with me" from "my team's". Before workspace roles existed the
     * two were the same thing, so the role alone was enough; now a colleague's
     * project and a deliberately-shared project can both read `editor`, and
     * lumping them together makes the shared list useless (P0-1).
     */
    roleSource: r.role_source,
    owner: r.owner_id ? { userId: r.owner_id, name: r.owner_name, userCode: r.owner_code, isMe: r.owner_id === user.userId } : null,
    collaborators: r.collaborators,
    version: r.current_version,
    editing: r.editing_user_id
      ? { userId: r.editing_user_id, name: r.editing_name, since: r.editing_since, isMe: r.editing_user_id === user.userId }
      : null,
  }));

  /*
   * §60 — the project's own facts, attached to the listing.
   *
   * `rescript_my_projects` decides which projects the caller may see, and its
   * return type is deliberately not widened: replacing it would mean dropping
   * a function this dashboard depends on, for columns the dashboard can fetch
   * alongside. So this is a second read, keyed on the ids the caller has
   * already been authorised for, through a function that filters by role
   * again — passing another workspace's ids returns nothing rather than
   * leaking a client name.
   *
   * Additive in the same way the statistics are: if it cannot be loaded (a
   * database without migration 0015), the listing renders exactly as it did
   * before, with no client and no due date rather than an error.
   */
  try {
    const ids = surveys.map((x) => x.id);
    if (ids.length) {
      const { data: config } = await db.rpc("rescript_project_config", { p_surveys: ids });
      const rows = (config ?? []) as Record<string, unknown>[];
      const byId = new Map(rows.map((c) => [c.survey_id as string, c]));
      for (const s of surveys as Record<string, unknown>[]) {
        const c = byId.get(s.id as string);
        if (!c) continue;
        s.clientName = c.client_name ?? null;
        s.projectManager = c.project_manager ?? null;
        s.fieldworkFrom = c.fieldwork_from ?? null;
        s.fieldworkTo = c.fieldwork_to ?? null;
        s.dueDate = c.due_date ?? null;
        s.locked = !!c.locked;
      }
    }
  } catch { /* pre-0015: the listing is the listing, without the facts */ }

  /**
   * Statistics are additive: if they cannot be loaded the listing still
   * renders with names, statuses and dates, and each missing number shows as
   * "—" rather than a misleading 0 (reqs §23–§25).
   */
  let dashboard = null;
  try {
    dashboard = await loadDashboardStats(db, surveys as never);
  } catch (e) {
    return NextResponse.json({
      surveys,
      stats: {},
      contributors: {},
      warnings: [`statistics unavailable: ${e instanceof Error ? e.message : String(e)}`],
    }, { headers: { "cache-control": "no-store" } });
  }

  return NextResponse.json({
    surveys,
    stats: dashboard.stats,
    contributors: dashboard.contributors,
    statsSource: dashboard.source,
    warnings: dashboard.warnings,
  }, { headers: { "cache-control": "no-store" } });
}

/**
 * CREATE A PROJECT.
 *
 * The creator becomes the owner (§12) and the project belongs to their
 * workspace, not to a global "default" one — that fallback existed only
 * because there were no accounts to attribute anything to.
 */
export async function POST(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;

  const body = await req.json().catch(() => ({}));
  const title = String(body.title ?? "Untitled survey").slice(0, 200);
  const code = String(body.code ?? `SURVEY_${Date.now().toString(36).toUpperCase()}`).slice(0, 60);
  /* a new project lives in its workspace's client database */
  const db = clientDb(user.customerId);

  /*
   * STRICT: an imported questionnaire (and anything else that says so) must
   * arrive whole or not at all. Without it an invalid definition quietly
   * became a blank survey — right for a template that has drifted, wrong for
   * a migration, where "your 180 questions were imported" followed by an
   * empty project is the worst possible answer. Checked BEFORE the project
   * row exists, so a refusal leaves nothing behind.
   */
  const strict = body.strict === true;
  if (strict && body.definition) {
    const pre = SurveyDefinition.safeParse({ ...body.definition, meta: { ...body.definition.meta, id: "pending", code, title, version: "1.0" } });
    if (!pre.success) {
      return NextResponse.json({ error: "The survey definition is not valid, so no project was created.", code: "invalid_definition", issues: pre.error.issues.slice(0, 10).map((i) => ({ path: i.path.join("."), message: i.message })) }, { status: 422 });
    }
  }

  if (!user.customerId) {
    return NextResponse.json(
      { error: "Your account is not attached to a workspace. Contact your administrator." },
      { status: 409 },
    );
  }

  /* tenancy: the directory row first (once routing is on), so the new project can always be found again */
  const newId = crypto.randomUUID();
  if (!(await registerKeyFor("survey", newId, user.customerId, newId))) {
    return NextResponse.json({ error: "The project could not be created just now. Please try again." }, { status: 503 });
  }
  const { data: survey, error } = await db
    .from("surveys")
    /* the project's choice of whose AI it uses, made at creation (the owner can change it later): "platform", "user", or none — each person's own setting decides */
    .insert({ id: newId, customer_id: user.customerId, code, title, owner_id: user.userId, created_by: user.userId, ...(body.aiSource === "platform" || body.aiSource === "user" ? { settings: { ai: { source: body.aiSource } } } : {}) })
    .select("id")
    .single();
  if (error) {
    if (/duplicate|unique/i.test(error.message)) {
      return NextResponse.json({ error: `A project with the code "${code}" already exists in your workspace.` }, { status: 409 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // definition: from template payload or blank
  let definition = newSurveyDefinition(survey.id, code, title);
  if (body.definition) {
    const parsed = SurveyDefinition.safeParse({
      ...body.definition,
      meta: { ...body.definition.meta, id: survey.id, code, title, version: "1.0" },
    });
    /* S0b D3: an imported or templated definition's scripts carry the code gate's verdict; one that fails arrives switched off */
    if (parsed.success) definition = gateSurveyScripts(parsed.data).def;
  }

  // Derive a unique default URL slug from the survey code, so every new survey
  // gets its own /s/<client>/<study> and the Test button never collides.
  const slug =
    code.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "study";
  definition.deployment.studySlug = slug;

  const { data: ver, error: verr } = await db
    .from("survey_versions")
    .insert({ survey_id: survey.id, version: "1.0", definition, label: "Initial version", created_by: user.userId })
    .select("id")
    .single();
  if (verr) return NextResponse.json({ error: verr.message }, { status: 500 });

  await db.from("surveys").update({ current_version_id: ver.id }).eq("id", survey.id);
  await audit({ req,
    action: "project.created", userId: user.userId, sessionId: user.sessionId,
    surveyId: survey.id, customerId: user.customerId, detail: { code, title, ...(body.import ? { importedFrom: String(body.import.fileName ?? "").slice(0, 200) } : {}) },
  });
  if (body.import && typeof body.import === "object") {
    const im = body.import as Record<string, unknown>;
    const s = (k: string, n = 200) => (typeof im[k] === "string" ? String(im[k]).slice(0, n) : undefined);
    const num = (k: string) => (Number.isFinite(Number(im[k])) ? Number(im[k]) : undefined);
    await audit({ req,
      action: "survey.imported", userId: user.userId, sessionId: user.sessionId, surveyId: survey.id, customerId: user.customerId,
      detail: { mode: "new", fileName: s("fileName"), label: s("label"), format: s("format", 20), platform: s("platform", 20), scope: s("scope", 20), fingerprint: s("fingerprint", 40), questions: num("questions"), review: num("review") },
    });
  }
  return NextResponse.json({ id: survey.id });
}
