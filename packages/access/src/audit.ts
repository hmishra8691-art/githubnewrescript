/**
 * AUDIT — the vocabulary of recordable events, and how each one reads.
 *
 * §25 asks for a complete project activity log, and the reason it matters in
 * a professional research environment is that "who changed the routing after
 * the client signed off" is a question that gets asked weeks later, by
 * someone who was not there.
 *
 * The events are a closed list defined here rather than free-text strings
 * passed at each call site, because a log written as ad-hoc strings becomes
 * unfilterable within a month — `survey.save` in one route and `saved_survey`
 * in another, and no report can count either. `describeEvent` turns a stored
 * row back into the sentence a human reads, so the log's wording is one
 * function and not one per screen.
 *
 * These rows land in the existing `audit_logs` table, widened with a
 * `survey_id`. The platform already had an audit trail; this gives it a
 * vocabulary and a reader rather than a second table beside it.
 */

export const AUDIT_EVENTS = [
  /* identity */
  "user.created",
  "user.logged_in",
  "user.login_blocked",
  "user.login_failed",
  /* enough failures in the window that the account is held shut until a clock
     says otherwise — the write `profiles.locked_until` never used to get */
  "user.login_locked",
  "user.logged_out",
  "user.profile_updated",
  "user.password_changed",
  /* the reset-by-e-mail path (2026-12-13): a link was sent, and a link was used. Neither was recorded before, so a
     password changed through a reset left nothing in the log. The detail never holds the token or the address. */
  "user.password_reset_requested",
  /* a new account's address (2026-12-22, migration 0133): the link mailed, and the address proved (written by
     the database, in the transaction that makes the account usable) */
  "user.verification_sent",
  "user.email_verified",
  /* a sign-up that named an address which already has an account (answered like any other; the owner is told by
     e-mail), and the nightly removal of accounts that never confirmed theirs */
  "user.signup_existing_address",
  "user.unverified_removed",
  "user.password_reset_completed",
  "user.mfa_enabled",
  "user.mfa_disabled",
  "user.mfa_recovery_used",
  "user.login_without_mfa",
  /* the user's OWN AI provider (BYOK): a key added, replaced or removed, and a feature switched between the platform's AI and theirs.
     The detail names the feature, the provider and the model — never the key, not even its mask. */
  "user.ai_credential_saved",
  "user.ai_credential_removed",
  "user.ai_connection_changed",

  /* sessions */
  "session.started",
  "session.expired",
  "session.revoked",
  "session.taken_over",

  /* accounts, by an administrator */
  "account.disabled",
  "account.enabled",
  "account.unlocked",
  "account.role_changed",
  /* a workspace administrator (0126) may read their own workspace's security log; a platform administrator grants it */
  "account.workspace_admin_granted",
  "account.workspace_admin_revoked",
  /* the security log itself: a copy taken out of it, and rows removed by retention (written by the database) */
  "audit.exported",
  "audit.purged",
  /* single sign-on (2026-12-14, migration 0127): a workspace claiming an e-mail domain, the DNS proof being read,
     a verified domain's record going missing for good, and a claim being withdrawn. The detail names the domain. */
  "sso.domain_claimed",
  "sso.domain_verified",
  "sso.domain_lost",
  "sso.domain_removed",
  /* the provider's details saved (never the secret), the switch between off / allowed / required, an
     administrator's test sign-in, and a sign-in the provider or ResLens refused, with its reason */
  "sso.connection_saved",
  "sso.mode_changed",
  "sso.test_passed",
  "sso.test_failed",
  "sso.login_refused",
  /* single sign-on required (2026-12-14, migration 0128): who keeps a password for emergencies, such an account
     signing in with it, and whether accounts outside the organisation's domains may still use a password */
  "sso.break_glass_changed",
  "sso.break_glass_login",
  "sso.guests_changed",
  /* accounts created on first sign-in (2026-12-22, migration 0130): one made, and the workspace's choice about
     whether they are made and what they start with */
  "sso.account_created",
  "sso.provisioning_changed",
  /*
   * The workspace access policy — session timeouts, lockout thresholds, the
   * baseline role. `public.access_settings` has been read on every login
   * since 0008 and was written by nothing but the SQL editor, so there was
   * no event for changing it. It belongs here because it is the one setting
   * whose wrong value locks colleagues out of their own accounts: "who
   * shortened the session lifetime to five minutes" has to be answerable.
   */
  "workspace.access_policy_changed",
  "workspace.ai_byok_policy_changed",
  /* who enters a workspace (2026-12-14, migration 0129): an invitation mailed, withdrawn, used (written by the
     database, in the transaction that moves or creates the account), or refused when used */
  "workspace.member_invited",
  "workspace.invitation_withdrawn",
  "workspace.member_joined",
  "workspace.join_refused",
  /* managing members (2026-12-22, migration 0131): a member's own role changed, and a member removed (written by
     the database, in the transaction that removes them) */
  "workspace.member_role_changed",
  "workspace.member_removed",
  /* patch 6: a change to a member that was refused because it reached for the actor's own standing, a platform
     administrator, the workspace's only administrator or its last break-glass account */
  "workspace.member_change_refused",

  /* projects */
  "project.created",
  /* the project's choice of whose AI it uses: the platform's, or each member's own provider */
  "project.ai_source_changed",
  /*
   * A clone writes TWO records, deliberately: `project.cloned` against the
   * original ("this study was copied, by whom, when") and `project.created`
   * against the copy, so the new project's own history starts the way every
   * project's does. Reading only one of the two log lines still leaves you
   * with a true statement.
   */
  "project.cloned",
  "project.opened",
  "project.deleted",
  "project.shared",
  "project.access_removed",
  "project.permission_changed",
  "project.ownership_transferred",
  "project.invitation_sent",
  "project.invitation_accepted",
  "project.invitation_revoked",
  /* collaborators & advanced access (2026-10-17): a pending invitation mailed again with a fresh link,
     and a membership whose expiry date passed — the latter is never written by a request (nothing happens
     at the moment access ends); the collaborators panel's history derives it from `expires_at` */
  "project.invitation_resent",
  "project.access_expired",

  /* collaborative editing */
  "lock.acquired",
  "lock.released",
  "lock.force_released",
  "lock.expired",
  "lock.requested",
  "lock.denied",

  /* the survey itself */
  "survey.modified",
  /* S1c (SE-29): one row per changed piece of the survey's code on a draft save — kind, item, hashes of the code
     before/after (never the code) and the check's verdict (engine scriptAudit.ts) */
  "script.added",
  "script.changed",
  "script.removed",
  "script.enabled",
  "script.disabled",
  /* Super Intelligent import: a questionnaire read from another platform or a document,
     as a new project or merged into this one — the file, what was read, what needs review */
  "survey.imported",
  "survey.import_applied",
  "survey.import_rolled_back",
  /* Intelligent copilot: an AI change the researcher reviewed and applied (or reverted) —
     the request, what it created / modified / removed; the change itself is in the version history */
  "survey.ai_changed",
  "survey.saved",
  /* the lifecycle status (draft → testing → live → paused → closed → archived) — the project's state changed by hand */
  "survey.status_changed",
  "version.created",
  "version.restored",
  "deployment.started",
  "deployment.completed",
  /*
   * R10. A deployment the quality gate REFUSED is a real event in a project's
   * history — and the one a team argues about later ("why isn't the link
   * live?"). It records which problems stopped it, so the answer is in the
   * Activity tab rather than in somebody's memory of a red toast.
   */
  "deployment.refused",
  "responses.modified",
  "responses.deleted",
  "responses.imported",
  /*
   * Reading data OUT is the event a security review asks about, and it was
   * the one nothing recorded: the survey export, the variable dictionary and
   * every response download left no trace at all, while the capability that
   * gates them (`responses.export`) suggested otherwise. Purge is here for
   * the same reason — it is the only irreversible thing a project owner can
   * do to their own data.
   */
  "responses.exported",
  /* §44.4 — a workspace-wide delivery standard changing is worth recording:
     it silently changes what every future export of every study looks like */
  "responses.export_preset_created",
  "responses.export_preset_deleted",
  "responses.purged",
  "privacy.erasure",
  /* shared import patterns (0135): a workspace switching its part on or off, and an administrator's decision on a pattern */
  "workspace.pattern_sharing",
  "platform.pattern_decided",
  /* respondent portal (phase 1, 2026-11-20): what a researcher did to respondents' portal access — never what a respondent answered */
  "portal.access_changed",
  /* phase 2: stored scores were worked out again for a survey (after its scorecard changed) */
  "portal.scores_rebuilt",
  /* phase 3: a member opened ONE respondent's portal results — who looked at whom, never what the results were */
  "portal.individual_viewed",
  /* phase 5: a respondent's privacy request (a copy, a correction, deletion) was answered — which kind and how, never its text */
  "portal.request_resolved",
  /* phase 6: a member replied to a respondent in the portal — that it happened, never the text */
  "portal.message_sent",
  "api_key.created",
  "tool.called",
  "library.applied",
  "fieldwork.proposal_decided",
  "api_key.revoked",
  "survey.exported",

  /* quota management (the dashboard records each numeric change with before/after) */
  "quota.created",
  "quota.modified",
  "quota.deleted",

  /* analytics & reporting (§30) */
  "analytics.analysis_created",
  "analytics.plan_run",
  "analytics.analysis_modified",
  "analytics.analysis_deleted",
  "analytics.chart_created",
  "analytics.chart_modified",
  "analytics.report_created",
  "analytics.report_modified",
  "analytics.report_published",
  "analytics.report_shared",
  "analytics.report_reviewed",
  "analytics.share_revoked",
  "analytics.share_viewer_rules",
  "analytics.theme_imported",
  "analytics.schedule_saved",
  "analytics.schedule_deleted",
  "analytics.schedule_run",
  "analytics.share_accessed",

  /* metered usage & wallets (billing brief §17): every credit movement is an audited administrative act */
  "billing.credits_assigned",
  "billing.credits_adjusted",
  "billing.usage_reversed",
  "billing.config_changed",
  "billing.rate_changed",
  "billing.event_changed",
  "billing.credit_requested",
  "billing.credit_request_decided",
  "billing.wallet_changed",
  "billing.credits_transferred",
  /* an owner changing what one project may take from their wallet — moves no money */
  "billing.project_budget_changed",
  "billing.transfer_reversed",
  "analytics.export_generated",
  "analytics.export_failed",
  "analytics.report_downloaded",
  /* a model wrote text for a project (audit A-6): the model, the prompt version, the claims it rested on and what the checker did — and the call a project's AI switch refused */
  "analytics.ai_text_generated",
  "analytics.ai_refused",

  /* alerts and panels (2026-10-22, G3): an organisation's alert channel added / removed; a panel's signing secret set
     or cleared. The detail names the channel or panel — never the webhook URL or the secret. */
  "notify.channel_added",
  "notify.channel_removed",
  "panel.secret_changed",

  /* the recruitment exchange (2026-11-03): configuring a sample vendor, its rate card, and the three actions that
     commit real money — proposing an allocation, authorising it, and placing an order. The detail names the vendor,
     the completes and the cost; never a credential. */
  "recruitment.vendor_configured",
  "recruitment.pricing_added",
  "recruitment.allocation_proposed",
  "recruitment.allocation_authorized",
  "recruitment.order_placed",
  "recruitment.progress_recorded",
  "recruitment.mapping_set",
  "recruitment.settlement_reconciled",
  "recruitment.settlement_line_resolved",
  "recruitment.reallocation_proposed",

  /* the fraud intelligence centre (2026-11-03, Phase 5): resolving a quarantined complete, and resolving a whole
     detected network at once. Both decide whether a supplier is paid and whether a respondent is marked, so both
     name the reviewer and the reason. §20 gives the respondent an appeal, which needs a record to appeal against. */
  "fraud.case.resolve",
  "fraud.cluster.resolve",
  "fraud.trust.review",

  /* Help escalation (2026-11-10): a user hands a Help conversation to the support team, and an administrator works the
     ticket. The detail names the ticket reference and the status — never the conversation's content. */
  "help.escalated",
  "support.ticket_updated",

  /* the study run (A11, 0119): starting it, changing its autonomy level, a person approving what waits */
  "study_run.start",
  "study_run.autonomy",
  "study_run.approve",

  /* collaboration */
  "comment.created",
  "comment.resolved",
  "comment.deleted",
] as const;
export type AuditEvent = (typeof AUDIT_EVENTS)[number];

export function isAuditEvent(v: unknown): v is AuditEvent {
  return typeof v === "string" && (AUDIT_EVENTS as readonly string[]).includes(v);
}

/** A row as it comes back from the database, for the activity panel. */
export interface AuditRow {
  id: number | string;
  action: string;
  entity: string | null;
  entityId: string | null;
  surveyId?: string | null;
  userId: string | null;
  actorName?: string | null;
  actorUserCode?: string | null;
  detail?: Record<string, unknown> | null;
  createdAt: string;
}

const actorOf = (r: AuditRow) => r.actorName ?? r.actorUserCode ?? (r.userId ? "A user" : "The system");
const str = (v: unknown) => (v == null ? "" : String(v));

/**
 * One row as a sentence.
 *
 * Written to be read in a list by someone reconstructing a day, so it always
 * names the actor first and never makes the reader decode an id. Where the
 * event has a subject — a person shared with, a role granted — the detail
 * carries it and the sentence uses it; where the detail is missing the
 * sentence still has to make sense, because a log that renders "undefined"
 * for old rows is a log nobody trusts.
 */
export function describeEvent(r: AuditRow): string {
  const who = actorOf(r);
  const d = r.detail ?? {};
  const target = str(d.targetName || d.targetUserCode || d.targetEmail);
  const role = str(d.role);
  switch (r.action as AuditEvent) {
    case "user.created": return `${who} created an account`;
    case "user.logged_in": return `${who} signed in${d.via === "sso" ? " through single sign-on" : ""}`;
    case "user.login_blocked": return `${who} tried to sign in while another session was active`;
    /* the first row of this kind seen on production (2026-12-14) read "A failed sign-in attempt for an account":
       a wrong two-step code, with neither the account nor the reason said. The password had been right. */
    case "user.login_failed": {
      const why: Record<string, string> = {
        unknown_account: "no such account", bad_password: "wrong password",
        bad_mfa_code: "right password, wrong two-step code", bad_recovery_code: "right password, wrong recovery code",
        mfa_replayed: "right password, a two-step code that was already used",
        unverified: "right password, but the account's e-mail address is not confirmed yet",
        sso_required: "a password was tried, but the organisation signs in through single sign-on only",
        sso_guest_refused: "right password, but the organisation allows sign-in through its single sign-on only",
      };
      const reason = why[str(d.reason)];
      return `A failed sign-in attempt for ${str(d.identifier) || "an account"}${reason ? ` (${reason})` : ""}`;
    }
    case "user.login_locked": return `${who}'s account was locked after ${str(d.failures) || "repeated"} failed sign-in attempts${d.until ? `, until ${str(d.until)}` : ""}`;
    case "user.logged_out": return `${who} signed out`;
    case "user.profile_updated": return `${who} updated their profile`;
    case "user.password_changed": return `${who} changed their password`;
    case "user.password_reset_requested": {
      const whom = who === "A user" || who === "The system" ? "an account" : who;
      /* `mailed: false` used to read "was sent" as well */
      if (d.reason === "sso_required") return `A password reset link was asked for ${whom} and not sent: the organisation signs in through single sign-on only`;
      return d.mailed === false ? `A password reset link was asked for ${whom}, but the e-mail could not be sent` : `A password reset link was sent for ${whom}`;
    }
    case "user.verification_sent": return d.mailed === false
      ? `A link to confirm ${who === "A user" || who === "The system" ? "an account" : who}'s e-mail address could not be sent (${str(d.reason).replace(/_/g, " ") || "?"})`
      : `A link to confirm ${who === "A user" || who === "The system" ? "an account" : who}'s e-mail address was sent${d.at === "resend" ? " again" : ""}`;
    case "user.email_verified": return d.via === "password_reset"
      ? `${who} confirmed their e-mail address by using a password reset link; the account can now be used`
      : `${who} confirmed their e-mail address; the account can now be used`;
    case "user.signup_existing_address": return `Someone tried to create an account with ${str(d.identifier) || "an address"}, which already has one${d.accountStatus === "disabled" ? " (disabled)" : ""}; ${d.mailed ? "the owner was told by e-mail" : "no e-mail was sent"}`;
    case "user.unverified_removed": return `${str(d.removed) || "Some"} account${Number(d.removed) === 1 ? "" : "s"} that never confirmed ${Number(d.removed) === 1 ? "its" : "their"} e-mail address in ${str(d.olderThanDays) || "7"} days ${Number(d.removed) === 1 ? "was" : "were"} removed`;
    case "user.password_reset_completed": return `${who} set a new password from a reset link${d.sessionsEnded ? "; every session on the account was ended" : ""}`;
    case "account.workspace_admin_granted": return `${who} made ${target || "an account"} a workspace administrator`;
    case "account.workspace_admin_revoked": return `${who} removed ${target || "an account"} as a workspace administrator`;
    case "sso.connection_saved": return `${who} saved the single sign-on provider (${str(d.issuer) || "?"})${d.secretChanged ? ", with a new client secret" : ""}${d.switchedOff ? "; single sign-on was switched off until it is tested again" : ""}`;
    case "sso.mode_changed": {
      const word = (m: unknown) => (m === "required" ? "required (passwords off)" : m === "allowed" ? "allowed (passwords also work)" : str(m) || "?");
      return `${who} switched single sign-on from ${word(d.from)} to ${word(d.to)}${Number(d.sessionsEnded) > 0 ? `; ${str(d.sessionsEnded)} session${Number(d.sessionsEnded) === 1 ? "" : "s"} ended so that those people sign in again through the provider` : ""}`;
    }
    case "sso.break_glass_changed": return d.breakGlass ? `${who} made ${target || "an account"} a break-glass account: it keeps a password when single sign-on is required` : `${who} removed ${target || "an account"} as a break-glass account`;
    case "sso.break_glass_login": return `${who} signed in with a password as a break-glass account, while the workspace requires single sign-on`;
    case "sso.account_created": {
      const role = str(d.role);
      const as = d.asAdmin ? "a workspace administrator" : role === "baseline" ? "a member on the workspace's baseline role" : role === "none" ? "a member with no project access yet" : `a ${role || "member"}`;
      return `An account was created for ${str(d.email) || "someone"} on their first sign-in through single sign-on, as ${as}${d.invited ? " (they had been invited)" : ""}`;
    }
    case "sso.provisioning_changed": return d.createAccounts
      ? `${who} set single sign-on to create accounts on first sign-in, starting as ${str(d.newAccountRole) === "baseline" ? "the workspace's baseline role" : str(d.newAccountRole) === "none" ? "members with no project access" : str(d.newAccountRole) || "viewer"}`
      : `${who} stopped single sign-on from creating accounts on first sign-in`;
    case "sso.guests_changed": return d.allowed ? `${who} allowed accounts outside the organisation's e-mail domains to sign in with a password` : `${who} stopped accounts outside the organisation's e-mail domains from signing in with a password`;
    case "sso.test_passed": return `${who} ran a test sign-in through single sign-on and it passed`;
    case "sso.test_failed": return `${who} ran a test sign-in through single sign-on and it failed (${str(d.code).replace(/_/g, " ") || "?"})`;
    case "sso.login_refused": return `A sign-in through single sign-on was refused${d.identifier ? ` for ${str(d.identifier)}` : ""} (${str(d.code).replace(/_/g, " ") || "?"})`;
    case "sso.domain_claimed": return `${who} claimed the e-mail domain ${str(d.domain) || "?"} for single sign-on`;
    case "sso.domain_verified": return `The e-mail domain ${str(d.domain) || "?"} was verified for single sign-on${d.again ? " again" : ""}`;
    case "sso.domain_lost": return `The e-mail domain ${str(d.domain) || "?"} is no longer verified: its DNS record has been missing since ${str(d.since).slice(0, 10) || "an earlier check"}`;
    case "sso.domain_removed": return `${who} removed the e-mail domain ${str(d.domain) || "?"} from single sign-on${d.wasVerified ? " (it was verified)" : ""}`;
    case "audit.exported": return `${who} exported the security log${d.rows !== undefined ? ` (${str(d.rows)} row${Number(d.rows) === 1 ? "" : "s"})` : ""}`;
    case "audit.purged": return `${who === "A user" ? "An administrator" : who} removed ${str(d.rows) || "?"} security log row${Number(d.rows) === 1 ? "" : "s"} older than ${str(d.before).slice(0, 10) || "the retention date"}`;
    case "user.mfa_enabled": return `${who} turned on two-step sign-in`;
    case "user.mfa_disabled": return `${who} turned off two-step sign-in`;
    case "user.mfa_recovery_used": return `${who} signed in with a recovery code`;
    case "user.login_without_mfa": return `${who} signed in without a second factor (two-step sign-in is not set up on this server)`;
    case "notify.channel_added": return `${who} added the ${str(d.kind) || "alert"} channel ${str(d.name) || ""}`.trim();
    case "notify.channel_removed": return `${who} removed the ${str(d.kind) || "alert"} channel ${str(d.name) || ""}`.trim();
    case "recruitment.vendor_configured": return `${who} set the sample vendor ${str(d.vendor) || ""} to ${str(d.mode) || "a new mode"}`.replace(/\s+/g, " ").trim();
    case "recruitment.pricing_added": return `${who} added a ${str(d.source) || "rate card"} price for ${str(d.vendor) || "a vendor"} in ${str(d.market) || "a market"}`;
    case "recruitment.allocation_proposed": return `${who} proposed revision ${str(d.revision)} of the sample allocation: ${str(d.completes) || "?"} completes across ${str(d.vendors) || "?"} vendors for ${str(d.cost) || "?"}`;
    case "recruitment.allocation_authorized": return `${who} authorised the sample allocation (${str(d.completes) || "?"} completes, ${str(d.cost) || "?"})`;
    case "recruitment.order_placed": return `${who} placed an order with ${str(d.vendor) || "a vendor"} for ${str(d.completes) || "?"} completes at ${str(d.cpi) || "?"}`;
    case "recruitment.progress_recorded": return `${who} recorded ${str(d.accepted) || "?"} accepted of ${str(d.delivered) || "?"} delivered from ${str(d.vendor) || "a vendor"}`;
    case "recruitment.settlement_reconciled": return `${who} reconciled a vendor invoice: ${str(d.claimed) || "?"} claimed, ${str(d.agreed) || "?"} agreed, ${str(d.currency) || ""} ${str(d.payable) || "?"} payable, ${str(d.differences) || "0"} difference(s)`;
    case "recruitment.settlement_line_resolved": return `${who} resolved a settlement line as ${str(d.resolution) || "?"}${d.settled === true ? " — the reconciliation is now settled" : ` (${str(d.remaining) || "0"} still open)`}`;
    case "recruitment.reallocation_proposed": return `${who} asked for a reallocation: ${str(d.deviations) || "0"} deviation(s), ${str(d.moves) || "0"} move(s) proposed`;
    case "recruitment.mapping_set": return `${who} set the vendor parameter mapping: ${str(d.parameters) || "0"} parameter(s) resolving to ${str(d.criteria) || "nothing"}`;
    case "fraud.case.resolve": return `${who} ${str(d.status) === "upheld" ? "upheld" : str(d.status) === "cleared" ? "cleared" : "withdrew"} a fraud case${d.note ? `: ${str(d.note)}` : ""}`;
    case "fraud.trust.review": return `${who} opened a review of a respondent (trust ${str(d.score) || "?"}, recommended ${str(d.action) || "?"})${d.note ? `: ${str(d.note)}` : ""}`;
    case "fraud.cluster.resolve": return `${who} ${str(d.status) === "upheld" ? "upheld" : "cleared"} a suspected network of ${str(d.resolved) || "?"} cases${d.note ? `: ${str(d.note)}` : ""}`;
    case "panel.secret_changed": return `${who} ${d.cleared ? "cleared" : "set"} the signing secret of the panel ${str(d.panel) || ""}`.trim();
    case "user.ai_credential_saved": return `${who} saved an API key for ${str(d.provider) || "an AI provider"}`;
    case "user.ai_credential_removed": return `${who} removed an API key for ${str(d.provider) || "an AI provider"}`;
    case "user.ai_connection_changed": return `${who} set ${str(d.feature) || "an AI feature"} to ${d.mode === "user" ? `their own provider (${str(d.provider)}${d.model ? ` · ${str(d.model)}` : ""})` : "the platform's AI"}`;

    case "session.started": return `${who} started a session${d.device ? ` on ${str(d.device)}` : ""}`;
    case "session.expired": return `${who}'s session expired${d.device ? ` (${str(d.device)})` : ""}${d.lastSeenAt ? `; last active ${str(d.lastSeenAt).slice(0, 16).replace("T", " ")} UTC` : ""}`;
    case "session.revoked": return `${who} revoked ${target ? `${target}'s` : "a"} session`;
    case "session.taken_over": return `${who} signed in and displaced their previous session`;

    case "account.disabled": return `${who} disabled the account ${target}`;
    case "account.enabled": return `${who} re-enabled the account ${target}`;
    case "account.unlocked": return `${who} unlocked the account ${target}`;
    case "account.role_changed": return `${who} changed ${target}'s platform role to ${role}`;

    case "project.ai_source_changed": return `${who} set this project\'s AI to ${d.source === "user" ? "each person\'s own provider" : d.source === "platform" ? "the platform\'s AI" : "follow each person\'s own setting"}`;
    case "project.created": return `${who} created this project${d.clonedFrom ? ` as a copy of ${str(d.clonedFromTitle) || "another project"}` : ""}`;
    case "project.cloned": return `${who} cloned this project${d.newTitle ? ` into ${str(d.newTitle)}` : ""}`;
    case "billing.project_budget_changed": return d.mode === "budget"
      ? `${who} set this project's spending limit to ${str(d.limit)}`
      : `${who} set this project to spend ${d.mode === "priority" ? "as the priority project" : "freely"} from the owner's wallet`;
    case "project.opened": return `${who} opened this project${d.readOnly ? " (read-only)" : ""}`;
    /* the row carries no project id (the project is gone), so the sentence has to name it: in a workspace log
       "this project" names nothing (seen in the first export from production, 2026-12-13) */
    case "project.deleted": return `${who} deleted ${d.title ? `the project “${str(d.title)}”` : "a project"}${d.code ? ` (${str(d.code)})` : ""}`;
    case "project.shared": return `${who} shared this project with ${target}${role ? ` as ${role}` : ""}${d.expiresAt ? `, until ${str(d.expiresAt).slice(0, 10)}` : ""}`;
    case "workspace.ai_byok_policy_changed": return `${who} ${d.allowed === false ? "turned off" : "turned on"} user-managed AI providers for ${str(d.workspace) || "a workspace"}`;
    case "workspace.member_role_changed": {
      const word = (r: unknown) => (r === "baseline" ? "the workspace's baseline" : r === "none" ? "no access unless shared" : str(r) || "?");
      return `${who} changed ${target || "a member"}'s role on the workspace's projects from ${word(d.from)} to ${word(d.to)}`;
    }
    case "workspace.member_change_refused": {
      const tried: Record<string, string> = { set_role: "change the role of", set_admin: "change the administrator standing of", set_workspace_admin: "remove as administrator", deactivate: "deactivate", disable: "disable", remove: "remove", reset_mfa: "reset the two-step sign-in of", reactivate: "reactivate" };
      const why: Record<string, string> = { self: "it is their own account", platform_admin: "the account is a platform administrator", last_admin: "it is the workspace's only administrator", last_break_glass: "it is the workspace's only working break-glass account" };
      return `${who} tried to ${tried[str(d.attempted)] ?? "change"} ${target || "a member"} and was refused: ${why[str(d.reason)] ?? (str(d.reason) || "not allowed")}`;
    }
    case "workspace.member_removed": return `${who} removed ${target || "a member"} from the workspace${Number(d.sharesRevoked) > 0 ? `; ${str(d.sharesRevoked)} shared project${Number(d.sharesRevoked) === 1 ? "" : "s"} taken back` : ""}${Number(d.sessionsEnded) > 0 ? `; ${str(d.sessionsEnded)} session${Number(d.sessionsEnded) === 1 ? "" : "s"} ended` : ""}`;
    case "workspace.member_invited": return `${who} invited ${str(d.email) || "someone"} to the workspace${d.asAdmin ? " as a workspace administrator" : ""}${d.replaced ? " again (the earlier link no longer works)" : ""}`;
    case "workspace.invitation_withdrawn": return `${who} withdrew the invitation to ${str(d.email) || "someone"}`;
    case "workspace.member_joined": return `${who} joined the workspace by invitation${d.asAdmin ? ", as a workspace administrator" : ""}${d.newAccount ? " (a new account)" : d.movedFrom ? " (an existing account, moved from another workspace)" : ""}`;
    case "workspace.join_refused": return `${who} tried to accept an invitation to the workspace and was refused (${d.reason === "owns_projects" ? "the account owns projects in its current workspace" : d.reason === "wrong_email" ? "the invitation is for another address" : str(d.reason) || "?"})`;
    case "workspace.access_policy_changed":
      return `${who} changed the workspace access policy${d.summary ? ` — ${str(d.summary)}` : ""}`;
    case "project.access_removed": return `${who} removed ${target}'s access`;
    case "project.permission_changed": {
      const changes = Array.isArray(d.changes) ? (d.changes as unknown[]).map(str).filter(Boolean) : [];
      return changes.length && !d.role
        ? `${who} changed ${target}'s access — ${changes.slice(0, 3).join("; ")}${changes.length > 3 ? "; …" : ""}`
        : `${who} changed ${target}'s role to ${role}${changes.length > 1 ? ` — ${changes.filter((c) => !c.startsWith("Access:")).slice(0, 3).join("; ")}` : ""}`;
    }
    case "project.ownership_transferred": return `${who} transferred ownership to ${target}`;
    case "project.invitation_sent": return `${who} invited ${target} as ${role || "a collaborator"}`;
    case "project.invitation_accepted": return `${target || who} accepted the invitation to this project`;
    case "project.invitation_revoked": return `${who} revoked the invitation for ${target}`;
    case "project.invitation_resent": return `${who} re-sent the invitation to ${target}`;
    case "project.access_expired": return `${target || who}'s access expired${d.expiresAt ? ` on ${str(d.expiresAt).slice(0, 10)}` : ""}`;

    case "lock.acquired": return `${who} started editing${d.section ? ` (${str(d.section)})` : ""}`;
    case "lock.released": return `${who} released the edit lock`;
    case "lock.force_released": return `${who} force-released the edit lock held by ${target}`;
    case "lock.expired": return `${who}'s edit lock expired after inactivity and was released`;
    case "lock.requested": return `${who} requested edit access`;
    case "lock.denied": return `${who} was refused an edit because ${target || "another user"} held the lock`;

    case "survey.ai_changed": return `${who} ${d.reverted ? "reverted" : "applied"} AI change${d.n ? ` #${String(d.n).padStart(3, "0")}` : ""}${d.summary ? ` — ${str(d.summary)}` : ""}`;
    case "survey.import_applied": return `${who} applied the import of ${str(d.fileName) || "a file"}${d.mode === "merge" ? " to this survey" : " as a new project"}`;
    case "survey.import_rolled_back": return `${who} rolled back the import of ${str(d.fileName) || "a file"}${d.mode === "merge" ? " (the survey was restored to before it)" : " (the project it created was deleted)"}`;
    case "survey.imported": return `${who} imported ${str(d.fileName) || "a file"}${d.label ? ` (${str(d.label)})` : ""}${d.mode === "merge" ? " into this survey" : ""}${d.questions != null ? ` — ${str(d.questions)} questions${Number(d.review) ? `, ${str(d.review)} to review` : ""}` : ""}`;
    case "script.added": case "script.changed": case "script.removed": case "script.enabled": case "script.disabled": {
      const verb = ({ "script.added": "added", "script.changed": "changed", "script.removed": "removed", "script.enabled": "switched on", "script.disabled": "switched off" } as Record<string, string>)[r.action];
      const check = d.verdict === "passed" ? " — passed the check" : d.verdict === "refused" ? " — refused by the check" : d.verdict === "sanitised" ? " — kept; the check removes parts when it is shown" : "";
      return `${who} ${verb} the code “${str(d.name) || str(d.itemId) || "a script"}”${check}`;
    }
    case "survey.modified": return `${who} modified the survey${d.summary ? ` — ${str(d.summary)}` : ""}`;
    case "survey.saved": return `${who} saved the survey`;
    case "survey.status_changed": return `${who} changed the status${d.from ? ` from ${str(d.from)}` : ""} to ${str(d.to) || "?"}`;
    case "version.created": return `${who} created version ${str(d.version) || "?"}`;
    case "quota.created": return `${who} created quota “${str(d.quotaName) || str(d.quotaId)}”`;
    case "quota.modified": {
      const changes = d.changes && typeof d.changes === "object" ? Object.entries(d.changes as Record<string, { before: unknown; after: unknown }>) : [];
      const shown = changes.slice(0, 3).map(([k, v]) => `${k}: ${str(v?.before ?? "—")} → ${str(v?.after ?? "—")}`).join(", ");
      return `${who} changed quota “${str(d.quotaName) || str(d.quotaId)}”${shown ? ` — ${shown}${changes.length > 3 ? ", …" : ""}` : ""}`;
    }
    case "quota.deleted": return `${who} deleted quota “${str(d.quotaName) || str(d.quotaId)}”${d.cells != null ? ` (${str(d.cells)} cells; response data kept)` : ""}`;
    case "analytics.analysis_created": return `${who} created analysis “${str(d.name)}”${d.kind ? ` (${str(d.kind)})` : ""}`;
    case "analytics.plan_run": return `${who} ran the analysis plan (${str(d.trigger)}): ${str(d.analyses)} analyses on ${str(d.n)} completes, ${str(d.findings)} findings`;
    case "analytics.analysis_modified": return `${who} modified analysis “${str(d.name)}”${d.version ? ` → v${str(d.version)}` : ""}`;
    case "analytics.analysis_deleted": return `${who} deleted analysis “${str(d.name)}”`;
    case "analytics.chart_created": return `${who} saved chart “${str(d.name)}”`;
    case "analytics.chart_modified": return `${who} modified chart “${str(d.name)}”`;
    case "analytics.report_created": return `${who} created report “${str(d.name)}”`;
    case "analytics.report_modified": return `${who} modified report “${str(d.name)}”`;
    case "analytics.report_published": return `${who} published report “${str(d.name)}” v${str(d.version) || "?"}${d.mode ? ` (${str(d.mode)})` : ""}`;
    case "analytics.report_reviewed": return `${str(d.reviewer) || who} ${d.kind === "approve" ? "approved" : d.kind === "request_changes" ? "asked for changes to" : "commented on"} report “${str(d.name)}”${d.version !== undefined ? ` (version ${str(d.version)})` : ""}`;
    case "analytics.report_shared": return `${who} shared report “${str(d.name)}” (${str(d.access) || "link"}${d.permission ? `, ${str(d.permission)}` : ""})`;
    case "analytics.share_revoked": return `${who} revoked a share link for “${str(d.name)}”`;
    case "analytics.schedule_saved": return `${who} saved the report schedule “${str(d.name)}” (${str(d.kind)}, ${str(d.cadence)}, ${str(d.recipients)} recipient${d.recipients === 1 ? "" : "s"})`;
    case "analytics.schedule_deleted": return `${who} deleted the report schedule “${str(d.name)}”`;
    case "analytics.schedule_run": return `${who} ran the report schedule “${str(d.name)}” now (${str(d.status)})`;
    case "analytics.theme_imported": return `${who} imported the PowerPoint master “${str(d.name)}” as a deck theme`;
    case "analytics.share_viewer_rules": return d.rules ? `${who} set who sees which part of a share link (${str(d.rules)} rule${d.rules === 1 ? "" : "s"})` : `${who} removed the viewer rules from a share link`;
    case "analytics.share_accessed": return d.denied
      ? `The shared report “${str(d.name)}” was refused to ${d.viewer ? str(d.viewer) : "a visitor"}${d.why ? ` (${str(d.why)})` : ""}`
      : `The shared report “${str(d.name)}” was opened${d.viewer ? ` by ${str(d.viewer)}` : " by a visitor"}`;
    case "analytics.export_failed": return `${who} tried to export “${str(d.name)}” as ${str(d.format || "").toUpperCase()} and the file could not be built (ref ${str(d.ref)})`;
    case "analytics.export_generated": return `${who} generated a ${str(d.format || "").toUpperCase()} export of “${str(d.name)}”`;
    case "analytics.report_downloaded": return `A ${str(d.format || "").toUpperCase()} of “${str(d.name)}” was downloaded${d.viewer ? ` by ${str(d.viewer)}` : " from a share link"}`;
    case "analytics.ai_text_generated": return `${who} had ${str(d.model) || "a model"} write ${str(d.operation) || "text"}: ${str(d.kept) || "0"} of ${str(d.offered) || "0"} sentences passed the claim check${Number(d.replaced) ? `, ${str(d.replaced)} replaced by the engine's wording` : ""}${d.cached ? " (reused from an earlier identical request)" : ""}`;
    case "analytics.ai_refused": return `AI was not used for ${str(d.operation) || "a request"} by ${who.toLowerCase()}: ${str(d.why) === "feature_off" ? "the feature is switched off for this project" : str(d.why) === "unreadable" ? "the project's AI setting could not be read" : "the project runs in Internal mode"}`;
    case "version.restored": return `${who} restored version ${str(d.version) || "?"}`;
    case "deployment.started": return `${who} started a ${str(d.mode) || ""} deployment`.replace("  ", " ");
    case "deployment.completed": return `${who} completed a ${str(d.mode) || ""} deployment`.replace("  ", " ");
    case "deployment.refused": return `A ${str(d.mode) || ""} deployment by ${who.toLowerCase()} was refused by the quality check${d.errors ? ` (${str(d.errors)} problem${Number(d.errors) === 1 ? "" : "s"})` : ""}`.replace("  ", " ");
    case "responses.modified": return `${who} edited response data${d.count ? ` (${str(d.count)} rows)` : ""}`;
    case "responses.deleted": return `${who} deleted response data${d.count ? ` (${str(d.count)} rows)` : ""}`;
    case "responses.imported": return `${who} imported response data${d.count ? ` (${str(d.count)} rows)` : ""}`;
    /* `dataset` is a word in the API's rows and { kind, exclude } in the Studio's, which printed "[object Object]"
       111 times in the first export from production. A read by the Data tab is the same event (the whole dataset
       left the server) and says so, so a reviewer can tell a screen opened from a file taken. */
    case "responses.exported": {
      const ds = d.dataset && typeof d.dataset === "object" ? (d.dataset as { kind?: unknown; exclude?: unknown }) : null;
      const kind = ds ? str(ds.kind) : str(d.dataset);
      const excluded = ds && Array.isArray(ds.exclude) ? ds.exclude.length : 0;
      const which = kind === "clean" ? "the clean dataset" : kind === "custom" ? `all but ${excluded} quality class${excluded === 1 ? "" : "es"}` : kind === "all" ? "all responses" : kind;
      if (d.via === "data_tab") return `${who} opened the response data in the Data tab${which ? ` (${which})` : ""}`;
      return `${who} exported response data${d.format ? ` as ${str(d.format).toUpperCase()}` : ""}${which ? ` (${which})` : ""}`;
    }
    case "responses.export_preset_created": return `${who} saved the export preset “${str(d.name)}” for the whole workspace`;
    case "responses.export_preset_deleted": return `${who} deleted an export preset`;
    case "fieldwork.proposal_decided": return `${who} ${d.decision === "accept" ? "accepted" : "rejected"} the fieldwork agent's ${str(d.kind)} proposal: ${str(d.reason)}`;
    case "library.applied": return `${who} ${d.action === "update" ? "updated" : "inserted"} library item ${String(d.itemId ?? "")} (version ${String(d.version ?? "?")})`;
    case "tool.called": return `${d.caller && typeof d.caller === "object" && (d.caller as { kind?: string }).kind === "agent" ? `An agent (for ${who})` : who} ${d.phase === "dry_run" ? "dry-ran" : d.phase === "executed" ? "ran" : d.phase === "failed" ? "tried and failed to run" : "was refused"} the tool ${str(d.tool)}`;
    case "api_key.created": return `${who} created the API key “${str(d.name)}” (${str(d.prefix)}…)`;
    case "api_key.revoked": return `${who} revoked the API key “${str(d.name)}”`;
    case "portal.access_changed": return `${who} ${str(d.summary) || "changed respondent portal access"}${d.count ? ` (${str(d.count)} ${Number(d.count) === 1 ? "respondent" : "respondents"})` : ""}`;
    case "portal.message_sent": return `${who} sent a portal message to a respondent`;
    case "portal.request_resolved": return `${who} marked a respondent's ${str(d.kind) || "privacy"} request as ${str(d.status) || "answered"}`;
    case "portal.individual_viewed": return `${who} opened one respondent's portal results${d.respondentId ? ` (${str(d.respondentId)})` : ""}`;
    case "portal.scores_rebuilt": return `${who} scored the completed responses again for the respondent portal${d.count !== undefined ? ` (${str(d.count)} scored)` : ""}`;
    case "workspace.pattern_sharing": return `${who} switched sharing of settled import choices ${d.sharing ? "on" : "off"}${d.sharing ? ` (${str(d.votes ?? 0)} counted)` : ` (${str(d.withdrawn ?? 0)} withdrawn)`}`;
    case "platform.pattern_decided": return `${who} ${d.action === "approve" ? "approved" : d.action === "reject" ? "rejected" : "retired"} the shared import pattern ${str(d.key)}${d.choice ? ` (${str(d.choice)})` : ""}`;
    case "privacy.erasure": return `${who} erased a respondent (by ${str(d.identifierKind).replace("_", " ")})${d.verified === false ? " — NOT fully verified" : ""}`;
    case "responses.purged": return `${who} permanently purged response data${d.count ? ` (${str(d.count)} rows)` : ""}`;
    case "survey.exported": return `${who} exported the survey${d.format ? ` as ${str(d.format).toUpperCase()}` : ""}`;

    /* 2026-12-13: these thirteen had no sentence and read as "<name> — billing.rate_changed" in a log. The wording
       uses only the amount where a row carries one; the rest of the detail differs by call site. */
    case "billing.credits_assigned": return `${who} assigned credits${d.amount !== undefined ? ` (${str(d.amount)})` : ""}`;
    case "billing.credits_adjusted": return `${who} adjusted a credit balance${d.amount !== undefined ? ` (${str(d.amount)})` : ""}`;
    case "billing.usage_reversed": return `${who} reversed a usage charge`;
    case "billing.config_changed": return `${who} changed the billing configuration`;
    case "billing.rate_changed": return `${who} changed a billing rate`;
    case "billing.event_changed": return `${who} changed a billable event`;
    case "billing.credit_requested": return `${who} asked for credits${d.amount !== undefined ? ` (${str(d.amount)})` : ""}`;
    case "billing.credit_request_decided": return `${who} decided a credit request`;
    case "billing.wallet_changed": return `${who} changed a wallet's settings`;
    case "billing.credits_transferred": return `${who} transferred credits${d.amount !== undefined ? ` (${str(d.amount)})` : ""}`;
    case "billing.transfer_reversed": return `${who} reversed a credit transfer`;
    case "help.escalated": return `${who} handed a Help conversation to the support team`;
    case "support.ticket_updated": return `${who} updated a support ticket`;

    case "study_run.start": return `${who} started a study run${d.autonomy ? ` at “${str(d.autonomy).replace(/_/g, " ")}”` : ""}`;
    case "study_run.autonomy": return `${who} changed the study run's autonomy${d.autonomy ? ` to “${str(d.autonomy).replace(/_/g, " ")}”` : ""}`;
    case "study_run.approve": return `${who} approved a step of the study run`;
    case "comment.created": return `${who} left an internal note`;
    case "comment.resolved": return `${who} resolved a note`;
    case "comment.deleted": return `${who} deleted a note`;
    default: return `${who} — ${r.action}`;
  }
}

/** Grouping for the activity panel's filter chips. */
export type AuditCategory = "identity" | "session" | "access" | "editing" | "survey" | "data" | "collaboration";

export function auditCategory(action: string): AuditCategory {
  if (action.startsWith("user.")) return "identity";
  if (action.startsWith("session.") || action.startsWith("account.")) return "session";
  // a workspace-wide policy is an access decision, not a per-account one
  if (action.startsWith("workspace.")) return "access";
  if (action.startsWith("lock.")) return "editing";
  if (action.startsWith("comment.")) return "collaboration";
  if (action.startsWith("responses.") || action.startsWith("analytics.")) return "data";
  // recruitment is fieldwork: it belongs with the study's own events, not with access
  if (action.startsWith("recruitment.") || action.startsWith("panel.") || action.startsWith("study_run.")) return "survey";
  if (action.startsWith("survey.") || action.startsWith("script.") || action.startsWith("version.") || action.startsWith("deployment.") || action.startsWith("quota.")) return "survey";
  return "access";
}

/**
 * THE SECURITY LOG (2026-12-13) — which events a security reviewer reads.
 *
 * The audit trail records everything a project team wants to look back on, most of it editing. A customer's
 * security review asks a narrower question: who got in, who was let in, who changed what people may do, and what
 * left the building. Decided here beside the vocabulary, by event, so a new event has to be placed on one side or
 * the other; a prefix rule would have swept `survey.saved` in with `survey.exported`.
 */
const SECURITY_PREFIXES = ["user.", "session.", "account.", "workspace.", "api_key.", "audit.", "privacy.", "sso."];
const SECURITY_EVENTS: readonly AuditEvent[] = [
  /* who may see a project */
  "project.deleted", "project.shared", "project.access_removed", "project.permission_changed",
  "project.ownership_transferred", "project.invitation_sent", "project.invitation_accepted",
  "project.invitation_revoked", "project.invitation_resent", "project.access_expired", "project.ai_source_changed",
  "lock.force_released",
  /* data leaving, or going for good */
  "responses.exported", "responses.deleted", "responses.purged", "responses.imported", "survey.exported",
  "analytics.report_shared", "analytics.share_revoked", "analytics.share_viewer_rules", "analytics.share_accessed",
  "analytics.export_generated", "analytics.report_downloaded",
  "portal.access_changed", "portal.individual_viewed",
  /* where alerts and data are sent, and with which secret */
  "notify.channel_added", "notify.channel_removed", "panel.secret_changed",
];

export function isSecurityEvent(action: string): boolean {
  return SECURITY_PREFIXES.some((p) => action.startsWith(p)) || (SECURITY_EVENTS as readonly string[]).includes(action);
}

/** The events of the vocabulary that belong in the security log, for a query that filters by action. */
export const SECURITY_EVENT_LIST: readonly AuditEvent[] = AUDIT_EVENTS.filter((e) => isSecurityEvent(e));

/**
 * The few a reviewer should not have to hunt for: a refused or unusual sign-in, a protection switched off, access
 * widened at the top, something removed for good. "attention" means "look at this one", not "this is wrong".
 */
const ATTENTION: readonly AuditEvent[] = [
  "user.login_failed", "user.login_blocked", "user.login_locked", "user.mfa_disabled", "user.mfa_recovery_used",
  "user.login_without_mfa", "user.password_reset_completed", "user.signup_existing_address",
  "session.taken_over", "session.revoked",
  "account.disabled", "account.role_changed", "account.workspace_admin_granted",
  "workspace.member_invited", "workspace.member_joined", "workspace.join_refused", "workspace.member_role_changed", "workspace.member_removed", "workspace.member_change_refused",
  "workspace.access_policy_changed",
  "project.deleted", "project.ownership_transferred", "lock.force_released",
  "responses.purged", "privacy.erasure", "api_key.created", "audit.purged",
  "sso.domain_lost", "sso.domain_removed", "sso.connection_saved", "sso.mode_changed", "sso.test_failed", "sso.login_refused", "sso.break_glass_changed", "sso.break_glass_login", "sso.guests_changed", "sso.account_created", "sso.provisioning_changed",
];
export type AuditSeverity = "attention" | "normal";
export function auditSeverity(action: string): AuditSeverity {
  return (ATTENTION as readonly string[]).includes(action) ? "attention" : "normal";
}

/**
 * Events worth telling a collaborator about (§39). Kept here beside the
 * vocabulary so adding an event forces the question "should anyone hear about
 * this?" to be answered once, rather than a notification rule growing in a
 * route somewhere.
 */
export const NOTIFIABLE: AuditEvent[] = [
  "project.shared",
  "project.permission_changed",
  "project.access_removed",
  "project.ownership_transferred",
  "project.invitation_sent",
  "lock.released",
  "lock.requested",
  "lock.force_released",
  "comment.created",
  /* a client approving a report, or sending it back, is news for the team */
  "analytics.report_reviewed",
  "deployment.completed",
  /* the team should hear about this one without going looking for it */
  "deployment.refused",
];

export function isNotifiable(action: string): boolean {
  return (NOTIFIABLE as string[]).includes(action);
}
