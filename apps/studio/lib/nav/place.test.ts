import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_PLACES, openTarget, parsePlaces, placeOf, readParam, rememberPlace, withParam, withTab } from "./place.ts";

test("choosing a tool writes it to the address and drops the view that belonged to the old tool; everything else in the address stays", () => {
  assert.equal(withTab("", "quotas"), "?tab=quotas");
  assert.equal(withTab("?tab=questions&mode=intelligent", "quotas"), "?tab=quotas&mode=intelligent");
  assert.equal(withTab("?tab=quotas&sub=logic&qual=ai&x=1", "data"), "?tab=data&x=1");
  assert.equal(withTab("?overview=1", "flow"), "?tab=flow");
  assert.equal(withParam("?tab=quotas", "sub", "logic"), "?tab=quotas&sub=logic");
  assert.equal(withParam("?tab=quotas&sub=logic", "sub", null), "?tab=quotas");
  assert.equal(withParam("?tab=quotas&sub=logic", "sub", ""), "?tab=quotas");
});

test("a place is read from the address, and a value the screen does not know is the default, not an error", () => {
  assert.equal(readParam("?tab=quotas&sub=logic", "sub", ["dashboard", "logic"] as const, "dashboard"), "logic");
  assert.equal(readParam("?sub=nonsense", "sub", ["dashboard", "logic"] as const, "dashboard"), "dashboard");
  assert.equal(readParam("", "sub", ["dashboard", "logic"] as const, "dashboard"), "dashboard");
  assert.equal(placeOf("?tab=quotas&sub=logic&mode=studio&utm=x&token=secret"), "tab=quotas&sub=logic&mode=studio", "only the parts that are a place are kept");
  assert.equal(placeOf("?sub=logic"), "", "a view with no tool is not a place");
  assert.equal(placeOf("?tab=<script>"), "");
});

test("the last place is remembered per survey, the most recent kept, and the list cannot grow without end", () => {
  let c = rememberPlace(null, "s1", "?tab=quotas&sub=logic");
  c = rememberPlace(c, "s2", "?tab=data");
  c = rememberPlace(c, "s1", "?tab=flow");
  assert.deepEqual(parsePlaces(c), [["s2", "tab=data"], ["s1", "tab=flow"]]);
  for (let i = 0; i < MAX_PLACES + 5; i++) c = rememberPlace(c, `x${i}`, "?tab=questions");
  assert.equal(parsePlaces(c).length, MAX_PLACES);
  assert.ok(!parsePlaces(c).some(([id]) => id === "s1"), "the least recently used are forgotten");
  assert.deepEqual(parsePlaces(rememberPlace(c, "x9", "")).some(([id]) => id === "x9"), false, "an address with no place forgets the survey");
  for (const bad of [null, "", "not json", "%7B%7D", encodeURIComponent(JSON.stringify([["s1"], [1, 2], ["s 1", "tab=a"], ["ok", "tab=a&sub=b"], ["ok", "tab=z"]]))]) assert.ok(Array.isArray(parsePlaces(bad)));
  assert.deepEqual(parsePlaces(encodeURIComponent(JSON.stringify([["s1"], [1, 2], ["s 1", "tab=a"], ["ok", "tab=a&sub=b"], ["ok", "tab=z"], ["evil", "tab=x&next=//evil.example"]]))), [["ok", "tab=a&sub=b"], ["evil", "tab=x"]]);
});

test("opening a survey: a named tool is that tool, the overview is asked for by name, and a bare address goes straight to where the person last worked", () => {
  const cookie = rememberPlace(rememberPlace(null, "s1", "?tab=quotas&sub=logic"), "s2", "?tab=exits");
  assert.deepEqual(openTarget("s1", { tab: "data" }, cookie), { kind: "tool" });
  assert.deepEqual(openTarget("s1", { mode: "intelligent" }, cookie), { kind: "tool" });
  assert.deepEqual(openTarget("s1", { overview: "1" }, cookie), { kind: "overview" });
  assert.deepEqual(openTarget("s1", {}, cookie), { kind: "redirect", to: "/studio/s1?tab=quotas&sub=logic" });
  assert.deepEqual(openTarget("s2", undefined, cookie), { kind: "redirect", to: "/studio/s2?tab=exits" });
  assert.deepEqual(openTarget("s3", {}, cookie), { kind: "redirect", to: "/studio/s3?tab=questions" }, "a survey never opened here: Programming → Questions, with no screen in between");
  assert.deepEqual(openTarget("s3", {}, "garbage"), { kind: "redirect", to: "/studio/s3?tab=questions" });
  assert.deepEqual(openTarget("s1", { tab: ["a", "b"] }, null), { kind: "redirect", to: "/studio/s1?tab=questions" }, "a repeated parameter is not a tool");
  const hostile = encodeURIComponent(JSON.stringify([["s1", "tab=x&sub=https://evil.example"]]));
  assert.deepEqual(openTarget("s1", {}, hostile), { kind: "redirect", to: "/studio/s1?tab=x" }, "nothing from the cookie can add an address");
});
