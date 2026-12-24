"use client";
import React from "react";
import { PLACE_COOKIE, readParam, rememberPlace, withParam, withTab } from "@/lib/nav/place";

/**
 * THE ADDRESS KEEPS THE PLACE (lib/nav/place.ts says how). These are the browser halves:
 *
 *   useUrlParam / useSubTab   a piece of screen state that lives in the address: read from it when the screen
 *                             opens, written to it when it changes (replacing the entry, so Back leaves the tool
 *                             and does not step through every view looked at), re-read when Back/Forward is used
 *   goToTab                   choosing a tool: a NEW history entry, so Back returns to the tool before
 *   savePlace                 remember this survey's place for the next time it is opened with a bare address
 */

const here = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

/** Remember where this person is in this survey (a cookie the survey page reads on the server). Only inside a survey. */
export function savePlace(): void {
  if (typeof document === "undefined") return;
  const m = /^\/studio\/([^/]+)/.exec(window.location.pathname);
  if (!m) return;
  try {
    const now = document.cookie.split("; ").find((c) => c.startsWith(`${PLACE_COOKIE}=`))?.slice(PLACE_COOKIE.length + 1) ?? null;
    document.cookie = `${PLACE_COOKIE}=${rememberPlace(now, decodeURIComponent(m[1]), window.location.search)}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
  } catch { /* cookies switched off: the address still keeps the place for a refresh */ }
}

/** Put one parameter into the address without adding a history entry. `null` removes it. */
export function writeUrlParam(key: string, value: string | null): void {
  if (typeof window === "undefined") return;
  const url = `${window.location.pathname}${withParam(window.location.search, key, value)}${window.location.hash}`;
  if (url !== here()) window.history.replaceState(window.history.state, "", url);
  savePlace();
}

/** Choose a tool: a new history entry (unless the address already says so), and the old tool's view is dropped. */
export function goToTab(tab: string, fallback: string): void {
  if (typeof window === "undefined") return;
  const cur = new URLSearchParams(window.location.search).get("tab");
  if (cur !== tab && !(cur === null && tab === fallback)) window.history.pushState(window.history.state, "", `${window.location.pathname}${withTab(window.location.search, tab)}${window.location.hash}`);
  savePlace();
}

/** State that lives in the address under `key`. The fallback is not written (a plain address means the first view). */
export function useUrlParam<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (v: T) => void] {
  const [value, setValue] = React.useState<T>(() => (typeof window === "undefined" ? fallback : readParam(window.location.search, key, allowed, fallback)));
  const list = React.useRef(allowed); list.current = allowed;
  React.useEffect(() => {
    const onPop = () => setValue(readParam(window.location.search, key, list.current, fallback));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [key, fallback]);
  const set = React.useCallback((v: T) => { setValue(v); writeUrlParam(key, v === fallback ? null : v); }, [key, fallback]);
  return [value, set];
}
/** The view inside the current tool (`?sub=`). One at a time: only the tool on screen has one. */
export const useSubTab = <T extends string>(allowed: readonly T[], fallback: T) => useUrlParam<T>("sub", allowed, fallback);
