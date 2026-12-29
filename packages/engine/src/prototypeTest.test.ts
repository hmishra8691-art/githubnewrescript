import { test } from "node:test";
import assert from "node:assert/strict";
import { prototypeOf, protoLinkAt, protoShortest, protoResult, protoColumns, lintPrototype, protoGiveUpLabelOf, siteAnswerOf, siteProblems, siteColumns, siteUrlConfirms, lintSiteTask, siteUrlOf } from "./prototypeTest.js";

/* home → (basket | help);  basket → checkout;  help → home;  checkout is the goal. The shortest way is home, basket, checkout. */
const SCREENS = [
  { code: "home", name: "Home", imageUrl: "https://example.org/home.png", links: [{ x: 70, y: 5, w: 20, h: 10, to: "basket" }, { x: 5, y: 5, w: 20, h: 10, to: "help" }, { x: 72, y: 6, w: 5, h: 5, to: "basket" }] },
  { code: "basket", name: "Basket", imageUrl: "https://example.org/basket.png", links: [{ x: 60, y: 80, w: 30, h: 12, to: "checkout" }] },
  { code: "help", name: "Help", imageUrl: "https://example.org/help.png", links: [{ x: 0, y: 0, w: 15, h: 8, to: "home" }] },
  { code: "checkout", name: "Checkout", imageUrl: "https://example.org/checkout.png", links: [] },
];
const q = (extra: Record<string, unknown> = {}) => ({ code: "P1", settings: { screens: SCREENS, protoGoals: ["checkout"], ...extra } } as never);
const p = prototypeOf(q());
const A = (path: string[], clicks: { s: string; x: number; y: number; to?: string }[], extra: Record<string, unknown> = { done: true }) => ({ h: p.hash, path, clicks, t: 14.26, ...extra });
const C = (s: string, to?: string, x = 50, y = 50) => ({ s, x, y, ...(to ? { to } : {}) });

test("the prototype is cleaned: links must be inside the picture and lead to another screen that exists", () => {
  assert.deepEqual(p.screens.map((s) => [s.code, s.links.length]), [["home", 3], ["basket", 1], ["help", 1], ["checkout", 0]]);
  assert.equal(p.start, "home"); assert.deepEqual(p.goals, ["checkout"]);
  const messy = prototypeOf({ settings: { screens: [{ code: "a", name: "A", links: [{ x: 90, y: 90, w: 50, h: 50, to: "b" }, { x: 1, y: 1, w: 5, h: 5, to: "ghost" }, { x: 1, y: 1, w: 5, h: 5, to: "a" }, { x: 1, y: 1, w: 0, h: 5, to: "b" }] }, { code: "b" }, { code: "a", name: "again" }, { code: "bad code" }], protoStart: "b", protoGoals: ["b", "a", "ghost"] } } as never);
  assert.deepEqual(messy.screens.map((s) => s.code), ["a", "b"]);
  assert.deepEqual(messy.byCode.get("a")!.links, [{ x: 90, y: 90, w: 10, h: 10, to: "b" }], "a link is cut at the picture's edge; the others lead nowhere");
  assert.equal(messy.start, "b"); assert.deepEqual(messy.goals, ["a"], "the start screen is not a goal");
  assert.notEqual(prototypeOf(q({ protoGoals: ["basket"] })).hash, p.hash, "another goal is another prototype");
  assert.equal(protoGiveUpLabelOf(q()), "I can't do this"); assert.equal(protoGiveUpLabelOf(q({ protoGiveUp: false })), "");
});

test("a click is on a link or it is a misclick; of two links, the smaller", () => {
  const home = p.byCode.get("home")!;
  assert.equal(protoLinkAt(home, 80, 10)!.to, "basket");
  assert.deepEqual(protoLinkAt(home, 74, 8), home.links[2], "the small link inside the big one");
  assert.equal(protoLinkAt(home, 50, 50), null);
  assert.equal(protoLinkAt(p.byCode.get("checkout")!, 10, 10), null);
});

test("the shortest way to a goal, and whether there is one", () => {
  assert.equal(protoShortest(p), 3);
  assert.equal(protoShortest(prototypeOf(q({ protoGoals: ["basket", "checkout"] }))), 2);
  assert.equal(protoShortest(prototypeOf(q({ protoGoals: [] }))), null);
  assert.equal(protoShortest(prototypeOf(q({ protoStart: "checkout", protoGoals: ["home"] }))), null, "checkout has no way out");
});

test("the outcomes: direct success, indirect by a detour or by a misclick, stopped elsewhere, gave up", () => {
  const direct = protoResult(q(), A(["home", "basket", "checkout"], [C("home", "basket"), C("basket", "checkout")]));
  assert.deepEqual([direct.outcome, direct.success, direct.direct, direct.screens, direct.clicks, direct.misclicks, direct.seconds, direct.first, direct.last], ["direct_success", true, true, 3, 2, 0, 14.3, "basket", "checkout"]);
  const detour = protoResult(q(), A(["home", "help", "home", "basket", "checkout"], [C("home", "help"), C("help", "home"), C("home", "basket"), C("basket", "checkout")]));
  assert.deepEqual([detour.outcome, detour.direct, detour.first], ["indirect_success", false, "help"]);
  const slip = protoResult(q(), A(["home", "basket", "checkout"], [C("home"), C("home", "basket"), C("basket", "checkout")]));
  assert.deepEqual([slip.outcome, slip.misclicks, slip.first], ["indirect_success", 1, ""], "the shortest path, but with a click that hit nothing");
  assert.equal(protoResult(q(), A(["home", "help"], [C("home", "help")], { gaveUp: true })).outcome, "gave_up");
  /* with no goal the respondent says when they are done: it ended, on some screen */
  const open = prototypeOf(q({ protoGoals: [] }));
  const ended = protoResult(q({ protoGoals: [] }), { ...A(["home", "basket"], [C("home", "basket")]), h: open.hash });
  assert.deepEqual([ended.outcome, ended.success, ended.last], ["ended", false, "basket"]);
  /* not yet ended is not an answer; an earlier prototype's answer is stale */
  assert.equal(protoResult(q(), { h: p.hash, path: ["home"], clicks: [] }).answered, false);
  assert.deepEqual([protoResult(q(), { ...A(["home"], []), h: "0badc0de" }).stale, protoResult(q(), "x").answered], [true, false]);
});

test("the data file", () => {
  assert.deepEqual(protoColumns(q(), "P1", A(["home", "help", "home", "basket", "checkout"], [C("home", "help"), C("help", "home"), C("home"), C("home", "basket"), C("basket", "checkout")])),
    { P1_STALE: 0, P1_OUTCOME: "indirect_success", P1_SUCCESS: 1, P1_DIRECT: 0, P1_LAST: "Checkout", P1_FIRST: "Help", P1_SCREENS: 5, P1_CLICKS: 5, P1_MISCLICKS: 1, P1_SECONDS: 14.3, P1_PATH: "home help home basket checkout", P1_MISSES: "home:1" });
  assert.equal(protoColumns(q(), "P1", A(["home"], [C("home")], { gaveUp: true })).P1_FIRST, "(misclick)");
  assert.deepEqual(protoColumns(q(), "P1", undefined), {});
  assert.deepEqual(protoColumns(q(), "P1", { ...A(["home"], []), h: "0badc0de" }), { P1_STALE: 1 });
  const open = q({ protoGoals: [] });
  const cols = protoColumns(open, "P1", { ...A(["home", "basket"], [C("home", "basket")]), h: prototypeOf(open).hash });
  assert.equal(cols.P1_OUTCOME, "ended"); assert.ok(!("P1_SUCCESS" in cols));
});

test("set-up problems are named", () => {
  assert.deepEqual(lintPrototype(q()), []);
  assert.match(lintPrototype(q({ screens: [SCREENS[0]] }))[0], /at least two screens/);
  assert.match(lintPrototype(q({ protoGoals: [] }))[0], /no goal screen is marked/);
  assert.match(lintPrototype(q({ protoStart: "checkout", protoGoals: ["home"] })).join(" | "), /no goal screen can be reached.*Home, Basket, Help cannot be reached/);
  const bad = lintPrototype(q({ screens: [{ ...SCREENS[0], links: [...SCREENS[0].links, { x: 1, y: 1, w: 5, h: 5, to: "ghost" }] }, { ...SCREENS[1], imageUrl: "" }, SCREENS[2], SCREENS[3]] }));
  assert.match(bad.join(" | "), /Basket has no picture.*1 link leads nowhere/);
});

/* ------------------------------------------------------------ website task */
const site = (extra: Record<string, unknown> = {}, required = true) => ({ code: "W1", required, settings: { siteUrl: "https://example.org/shop", ...extra } } as never);

test("website task: the answer, what is required of it, and what the pasted address can confirm", () => {
  assert.deepEqual(siteAnswerOf({ opened: 2, away: 41.26, outcome: "done", url: " https://example.org/order/confirmed ", t: 55 }), { opened: 2, away: 41.3, outcome: "done", url: "https://example.org/order/confirmed", t: 55 });
  assert.equal(siteAnswerOf({ opened: 1, away: 3 }), null, "opening the site is not an answer");
  assert.match(siteProblems(site(), undefined)[0], /try the task, then say whether you finished it — or choose “I couldn't do it”/);
  assert.deepEqual(siteProblems(site({}, false), undefined), []);
  assert.match(siteProblems(site(), { opened: 0, away: 0, outcome: "done" })[0], /open the website and try the task/);
  assert.deepEqual(siteProblems(site(), { opened: 0, away: 0, outcome: "gave_up" }), [], "giving up needs nothing more");
  assert.match(siteProblems(site({ siteAskUrl: true }), { opened: 1, away: 20, outcome: "done" })[0], /paste the address/);
  const a = siteAnswerOf({ opened: 1, away: 20, outcome: "done", url: "https://example.org/Order/Confirmed?id=7" });
  assert.equal(siteUrlConfirms(site({ siteSuccess: "/order/confirmed" }), a), true);
  assert.equal(siteUrlConfirms(site({ siteSuccess: "/thanks" }), a), false);
  assert.equal(siteUrlConfirms(site(), a), null, "no success address set: it cannot be told");
});

test("website task: the data file says what was observed and what was only said", () => {
  assert.deepEqual(siteColumns(site(), "W1", { opened: 1, away: 32, outcome: "done", t: 40 }), { W1_OUTCOME: "done", W1_DONE: 1, W1_OPENED: 1, W1_AWAY_SECONDS: 32, W1_SECONDS: 40 });
  assert.deepEqual(siteColumns(site({ siteAskUrl: true, siteSuccess: "/confirmed" }), "W1", { opened: 1, away: 32, outcome: "done", url: "https://example.org/basket", t: 40 }),
    { W1_OUTCOME: "done", W1_DONE: 1, W1_OPENED: 1, W1_AWAY_SECONDS: 32, W1_SECONDS: 40, W1_URL: "https://example.org/basket", W1_URL_OK: 0 });
  assert.deepEqual(siteColumns(site(), "W1", undefined), {});
  assert.equal(siteUrlOf(site({ siteUrl: "http://example.org" })), "", "only https is opened");
  assert.match(lintSiteTask(site({ siteUrl: "example.org" }))[0], /must start with https/);
  assert.match(lintSiteTask(site({ siteUrl: "" }))[0], /give the address/);
  assert.match(lintSiteTask(site({ siteSuccess: "/done" }))[0], /success address is set but the respondent is not asked/);
  assert.deepEqual(lintSiteTask(site({ siteSuccess: "/done", siteAskUrl: true })), []);
});
