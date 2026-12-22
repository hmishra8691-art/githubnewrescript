import { NextRequest, NextResponse } from "next/server";
import { platformDb } from "@/lib/db";
import {
  decideLogin, decideThrottle, parseIdentifier, requestedTakeover, sessionStatus,
  type SessionRecord,
} from "@rescript/access";
import {
  deviceOf, findAccount, ipHashOf, loadPolicies, recordAttempt,
  setSessionCookie, verifyPassword,
} from "@/lib/authServer";
import { audit } from "@/lib/guard";
import { secondFactor } from "@/lib/mfa";
import { domainOfEmail } from "@/lib/sso/domains";
import { passwordRefusalMessage } from "@/lib/sso/required";
import { domainRequiresSso, passwordRuleFor } from "@/lib/sso/requiredServer";

export const dynamic = "force-dynamic";

/**
 * SIGN IN — and the single-active-session rule (§4).
 *
 * The order of the checks is the security design, not an implementation
 * detail:
 *
 *   1. THROTTLE first, before the password is even looked at. Checking the
 *      password of a locked-out account would let an attacker use response
 *      timing to tell a real account from a fake one.
 *   2. PASSWORD next, via Supabase Auth. A failure is recorded and answered
 *      with the same message whether the account exists or not.
 *   3. ACCOUNT STATUS — disabled accounts stop here.
 *   4. SESSION last, and atomically: `rescript_login` expires whatever the
 *      clock has ended, then inserts against a unique partial index. Two
 *      simultaneous logins cannot both succeed, and the loser is told which
 *      device holds the account and when it will be released.
 *
 * MOVING BETWEEN DEVICES (§12, P0-2). The default is now that the newest
 * sign-in wins. There is still exactly one active session per account — the
 * unique partial index sees to that, not this code — but the session that
 * loses is the OLD one, not the person at the keyboard. Refusing the second
 * machine was the production bug: users were signing out on one computer
 * before they could sign in on another, and when they forgot, the account was
 * unreachable for fifteen minutes.
 *
 * None of it is silent. The displaced session is ended with
 * `ended_reason = 'taken_over'`, its edit locks are released so an abandoned
 * browser cannot hold a project hostage, the event is audited as a takeover
 * rather than an ordinary sign-in, and the old browser is told exactly what
 * happened on its next heartbeat instead of discovering it at the next save.
 *
 * A workspace that wants the strict behaviour sets `allowForceTakeover` to
 * false — and even then this route does not dead-end, because §12 requires the
 * new session to work: the 409 carries `canConfirmTakeover`, and a retry
 * carrying `force: true` is the person consenting to end their other session.
 */
export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }

  const rawIdentifier = String(body?.identifier ?? body?.email ?? "").trim();
  const password = String(body?.password ?? "");
  if (!rawIdentifier || !password) {
    return NextResponse.json({ error: "Enter your User ID or email address and your password." }, { status: 400 });
  }

  const identifier = parseIdentifier(rawIdentifier);
  const ipHash = ipHashOf(req);
  const device = deviceOf(req);

  // policies are per workspace, but the account is not known yet — the
  // platform default governs the throttle for an unidentified attempt
  const account = identifier.kind === "unknown" ? null : await findAccount(identifier);
  const policies = await loadPolicies(account?.customer_id ?? null);

  /*
   * ONE ACCOUNT, ONE COUNTER.
   *
   * The throttle counted failures against `rawIdentifier` — the literal string
   * typed — while `findAccount` resolves either the email address or the user
   * code to the same account. So `a@b.com` and `USR-10001` were two counters
   * for one person: 16 guesses per window where the policy says 8, and the
   * per-source counter (25 by default) does not bind first. Counting against
   * the account's own address whenever the account is known makes the budget
   * the policy's number again, whichever box the attacker types into.
   *
   * An identifier that matches no account keeps its own counter, which is
   * right: there is no account to protect, and the source counter is what
   * limits the sweep.
   */
  const throttleKey = account?.email ? account.email.toLowerCase() : rawIdentifier;

  /* ---------------------------------------------------------- 1. throttle */
  const db = platformDb();
  const { data: failures } = await db.rpc("rescript_login_failures", {
    p_identifier: throttleKey,
    p_ip_hash: ipHash,
    p_window_seconds: policies.throttle.windowSeconds,
  });
  const counts = Array.isArray(failures) ? failures[0] : failures;
  const throttled = decideThrottle(
    {
      accountFailures: Number(counts?.account_failures ?? 0),
      sourceFailures: Number(counts?.source_failures ?? 0),
      lockedUntil: account?.locked_until ?? null,
    },
    policies.throttle,
  );
  if (throttled.kind === "locked") {
    await recordAttempt({ identifier: throttleKey, userId: account?.id, ipHash, success: false, reason: "throttled" });
    return NextResponse.json(
      { error: throttled.message, code: "throttled" },
      { status: 429, headers: { "retry-after": String(throttled.retryAfterSeconds) } },
    );
  }

  /*
   * Something that is neither an email address nor a User ID says so plainly.
   *
   * Production has two failed sign-ins for the identifier "Athank" — somebody
   * typing their own first name into a box labelled "User ID or email" and
   * being told their credentials do not match, which is both true and
   * completely unhelpful. Answering specifically here is NOT an account
   * enumeration oracle: no account can have this shape, so the reply reveals
   * nothing about who exists. It is still counted as a failed attempt, so it
   * cannot be used to probe for free.
   */
  if (identifier.kind === "unknown") {
    await recordAttempt({ identifier: throttleKey, ipHash, success: false, reason: "malformed_identifier" });
    return NextResponse.json(
      {
        error: "That is not an email address or a User ID. Sign in with the email address you registered, or your User ID (it looks like USR-10001).",
        code: "malformed_identifier",
      },
      { status: 400 },
    );
  }

  /* ---------------------------------------------------------- 2. password */
  // "no such account" and "wrong password" answer identically: the difference
  // is an account-enumeration oracle
  const GENERIC = "That User ID or email address and password do not match.";
  /*
   * SINGLE SIGN-ON REQUIRED (patch 3, lib/sso/required.ts). Decided BEFORE the password is looked at: where an
   * organisation has switched passwords off, a password is not a credential, and checking it would keep it alive
   * as something to guess. Saying "use single sign-on" for an address in such a domain gives nothing away: the
   * sign-in page asks the same of any address, account or not, which is why an address with NO account in that
   * domain gets the same answer here. It is not counted as a failed attempt: nothing was tried.
   */
  const SSO_ONLY = () => NextResponse.json({ error: passwordRefusalMessage("sso_required"), code: "sso_required" }, { status: 403 });
  if (!account && identifier.kind === "email" && await domainRequiresSso(domainOfEmail(identifier.value))) return SSO_ONLY();
  const rule = account ? await passwordRuleFor(account) : null;
  if (account && rule && !rule.allowed && rule.reason === "sso_required") {
    await audit({ req, action: "user.login_failed", userId: null, ipHash, customerId: account.customer_id, detail: { identifier: rawIdentifier, reason: "sso_required" } });
    return SSO_ONLY();
  }

  if (!account) {
    await recordAttempt({ identifier: throttleKey, ipHash, success: false, reason: "unknown_account" });
    await audit({ req, action: "user.login_failed", userId: null, ipHash, detail: { identifier: rawIdentifier, reason: "unknown_account" } });
    return NextResponse.json({ error: GENERIC }, { status: 401 });
  }

  const verified = await verifyPassword(account.email, password);
  /*
   * AN ACCOUNT WHOSE ADDRESS IS NOT YET CONFIRMED (0133) ANSWERS EXACTLY AS A WRONG PASSWORD DOES, even when the
   * password is right. It used to say "confirm your e-mail address first", and that made a two-step test for
   * whether an address is registered: sign up with it, then sign in with the password just chosen. A new account
   * said "confirm"; an address that already had an account said "do not match". Now both say "do not match",
   * are counted the same and lock the same. The person who really is waiting is not left guessing: the sign-in
   * page offers "just created your account? send the link again" under EVERY failed sign-in, and that request
   * needs the password and answers one sentence whatever happened. The log keeps the true reason.
   */
  const unconfirmed = !!verified && account.status === "pending";
  if (!verified || unconfirmed) {
    const why = unconfirmed ? "unverified" : "bad_password";
    await recordAttempt({ identifier: throttleKey, userId: account.id, ipHash, success: false, reason: why });
    await audit({ req, action: "user.login_failed", userId: null, ipHash, customerId: account.customer_id, detail: { identifier: rawIdentifier, reason: why } });
    /*
     * `profiles.locked_until` is the other arm of `decideThrottle`, and it was
     * read on every sign-in, cleared by two admin actions, and WRITTEN
     * NOWHERE — the whole lockout rested on counting rows in `login_attempts`
     * inside a rolling window, which quietly forgives itself as the window
     * slides. This is the attempt that crosses the line, so this is where the
     * lock is taken: `count + 1` because the row above is not yet in the
     * window's count we read before it.
     */
    if (Number(counts?.account_failures ?? 0) + 1 >= policies.throttle.maxAttemptsPerAccount) {
      const until = new Date(Date.now() + policies.throttle.lockoutSeconds * 1000).toISOString();
      await db.from("profiles").update({ locked_until: until, updated_at: new Date().toISOString() }).eq("id", account.id);
      await audit({ req, action: "user.login_locked", userId: account.id, ipHash, customerId: account.customer_id, detail: { until, failures: Number(counts?.account_failures ?? 0) + 1 } });
    }
    return NextResponse.json({ error: GENERIC }, { status: 401 });
  }

  /* ---------------------------------------------------------- 3. account status */
  if (account.status !== "active") {
    await recordAttempt({ identifier: throttleKey, userId: account.id, ipHash, success: false, reason: "disabled" });
    return NextResponse.json(
      { error: "This account has been disabled. Please contact your administrator.", code: "account_disabled" },
      { status: 403 },
    );
  }

  /*
   * An account outside the organisation's domains, in a workspace that allows nobody in by password. Said only
   * AFTER the password proved right: this address is not in a public domain, so answering earlier would tell a
   * stranger that the account exists.
   */
  if (rule && !rule.allowed) {
    await audit({ req, action: "user.login_failed", userId: null, ipHash, customerId: account.customer_id, detail: { identifier: rawIdentifier, reason: "sso_guest_refused" } });
    return NextResponse.json({ error: passwordRefusalMessage("guest_refused"), code: "sso_guest_refused" }, { status: 403 });
  }
  /* the emergency route past single sign-on. A break-glass account is asked for ResLens's own two-step sign-in in
     every state, whatever the workspace's policy: its first password sign-in after being chosen sets it up. */
  const breakGlass = rule?.allowed === true && rule.breakGlass;

  /* ---------------------------------------------------------- 3b. the second factor (P1-07, lib/mfa.ts) */
  const second = await secondFactor({ account: { id: account.id, email: account.email, role: account.role ?? null, customer_id: account.customer_id ?? null }, policy: rule?.allowed && rule.twoStep ? { ...policies.mfa, require: "everyone" } : policies.mfa, body: body ?? {}, ipHash, throttleKey, req });
  if (!second.pass) return second.response;

  /* ---------------------------------------------------------- 4. the session */
  const { data: loginRows, error: loginErr } = await db.rpc("rescript_login", {
    p_user: account.id,
    p_stale_seconds: policies.session.staleAfterSeconds,
    p_absolute_seconds: policies.session.absoluteLifetimeSeconds,
    p_lifetime_seconds: policies.session.absoluteLifetimeSeconds,
    /*
     * Either the workspace allows it by policy, or this person has been shown
     * the conflict and said yes. The second half is what keeps strict mode
     * from becoming the dead end §12 forbids.
     */
    p_force: policies.session.allowForceTakeover || requestedTakeover(body),
    p_user_agent: req.headers.get("user-agent")?.slice(0, 500) ?? null,
    p_ip_hash: ipHash,
    p_device_label: device,
  });
  if (loginErr) {
    console.error("[rescript:auth] session could not be created", { error: loginErr.message });
    return NextResponse.json({ error: "Sign-in failed. Please try again." }, { status: 503 });
  }
  const result = (Array.isArray(loginRows) ? loginRows[0] : loginRows) as {
    outcome: string; session_id: string | null;
    blocking_session_id: string | null; blocking_last_seen: string | null;
    blocking_created_at: string | null; blocking_device: string | null;
  };

  if (result.outcome === "blocked") {
    /*
     * The heart of §4. The existing session is described so the message can be
     * specific and the user is not left guessing: which device, since when,
     * last active when, and how long until it releases itself if that machine
     * is gone. The password WAS correct, so this is recorded as a successful
     * credential check that was refused a session — not as a failed attempt,
     * which would otherwise count towards a lockout of the user's own account.
     */
    const existing: SessionRecord = {
      sessionId: result.blocking_session_id!,
      userId: account.id,
      status: "active",
      createdAt: result.blocking_created_at ?? new Date().toISOString(),
      lastSeenAt: result.blocking_last_seen ?? new Date().toISOString(),
      expiresAt: null,
      deviceLabel: result.blocking_device,
    };
    const decision = decideLogin(existing, policies.session);
    await recordAttempt({ identifier: throttleKey, userId: account.id, ipHash, success: true, reason: "session_conflict" });
    await audit({ req,
      action: "user.login_blocked", userId: account.id, ipHash, customerId: account.customer_id,
      detail: { device: result.blocking_device, existingSince: existing.createdAt },
    });
    return NextResponse.json(
      {
        error: decision.kind === "blocked" ? decision.message : "This account is already logged in elsewhere.",
        code: "session_conflict",
        /*
         * The way out. Without this the screen is a wall: correct password,
         * no entry, come back in fifteen minutes. The client shows a "Sign in
         * here and end the other session" button that repeats this request
         * with `force: true`.
         */
        canConfirmTakeover: true,
        existingSession: {
          device: result.blocking_device,
          since: existing.createdAt,
          lastActive: existing.lastSeenAt,
          status: sessionStatus(existing, policies.session),
        },
        releasedAfterSeconds: policies.session.staleAfterSeconds,
        /* the second factor already passed: the retry with force carries this instead of a fresh code (P1-07) */
        ...(second.passToken ? { mfaPass: second.passToken } : {}),
        ...(second.recoveryCodes ? { recoveryCodes: second.recoveryCodes } : {}),
      },
      { status: 409 },
    );
  }

  await recordAttempt({ identifier: throttleKey, userId: account.id, ipHash, success: true });
  /* a lock that has already run out is stale rather than harmful, but leaving
     it on the row makes the admin list say "Locked until" about somebody who is
     signed in at that moment */
  if (account.locked_until) {
    await db.from("profiles").update({ locked_until: null, updated_at: new Date().toISOString() }).eq("id", account.id);
  }
  await audit({ req,
    action: result.outcome === "taken_over" ? "session.taken_over" : "user.logged_in",
    userId: account.id, sessionId: result.session_id, ipHash, customerId: account.customer_id,
    detail: { device, identifierKind: identifier.kind },
  });
  /* its own line in the security log, marked for attention: a password was used where single sign-on is the rule */
  if (breakGlass) await audit({ req, action: "sso.break_glass_login", userId: account.id, sessionId: result.session_id, ipHash, customerId: account.customer_id, detail: { device } });

  // an invitation sent before this person had an account takes effect now (§22)
  const { data: claimed } = await db.rpc("rescript_claim_invitations", { p_user: account.id });

  const res = NextResponse.json({
    ok: true,
    user: {
      userId: account.id,
      userCode: account.user_code,
      name: account.full_name,
      email: account.email,
      isPlatformAdmin: account.role === "platform_admin",
    },
    tookOver: result.outcome === "taken_over",
    invitationsClaimed: Number(claimed ?? 0),
    /* shown once, right after two-step sign-in was set up; only their hashes are kept */
    ...(second.recoveryCodes ? { recoveryCodes: second.recoveryCodes } : {}),
    ...(second.note ? { notice: second.note } : {}),
  });
  setSessionCookie(res, result.session_id!, policies.session.absoluteLifetimeSeconds);
  return res;
}
