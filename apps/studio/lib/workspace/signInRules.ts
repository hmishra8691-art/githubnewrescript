import { BASELINE_ROLES, buildAccessPolicy } from "@rescript/access";

/**
 * A WORKSPACE'S OWN SIGN-IN RULES — what its administrator may set, without a database (2026-12-22).
 *
 * Until now only the platform's administrator could change these, for their own workspace. A workspace's
 * administrator can now set them for theirs, under one rule that is the point of the whole feature:
 *
 *     A WORKSPACE MAY BE STRICTER THAN THE PLATFORM. NEVER LOOSER.
 *
 * Shorter sessions, fewer wrong passwords before a lock, a longer lock, two-step sign-in for everyone: all
 * allowed. Longer sessions, more attempts, a shorter lock, switching two-step off for administrators: refused,
 * with the platform's own figure in the message. So handing this page to a customer's administrator can only ever
 * raise the bar, and a mistake on it cannot lower anyone's protection below what the platform runs on.
 *
 * The members' baseline role is the one setting here that is not about sign-in and has no floor: which of its own
 * projects a workspace shows its own members is the workspace's decision.
 *
 * HOW IT IS STORED. One document per workspace, laid over the platform's (the database merges them section by
 * section, the workspace's section REPLACING the platform's). So a section this writes always carries every value
 * of that section that differs from the built-in default, including the ones this page does not show, or they
 * would silently fall back.
 */

/** What the page shows and edits. Minutes and hours, because that is how people think about these. */
export interface SignInRules {
  idleMinutes: number;        // quiet for this long: the session is marked idle
  releaseMinutes: number;     // quiet for this long: the session is released
  maxHours: number;           // signed out after this long, however active
  twoStep: "admins" | "everyone";
  lockoutAfter: number;       // wrong passwords before the account locks
  lockoutMinutes: number;     // for how long
  baselineRole: string | null;
}

/** The full policy as the server holds it (`loadPolicies`), reduced to what this module needs. */
export interface PolicyFacts {
  session: { heartbeatSeconds: number; idleAfterSeconds: number; staleAfterSeconds: number; absoluteLifetimeSeconds: number; allowForceTakeover: boolean };
  throttle: { windowSeconds: number; maxAttemptsPerAccount: number; maxAttemptsPerSource: number; lockoutSeconds: number };
  mfa: { require: "off" | "admins" | "everyone" };
  workspace: { defaultRole: string | null };
}

export function rulesOf(p: PolicyFacts): SignInRules {
  return {
    idleMinutes: Math.round(p.session.idleAfterSeconds / 60), releaseMinutes: Math.round(p.session.staleAfterSeconds / 60),
    maxHours: Math.round((p.session.absoluteLifetimeSeconds / 3600) * 10) / 10,
    twoStep: p.mfa.require === "everyone" ? "everyone" : "admins",
    lockoutAfter: p.throttle.maxAttemptsPerAccount, lockoutMinutes: Math.round(p.throttle.lockoutSeconds / 60),
    baselineRole: p.workspace.defaultRole ?? null,
  };
}

/** The smallest values this page accepts: a rule strict enough to lock its own workspace out is a mistake, not a policy. */
export const RULE_MINIMUMS = { idleMinutes: 2, releaseMinutes: 5, maxHours: 1, lockoutAfter: 3, lockoutMinutes: 1 } as const;
export const BASELINE_CHOICES: readonly string[] = ["none", ...BASELINE_ROLES];

export interface RuleProblem { field: keyof SignInRules; error: string }
const mins = (n: number) => `${n} minute${n === 1 ? "" : "s"}`;
const hours = (n: number) => `${n} hour${n === 1 ? "" : "s"}`;

/**
 * Is what was asked allowed? Every problem is reported at once, each against its field, with the figure that
 * would be accepted. `platform` is what the platform runs on: the ceiling for how lenient a workspace may be.
 */
export function checkRules(asked: SignInRules, platform: SignInRules): RuleProblem[] {
  const out: RuleProblem[] = [];
  const num = (field: "idleMinutes" | "releaseMinutes" | "maxHours" | "lockoutAfter" | "lockoutMinutes", label: string) => {
    const v = asked[field];
    if (typeof v !== "number" || !Number.isFinite(v)) { out.push({ field, error: `${label} must be a number.` }); return false; }
    if (v < RULE_MINIMUMS[field]) { out.push({ field, error: `${label} cannot be less than ${RULE_MINIMUMS[field]}.` }); return false; }
    return true;
  };
  const idleOk = num("idleMinutes", "Idle time") && asked.idleMinutes <= platform.idleMinutes;
  if (!idleOk && !out.some((p) => p.field === "idleMinutes")) out.push({ field: "idleMinutes", error: `The platform marks a session idle after ${mins(platform.idleMinutes)}. A workspace can make that shorter, not longer.` });
  if (num("releaseMinutes", "Release time")) {
    if (asked.releaseMinutes > platform.releaseMinutes) out.push({ field: "releaseMinutes", error: `The platform releases a quiet session after ${mins(platform.releaseMinutes)}. A workspace can make that shorter, not longer.` });
    /* only when the idle time itself stands: one mistake is not reported as two */
    else if (idleOk && asked.releaseMinutes < asked.idleMinutes) out.push({ field: "releaseMinutes", error: "A session cannot be released before it is idle: make this at least the idle time." });
  }
  if (num("maxHours", "The longest session") && asked.maxHours > platform.maxHours) out.push({ field: "maxHours", error: `The platform ends every session after ${hours(platform.maxHours)}. A workspace can make that shorter, not longer.` });
  if (num("lockoutAfter", "Wrong passwords before a lock") && asked.lockoutAfter > platform.lockoutAfter) out.push({ field: "lockoutAfter", error: `The platform locks an account after ${platform.lockoutAfter} wrong passwords. A workspace can allow fewer, not more.` });
  if (num("lockoutMinutes", "The lock") && asked.lockoutMinutes < platform.lockoutMinutes) out.push({ field: "lockoutMinutes", error: `The platform locks an account for ${mins(platform.lockoutMinutes)}. A workspace can make that longer, not shorter.` });
  if (asked.lockoutMinutes > 24 * 60) out.push({ field: "lockoutMinutes", error: "The lock cannot be longer than 24 hours." });
  if (asked.twoStep !== "admins" && asked.twoStep !== "everyone") out.push({ field: "twoStep", error: "Two-step sign-in is required for administrators, or for everyone." });
  else if (platform.twoStep === "everyone" && asked.twoStep !== "everyone") out.push({ field: "twoStep", error: "The platform requires two-step sign-in for everyone. A workspace cannot ask for less." });
  const role = asked.baselineRole ?? "none";
  if (!BASELINE_CHOICES.includes(role)) out.push({ field: "baselineRole", error: "That is not a role members can be given by default." });
  return out;
}

/** What changed, in words, for the security log and the confirmation. Empty when nothing did. */
export function describeRuleChanges(before: SignInRules, after: SignInRules): string[] {
  const out: string[] = [];
  if (before.idleMinutes !== after.idleMinutes) out.push(`idle after ${mins(after.idleMinutes)} (was ${before.idleMinutes})`);
  if (before.releaseMinutes !== after.releaseMinutes) out.push(`released after ${mins(after.releaseMinutes)} (was ${before.releaseMinutes})`);
  if (before.maxHours !== after.maxHours) out.push(`longest session ${hours(after.maxHours)} (was ${before.maxHours})`);
  if (before.twoStep !== after.twoStep) out.push(after.twoStep === "everyone" ? "two-step sign-in required for everyone (was administrators only)" : "two-step sign-in required for administrators only (was everyone)");
  if (before.lockoutAfter !== after.lockoutAfter) out.push(`locked after ${after.lockoutAfter} wrong passwords (was ${before.lockoutAfter})`);
  if (before.lockoutMinutes !== after.lockoutMinutes) out.push(`locked for ${mins(after.lockoutMinutes)} (was ${before.lockoutMinutes})`);
  if ((before.baselineRole ?? "none") !== (after.baselineRole ?? "none")) out.push(`members' baseline role ${after.baselineRole ?? "none"} (was ${before.baselineRole ?? "none"})`);
  return out;
}

/**
 * The document to store for the workspace. `current` is the workspace's policy in force now (platform and
 * workspace merged), which supplies every value this page does not edit; `platformRaw` is the platform's own
 * stored document, needed for one thing: a section the platform has overridden must be written in full by the
 * workspace even when the workspace's values equal the built-in defaults, or the platform's would show through.
 */
export function rulesDocument(asked: SignInRules, current: PolicyFacts, platformRaw: Record<string, unknown>, platform?: PolicyFacts): { policy: Record<string, Record<string, unknown>>; rejected: string[] } {
  /*
   * The floor again, in SECONDS. The page works in whole minutes; a platform value of 90 seconds reads as "2
   * minutes", and 2 minutes typed back would be 120. Nothing stored here may exceed the platform's exact figure.
   */
  const cap = (v: number, limit: number | undefined) => (limit === undefined ? v : Math.min(v, limit));
  const floor = (v: number, limit: number | undefined) => (limit === undefined ? v : Math.max(v, limit));
  const session = {
    heartbeatSeconds: current.session.heartbeatSeconds,
    idleAfterSeconds: cap(asked.idleMinutes * 60, platform?.session.idleAfterSeconds),
    staleAfterSeconds: cap(asked.releaseMinutes * 60, platform?.session.staleAfterSeconds),
    absoluteLifetimeSeconds: cap(Math.round(asked.maxHours * 3600), platform?.session.absoluteLifetimeSeconds),
    allowForceTakeover: current.session.allowForceTakeover,
  };
  const throttle = {
    windowSeconds: current.throttle.windowSeconds,
    maxAttemptsPerAccount: cap(asked.lockoutAfter, platform?.throttle.maxAttemptsPerAccount),
    maxAttemptsPerSource: current.throttle.maxAttemptsPerSource,
    lockoutSeconds: floor(asked.lockoutMinutes * 60, platform?.throttle.lockoutSeconds),
  };
  const twoStep = platform?.mfa.require === "everyone" ? "everyone" : asked.twoStep;
  const draft = buildAccessPolicy({ session, throttle, workspace: { defaultRole: asked.baselineRole ?? "none" }, mfa: { require: twoStep } });
  const policy = { ...draft.policy };
  const has = (k: string) => { const v = platformRaw[k]; return !!v && typeof v === "object" && Object.keys(v as object).length > 0; };
  /* the builder leaves out a section that equals the built-in defaults; where the platform overrides that section, say it out loud */
  if (!policy.session && has("session")) policy.session = { ...session };
  if (!policy.throttle && has("throttle")) policy.throttle = { ...throttle };
  return { policy, rejected: draft.rejected };
}
