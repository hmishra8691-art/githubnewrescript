"use client";
import React from "react";

/**
 * "THE NEXT BUTTON SHOULD REMAIN DISABLED UNTIL THE VIDEO HAS BEEN COMPLETELY
 * WATCHED" (October 2026 review, Video Hotspot / Annotation — Require Complete
 * Video Watch).
 *
 * A question's renderer cannot reach the page's Next button, and a hotspot
 * question's answer is its list of reactions, with no room for a watch record.
 * So a question that must be watched first HOLDS the page: it registers a hold
 * while any of its clips is unfinished and releases it when the last one ends
 * (or cannot play — a respondent must always be able to finish). The Runner
 * provides the context and keeps Next disabled while any hold stands; outside
 * a Runner (the Studio canvas) there is no provider and a hold does nothing.
 *
 * Independent of Required, as the review asked: a question may be optional
 * and still have to be watched, or required and not.
 */
export interface MediaGate {
  hold(id: string, on: boolean, reason?: string): void;
}
export const MediaGateContext = React.createContext<MediaGate | null>(null);

/** Hold the page while `on`; released on unmount, so leaving the page never strands a hold. */
export function useMediaHold(id: string, on: boolean, reason?: string): void {
  const gate = React.useContext(MediaGateContext);
  React.useEffect(() => {
    gate?.hold(id, on, reason);
    return () => gate?.hold(id, false);
  }, [gate, id, on, reason]);
}

/** The Runner's side: the set of holds, and whether Next must wait. */
export function useMediaGateState(): { gate: MediaGate; held: boolean; reason: string | null } {
  const [holds, setHolds] = React.useState<Map<string, string>>(() => new Map());
  const gate = React.useMemo<MediaGate>(() => ({
    hold(id, on, reason) {
      setHolds((cur) => {
        if (on === cur.has(id) && (!on || cur.get(id) === (reason ?? ""))) return cur;
        const next = new Map(cur);
        if (on) next.set(id, reason ?? ""); else next.delete(id);
        return next;
      });
    },
  }), []);
  const first = holds.values().next();
  return { gate, held: holds.size > 0, reason: holds.size ? (first.value || "Please watch the video to the end to continue.") : null };
}

/** media written INTO a question's text (a `<video>` or `<audio>` tag in its HTML), as against a media question's own player */
const INLINE_MEDIA = [".rs-qtext", ".rs-qhtml", ".rs-qinstruction"].flatMap((c) => [`${c} video`, `${c} audio`]).join(", ");

/**
 * "HIDE NEXT UNTIL THE VIDEO ENDS", FOR A VIDEO THAT IS PART OF THE QUESTION'S TEXT (2026-12-08).
 *
 * `requireComplete` already holds the page for the media question types, which own their player. An imported
 * survey more often carries its video as a `<video>` tag in a question's text, with a script that hides Next until
 * it has ended and pulls the respondent back when they drag ahead (about 150 such scripts in 134 real Qualtrics
 * exports). That script cannot run in the script sandbox — it has no media element to listen to — and it does not
 * need to: this is the same hold, on the same gate, found from the question's own markup.
 *
 *   · the hold stands while any clip in the question's text has not ended. When the question's own text has none,
 *     the page's other questions are searched: in Qualtrics the script often sits on a different question from
 *     the video it waits for.
 *   · a clip that cannot play releases its hold — a respondent must always be able to finish.
 *   · `allowSeek: false` returns the respondent to the furthest point they have watched when they seek past it.
 *     Seeking back, pausing and replaying are untouched.
 *   · an embedded player in a frame (YouTube, Vimeo) cannot be observed and holds nothing.
 */
export function useInlineMediaHold(ref: React.RefObject<HTMLElement | null>, questionId: string, opts: { on: boolean; allowSeek: boolean }, deps: React.DependencyList): void {
  const [waiting, setWaiting] = React.useState<"video" | "audio" | null>(null);
  React.useEffect(() => {
    if (!opts.on) { setWaiting(null); return; }
    const card = ref.current?.closest<HTMLElement>(".rs-card") ?? ref.current;
    if (!card) { setWaiting(null); return; }
    let clips = Array.from(card.querySelectorAll<HTMLMediaElement>(INLINE_MEDIA));
    if (!clips.length) clips = Array.from((card.closest<HTMLElement>("[data-rs-page], form, main") ?? card.ownerDocument.body).querySelectorAll<HTMLMediaElement>(INLINE_MEDIA));
    if (!clips.length) { setWaiting(null); return; }
    const done = new Set<HTMLMediaElement>(clips.filter((c) => c.ended));
    const furthest = new Map<HTMLMediaElement, number>();
    const refresh = () => { const left = clips.find((c) => !done.has(c)); setWaiting(left ? (left.tagName === "AUDIO" ? "audio" : "video") : null); };
    const offs: (() => void)[] = [];
    for (const clip of clips) {
      const finish = () => { done.add(clip); refresh(); };
      const progress = () => { if (!clip.seeking) furthest.set(clip, Math.max(furthest.get(clip) ?? 0, clip.currentTime)); };
      const seeking = () => { const max = furthest.get(clip) ?? 0; if (!opts.allowSeek && clip.currentTime > max + 0.75) clip.currentTime = max; };
      clip.addEventListener("ended", finish);
      /* a <source> that fails does not bubble: listen in the capture phase, and count the clip as unplayable only when no source is left */
      const failed = () => { setTimeout(() => { if (clip.error || (clip.networkState === 3 && clip.readyState === 0)) finish(); }, 0); };
      clip.addEventListener("error", failed, true);
      clip.addEventListener("timeupdate", progress);
      clip.addEventListener("seeking", seeking);
      offs.push(() => { clip.removeEventListener("ended", finish); clip.removeEventListener("error", failed, true); clip.removeEventListener("timeupdate", progress); clip.removeEventListener("seeking", seeking); });
      /* not `networkState === NO_SOURCE` here: a clip with <source> children passes through that state while it is choosing one */
      if (clip.error) done.add(clip);
    }
    refresh();
    return () => { for (const off of offs) off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts.on, opts.allowSeek, ref, ...deps]);
  useMediaHold(`inline:${questionId}`, waiting !== null, waiting === "audio" ? "Please listen to the end to continue." : "Please watch the video to the end to continue.");
}
