/**
 * THE SECURITY SECTION'S NAVIGATION AND STATUS — what is shown, without a database or a browser (2026-12-22).
 *
 * The four Security pages used to be reached by three plain text links on the first of them. They are now four
 * cards, the same on every page, each with what it is for and one line of real state. Nothing here is a
 * placeholder: every status is computed from facts the server read (`/api/security/overview`), and a card the
 * reader may not use is not shown at all.
 */

export type SecurityArea = "workspace" | "log" | "members" | "sso";
export type Tone = "ok" | "warn" | "error" | "neutral";

/** What the server read. `workspace` is null for someone who does not administer one: they get their own page only. */
export interface SecurityOverview {
  admin: boolean;
  workspace: null | {
    id: string; name: string;
    sso: null | { mode: "off" | "allowed" | "required"; configured: boolean; testedWithCurrentSettings: boolean; verifiedDomains: number; pendingDomains: number; failingDomains: number; createAccounts: boolean };
    members: null | { total: number; admins: number; deactivated: number; openInvitations: number };
    breakGlass: null | { usable: number };
    /** events marked for attention in the last seven days; null when the log could not be read */
    attention7d: number | null;
  };
  /** the sign-in rules that apply to the reader's account */
  rules: { idleMinutes: number; releaseMinutes: number; maxHours: number; oneSessionAtATime: boolean; twoStep: "admins" | "everyone" | "off"; lockoutAfter: number; lockoutMinutes: number; baselineRole: string | null };
}

export interface SecurityIssue { area: SecurityArea; tone: "warn" | "error"; text: string }

/** What a workspace administrator should look at. Each one is a fact about now, with the page that fixes it. */
export function securityIssues(o: SecurityOverview): SecurityIssue[] {
  const w = o.workspace;
  if (!w) return [];
  const out: SecurityIssue[] = [];
  if (w.sso?.mode === "required" && w.breakGlass && w.breakGlass.usable === 0) {
    out.push({ area: "sso", tone: "error", text: "Single sign-on is required and no break-glass account would work. If your identity provider fails, nobody can sign in." });
  }
  if (w.sso && w.sso.mode !== "off" && w.sso.verifiedDomains === 0) {
    out.push({ area: "sso", tone: "error", text: "Single sign-on is on but no e-mail domain is verified, so it signs nobody in." });
  }
  if (w.sso && w.sso.failingDomains > 0) {
    out.push({ area: "sso", tone: "warn", text: `The DNS record for ${w.sso.failingDomains === 1 ? "a verified domain" : `${w.sso.failingDomains} verified domains`} is missing. Put it back, or single sign-on stops for that domain.` });
  }
  if (w.members && w.members.total > 0 && w.members.admins === 0) {
    out.push({ area: "members", tone: "error", text: "This workspace has no active administrator. Nobody can invite, remove or change its members." });
  } else if (w.members && w.members.total > 1 && w.members.admins === 1) {
    out.push({ area: "members", tone: "warn", text: "This workspace has one administrator. Make a second, so the workspace is not left without one." });
  }
  if (w.attention7d !== null && w.attention7d > 0) {
    out.push({ area: "log", tone: "warn", text: `${w.attention7d} event${w.attention7d === 1 ? "" : "s"} in the security log in the last 7 days ${w.attention7d === 1 ? "is" : "are"} marked for review.` });
  }
  return out;
}

export interface SecurityNavItem {
  area: SecurityArea; href: string; title: string; subtitle: string;
  status: { text: string; tone: Tone };
  active: boolean;
  /** kept from the links these cards replace, so what tested the links tests the cards */
  testid: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function ssoStatus(s: NonNullable<NonNullable<SecurityOverview["workspace"]>["sso"]> | null): SecurityNavItem["status"] {
  if (!s || !s.configured) return { text: "Not set up", tone: "neutral" };
  if (s.mode === "required") return { text: "Required", tone: "ok" };
  if (s.mode === "allowed") return { text: "On", tone: "ok" };
  if (s.verifiedDomains === 0 && s.pendingDomains > 0) return { text: "Waiting for DNS", tone: "warn" };
  if (!s.testedWithCurrentSettings) return { text: "Not tested", tone: "warn" };
  return { text: "Off", tone: "neutral" };
}

/**
 * The cards, in order. Someone who administers no workspace gets the first only: the other three pages would
 * refuse them, and a card that leads to a refusal is a door that does not open.
 */
export function securityNavItems(given: SecurityOverview | null | "own-account-only", active: SecurityArea): SecurityNavItem[] {
  /* "own-account-only": the server could not say anything about the workspace. The reader's own page is still
     theirs; nothing is claimed about the rest. */
  const o: SecurityOverview | null = given === "own-account-only" ? { admin: false, workspace: null, rules: undefined as never } : given;
  const issues = o ? securityIssues(o) : [];
  const worst = issues.some((i) => i.tone === "error") ? "error" : issues.length ? "warn" : "ok";
  const w = o?.workspace ?? null;
  const first: SecurityNavItem = {
    area: "workspace", href: "/security", testid: "security-nav-workspace", active: active === "workspace",
    title: w ? "Workspace security" : "Sign-in & sessions",
    subtitle: w ? "Sign-in rules, what needs attention, and your own sessions" : "Where you are signed in, and the sign-in rules for your account",
    status: !o ? { text: "Loading", tone: "neutral" } : !w ? { text: "Your account", tone: "neutral" }
      : issues.length ? { text: `${issues.length} to review`, tone: worst } : { text: "All clear", tone: "ok" },
  };
  if (!w) return [first];
  const m = w.members;
  return [
    first,
    {
      area: "log", href: "/security/audit", testid: "security-log-link", active: active === "log",
      title: "Security log", subtitle: "Sign-ins, failed attempts, access changes, exports and deletions",
      status: w.attention7d === null ? { text: "Open", tone: "neutral" } : w.attention7d > 0 ? { text: `${w.attention7d} to review`, tone: "warn" } : { text: "Nothing flagged", tone: "ok" },
    },
    {
      area: "members", href: "/security/members", testid: "security-members-link", active: active === "members",
      title: "Workspace members", subtitle: "Who is in the workspace, their roles, invitations and removals",
      status: !m ? { text: "Open", tone: "neutral" }
        : m.openInvitations > 0 ? { text: `${plural(m.total, "member")} · ${m.openInvitations} invited`, tone: "neutral" } : { text: plural(m.total, "member"), tone: "neutral" },
    },
    {
      area: "sso", href: "/security/sso", testid: "security-sso-link", active: active === "sso",
      title: "Single sign-on", subtitle: "Your identity provider, verified domains and who may use a password",
      status: ssoStatus(w.sso),
    },
  ];
}

/** The reader's sign-in rules, as sentences. Numbers come from the policy, never from a constant on the page. */
export function ruleLines(r: SecurityOverview["rules"]): { label: string; value: string }[] {
  const role = r.baselineRole;
  return [
    { label: "Sessions", value: r.oneSessionAtATime ? "One active session per account; signing in elsewhere asks before ending it" : "More than one device at a time" },
    { label: "Idle time", value: `Quiet after ${plural(r.idleMinutes, "minute")}, released after ${plural(r.releaseMinutes, "minute")} without activity` },
    { label: "Longest session", value: `${plural(r.maxHours, "hour")}, however active` },
    { label: "Two-step sign-in", value: r.twoStep === "everyone" ? "Required for everyone" : r.twoStep === "admins" ? "Required for administrators" : "Not required" },
    { label: "Wrong passwords", value: `The account locks for ${plural(r.lockoutMinutes, "minute")} after ${plural(r.lockoutAfter, "failed attempt")}` },
    { label: "Members' baseline role", value: role ? `${role.charAt(0).toUpperCase()}${role.slice(1).replace(/_/g, " ")} on every project in the workspace, unless a member has a role of their own` : "None: members see only what is shared with them" },
  ];
}
