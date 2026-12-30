import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import {
  can, decideEdit, lockStatus, sessionAuthorizes, sessionStatus,
  type AccessSubject, type Actor, type Capability, type LockRecord, type ProjectRole, type RoleSource,
  type SessionRecord, type AuditEvent,
} from "@rescript/access";
import { clearSessionCookie, loadPolicies, sessionIdFrom, type AccessPolicies } from "./authServer";
import { decideProjectGate, type AccessRow, type MemberRow } from "./projectAccess";
import { draftWriteVerdict } from "@rescript/engine";
import { rateLimitByUser } from "./rateLimit";
import { expensiveBucketFor, tooManyWorkMessage } from "./rateLimitRules";
import { clientDb, platformDb, surveyDb, type Db } from "./db";
import { AUDIT_FAILURE_TAG, addressHashOf, sourceOf, writeAuditRow } from "./auditWrite";
import { auditFailureMail, newOpsAlertState, opsAlertAddress, opsAlertDecision } from "./opsAlert";

/**
 * THE GATE. Every authenticated request in the Studio passes through here.
 *
 * The requirement is explicit that permission decisions happen server-side and
 * that a manipulated frontend must still be refused (§17, §23, §40). This file
 * is where that is true. It asks the four questions in order, and stops at the
 * first "no":
 *
 *     1. requireUser         is there a live session, and whose?
 *     2. requireProject      does this user hold a role on this project?
 *        …with a capability  does that role permit this action?
 *     3. requireEditRight    does this session hold the edit lock?
 *
 * They are separate functions because they are separate questions with
 * different answers and different messages. A viewer who tries to save is not
 * "unauthenticated", and an editor without the lock is not "forbidden" — and
 * a UI that cannot tell those apart cannot tell the user what to do next.
 *
 * Nothing here trusts anything from the client except the session cookie, and
 * that is validated against the database on every single call. No user id, no
 * role, no project id and no lock state is ever read from a request body.
 */

export interface AuthedUser extends Actor {
  sessionId: string;
  email: string;
  fullName: string;
  userCode: string;
  platformRole: string;
  policies: AccessPolicies;
}

export type GuardFailure = { response: NextResponse };
const fail = (body: Record<string, unknown>, status: number): GuardFailure => ({
  response: NextResponse.json(body, { status }),
});

/**
 * A refusal that also DELETES THE SESSION COOKIE. This is the root fix for
 * P0-3 and P0-4.
 *
 * The redirect loop went like this. A session expires. The browser still has
 * the cookie, because nothing ever took it away. The edge middleware sees a
 * cookie, concludes the visitor is signed in, and lets them onto `/`. The page
 * calls `/api/auth/me`, gets 401, and sends them to `/login`. The middleware
 * sees the same cookie again and bounces them back to `/`. Round and round,
 * and typing `/login` by hand does not escape it either — which is P0-4.
 *
 * There were two ways to break the cycle. One is to teach the middleware to
 * validate sessions, which it cannot do: it runs at the edge with no database.
 * The other is to make the cookie's presence MEAN something again, by having
 * whoever discovers the session is dead throw it away. That is this function,
 * and it fixes the loop for every entry point at once rather than for the one
 * screen somebody remembered to patch.
 *
 * Only for refusals that mean "this session is finished". A 403 for an
 * insufficient role must keep the cookie: that user is perfectly signed in and
 * signing them out for opening the wrong project would be its own bug.
 */
const failAndSignOut = (body: Record<string, unknown>, status: number): GuardFailure => {
  const response = NextResponse.json({ ...body, signedOut: true }, { status });
  clearSessionCookie(response);
  return { response };
};

export function isFailure<T>(v: T | GuardFailure): v is GuardFailure {
  return !!v && typeof v === "object" && "response" in (v as object);
}

/* ------------------------------------------------------------ 1. who */

/**
 * The signed-in user, or a 401.
 *
 * Every call re-reads the session row, because a session can be revoked by an
 * administrator between two requests and the whole point of §9's revoke button
 * is that it takes effect immediately rather than at the next login. Caching
 * this per request is fine; caching it across requests would silently turn
 * "revoke" into "revoke eventually".
 *
 * The heartbeat is NOT sent here. An authorization check is not evidence of a
 * person being present — a background poll would keep a session alive forever
 * and defeat the idle timeout. Liveness is reported by the explicit heartbeat
 * endpoint, which is the client saying "someone is here".
 */
export async function requireUser(req: NextRequest): Promise<AuthedUser | GuardFailure> {
  const user = await userForSession(sessionIdFrom(req));
  if ("response" in user) return user;
  /*
   * EXPENSIVE WORK IS COUNTED PER ACCOUNT (audit 2026-12-30, gap 15; the buckets are in rateLimitRules.ts). Here,
   * because every signed-in route passes through here: a route added under one of those paths is covered without
   * anyone remembering to. Once per request (the project guards call this function too), and a count that cannot
   * be taken allows the request. STUDIO_WORK_LIMITS=off switches it off.
   */
  const bucket = process.env.STUDIO_WORK_LIMITS === "off" ? null : expensiveBucketFor(req.method, req.nextUrl.pathname);
  if (bucket && !workCounted.has(req)) {
    workCounted.add(req);
    const verdict = await rateLimitByUser(user.userId, bucket);
    if (!verdict.allowed) {
      console.warn("[rescript:rate] an account reached a work limit", { bucket: bucket.bucket, retryAfterSeconds: verdict.retryAfterSeconds });
      return { response: NextResponse.json({ error: tooManyWorkMessage(verdict.retryAfterSeconds), code: "rate_limited" }, { status: 429, headers: { "retry-after": String(verdict.retryAfterSeconds), "cache-control": "no-store" } }) };
    }
  }
  return user;
}
const workCounted = new WeakSet<object>();

/**
 * The same check, for a caller that has the session id rather than a request.
 *
 * A server-rendered PAGE has `cookies()`, not a `NextRequest` — and until this
 * existed, the one server component in the app simply did not authorize at
 * all. Splitting the lookup out is what lets a page run the identical gate
 * instead of an approximation of it.
 */
export async function userForSession(sessionId: string | null): Promise<AuthedUser | GuardFailure> {
  if (!sessionId) return fail({ error: "Not signed in.", code: "no_session" }, 401);

  const db = platformDb();
  const { data: row, error } = await db
    .from("user_sessions")
    .select("id, user_id, status, created_at, last_seen_at, expires_at, device_label, ended_reason")
    .eq("id", sessionId)
    .maybeSingle();
  if (error) {
    /*
     * The database could not be reached. That is NOT evidence the session is
     * invalid, and clearing the cookie here would sign people out over a
     * blip — so this answers 503 and keeps the cookie. Distinguishing
     * "cannot check" from "checked, and it is dead" is the difference
     * between a hiccup and a mass logout.
     */
    console.error("[rescript:auth] session lookup failed", { error: error.message });
    return fail({ error: "Cannot verify your session right now. Please try again.", code: "session_unavailable" }, 503);
  }
  if (!row) return failAndSignOut({ error: "Your session is no longer valid.", code: "unknown_session" }, 401);

  const { data: profile } = await db
    .from("profiles")
    .select("id, email, full_name, user_code, customer_id, role, status")
    .eq("id", row.user_id)
    .maybeSingle();
  if (!profile) return failAndSignOut({ error: "This account no longer exists.", code: "no_account" }, 401);
  if (profile.status !== "active") {
    return failAndSignOut({ error: "This account has been disabled. Contact your administrator.", code: "account_disabled" }, 403);
  }

  const policies = await loadPolicies(profile.customer_id ?? null);
  const record: SessionRecord = {
    sessionId: row.id,
    userId: row.user_id,
    status: row.status as SessionRecord["status"],
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    deviceLabel: row.device_label,
  };
  if (!sessionAuthorizes(record, policies.session)) {
    const st = sessionStatus(record, policies.session);
    /*
     * A session that ran out is recorded once, here, the first time it is presented after running out. Nothing
     * marks the moment itself (the status is computed from timestamps, on purpose), so a session whose browser
     * never comes back is never recorded. `row.status` is still "active" for one that expired by the clock.
     */
    if (st === "expired" && row.status === "active") {
      void recordSessionExpiry({ sessionId: row.id, userId: row.user_id, customerId: profile.customer_id ?? null, device: row.device_label ?? null, lastSeenAt: row.last_seen_at ?? null });
    }
    // the exact status matters to the login screen: "expired" invites a fresh
    // sign-in, "revoked" should say an administrator ended it, and a session
    // displaced by a login elsewhere should say THAT rather than blaming a
    // timeout the user did not experience
    const takenOver = row.ended_reason === "taken_over";
    return failAndSignOut(
      {
        error: takenOver ? "You signed in on another device, so this session was ended."
          : st === "revoked" ? "This session was ended by an administrator."
          : st === "logged_out" ? "You have been signed out."
          : "Your session has expired. Please sign in again.",
        code: takenOver ? "session_taken_over" : `session_${st}`,
      },
      401,
    );
  }

  return {
    sessionId: row.id,
    userId: row.user_id,
    customerId: profile.customer_id ?? null,
    isPlatformAdmin: profile.role === "platform_admin",
    email: profile.email ?? "",
    fullName: profile.full_name ?? profile.email ?? "",
    userCode: profile.user_code ?? "",
    platformRole: profile.role ?? "programmer",
    policies,
  };
}

/** Platform administration (§9). */
export async function requireAdmin(req: NextRequest): Promise<AuthedUser | GuardFailure> {
  const user = await requireUser(req);
  if (isFailure(user)) return user;
  if (!user.isPlatformAdmin) {
    return fail({ error: "This action requires a platform administrator.", code: "not_admin" }, 403);
  }
  return user;
}

/* ------------------------------------------------------------ 2. what */

export interface ProjectContext {
  user: AuthedUser;
  surveyId: string;
  role: ProjectRole | null;
  /** owner / explicit share / workspace baseline — what the UI explains (P0-1) */
  roleSource: RoleSource;
  /** the capability was granted by platform-admin duties, not by membership */
  viaAdmin: boolean;
  /**
   * The membership the decision was made on: a bare role for the owner and a
   * workspace baseline, `{ role, permissions, expiresAt }` for an explicit
   * share (migration 0062). Ask `can(ctx.grant, cap)` — never `can(ctx.role,
   * cap)` — for any further decision inside a route, so a custom member's
   * permissions are honoured there too.
   */
  grant: AccessSubject;
  /** when this membership ends (null = no expiry, or not a membership) */
  expiresAt: string | null;
  /** the survey's client database (tenancy): the route's reads and writes of this survey's data go through it */
  db: Db;
  survey: { id: string; code: string; title: string; status: string; owner_id: string | null; customer_id: string | null; locked: boolean };
}

/**
 * Project access, for one capability.
 *
 * A project the user has no role on answers 404, not 403: telling an outsider
 * "that project exists but you may not see it" is itself a disclosure, and on
 * a platform where several research agencies share an installation the mere
 * existence of a study can be confidential. A user who IS a member but lacks
 * the capability gets 403 with a message naming their role, because that is
 * actionable — they can ask the owner.
 */
export async function requireProject(
  req: NextRequest,
  surveyId: string,
  capability: Capability,
): Promise<ProjectContext | GuardFailure> {
  const user = await requireUser(req);
  if (isFailure(user)) return user;
  return requireProjectFor(user, surveyId, capability);
}

/** The same check for a caller that already resolved the user. */
export async function requireProjectFor(
  user: AuthedUser,
  surveyId: string,
  capability: Capability,
): Promise<ProjectContext | GuardFailure> {
  if (!surveyId || !/^[0-9a-f-]{36}$/i.test(surveyId)) {
    return fail({ error: "Unknown project." }, 404);
  }
  /* sign-in data and memberships are platform data; the survey row lives in its client's database (lib/db.ts) */
  const db = platformDb();
  const { data: survey } = await (await surveyDb(surveyId))
    .from("surveys")
    .select("id, code, title, status, owner_id, customer_id, locked")
    .eq("id", surveyId)
    .maybeSingle();
  if (!survey) return fail({ error: "Unknown project." }, 404);

  /*
   * One call answers both "what may they do" and "why do they have it".
   * The provenance is not decoration: a refusal that says "your workspace's
   * default role is reviewer" points at a setting an administrator can
   * change, where "your role is reviewer" sends the user to ask an owner who
   * never granted them anything and cannot find them in the member list.
   */
  const { data: accessRaw } = await db.rpc("rescript_project_access", { p_user: user.userId, p_survey: surveyId });
  const accessRow = (Array.isArray(accessRaw) ? accessRaw[0] : accessRaw) as AccessRow | null | undefined;

  /*
   * An explicit share is a MEMBERSHIP, not just a role: per-module permissions
   * (role `custom`) and an expiry (migration 0062). Read only for a member —
   * the owner and a workspace baseline have neither — and read soft: on a
   * database without 0062 the columns do not exist, the query fails, and the
   * member is decided on their role exactly as before.
   */
  let memberRow: MemberRow | null = null;
  if (accessRow?.role_source === "member" || accessRow?.role_source === "expired") {
    const { data: m, error: mErr } = await db
      .from("project_members").select("permissions, expires_at")
      .eq("survey_id", surveyId).eq("user_id", user.userId).maybeSingle();
    if (!mErr && m) memberRow = m as MemberRow;
  }

  const gate = decideProjectGate({ user, access: accessRow, member: memberRow, capability });
  if (!gate.ok) return fail(gate.body, gate.status);
  const { role, roleSource } = gate;

  // A frozen project refuses every write, whatever the role — the owner's
  // "lock project" is meant to survive an editor who disagrees with it.
  if (survey.locked && WRITE_CAPABILITIES.has(capability) && role !== "owner") {
    return fail({ error: "This project has been locked by its owner and cannot be changed.", code: "project_locked" }, 423);
  }

  return {
    user, surveyId, role, roleSource, viaAdmin: gate.viaAdmin, grant: gate.grant, expiresAt: gate.expiresAt,
    db: clientDb(survey.customer_id as string | null),
    survey: survey as ProjectContext["survey"],
  };
}

/**
 * WHAT "LOCKED" REFUSES.
 *
 * The comment on the check above says a frozen project "refuses every write,
 * whatever the role", and this set said otherwise: it listed four capabilities
 * and left out every administrative and analytics write. An owner froze a
 * study and an editor could still add an outside collaborator to it, still
 * change someone's role, still publish a public analytics link from it, still
 * clone it. The guard was doing exactly what it was told; it was told the
 * wrong thing.
 *
 * `project.lock_settings` is excluded ON PURPOSE and always was — an owner has
 * to be able to unlock. The read capabilities are not here either: a locked
 * project is frozen, not hidden, and a reviewer must still be able to look at
 * it and export what is already collected.
 */
const WRITE_CAPABILITIES = new Set<Capability>([
  /* the survey and its data */
  "survey.edit", "survey.save_version", "responses.manage", "deploy.manage",
  /* who may see it, and who owns it */
  "project.share", "project.manage_members", "project.transfer", "project.delete",
  /* analysis that is saved or published from it */
  "analytics.edit", "analytics.publish",
  /* notes on it */
  "comment.create", "comment.resolve",
  /* and copying it, which is a creation act (see CAPABILITIES) */
  "project.clone",
]);

/* ------------------------------------------------------------ 3. may they change it now */

export interface EditRight extends ProjectContext {
  lock: LockRecord;
}

/**
 * The check that guards every project-modifying request (§16).
 *
 * Capability is not enough and neither is the lock: BOTH must hold, and the
 * lock must belong to THIS session rather than merely to this user. That last
 * detail is what stops a second browser of the same person overwriting the
 * first one's unsaved work.
 *
 * A refusal returns 409 with the holder's name, so the client can switch
 * itself into read-only and say who to ask — a bare 403 would leave the user
 * staring at a form that silently stopped working.
 */
export async function requireEditRight(
  req: NextRequest,
  surveyId: string,
  capability: Capability = "survey.edit",
): Promise<EditRight | GuardFailure> {
  const ctx = await requireProject(req, surveyId, capability);
  if (isFailure(ctx)) return ctx;
  return requireEditRightFor(ctx, capability);
}

/**
 * THE ONE PLACE A LOCK IS READ.
 *
 * Every route that cares about the lock — the gate, the lock endpoint, the
 * collaboration poll, the diagnostics view — goes through here, because the
 * lock's liveness now depends on a fact none of them could see for
 * themselves: whether the session holding it is still active (P0-8). Three
 * hand-rolled reads would have meant three chances for one of them to keep
 * judging a lock by its heartbeat alone, and the one that forgot would be the
 * one blocking somebody's afternoon.
 *
 * `rescript_lock_for` also folds in the holder's name, which the previous
 * version fetched with a second query on every single poll.
 */
export async function loadLock(surveyId: string): Promise<LockRecord | null> {
  const db = platformDb();
  const { data } = await db.rpc("rescript_lock_for", { p_survey: surveyId });
  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        survey_id: string; locked_by_user_id: string; locked_by_session_id: string;
        status: string; section: string | null; created_at: string;
        last_heartbeat_at: string; expires_at: string | null;
        locked_by_name: string | null; locked_by_code: string | null;
        holder_session_live: boolean;
      }
    | null
    | undefined;
  if (!row) return null;
  return {
    surveyId: row.survey_id,
    lockedByUserId: row.locked_by_user_id,
    lockedBySessionId: row.locked_by_session_id,
    status: row.status as LockRecord["status"],
    section: row.section,
    createdAt: row.created_at,
    lastHeartbeatAt: row.last_heartbeat_at,
    expiresAt: row.expires_at,
    holderSessionLive: row.holder_session_live,
    lockedByName: row.locked_by_name,
    lockedByUserCode: row.locked_by_code,
  };
}

/**
 * CO-EDITING (P7): has the project's owner let a second editor save the draft while somebody holds the lock?
 * Read from `surveys.collaboration.coedit`. Any failure to read it means no.
 */
export async function coeditEnabled(db: Db, surveyId: string): Promise<boolean> {
  try {
    const { data, error } = await db.from("surveys").select("collaboration").eq("id", surveyId).maybeSingle();
    if (error || !data) return false;
    return (data.collaboration as { coedit?: unknown } | null)?.coedit === true;
  } catch { return false; }
}

/**
 * THE RIGHT TO SAVE THE DRAFT — and only the draft. The lock holder has it, as before. With co-editing switched
 * on by the owner, so has a second person whose membership allows editing while a live session holds the lock:
 * the draft save names the revision it was made on, the database refuses a stale one, and the editor then
 * reconciles the two sets of changes instead of overwriting (packages/engine coedit.ts). Publishing, versions and
 * every other write still go through `requireEditRight` and need the lock itself.
 */
export async function requireDraftRight(req: NextRequest, surveyId: string): Promise<(ProjectContext & { lock: LockRecord; coEditor: boolean }) | GuardFailure> {
  const ctx = await requireProject(req, surveyId, "survey.edit");
  if (isFailure(ctx)) return ctx;
  const lock = await loadLock(ctx.surveyId);
  const live = !!lock && lockStatus(lock, ctx.user.policies.lock) === "held" && lock.holderSessionLive !== false;
  if (lock && live && lock.lockedBySessionId !== ctx.user.sessionId && can(ctx.grant, "survey.edit") && (await coeditEnabled(ctx.db, ctx.surveyId))) {
    const v = draftWriteVerdict({ canEdit: true, lock: { sessionId: lock.lockedBySessionId, userId: lock.lockedByUserId, live }, sessionId: ctx.user.sessionId, coedit: true });
    if (v.allowed) return { ...ctx, lock, coEditor: v.as === "co_editor" };
  }
  const own = await requireEditRightFor(ctx, "survey.edit");
  if (isFailure(own)) return own;
  return { ...own, coEditor: false };
}

export async function requireEditRightFor(
  ctx: ProjectContext,
  capability: Capability = "survey.edit",
): Promise<EditRight | GuardFailure> {
  const lock = await loadLock(ctx.surveyId);

  const verdict = decideEdit({
    /* the membership, not the bare role: a custom member with Programming: View cannot save */
    canEdit: can(ctx.grant, capability),
    lock,
    sessionId: ctx.user.sessionId,
    userId: ctx.user.userId,
    policy: ctx.user.policies.lock,
  });

  if (!verdict.allowed) {
    // the lock was refused, and that is worth recording: it is the evidence
    // that the exclusivity actually held when two people tried at once
    if (verdict.reason === "locked_by_other") {
      void audit({
        action: "lock.denied", userId: ctx.user.userId, sessionId: ctx.user.sessionId,
        surveyId: ctx.surveyId, customerId: ctx.user.customerId,
        detail: { targetName: verdict.heldBy.lockedByName, targetUserCode: verdict.heldBy.lockedByUserCode },
      });
    }
    /*
     * `keepChanges` is a contract with the client, not a hint (§24). Every
     * refusal from this gate is recoverable — the project still exists, the
     * user is still signed in, and the draft in their editor is still the
     * newest version of their work. The client must not reset, reload,
     * redirect or overwrite on any of them.
     *
     * `recoverable` says whether taking the lock back is even possible from
     * here: a viewer who lacks the capability cannot, and telling them to
     * "try again" would be a loop with no exit.
     */
    return fail(
      {
        error: verdict.message,
        code: verdict.reason,
        keepChanges: true,
        recoverable: verdict.reason !== "no_capability",
        lockStatus: lockStatus(lock, ctx.user.policies.lock),
        lock: lock
          ? {
              userId: lock.lockedByUserId, name: lock.lockedByName, userCode: lock.lockedByUserCode,
              since: lock.createdAt, lastActive: lock.lastHeartbeatAt,
              sessionLive: lock.holderSessionLive ?? true,
            }
          : null,
      },
      verdict.reason === "no_capability" ? 403 : 409,
    );
  }

  return { ...ctx, lock: lock! };
}

/* ------------------------------------------------------------ audit */

/** Writes `session.expired` for a session, unless the log already has it. Never throws. */
async function recordSessionExpiry(s: { sessionId: string; userId: string; customerId: string | null; device: string | null; lastSeenAt: string | null }): Promise<void> {
  try {
    const { data, error } = await platformDb().from("audit_logs").select("id").eq("action", "session.expired").eq("session_id", s.sessionId).limit(1);
    if (error || (data ?? []).length) return;
    await audit({
      action: "session.expired", userId: s.userId, sessionId: s.sessionId, customerId: s.customerId,
      entity: "session", entityId: s.sessionId,
      detail: { ...(s.device ? { device: s.device } : {}), lastSeenAt: s.lastSeenAt },
    });
  } catch (e) {
    console.error("[rescript:audit] session expiry not recorded", { error: (e as Error).message });
  }
}

/**
 * Write one audit row (§25). Never throws: a failure to record must not fail
 * the action it describes, and a swallowed audit write is logged so the gap is
 * visible rather than silent.
 */
export async function audit(args: {
  action: AuditEvent;
  userId: string | null;
  sessionId?: string | null;
  surveyId?: string | null;
  customerId?: string | null;
  entity?: string;
  entityId?: string | null;
  ipHash?: string | null;
  detail?: Record<string, unknown>;
  /**
   * The request the event happened in. When given, the row also says where it came from: the browser and system,
   * the country the hosting platform reports, and the salted hash of the address (never the address).
   */
  req?: { headers: { get(name: string): string | null } };
}): Promise<void> {
  const row = {
    customer_id: args.customerId ?? null,
    user_id: args.userId,
    session_id: args.sessionId ?? null,
    survey_id: args.surveyId ?? null,
    action: args.action,
    entity: args.entity ?? (args.surveyId ? "survey" : "user"),
    entity_id: args.entityId ?? args.surveyId ?? args.userId,
    ip_hash: args.ipHash ?? (args.req ? addressHashOf(args.req, process.env.AUTH_HASH_SALT ?? process.env.QUALITY_HASH_SALT ?? "rescript") : null),
    detail: args.req ? { ...(args.detail ?? {}), source: sourceOf(args.req) } : args.detail ?? {},
  };
  /*
   * 2026-12-13. The insert's answer used to be thrown away: the database client returns `{ error }` and does not
   * throw, so a refused row was lost without a word. It is read now, tried once more, and a row that still could
   * not be written is reported under a fixed tag a log alert can match. The action it describes still goes ahead.
   */
  const result = await writeAuditRow(() => platformDb().from("audit_logs").insert(row));
  if (!result.ok) {
    console.error(AUDIT_FAILURE_TAG, { action: args.action, userId: args.userId, surveyId: args.surveyId ?? null, attempts: result.attempts, error: result.error });
    void alertAuditFailure({ action: args.action, userId: args.userId, surveyId: args.surveyId ?? null, attempts: result.attempts, error: result.error ?? "unknown error" });
  }
}

const opsAlerts = newOpsAlertState();

/** Tells the operations address (OPS_ALERT_EMAIL) that a row was lost: one message an hour, never throws. */
async function alertAuditFailure(f: { action: string; userId: string | null; surveyId: string | null; attempts: number; error: string }): Promise<void> {
  try {
    const to = opsAlertAddress(process.env);
    if (!to) return;
    const d = opsAlertDecision(opsAlerts, "audit_write", Date.now());
    if (!d.send) return;
    const mail = auditFailureMail({ ...f, heldSinceLast: d.heldSinceLast, at: new Date() });
    /* loaded here, not at the top: the mail module is not needed by the other guards */
    const { sendMail } = await import("./mail");
    const sent = await sendMail({ to, subject: mail.subject, text: mail.text, kind: "alert" });
    if (!sent.sent) console.error("[rescript:audit] the operations alert was not sent", { reason: sent.reason });
  } catch (e) {
    console.error("[rescript:audit] the operations alert was not sent", { error: (e as Error).message });
  }
}

/**
 * Tell the people who would want to know (§39).
 *
 * In-app rows rather than email, which is the extension point named in the
 * requirement. Recipients are resolved from membership, so a notification can
 * never reach someone who has lost access to the project it is about.
 */
export async function notifyProject(args: {
  surveyId: string;
  action: AuditEvent;
  exceptUserId?: string | null;
  onlyUserIds?: string[];
  detail?: Record<string, unknown>;
}): Promise<void> {
  try {
    const db = platformDb();
    let recipients: string[];
    if (args.onlyUserIds) {
      recipients = args.onlyUserIds;
    } else {
      const { data } = await db.rpc("rescript_project_members", { p_survey: args.surveyId, p_present_within_seconds: 60 });
      recipients = ((data ?? []) as { user_id: string }[]).map((r) => r.user_id);
    }
    const rows = recipients
      .filter((id) => id && id !== args.exceptUserId)
      .map((user_id) => ({ user_id, survey_id: args.surveyId, action: args.action, detail: args.detail ?? {} }));
    if (rows.length) await db.from("notifications").insert(rows);
  } catch (e) {
    console.error("[rescript:notify] not sent", { action: args.action, error: (e as Error).message });
  }
}

/* ------------------------------------------------------------ shape helpers */

/** What the client is told about itself — never a secret, never a token. */
export function publicUser(user: AuthedUser) {
  return {
    userId: user.userId,
    userCode: user.userCode,
    name: user.fullName,
    email: user.email,
    platformRole: user.platformRole,
    isPlatformAdmin: user.isPlatformAdmin,
    sessionId: user.sessionId,
    policies: {
      heartbeatSeconds: user.policies.session.heartbeatSeconds,
      lockHeartbeatSeconds: user.policies.lock.heartbeatSeconds,
      presenceHeartbeatSeconds: user.policies.presence.heartbeatSeconds,
      idleAfterSeconds: user.policies.session.idleAfterSeconds,
      staleAfterSeconds: user.policies.session.staleAfterSeconds,
      lockStaleAfterSeconds: user.policies.lock.staleAfterSeconds,
    },
  };
}

/* ------------------------------------------------- 4. the same gate, for a page */

/**
 * PROJECT AUTHORIZATION FOR A SERVER-RENDERED PAGE.
 *
 * Every other screen in the Studio is a client component that fetches from a
 * guarded API route, so `requireProject` covered the whole application — right
 * up until it did not. `/studio/[id]` is the one server component that reads
 * data, and it queried with the SERVICE ROLE and rendered the complete
 * questionnaire — questions, logic, quotas, scripts and the unsaved draft —
 * to anyone holding any session cookie. The middleware does not help and says
 * so itself: at the edge there is no database, so it can only check that a
 * cookie is present, and any non-empty string passes.
 *
 * `auth-guard-audit.mjs` reported 137 of 137 handlers guarded and was right;
 * it only walks the route handlers under `app/api`. It now walks pages too.
 *
 * A page cannot answer 401 or 403 — it has to render something or redirect —
 * so the outcomes are named rather than returned as responses, and each maps
 * to the same decision the API makes:
 *
 *   signed_out  →  send them to /login with a `next` back to here
 *   unknown     →  "not found", the SAME answer an outsider gets for a
 *                  project that does not exist. Telling a stranger that a
 *                  study exists but is not theirs is itself a disclosure.
 *   forbidden   →  a member without the capability, told their role
 */
export type PageGate =
  | { ok: true; ctx: ProjectContext }
  | { ok: false; kind: "signed_out" | "unknown" | "forbidden"; message: string };

export async function projectPageGate(
  sessionId: string | null,
  surveyId: string,
  capability: Capability,
): Promise<PageGate> {
  const user = await userForSession(sessionId);
  if (isFailure(user)) {
    /*
     * 503 means "could not check", not "not signed in" — the session store was
     * unreachable. Treating it as a sign-out would throw everybody at /login
     * during a database blip, which is the failure the 503/401 split exists to
     * prevent. Say it plainly and let them retry.
     */
    if (user.response.status === 503) {
      return { ok: false, kind: "forbidden", message: "We could not check your session just now. Reload in a moment — nothing is wrong with this project." };
    }
    return { ok: false, kind: "signed_out", message: "Please sign in." };
  }

  const ctx = await requireProjectFor(user, surveyId, capability);
  if (!isFailure(ctx)) return { ok: true, ctx };

  if (ctx.response.status === 404) return { ok: false, kind: "unknown", message: "Project not found." };
  let message = "You do not have access to this project.";
  try {
    const body = (await ctx.response.json()) as { error?: string };
    if (body?.error) message = body.error;
  } catch { /* keep the default */ }
  return { ok: false, kind: "forbidden", message };
}

/**
 * PLATFORM-ADMINISTRATOR PAGES (2026-11-10) — the page-side twin of `requireAdmin`, for a server component that has
 * `cookies()` rather than a request. Signed out (or a dead session) → "signed_out": the page redirects to the login
 * with `next`. Signed in without the platform_admin role → "forbidden": the page shows Access denied and renders
 * nothing of the tool. A session store that cannot be reached → "unavailable" (503 is "could not check", never "not
 * signed in" — see `projectPageGate`).
 */
export type AdminPageGate =
  | { ok: true; user: AuthedUser }
  | { ok: false; kind: "signed_out" | "forbidden" | "unavailable"; message: string };

export async function adminPageGate(sessionId: string | null): Promise<AdminPageGate> {
  if (!sessionId) return { ok: false, kind: "signed_out", message: "Please sign in." };
  let user: AuthedUser | GuardFailure;
  try {
    user = await userForSession(sessionId);
  } catch (e) {
    /* the session store is not configured or threw: cannot check — fail closed, never "signed in" */
    console.error("[rescript:auth] admin page gate could not check the session", (e as Error).message);
    return { ok: false, kind: "unavailable", message: "We could not check your session just now. Reload in a moment." };
  }
  if (isFailure(user)) {
    if (user.response.status === 503) return { ok: false, kind: "unavailable", message: "We could not check your session just now. Reload in a moment." };
    return { ok: false, kind: "signed_out", message: "Please sign in." };
  }
  if (!user.isPlatformAdmin) return { ok: false, kind: "forbidden", message: "This page is for platform administrators only." };
  return { ok: true, user };
}
