"use client";
import React from "react";
import { api } from "@/lib/useSession";
import { securityNavItems, type SecurityArea, type SecurityOverview } from "@/lib/securityOverview";

/**
 * THE SECURITY SECTION'S NAVIGATION (2026-12-22).
 *
 * Four cards, the same on each of the four Security pages, in place of three plain text links that lived on the
 * first page only. Each card is a link (it opens in a new tab, can be copied, and works without the script),
 * says what the page is for, and carries one line of state the server computed. The card for the page you are
 * on is marked, to the eye and to a screen reader (`aria-current`).
 *
 * Someone who administers no workspace has one page here and nowhere else to go, so for them there is no
 * navigation to show: a single card pointing at the page it is on would be decoration. The element stays in the
 * page (hidden) so that what waits for it to be ready still can.
 *
 * `onOverview` hands the same facts to the page, so the first page's overview does not ask the server twice.
 */

const ICONS: Record<SecurityArea, React.ReactNode> = {
  /* a shield with a tick */
  workspace: <path d="M12 3 5 6v5.5c0 4.2 2.9 7.8 7 9.5 4.1-1.7 7-5.3 7-9.5V6l-7-3Zm-3 9 2.2 2.2L15.5 10" />,
  /* a page of lines */
  log: <path d="M7 3.5h7.5L19 8v12.5H7v-17Zm7.5 0V8H19M10 12h6m-6 3h6m-6 3h3.5" />,
  /* two people */
  members: <path d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-6 8.5c.5-3 3-5 6-5s5.5 2 6 5M16 11a2.5 2.5 0 1 0-1-4.8m2.5 8.3c1.8.5 3 2 3.5 4.5" />,
  /* a key */
  sso: <><circle cx="8" cy="12" r="3.5" /><path d="M11.5 12H20.5m-3.5 0v2.5m3.5-2.5v2" /></>,
};

export function SecurityNav({ active, onOverview }: { active: SecurityArea; onOverview?: (o: SecurityOverview | null) => void }) {
  const [overview, setOverview] = React.useState<SecurityOverview | null>(null);
  const [failed, setFailed] = React.useState(false);
  const tell = React.useRef(onOverview);
  tell.current = onOverview;

  React.useEffect(() => {
    let live = true;
    void api<SecurityOverview>("/api/security/overview").then((r) => {
      if (!live) return;
      if (r.ok) { setOverview(r.data); tell.current?.(r.data); }
      /* 401 is the session ending: the page's own session handling takes the reader to sign-in */
      else if (r.status !== 401) { setFailed(true); tell.current?.(null); }
    });
    return () => { live = false; };
  }, []);

  /* the server could not say: the reader's own page is still reachable, and nothing is claimed about the rest */
  const items = securityNavItems(failed ? "own-account-only" : overview, active);

  return (
    <nav className="sec-nav" aria-label="Security" data-testid="security-nav" data-ready={overview || failed ? "yes" : "no"} data-count={items.length} hidden={(!!overview || failed) && items.length < 2}>
      {items.map((i) => (
        <a key={i.area} href={i.href} className={`sec-card${i.active ? " active" : ""}`} aria-current={i.active ? "page" : undefined} data-testid={i.testid} data-area={i.area}>
          <span className="sec-card-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{ICONS[i.area]}</svg>
          </span>
          <span className="sec-card-body">
            <span className="sec-card-title">{i.title}</span>
            <span className="sec-card-sub">{i.subtitle}</span>
            <span className={`sec-card-status tone-${i.status.tone}`} data-testid="security-nav-status">
              <span className="sec-card-dot" aria-hidden="true" />{i.status.text}
            </span>
          </span>
        </a>
      ))}
    </nav>
  );
}
