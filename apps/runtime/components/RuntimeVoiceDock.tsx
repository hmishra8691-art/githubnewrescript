"use client";
import React from "react";
import { VoiceDock } from "@rescript/renderer";

/**
 * TYPE OR SPEAK ON THE PARTICIPANT PAGES (2026-12-10) — the shared dock (renderer VoiceDock.tsx) on the group
 * conversation, the live session, the portal and every other page of the respondent app. A SURVEY QUESTION is left
 * alone (`[data-qid]`): its dictation is a setting of the survey, asks the respondent's consent and is metered
 * (SpeechInput.tsx). Here the browser's own recogniser is used; a browser without one is told so.
 */
export function RuntimeVoiceDock() {
  return <VoiceDock skip="[data-qid], .rs-root, [data-rs-ai-interview]" />;
}
