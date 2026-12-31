/**
 * THE QUALITATIVE WORKSPACE AS A STUDY'S LIFECYCLE (2026-12-31).
 *
 * The workspace had nineteen tabs in one row, in the order they were built (Plan, Guide, AI interviews, Booking … and
 * Report last, after Alerts & panels). Nothing said which came first or which belonged together.
 *
 * The same nineteen tools, unchanged, in the five stages a qualitative study goes through. A tool is in exactly one
 * stage; the keys are the ones the address (?qual=), alert links and every test already use, so nothing that points
 * at a tool has moved.
 */
export const QUAL_TABS = [
  { key: "plan", label: "Plan" }, { key: "guide", label: "Guide" }, { key: "ai", label: "AI interviews" }, { key: "booking", label: "Booking" }, { key: "sessions", label: "Sessions" }, { key: "transcripts", label: "Transcripts" },
  { key: "coding", label: "Coding" }, { key: "themes", label: "Themes" }, { key: "analysis", label: "Session analysis" }, { key: "synthesis", label: "Synthesis" }, { key: "board", label: "Board" }, { key: "fromsurvey", label: "From the survey" }, { key: "diary", label: "Diary" }, { key: "double", label: "Double coding" }, { key: "highlights", label: "Highlights" }, { key: "groups", label: "Group sessions" }, { key: "live", label: "Live sessions" }, { key: "alerts", label: "Alerts & panels" }, { key: "report", label: "Report" },
] as const;
export type QualTab = (typeof QUAL_TABS)[number]["key"];

export interface QualStage { key: string; label: string; hint: string; tabs: QualTab[] }

export const QUAL_STAGES: QualStage[] = [
  { key: "planning", label: "Planning", hint: "What the study is for, who to speak to and how — and what the survey's results say should be explored.", tabs: ["plan", "fromsurvey", "board"] },
  { key: "guides", label: "Discussion guides", hint: "The interview or focus-group guide: sections, questions, probes and timings.", tabs: ["guide"] },
  { key: "participants", label: "Participants & booking", hint: "Slots participants book themselves, the panels they come from, and who is told when something happens.", tabs: ["booking", "alerts"] },
  { key: "sessions", label: "Interviews & sessions", hint: "Where the conversations happen: AI-moderated interviews, live video sessions, groups, diaries and the record of each session.", tabs: ["ai", "live", "groups", "diary", "sessions"] },
  { key: "analysis", label: "Transcripts & analysis", hint: "From what was said to what it means: transcripts, coding and its checks, themes, highlights, synthesis and the report.", tabs: ["transcripts", "coding", "double", "themes", "highlights", "analysis", "synthesis", "report"] },
];

export const qualTabLabel = (key: QualTab): string => QUAL_TABS.find((t) => t.key === key)!.label;
export const stageOfQualTab = (key: QualTab): QualStage => QUAL_STAGES.find((s) => s.tabs.includes(key))!;
