import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { platformDb } from "@/lib/db";
import { createAccount, deviceOf, ipHashOf, loadPolicies, setSessionCookie } from "@/lib/authServer";
import { audit } from "@/lib/guard";
import { passwordTooShort, PASSWORD_LENGTH_MESSAGE } from "@/lib/passwordRule";
import { mailConfig } from "@/lib/mail";
import { rateLimitByAddress, tooMany } from "@/lib/rateLimit";
import { RATE_BUCKETS } from "@/lib/rateLimitRules";
import { projectInviteProves, signupAnswer, verificationRequired } from "@/lib/signup/verification";
import { removePendingAccount, sendExistingAccountNotice, sendVerification } from "@/lib/signup/verificationServer";
import { hashInviteToken, openInvitation } from "@/lib/workspace/inviteServer";

export const dynamic = "force-dynamic";

/**
 * CREATE AN ACCOUNT (§1).
 *
 * The account, its profile, its unique User ID and its workspace are created
 * in ONE transaction — the profile comes from a database trigger on
 * `auth.users`, not from a second call here. If this route crashed between
 * the two, an account could otherwise exist that can authenticate but has no
 * identity, no code and no organization, and every later request would have to
 * invent one.
 *
 * The generated User ID is returned so the signup screen can show it
 * immediately: it is the identifier a colleague will use to share a project
 * with this person, and it is the one thing on the form they did not choose.
 *
 * WHICH WORKSPACE (0129). Always a new one, named after the organisation typed (if any), unless the request
 * carries a workspace invitation. Until 0129 typing an existing organisation's name joined its workspace, for
 * anyone who knew the name.
 *
 * THE ADDRESS IS PROVED FIRST (0133), where mail is really delivered (production, with a mail provider). The
 * account is created 'pending', no session is started, and a link is mailed; opening it makes the account usable
 * (/api/auth/verify). An account that arrives with a workspace invitation is not asked: its link was mailed to
 * that address already. Elsewhere (no mail, or not production) the account is active at once, as it always was.
 * A pending account that was never confirmed does not hold its address: signing up again replaces it.
 *
 * Ten sign-ups an hour per network address (0132).
 *
 * Where the address is not asked to be proved, signing up also signs you in, which means it goes through the same
 * single-session machinery as any other login.
 */
export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }

  const name = String(body?.name ?? "").trim();
  const email = String(body?.email ?? "").trim().toLowerCase();
  const password = String(body?.password ?? "");
  const confirm = String(body?.confirmPassword ?? body?.confirm ?? "");
  const organization = String(body?.organization ?? "").trim() || null;
  const jobTitle = String(body?.jobTitle ?? "").trim() || null;

  /* ---------------------------------------------------------- validation */
  const problems: Record<string, string> = {};
  if (name.length < 2) problems.name = "Enter your name.";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) problems.email = "Enter a valid email address.";
  // length is the property that actually matters; a composition rule mostly
  // teaches people to write Password1! and reuse it everywhere
  if (passwordTooShort(password)) problems.password = PASSWORD_LENGTH_MESSAGE;
  else if (/^(.)\1+$/.test(password)) problems.password = "Choose a less predictable password.";
  else if (password.toLowerCase().includes(email.split("@")[0].toLowerCase()) && email.split("@")[0].length >= 4) {
    problems.password = "Your password should not contain your email name.";
  }
  if (password !== confirm) problems.confirmPassword = "The two passwords do not match.";
  if (Object.keys(problems).length) {
    return NextResponse.json({ error: "Please correct the highlighted fields.", problems }, { status: 400 });
  }

  /*
   * A WORKSPACE INVITATION (0129). The link's token, for the address it was mailed to, is the only way a new
   * account enters an existing workspace. It is checked here first so that a link that is no longer good is said
   * BEFORE an account is made: otherwise the person would end up with an account in a workspace of their own and
   * no idea why they cannot see their colleagues' work. The database checks it again when it creates the profile.
   */
  const joinToken = typeof body?.workspaceInvite === "string" ? body.workspaceInvite.trim() : "";
  let joining: { workspaceName: string } | null = null;
  if (joinToken) {
    const inv = await openInvitation(joinToken);
    if (inv === "migration" || !inv) {
      return NextResponse.json({ error: "This invitation is no longer valid: it has expired, was withdrawn or has already been used. Ask for a new one, or create your account without it.", code: "invitation_invalid" }, { status: 410 });
    }
    if (inv.email !== email) {
      return NextResponse.json({ error: `This invitation was sent to ${inv.email}. Create the account with that address.`, problems: { email: `The invitation is for ${inv.email}.` }, code: "invitation_wrong_email" }, { status: 400 });
    }
    joining = { workspaceName: inv.workspaceName };
  }

  /* ---------------------------------------------------------- the limit, and an address left unconfirmed */
  const rate = await rateLimitByAddress(req, RATE_BUCKETS.signup);
  if (!rate.allowed) return tooMany(rate.retryAfterSeconds);
  const mail = mailConfig();
  const db0 = platformDb();
  /*
   * A PROJECT INVITATION IS PROOF TOO. Its token was mailed to one address; presenting it while signing up with
   * that same address proves the address as a confirmation link would. Looked up here, before the account exists,
   * by the token's hash. An invitation for a different address, or one no longer open, proves nothing.
   */
  const projectToken = typeof body?.invite === "string" ? body.invite.trim() : "";
  let provedByProjectInvite = false;
  if (!joining && projectToken.length >= 20) {
    const { data: pinv } = await db0.from("project_invitations").select("email, accepted_at, revoked_at, expires_at").eq("token_hash", createHash("sha256").update(projectToken).digest("hex")).maybeSingle();
    provedByProjectInvite = projectInviteProves(pinv as never, email);
  }
  const mustVerify = !joining && !provedByProjectInvite && verificationRequired(mail);
  if (!mustVerify && !joining && !provedByProjectInvite) console.warn("[rescript:auth] a sign-up was not asked to confirm its address", { mailConfigured: mail.configured, tier: mail.tier });

  /*
   * ONE ANSWER, WHOEVER THE ADDRESS BELONGS TO. Where the address is confirmed by e-mail, a sign-up for an address
   * that already has an account is answered exactly as a new one is. What differs is said only in that address's
   * own inbox: a new account gets its link; an existing one gets a note that someone tried (once in ten minutes);
   * a disabled one gets nothing. "An account with that e-mail address already exists", on a public form, told
   * anyone who asked whether a person is registered. Where the address is NOT confirmed by e-mail (no mail, or
   * an invitation in hand) the old answer stands: there the response is a signed-in session, which cannot be
   * made to look the same, and the invitation's holder was told about the account by the invitation itself.
   */
  if (mustVerify) {
    const { data: taken } = await db0.from("profiles").select("id, email, full_name, status, customer_id").eq("email", email).maybeSingle();
    if (taken && taken.status !== "pending") {
      const mailed = taken.status === "active" ? await sendExistingAccountNotice({ id: String(taken.id), email: String(taken.email), name: (taken.full_name as string | null) ?? null }) : false;
      await audit({ req, action: "user.signup_existing_address", userId: null, customerId: (taken.customer_id as string | null) ?? null, ipHash: ipHashOf(req), detail: { identifier: email, mailed, accountStatus: taken.status } });
      return NextResponse.json(signupAnswer(email));
    }
  }
  /* someone (perhaps this person, perhaps not) signed up with this address and never confirmed it: that account owns nothing and gives way */
  const earlier = await removePendingAccount(email, mustVerify);
  /* made minutes ago and still waiting: it stays, no second e-mail is sent, and the answer is the same again */
  if (earlier === "held") return NextResponse.json(signupAnswer(email));

  /* ---------------------------------------------------------- create */
  const created = await createAccount({ email, password, fullName: name, organization: joining ? null : organization, jobTitle, workspaceInviteHash: joining ? hashInviteToken(joinToken) : null, requireVerification: mustVerify });
  if ("error" in created) {
    /* the address was taken between the look-up and now: still the one answer */
    if (mustVerify && created.status === 409) return NextResponse.json(signupAnswer(email));
    return NextResponse.json(
      { error: created.error, problems: created.status === 409 ? { email: created.error } : undefined },
      { status: created.status },
    );
  }

  const db = platformDb();
  const { data: profile } = await db
    .from("profiles")
    .select("id, email, full_name, user_code, customer_id, role, organization, created_at, status")
    .eq("id", created.userId)
    .maybeSingle();

  if (!profile?.user_code) {
    // the trigger is the only thing that mints a code; if it did not run, the
    // account is unusable and saying so is better than a half-made identity
    console.error("[rescript:auth] profile or user code missing after signup", { userId: created.userId });
    return NextResponse.json(
      { error: "The account was created but its profile could not be prepared. Please contact support." },
      { status: 500 },
    );
  }

  /* ---------------------------------------------------------- not yet: the address first */
  if (profile.status === "pending") {
    const sent = await sendVerification({ id: profile.id, email: profile.email, name: profile.full_name ?? null }, req);
    await audit({ req, action: "user.verification_sent", userId: profile.id, customerId: profile.customer_id, ipHash: ipHashOf(req), detail: { mailed: sent.sent, ...(sent.sent ? {} : { reason: sent.reason }), at: "signup" } });
    /* no session, no cookie, and nothing about the account beyond what the person just typed */
    if (sent.sent) return NextResponse.json(signupAnswer(profile.email));
    return NextResponse.json({
      ok: true, verify: "not_sent", email: profile.email,
      message: "Your account was created, but the confirmation e-mail could not be sent just now. Sign in with your password to have it sent again.",
    });
  }

  /* ---------------------------------------------------------- sign in */
  const policies = await loadPolicies(profile.customer_id ?? null);
  const { data: loginRows } = await db.rpc("rescript_login", {
    p_user: created.userId,
    p_stale_seconds: policies.session.staleAfterSeconds,
    p_absolute_seconds: policies.session.absoluteLifetimeSeconds,
    p_lifetime_seconds: policies.session.absoluteLifetimeSeconds,
    p_force: false,
    p_user_agent: req.headers.get("user-agent")?.slice(0, 500) ?? null,
    p_ip_hash: ipHashOf(req),
    p_device_label: deviceOf(req),
  });
  const result = (Array.isArray(loginRows) ? loginRows[0] : loginRows) as { outcome: string; session_id: string | null };

  /*
   * THE INVITATION, IN TWO WAYS — the strong one first (§22, 0017).
   *
   * 1. THE TOKEN, when the link was followed. It was mailed to the invitee
   *    and to nobody else, so it is the only proof of the offer this platform
   *    actually has: signup does not verify an email address, so an address
   *    alone means whoever typed it. `rescript_accept_invitation` grants the
   *    one invitation the hash names and marks it spent in the same
   *    statement, so a forwarded link cannot be replayed.
   *
   *    A stale or unknown token grants nothing and is NOT an error. The
   *    account has already been created by this point, and failing here would
   *    turn "your invitation expired" into "your account could not be
   *    created" — a far worse answer to a problem the person can fix by
   *    asking for another link.
   *
   * 2. THE ADDRESS, as before, for invitations sent to someone who then signs
   *    up without following the link. Unchanged so that nobody already
   *    invited is stranded by this migration, and weaker for exactly the
   *    reason above.
   */
  const inviteToken = typeof body?.invite === "string" ? body.invite.trim() : "";
  let acceptedByToken: { survey_id?: string; role?: string } | null = null;
  if (inviteToken.length >= 20) {
    const inviteHash = createHash("sha256").update(inviteToken).digest("hex");
    const { data: accepted } = await db.rpc("rescript_accept_invitation", {
      p_user: created.userId,
      p_token_hash: inviteHash,
    });
    acceptedByToken = (Array.isArray(accepted) ? accepted[0] : accepted) ?? null;
  }

  // any project invitation already waiting for this address becomes real (§22)
  const { data: claimed } = await db.rpc("rescript_claim_invitations", { p_user: created.userId });

  await audit({ req,
    action: "user.logged_in", userId: created.userId, sessionId: result?.session_id,
    customerId: profile.customer_id, ipHash: ipHashOf(req),
    detail: { device: deviceOf(req), viaSignup: true },
  });

  const res = NextResponse.json({
    ok: true,
    user: {
      userId: profile.id,
      userCode: profile.user_code,
      name: profile.full_name,
      email: profile.email,
      organization: profile.organization,
      isPlatformAdmin: profile.role === "platform_admin",
      createdAt: profile.created_at,
    },
    /*
     * Both counts, separately: the caller can say "you have joined Brand
     * Tracker" for the invitation that was PROVEN by a link, and mention the
     * address-matched ones without conflating the two.
     */
    invitationsClaimed: Number(claimed ?? 0) + (acceptedByToken ? 1 : 0),
    invitationAccepted: acceptedByToken
      ? { surveyId: acceptedByToken.survey_id ?? null, role: acceptedByToken.role ?? null }
      : null,
    /* the workspace joined through an invitation, by name, so the page can say so */
    workspaceJoined: joining?.workspaceName ?? null,
    signedIn: result?.outcome === "created",
  });
  if (result?.session_id) setSessionCookie(res, result.session_id, policies.session.absoluteLifetimeSeconds);
  return res;
}
