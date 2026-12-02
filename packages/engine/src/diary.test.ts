import { test } from "node:test";
import assert from "node:assert/strict";
import { PortalDiary } from "@rescript/schema";
import { checkDiaryPlan, diaryDay, diaryGrid, diaryReminders, diaryStartParams, diaryState, tasksOn } from "./diary.js";

const plan = PortalDiary.parse({ days: 5, timezone: "UTC", graceHours: 12, tasks: [
  { id: "meal", title: "Photograph your main meal", needs: ["photo", "text"] },
  { id: "shop", title: "Film your shop", days: [2, 4], needs: ["video"] },
] });
const at = (s: string) => Date.parse(s);
const done = (s: string) => ({ status: "complete", completedAt: s });
const START = "2026-03-02T09:00:00Z";

test("before anyone begins, the first entry starts the diary", () => {
  const s = diaryState(plan, null, [], at("2026-03-02T09:00:00Z"));
  assert.equal(s.started, false);
  assert.equal(s.entryFor, 1);
  assert.equal(s.compliance, null);
  assert.deepEqual(s.days.map((d) => d.status), ["open", "upcoming", "upcoming", "upcoming", "upcoming"]);
});

test("tasks fall on their days", () => {
  assert.deepEqual(tasksOn(plan, 1).map((t) => t.id), ["meal"]);
  assert.deepEqual(tasksOn(plan, 2).map((t) => t.id), ["meal", "shop"]);
  const s = diaryState(plan, START, [done("2026-03-02T10:00:00Z")], at("2026-03-03T08:00:00Z"));
  assert.deepEqual(diaryStartParams(plan, s), { DIARY_DAY: "2", DIARY_TASKS: "meal,shop" });
});

test("one entry a day: done today, nothing more to enter until tomorrow", () => {
  const s = diaryState(plan, START, [done("2026-03-02T10:00:00Z")], at("2026-03-02T20:00:00Z"));
  assert.equal(s.today, 1);
  assert.equal(s.days[0].status, "done");
  assert.equal(s.entryFor, null);
  assert.match(s.reason!, /next one opens tomorrow/);
  assert.equal(s.nextOpensAt, "2026-03-03T00:00:00.000Z");
  assert.deepEqual(diaryStartParams(plan, s), {});
});

test("a missed day can be made up inside the grace period, and counts as late", () => {
  /* day 2 skipped; it is 08:00 on day 3, within 12 h of day 2's end */
  const a = [done("2026-03-02T10:00:00Z")];
  const morning = diaryState(plan, START, a, at("2026-03-04T08:00:00Z"));
  assert.equal(morning.days[1].status, "grace");
  assert.equal(morning.entryFor, 3, "today's entry comes first");
  /* today's entry made, then a second one the same morning makes up day 2 */
  const two = [...a, done("2026-03-04T08:10:00Z"), done("2026-03-04T08:30:00Z")];
  const s = diaryState(plan, START, two, at("2026-03-04T09:00:00Z"));
  assert.deepEqual(s.days.map((d) => d.status), ["done", "late", "done", "upcoming", "upcoming"]);
  assert.equal(s.late, 1);
  assert.equal(s.compliance, 100);
});

test("after the grace period a day is missed for good, and an extra entry counts for nothing", () => {
  const a = [done("2026-03-02T10:00:00Z"), done("2026-03-04T14:00:00Z"), done("2026-03-04T15:00:00Z")];
  const s = diaryState(plan, START, a, at("2026-03-04T16:00:00Z"));
  assert.deepEqual(s.days.map((d) => d.status), ["done", "missed", "done", "upcoming", "upcoming"]);
  assert.equal(s.extra, 1);
  assert.equal(s.missed, 1);
  assert.equal(s.compliance, 67);
});

test("the day is decided by when the entry was completed, in the study's timezone", () => {
  const ist = PortalDiary.parse({ ...plan, timezone: "Asia/Kolkata" });
  /* 20:00 UTC on 2 March is 01:30 on 3 March in India: day 2 */
  assert.equal(diaryDay(ist, "2026-03-02T09:00:00Z", "2026-03-02T20:00:00Z"), 2);
  assert.equal(diaryDay(plan, "2026-03-02T09:00:00Z", "2026-03-02T20:00:00Z"), 1);
  const s = diaryState(ist, START, [], at("2026-03-02T09:00:00Z"));
  assert.equal(s.days[0].opensAt, "2026-03-01T18:30:00.000Z");
});

test("a diary day can begin at 4 am, so a 1 am entry belongs to the evening before", () => {
  const late = PortalDiary.parse({ ...plan, dayStartsAt: 4 });
  assert.equal(diaryDay(late, START, "2026-03-03T01:00:00Z"), 1);
  assert.equal(diaryDay(late, START, "2026-03-03T04:00:00Z"), 2);
});

test("days keep their local start across a clock change", () => {
  const ny = PortalDiary.parse({ ...plan, timezone: "America/New_York" });
  /* clocks go forward on 8 March 2026 */
  const s = diaryState(ny, "2026-03-07T15:00:00Z", [], at("2026-03-07T15:00:00Z"));
  assert.equal(s.days[0].opensAt, "2026-03-07T05:00:00.000Z");
  assert.equal(s.days[1].opensAt, "2026-03-08T05:00:00.000Z");
  assert.equal(s.days[2].opensAt, "2026-03-09T04:00:00.000Z");
});

test("when the diary has ended it says what was made and what was missed", () => {
  const a = [done("2026-03-02T10:00:00Z"), done("2026-03-03T10:00:00Z"), done("2026-03-06T10:00:00Z")];
  const s = diaryState(plan, START, a, at("2026-03-09T10:00:00Z"));
  assert.equal(s.over, true);
  assert.equal(s.today, null);
  assert.equal(s.entryFor, null);
  assert.equal(s.done, 3);
  assert.equal(s.missed, 2);
  assert.equal(s.compliance, 60);
  assert.match(s.sentence, /3 of 5 entries made, 2 missed/);
});

test("the last day can still be made up the morning after", () => {
  const s = diaryState(plan, START, [], at("2026-03-07T06:00:00Z"));
  assert.equal(s.over, false);
  assert.equal(s.entryFor, 5);
  assert.equal(s.days[4].status, "grace");
});

test("an unfinished attempt is not an entry", () => {
  const s = diaryState(plan, START, [{ status: "in_progress", completedAt: null }], at("2026-03-02T12:00:00Z"));
  assert.equal(s.days[0].status, "open");
  assert.equal(s.entryFor, 1);
});

test("the plan check names what would stop it running", () => {
  assert.deepEqual(checkDiaryPlan(plan), []);
  const bad = PortalDiary.parse({ days: 3, timezone: "Mars/Olympus", tasks: [{ id: "a", title: "A", days: [1, 5] }, { id: "a", title: "B", days: [1], needs: [] }] });
  const out = checkDiaryPlan(bad, { maxAttempts: 1 });
  assert.ok(out.some((x) => /share the id/.test(x)));
  assert.ok(out.some((x) => /after the diary's last day/.test(x)));
  assert.ok(out.some((x) => /asks for nothing/.test(x)));
  assert.ok(out.some((x) => /Day 2 has no task/.test(x)));
  assert.ok(out.some((x) => /not a time zone/.test(x)));
  assert.ok(out.some((x) => /raise the attempts to at least 3/.test(x)));
  assert.ok(checkDiaryPlan(plan, { allowRetake: false }).some((x) => /stop after day 1/.test(x)));
  assert.deepEqual(checkDiaryPlan(plan, { allowRetake: false, maxAttempts: 9 }), []);
});

test("the researcher's grid counts who kept up", () => {
  const people = [
    { id: "p1", label: "P1", start: START, attempts: [done("2026-03-02T10:00:00Z"), done("2026-03-03T10:00:00Z")] },
    { id: "p2", label: "P2", start: START, attempts: [done("2026-03-02T10:00:00Z")] },
    { id: "p3", label: "P3", start: null, attempts: [] },
  ];
  const g = diaryGrid(plan, people, at("2026-03-04T18:00:00Z"));
  assert.deepEqual(g.rows[0].days, ["done", "done", "open", "upcoming", "upcoming"]);
  assert.deepEqual(g.rows[1].days, ["done", "missed", "open", "upcoming", "upcoming"]);
  assert.deepEqual(g.rows[2].days, ["upcoming", "upcoming", "upcoming", "upcoming", "upcoming"]);
  assert.deepEqual(g.byDay[1], { day: 2, made: 1, missed: 1, open: 0 });
  assert.equal(g.summary.started, 2);
  assert.equal(g.summary.keptUp, 1);
  assert.equal(g.rows[1].compliance, 50);
});

test("reminders: after the reminder hour, once a day, and never for a day already entered", () => {
  const people = [
    { id: "p1", label: "P1", start: START, attempts: [done("2026-03-02T10:00:00Z")] },
    { id: "p2", label: "P2", start: START, attempts: [done("2026-03-02T10:00:00Z"), done("2026-03-03T09:00:00Z")] },
    { id: "p3", label: "P3", start: null, attempts: [] },
  ];
  assert.deepEqual(diaryReminders(plan, people, at("2026-03-03T12:00:00Z")), [], "before 18:00");
  const due = diaryReminders(plan, people, at("2026-03-03T18:30:00Z"));
  assert.deepEqual(due, [{ id: "p1", day: 2, key: "diary:p1:2", makeUp: false }]);
  assert.deepEqual(diaryReminders(plan, [{ ...people[0], remindedDays: [2] }], at("2026-03-03T19:00:00Z")), []);
});
