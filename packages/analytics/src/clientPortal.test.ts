import { test } from "node:test";
import assert from "node:assert/strict";
import { addressedTo, checkReview, portalShelf, reviewState, reviewThread, type PortalShare, type ReviewRow } from "./clientPortal.js";

const share = (o: Partial<PortalShare> = {}): PortalShare => ({ shareId: "s1", token: "t".repeat(32), surveyId: "sv", reportId: "r1", reportName: "Brand health Q3", reportKind: "report", access: "users", permission: "viewer", allowedUserIds: ["u1"], allowedEmails: ["ann@client.com"], revokedAt: null, expiresAt: null, version: 3, publishedAt: "2026-11-30T10:00:00Z", from: "Acme Research", logoUrl: null, color: "#123456", ...o });
let n = 0;
const rev = (o: Partial<ReviewRow>): ReviewRow => ({ id: `v${++n}`, reportId: "r1", version: 3, kind: "comment", body: "x", authorId: "u1", authorEmail: "ann@client.com", authorName: "Ann", fromTeam: false, createdAt: `2026-12-01T10:${String(n).padStart(2, "0")}:00Z`, ...o });
const NOW = new Date("2026-12-02T00:00:00Z");

test("the shelf holds only what is addressed to the person, live, and published", () => {
  const shares = [
    share(),
    share({ shareId: "s2", reportId: "r2", reportName: "By email", allowedUserIds: [], allowedEmails: ["BOB@Client.com"] }),
    share({ shareId: "s3", reportId: "r3", access: "link" }),
    share({ shareId: "s4", reportId: "r4", access: "private" }),
    share({ shareId: "s5", reportId: "r5", revokedAt: "2026-12-01T00:00:00Z" }),
    share({ shareId: "s6", reportId: "r6", expiresAt: "2026-12-01T00:00:00Z" }),
    share({ shareId: "s7", reportId: "r7", version: null }),
    share({ shareId: "s8", reportId: "r8", allowedUserIds: ["someone-else"], allowedEmails: [] }),
    share({ shareId: "s9", reportId: "r1", token: "u".repeat(32) }),
  ];
  const ann = portalShelf(shares, { userId: "u1", email: "ann@client.com" }, [], NOW);
  assert.deepEqual(ann.groups.flatMap((g) => g.entries.map((e) => e.share.shareId)), ["s1"], "a second link to the same version is the same entry");
  const bob = portalShelf(shares, { userId: "u2", email: "bob@client.com" }, [], NOW);
  assert.deepEqual(bob.groups.flatMap((g) => g.entries.map((e) => e.share.reportName)), ["By email"]);
  assert.equal(portalShelf(shares, { userId: "u3", email: null }, [], NOW).count, 0);
  assert.equal(addressedTo(share({ allowedUserIds: [], allowedEmails: [""] }), { userId: "x", email: "" }), false, "an empty email matches nothing");
  assert.equal(ann.groups[0].from, "Acme Research");
  assert.equal(ann.groups[0].color, "#123456");
  assert.equal(ann.waiting, 1);
});

test("a decision is about a version: an approval of version 2 does not approve version 3", () => {
  const old = rev({ version: 2, kind: "approve", body: "" });
  const s = reviewState([old], 3);
  assert.equal(s.status, "not_reviewed");
  assert.match(s.sentence, /Version 3 has not been reviewed\. Version 2 was approved by Ann; that does not carry over\./);
  assert.deepEqual(s.earlier.map((e) => e.version), [2]);
  assert.equal(reviewState([old], 2).status, "approved");
});

test("each reviewer's latest decision counts; one request for changes outweighs an approval", () => {
  const a1 = rev({ kind: "request_changes", body: "fix slide 4" });
  const a2 = rev({ kind: "approve", body: "" });
  assert.equal(reviewState([a1, a2], 3).status, "approved", "Ann changed her mind");
  const bob = rev({ kind: "request_changes", body: "wrong base", authorId: "u2", authorEmail: "bob@client.com", authorName: "Bob" });
  const s = reviewState([a1, a2, bob], 3);
  assert.equal(s.status, "changes_requested");
  assert.match(s.sentence, /Changes requested on version 3 by Bob; approved by Ann\./);
  assert.equal(s.decisions.length, 2);
  /* the team cannot approve its own report, even if such a row existed */
  assert.equal(reviewState([rev({ kind: "approve", fromTeam: true, authorId: "t1" })], 3).status, "not_reviewed");
});

test("comments: counted, open until resolved, replies under what they answer", () => {
  const c1 = rev({ body: "what is the base here?", blockId: "b2" });
  const reply = rev({ body: "n = 412", fromTeam: true, authorId: "t1", authorName: "Research team", parentId: c1.id });
  const c2 = rev({ body: "thanks", resolvedAt: "2026-12-01T12:00:00Z" });
  const s = reviewState([c1, reply, c2], 3);
  assert.equal(s.status, "in_review");
  assert.equal(s.comments, 3);
  assert.equal(s.openComments, 1);
  const thread = reviewThread([c1, reply, c2, rev({ version: 2 })], 3);
  assert.deepEqual(thread.map((t) => [t.id, t.replies.map((r) => r.id)]), [[c1.id, [reply.id]], [c2.id, []]]);
});

test("a review is checked: who may decide, what must be said, what is kept", () => {
  const client = { mayDecide: true, fromTeam: false };
  assert.deepEqual(checkReview({ kind: "approve" }, client), { ok: true, kind: "approve", body: "", blockId: null, parentId: null });
  assert.match((checkReview({ kind: "request_changes", body: "  " }, client) as { error: string }).error, /Say what should change/);
  assert.match((checkReview({ body: "" }, client) as { error: string }).error, /Write the comment first/);
  assert.match((checkReview({ kind: "approve" }, { mayDecide: false, fromTeam: false }) as { error: string }).error, /shared with by name/);
  assert.match((checkReview({ kind: "approve" }, { mayDecide: true, fromTeam: true }) as { error: string }).error, /the client's to give/);
  assert.match((checkReview({ kind: "delete" }, client) as { error: string }).error, /a comment, an approval or a request/);
  assert.match((checkReview({ body: "x".repeat(4001) }, client) as { error: string }).error, /under 4000/);
  const ok = checkReview({ body: " hi\u0000 there \n", blockId: "b-2", parentId: "<script>" }, client) as { body: string; blockId: string | null; parentId: string | null };
  assert.equal(ok.body, "hi there");
  assert.equal(ok.blockId, "b-2");
  assert.equal(ok.parentId, null);
});
