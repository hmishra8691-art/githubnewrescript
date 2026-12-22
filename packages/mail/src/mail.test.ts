/* the expiry dates below are midnight UTC and are asserted in words ("1 April 2026"): in a timezone west of
   Greenwich they format as the day before. Pinned, as operatorCompat.test.ts is (platform audit 2026-11-05). */
process.env.TZ = "UTC";

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  routeRecipient, redirectNotice, escapeHtml, summarise, describeSend,
  estimateSeconds, isEmail, type SentOutcome,
} from "./rules.js";
import {
  passwordResetEmail, projectInvitationEmail, respondentInvitationEmail, testEmail, workspaceInvitationEmail, emailVerificationEmail, accountExistsEmail,
  mediaDeliveryEmail,
} from "./templates.js";

/* ============================================ the guarantee that matters */

test("production delivers to the real recipient", () => {
  const r = routeRecipient("ada@example.com", { tier: "production", redirectTo: null });
  assert.deepEqual(r, { deliverTo: "ada@example.com", redirected: false });
});

test("STAGING NEVER REACHES THE REAL RECIPIENT — even with a redirect set", () => {
  const r = routeRecipient("respondent@client.com", { tier: "staging", redirectTo: "me@agency.com" });
  assert.ok(!("blocked" in r));
  assert.equal(r.deliverTo, "me@agency.com");
  assert.equal(r.redirected, true);
});

test("and with NO redirect set, staging sends nowhere at all", () => {
  // the safe default: an unconfigured staging instance must not mail a client's list
  const r = routeRecipient("respondent@client.com", { tier: "staging", redirectTo: null });
  assert.deepEqual(r, { blocked: "suppressed" });
});

test("development behaves exactly as staging does", () => {
  assert.deepEqual(routeRecipient("a@b.co", { tier: "development", redirectTo: null }), { blocked: "suppressed" });
  const r = routeRecipient("a@b.co", { tier: "development", redirectTo: "dev@me.com" });
  assert.equal("deliverTo" in r && r.deliverTo, "dev@me.com");
});

test("a redirect address that is itself invalid suppresses rather than throwing", () => {
  // a typo in MAIL_DEV_REDIRECT must not become "send to the real person"
  assert.deepEqual(routeRecipient("a@b.co", { tier: "staging", redirectTo: "not-an-address" }), { blocked: "suppressed" });
});

test("a production redirect address is ignored — production is production", () => {
  const r = routeRecipient("real@client.com", { tier: "production", redirectTo: "dev@me.com" });
  assert.equal("deliverTo" in r && r.deliverTo, "real@client.com");
});

test("addresses are lowercased and trimmed, so a pasted list matches the delivery log", () => {
  const r = routeRecipient("  Ada@Example.COM ", { tier: "production", redirectTo: null });
  assert.equal("deliverTo" in r && r.deliverTo, "ada@example.com");
});

test("the rubbish in a pasted list is refused before it becomes a failed send", () => {
  for (const bad of ["", "   ", "ada", "ada@", "@example.com", "ada@example", "ada example@x.com", "ada@ex ample.com"]) {
    assert.deepEqual(
      routeRecipient(bad, { tier: "production", redirectTo: null }),
      { blocked: "invalid_recipient" },
      `accepted ${JSON.stringify(bad)}`,
    );
  }
});

test("isEmail agrees with the router", () => {
  assert.ok(isEmail("ada@example.com"));
  assert.ok(isEmail("  ada@example.co.uk "));
  assert.ok(!isEmail(""));
  assert.ok(!isEmail(null));
  assert.ok(!isEmail("ada@example"));
});

test("a redirected message says who it was really for, and that nobody else got it", () => {
  const n = redirectNotice("respondent@client.com", "staging");
  assert.match(n, /STAGING/);
  assert.match(n, /respondent@client\.com/);
  assert.match(n, /Nobody else received it/i);
});

/* ================================================= summarising a bulk send */

const outcome = (o: SentOutcome) => ({ result: o });

test("a clean send counts as sent", () => {
  const s = summarise([outcome({ sent: true }), outcome({ sent: true })]);
  assert.equal(s.total, 2);
  assert.equal(s.sent, 2);
  assert.equal(s.failed, 0);
});

test("every reason is counted separately, because they mean different things", () => {
  const s = summarise([
    outcome({ sent: true }),
    outcome({ sent: false, reason: "duplicate" }),
    outcome({ sent: false, reason: "invalid_recipient" }),
    outcome({ sent: false, reason: "provider_error" }),
    outcome({ sent: false, reason: "suppressed" }),
    outcome({ sent: false, reason: "not_configured" }),
  ]);
  assert.deepEqual(s, { total: 6, sent: 1, duplicate: 1, invalid: 1, failed: 1, suppressed: 1, notConfigured: 1 });
});

test("a duplicate is not a failure — they already have their link", () => {
  const s = summarise([outcome({ sent: false, reason: "duplicate" })]);
  assert.equal(s.failed, 0);
  assert.equal(s.duplicate, 1);
  assert.doesNotMatch(describeSend(s), /failed/);
});

test("only a real failure tells the person to try again, and says why that is safe", () => {
  const s = summarise([outcome({ sent: true }), outcome({ sent: false, reason: "provider_error" })]);
  const text = describeSend(s);
  assert.match(text, /1 failed/);
  assert.match(text, /stay marked unsent/);
  assert.match(text, /sending again will pick them up/);
});

test("an empty send says so rather than claiming success", () => {
  assert.match(describeSend(summarise([])), /nobody to send to/i);
});

test("a wave's duration is predictable, so a button can warn before it is pressed", () => {
  assert.equal(estimateSeconds(1), 1);
  assert.equal(estimateSeconds(400, 2), 200);
  assert.equal(estimateSeconds(0), 0);
});

/* ============================================================== templates */

test("every template writes its own plain text — never stripped from HTML", () => {
  const all = [
    passwordResetEmail({ url: "https://x.test/reset?token=t", expiresInMinutes: 60 }),
    projectInvitationEmail({ inviterName: "Ada", projectTitle: "Tracker", projectCode: "T1", roleLabel: "Editor", url: "https://x.test/signup?invite=i", hasAccount: false }),
    respondentInvitationEmail({ senderName: "Acme", surveyTitle: "Two questions", url: "https://x.test/s/a/b?token=t" }),
    workspaceInvitationEmail({ inviterName: "Ada", workspaceName: "Acme Research", url: "https://x.test/join?token=t", expiresAt: "2026-12-21T00:00:00Z", asAdmin: false }),
    emailVerificationEmail({ name: "Ada", url: "https://x.test/verify?token=t", expiresInHours: 24 }),
    accountExistsEmail({ name: "Ada", signInUrl: "https://x.test/login", resetUrl: "https://x.test/forgot" }),
    testEmail({ tier: "production", database: "abc", from: "no-reply@x.test", requestedBy: "ada@x.test" }),
  ];
  for (const m of all) {
    assert.ok(m.subject.length > 0 && m.subject.length < 120, `bad subject: ${m.subject}`);
    assert.ok(m.text.length > 40, "the text part is too thin to be the real one");
    assert.doesNotMatch(m.text, /<[a-z/][^>]*>/i, `HTML leaked into the text part: ${m.subject}`);
    assert.match(m.html, /<div/, "no HTML part");
  }
});

test("every link appears as readable text as well as an anchor", () => {
  // a link only behind "click here" is indistinguishable from phishing, and
  // corporate mail clients rewrite anchors anyway
  const url = "https://survey.example.com/s/acme/study-001?token=abc123";
  const m = respondentInvitationEmail({ senderName: "Acme", surveyTitle: "S", url });
  assert.ok(m.text.includes(url), "the URL is not in the plain text");
  assert.equal((m.html.match(/abc123/g) ?? []).length >= 2, true, "the URL should be both the href and the visible text");
});

test("a respondent is told the link is personal and single-use", () => {
  const m = respondentInvitationEmail({ senderName: "Acme", surveyTitle: "S", url: "https://x.test/s/a/b?token=t" });
  assert.match(m.text, /do not forward/i);
  assert.match(m.text, /only works once/i);
  assert.match(m.html, /do not forward/i);
});

test("the respondent subject leads with the client's name, not ours", () => {
  const m = respondentInvitationEmail({ senderName: "Acme Foods", surveyTitle: "Shopping habits", url: "https://x.test/s/a/b?token=t" });
  assert.ok(m.subject.startsWith("Acme Foods"), m.subject);
  assert.doesNotMatch(m.subject, /Rescript/);
});

test("the reset email reassures rather than alarms, and never names the account in the subject", () => {
  const m = passwordResetEmail({ name: "Ada Lovelace", url: "https://x.test/reset?token=t", expiresInMinutes: 60 });
  assert.match(m.text, /Hello Ada Lovelace/);
  assert.match(m.text, /nothing has changed/i);
  assert.match(m.text, /current password still works/i);
  assert.match(m.text, /60 minutes/);
  /* subjects show on lock screens */
  assert.doesNotMatch(m.subject, /Ada|@/);
});

test("the reset email works for an account with no name on it", () => {
  const m = passwordResetEmail({ name: null, url: "https://x.test/reset?token=t", expiresInMinutes: 60 });
  assert.match(m.text, /^Hello,/);
});

test("an invitation says what the role is and that it is scoped to one project", () => {
  const m = projectInvitationEmail({
    inviterName: "Ada", projectTitle: "Brand tracker", projectCode: "BT-4",
    roleLabel: "Programmer", url: "https://x.test/signup?invite=i",
    expiresAt: "2026-04-01T00:00:00Z", hasAccount: false,
  });
  assert.match(m.subject, /Ada invited you/);
  assert.match(m.text, /Brand tracker/);
  assert.match(m.text, /BT-4/);
  assert.match(m.text, /Programmer/);
  assert.match(m.text, /does not change anything else/i);
  assert.match(m.text, /1 April 2026/);
});

test("the invitation tells someone with no account to create one", () => {
  const withOut = projectInvitationEmail({ inviterName: "A", projectTitle: "P", projectCode: "C", roleLabel: "Editor", url: "https://x/y", hasAccount: false });
  const withIn = projectInvitationEmail({ inviterName: "A", projectTitle: "P", projectCode: "C", roleLabel: "Editor", url: "https://x/y", hasAccount: true });
  assert.match(withOut.text, /Create your account/i);
  assert.match(withIn.text, /Open it here/i);
});

test("the test email says what it does NOT prove — the mistake that costs a fieldwork day", () => {
  const m = testEmail({ tier: "staging", database: "abc", from: "no-reply@x.test", requestedBy: "ada@x.test" });
  assert.match(m.text, /does not prove your DNS/i);
  assert.match(m.text, /SPF and DKIM/);
  assert.match(m.text, /filtered as spam/i);
  assert.match(m.subject, /staging/);
});

/* ================================================================ escaping */

test("a name from a client's spreadsheet cannot inject markup into the HTML part", () => {
  const m = respondentInvitationEmail({
    name: '<img src=x onerror="alert(1)">',
    senderName: '</div><script>alert(2)</script>',
    surveyTitle: "S & S",
    url: "https://x.test/s/a/b?token=t",
  });
  assert.doesNotMatch(m.html, /<script/i);
  assert.doesNotMatch(m.html, /onerror=/i);
  assert.match(m.html, /&lt;script/);
  assert.match(m.html, /S &amp; S/);
});

test("a url with an ampersand survives into a working href", () => {
  const url = "https://x.test/s/a/b?token=t&lang=fr";
  const m = respondentInvitationEmail({ senderName: "A", surveyTitle: "S", url });
  assert.match(m.html, /token=t&amp;lang=fr/);
  assert.ok(m.text.includes(url));
});

test("escapeHtml covers the five characters that matter", () => {
  assert.equal(escapeHtml(`<>&"'`), "&lt;&gt;&amp;&quot;&#39;");
});

/* ------------------------------------------- qualitative media delivery */

test("the delivery email states the deadline in the body, not only the footer", () => {
  const m = mediaDeliveryEmail({
    projectName: "Beverage Habits 2026",
    surveyName: "Beverage Habits 2026",
    respondentLabel: "A4F2",
    fileCount: 2,
    respondedAt: "2026-01-01T09:15:00Z",
    expiresAt: "2026-01-03T09:15:00Z",
    hoursRemaining: 48,
    url: "https://studio.example.com/d/abc?k=tok",
    totalBytes: 12 * 1024 * 1024,
    questions: ["Q12", "Q13"],
  });

  assert.match(m.subject, /^Qualitative research media available — Beverage Habits 2026$/);
  for (const part of [m.text, m.html]) {
    assert.match(part, /48 hours/, "the number of hours");
    assert.match(part, /3 January 2026/, "and the date it actually happens");
    assert.match(part, /automatically deleted|deleted automatically/);
  }
  assert.match(m.text, /A4F2/);
  assert.match(m.text, /2 media files \(12 MB\)/);
  assert.match(m.text, /Q12, Q13/);
});

test("the delivery email carries a link, and the link is readable as text", () => {
  const url = "https://studio.example.com/d/abc?k=to%26ken";
  const m = mediaDeliveryEmail({
    projectName: "P", respondentLabel: "R", fileCount: 1,
    respondedAt: "2026-01-01T00:00:00Z", expiresAt: "2026-01-03T00:00:00Z",
    hoursRemaining: 48, url,
  });
  assert.ok(m.text.includes(url), "the plain part carries the raw URL");
  assert.ok(m.html.includes(`href="${url.replace(/&/g, "&amp;")}"`), "and the HTML links it with & escaped");
  assert.doesNotMatch(m.text, /<[a-z/][^>]*>/i, "no HTML leaked into the text part");
});

test("the delivery email never carries the research itself", () => {
  const m = mediaDeliveryEmail({
    projectName: "P", respondentLabel: "R", fileCount: 1,
    respondedAt: "2026-01-01T00:00:00Z", expiresAt: "2026-01-03T00:00:00Z",
    hoursRemaining: 48, url: "https://x/d/1?k=2",
  });
  // a mailbox is not a place to duplicate a respondent's words
  assert.doesNotMatch(m.text + m.html, /transcript:/i);
  assert.match(m.text, /stay in Rescript Studio/, "it says where the transcript is instead");
});

test("a project name from a client cannot inject markup into the delivery email", () => {
  const m = mediaDeliveryEmail({
    projectName: '<img src=x onerror="alert(1)">',
    respondentLabel: '"><script>alert(2)</script>',
    fileCount: 1,
    respondedAt: "2026-01-01T00:00:00Z", expiresAt: "2026-01-03T00:00:00Z",
    hoursRemaining: 48, url: "https://x/d/1?k=2",
  });
  // the escaped text still CONTAINS the string "onerror=", which is the point:
  // it is inert characters, not an attribute. So assert on the markup, not on
  // the substring — a test that fails on correct output teaches nothing.
  assert.ok(!m.html.includes("<script"), m.html);
  assert.ok(!m.html.includes("<img"), m.html);
  assert.match(m.html, /&lt;img src=x onerror=&quot;/, "the payload is rendered as text");
  assert.match(m.html, /&lt;script&gt;/, "and so is the second one");
});

test("one file reads as one file", () => {
  const m = mediaDeliveryEmail({
    projectName: "P", respondentLabel: "R", fileCount: 1,
    respondedAt: "2026-01-01T00:00:00Z", expiresAt: "2026-01-03T00:00:00Z",
    hoursRemaining: 48, url: "https://x/d/1?k=2",
  });
  assert.match(m.text, /1 media file\b/);
  assert.doesNotMatch(m.text, /1 media files/);
});

test("a workspace invitation names the workspace and its expiry, carries the link as text, and keeps the workspace out of the subject", () => {
  const m = workspaceInvitationEmail({ inviterName: "Ada <b>", workspaceName: "Acme & Sons", url: "https://x.test/join?token=abc", expiresAt: "2026-12-21T00:00:00Z", asAdmin: true });
  assert.match(m.text, /join Acme & Sons's workspace, as a workspace administrator/);
  assert.match(m.text, /https:\/\/x\.test\/join\?token=abc/);
  assert.match(m.text, /expires on 21 December 2026/);
  assert.doesNotMatch(m.subject, /Acme/);
  assert.match(m.html, /Ada &lt;b&gt;/);
  assert.match(m.html, /Acme &amp; Sons/);
});

test("the address confirmation says what to do if you did not sign up, carries the link as text, and names nobody in the subject", () => {
  const m = emailVerificationEmail({ name: "Ada <script>", url: "https://x.test/verify?token=abc", expiresInHours: 24 });
  assert.match(m.text, /https:\/\/x\.test\/verify\?token=abc/);
  assert.match(m.text, /works for 24 hours/);
  assert.match(m.text, /If you did not create an account, ignore this message/);
  assert.equal(m.subject, "Confirm your e-mail address for ResLens");
  assert.match(m.html, /Ada &lt;script&gt;/);
  assert.match(emailVerificationEmail({ url: "https://x.test/v", expiresInHours: 24 }).text, /^Hello,/);
});

test("the note to someone whose address was tried says nothing changed, and its subject is the confirmation's", () => {
  const m = accountExistsEmail({ name: "Ada", signInUrl: "https://x.test/login", resetUrl: "https://x.test/forgot" });
  assert.match(m.text, /You already have one, so no new account was made and nothing has changed/);
  assert.match(m.text, /https:\/\/x\.test\/login/);
  assert.match(m.text, /https:\/\/x\.test\/forgot/);
  assert.match(m.text, /If it was not you, there is nothing to do/);
  assert.equal(m.subject, emailVerificationEmail({ url: "https://x.test/v", expiresInHours: 24 }).subject);
});
