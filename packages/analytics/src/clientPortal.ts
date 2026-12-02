/**
 * THE CLIENT PORTAL (Level 5 roadmap R7, Phase 3 — 2026-12-02): a place for a client's reports, with comments and
 * approvals.
 *
 * It is built on what sharing already is. A report is published as a frozen version and shared by a link; a link
 * addressed to named people (`access = users`) is the client's copy. The portal is every such link addressed to the
 * person signed in, on one shelf, with each report's review state.
 *
 *   portalShelf     the shares a signed-in person may see listed: addressed to them by user id or email, not revoked,
 *                   not expired, with a published version. A public link is not listed (it is addressed to nobody)
 *                   and neither is a members-only one (members have the Studio).
 *   checkReview     a comment, an approval or a request for changes, cleaned and refused with a sentence
 *   reviewState     where a published version stands: each reviewer's latest decision ON THAT VERSION decides. An
 *                   approval of version 2 says nothing about version 3 and is reported as earlier, not as current.
 *
 * A review is about a VERSION, never about the report in general: what the client approved is exactly what the
 * snapshot froze. Pure: the routes read and write rows; this decides.
 */
export type ReviewKind = "comment" | "approve" | "request_changes";

export interface PortalShare {
  shareId: string; token: string; surveyId: string; reportId: string;
  reportName: string; reportKind: "report" | "dashboard" | "story";
  access: "private" | "users" | "link"; permission: "viewer" | "download";
  allowedUserIds: string[]; allowedEmails: string[];
  revokedAt: string | null; expiresAt: string | null;
  /** the version this link shows: the pinned one, else the report's current published version */
  version: number | null; publishedAt: string | null;
  /** who it is from: the workspace or client name, and the theme's logo and colour */
  from: string; logoUrl?: string | null; color?: string | null;
  projectTitle?: string | null;
}

export interface ReviewRow {
  id: string; reportId: string; version: number; kind: ReviewKind; body: string;
  authorId: string | null; authorEmail: string | null; authorName: string | null;
  /** written by the research team (a reply), not by the client */
  fromTeam: boolean;
  blockId?: string | null; parentId?: string | null;
  createdAt: string; resolvedAt?: string | null;
}

export type ClientReviewStatus = "approved" | "changes_requested" | "in_review" | "not_reviewed";
export interface ReviewState {
  version: number; status: ClientReviewStatus;
  /** each client reviewer's latest decision on this version */
  decisions: { who: string; kind: "approve" | "request_changes"; at: string; body: string }[];
  /** decisions made on earlier versions, newest first: history, not the state of this version */
  earlier: { who: string; kind: "approve" | "request_changes"; version: number; at: string }[];
  comments: number; openComments: number;
  sentence: string;
}

const lower = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
export const addressedTo = (s: Pick<PortalShare, "allowedUserIds" | "allowedEmails">, viewer: { userId: string; email: string | null }) =>
  s.allowedUserIds.includes(viewer.userId) || (!!lower(viewer.email) && s.allowedEmails.map(lower).includes(lower(viewer.email)));

export interface ShelfEntry { share: PortalShare; state: ReviewState | null; canDecide: boolean }
export interface Shelf { groups: { from: string; logoUrl: string | null; color: string | null; entries: ShelfEntry[] }[]; count: number; waiting: number }

export function portalShelf(shares: PortalShare[], viewer: { userId: string; email: string | null }, reviews: ReviewRow[], now: Date = new Date()): Shelf {
  const mine = shares.filter((s) => s.access === "users" && !s.revokedAt && (!s.expiresAt || new Date(s.expiresAt) > now) && s.version !== null && addressedTo(s, viewer));
  /* one entry per report and version: two links to the same thing are the same thing on a shelf */
  const seen = new Set<string>();
  const entries: ShelfEntry[] = [];
  for (const s of mine.sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""))) {
    const key = `${s.reportId}:${s.version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ share: s, state: reviewState(reviews.filter((r) => r.reportId === s.reportId), s.version!), canDecide: true });
  }
  const by = new Map<string, Shelf["groups"][number]>();
  for (const e of entries) {
    const g = by.get(e.share.from) ?? { from: e.share.from, logoUrl: e.share.logoUrl ?? null, color: e.share.color ?? null, entries: [] };
    g.logoUrl ??= e.share.logoUrl ?? null; g.color ??= e.share.color ?? null;
    g.entries.push(e); by.set(e.share.from, g);
  }
  return { groups: [...by.values()].sort((a, b) => a.from.localeCompare(b.from)), count: entries.length, waiting: entries.filter((e) => e.state?.status === "not_reviewed" || e.state?.status === "in_review").length };
}

export const REVIEW_BODY_MAX = 4000;
export function checkReview(input: unknown, opts: { mayDecide: boolean; fromTeam: boolean }): { ok: true; kind: ReviewKind; body: string; blockId: string | null; parentId: string | null } | { ok: false; error: string } {
  const b = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const kind = b.kind === "approve" || b.kind === "request_changes" ? b.kind : b.kind === undefined || b.kind === "comment" ? "comment" : null;
  if (!kind) return { ok: false, error: "A review is a comment, an approval or a request for changes." };
  if (kind !== "comment" && opts.fromTeam) return { ok: false, error: "The approval is the client's to give. The team can reply with a comment." };
  if (kind !== "comment" && !opts.mayDecide) return { ok: false, error: "Only the people this report was shared with by name can approve it or ask for changes." };
  /* control characters out; the text is shown as text, never as markup */
  const body = (typeof b.body === "string" ? b.body : "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  if (body.length > REVIEW_BODY_MAX) return { ok: false, error: `Keep it under ${REVIEW_BODY_MAX} characters.` };
  if (kind === "comment" && !body) return { ok: false, error: "Write the comment first." };
  if (kind === "request_changes" && !body) return { ok: false, error: "Say what should change, so the team knows what to do." };
  const id = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(v) ? v : null);
  return { ok: true, kind, body, blockId: id(b.blockId), parentId: id(b.parentId) };
}

const whoOf = (r: ReviewRow) => r.authorName?.trim() || r.authorEmail || "A reviewer";
const keyOf = (r: ReviewRow) => r.authorId ?? lower(r.authorEmail) ?? r.id;

export function reviewState(reviews: ReviewRow[], version: number): ReviewState {
  const client = reviews.filter((r) => !r.fromTeam);
  const here = reviews.filter((r) => r.version === version);
  const latest = new Map<string, ReviewRow>();
  for (const r of client.filter((x) => x.version === version && x.kind !== "comment").sort((a, b) => a.createdAt.localeCompare(b.createdAt))) latest.set(keyOf(r), r);
  const decisions = [...latest.values()].map((r) => ({ who: whoOf(r), kind: r.kind as "approve" | "request_changes", at: r.createdAt, body: r.body }));
  const earlier = client.filter((r) => r.version < version && r.kind !== "comment").sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((r) => ({ who: whoOf(r), kind: r.kind as "approve" | "request_changes", version: r.version, at: r.createdAt }));
  const comments = here.filter((r) => r.kind === "comment");
  const openComments = comments.filter((r) => !r.resolvedAt && !r.fromTeam && !r.parentId).length;
  const asked = decisions.filter((d) => d.kind === "request_changes"), approved = decisions.filter((d) => d.kind === "approve");
  const status: ClientReviewStatus = asked.length ? "changes_requested" : approved.length ? "approved" : comments.length ? "in_review" : "not_reviewed";
  const names = (xs: { who: string }[]) => xs.map((x) => x.who).join(", ");
  const was = earlier[0] ? ` Version ${earlier[0].version} was ${earlier[0].kind === "approve" ? "approved" : "sent back"} by ${earlier[0].who}; that does not carry over.` : "";
  const sentence = status === "changes_requested" ? `Changes requested on version ${version} by ${names(asked)}${approved.length ? `; approved by ${names(approved)}` : ""}.`
    : status === "approved" ? `Version ${version} approved by ${names(approved)}.`
    : status === "in_review" ? `Version ${version} has ${comments.length} comment${comments.length === 1 ? "" : "s"} and no decision yet.${was}`
    : `Version ${version} has not been reviewed.${was}`;
  return { version, status, decisions, earlier, comments: comments.length, openComments, sentence };
}

/** the thread for one version, oldest first, replies under what they answer */
export function reviewThread(reviews: ReviewRow[], version: number): (ReviewRow & { replies: ReviewRow[] })[] {
  const here = reviews.filter((r) => r.version === version).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const ids = new Set(here.map((r) => r.id));
  return here.filter((r) => !r.parentId || !ids.has(r.parentId)).map((r) => ({ ...r, replies: here.filter((x) => x.parentId === r.id) }));
}
