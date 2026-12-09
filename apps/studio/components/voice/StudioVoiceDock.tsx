"use client";
import React from "react";
import { usePathname } from "next/navigation";
import { VoiceDock } from "@rescript/renderer";

/**
 * THE STUDIO'S MICROPHONE ON EVERY TEXT FIELD (2026-12-10) — the shared dock (renderer VoiceDock.tsx), mounted once
 * in the root layout. Where the browser has no recogniser of its own, and the page belongs to a project, a short
 * recording goes through the Studio's own speech-to-text (`/api/ai/transcribe`, metered to that project — the route
 * the Intelligent mode microphone uses). A survey preview's questions are left to their own dictation.
 */
export function StudioVoiceDock() {
  const path = usePathname() ?? "";
  const surveyId = /^\/(?:studio|analytics)\/([^/?#]+)/.exec(path)?.[1] ?? null;
  const serverDictate = React.useMemo(() => !surveyId ? undefined : async (clip: Blob, o: { language: string; durationMs: number }) => {
    const form = new FormData();
    form.append("audio", clip, "dictation.webm");
    form.append("surveyId", surveyId);
    if (o.language) form.append("language", o.language.split("-")[0]);
    const r = await fetch("/api/ai/transcribe", { method: "POST", body: form });
    if (!r.ok) return null;
    const d = (await r.json().catch(() => null)) as { ok?: boolean; text?: string } | null;
    return d?.ok ? (d.text ?? "") : null;
  }, [surveyId]);
  return <VoiceDock skip="[data-qid], .rs-root" serverDictate={serverDictate} />;
}
