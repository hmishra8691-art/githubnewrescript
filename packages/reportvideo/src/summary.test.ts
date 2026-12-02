import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { summaryCutFitted, type StoryReport } from "@rescript/analytics/story";
import { loadReportFonts, planVideo, renderSegment, probe } from "./index.js";

/*
 * R12 — the two-minute summary goes through the story video renderer as it is: the cut is planned within its length,
 * and a quote card (a scene the cut adds) is drawn and encoded like any other scene.
 */
const FONT_DIR = fileURLToPath(new URL("../../../apps/studio/public/report-fonts/", import.meta.url));
const fonts = loadReportFonts(FONT_DIR);
const fixtureUrl = new URL("../../analytics/dist/story/fixture.js", import.meta.url).href;

test("the cut plans as a video inside its length, and a quote card renders", async () => {
  const { planStory } = (await import(fixtureUrl)) as { planStory: () => StoryReport };
  const cut = summaryCutFitted(planStory(), fonts.measurer, { clips: [{ excerptId: "e1", quote: "It was simply too expensive for me.", consent: { recording: false } }] });
  const plan = planVideo(cut.report, fonts);
  assert.equal(plan.segments.length, cut.report.scenes.length);
  assert.ok(plan.total <= 120.5, `${plan.total} s`);
  assert.equal(plan.pacingNote, undefined, "the renderer does not have to say it ran over");
  assert.equal(plan.narration, true);
  assert.ok(plan.subtitles && plan.subtitles.includes("Participant 1 said: It was simply too expensive for me."));
  const i = plan.segments.findIndex((s) => s.sceneId === "quote-e1");
  assert.ok(i > 0);
  const seg = await renderSegment(plan, i, fonts);
  assert.ok(seg.bytes.length > 2000 && seg.frames > 0);
  const dir = mkdtempSync(join(tmpdir(), "summary-test-"));
  try {
    const f = join(dir, "q.mp4"); writeFileSync(f, seg.bytes);
    const info = await probe(f);
    assert.ok(Math.abs((info.duration ?? 0) - plan.segments[i].timing.total) < 0.3, `${info.duration} vs ${plan.segments[i].timing.total}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
