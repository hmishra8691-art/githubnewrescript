import { test } from "node:test";
import assert from "node:assert/strict";
import { bodyVerdict, isFileRoute, readBodyLimits, tooLargeBody } from "./bodyLimit.js";

const MB = 1024 * 1024;

test("limits: 10 MB and 200 MB by default, per app, and either can be changed or switched off", () => {
  assert.deepEqual(readBodyLimits({}, "STUDIO"), { ordinaryBytes: 10 * MB, fileBytes: 200 * MB });
  assert.deepEqual(readBodyLimits({ STUDIO_MAX_BODY_MB: "2", STUDIO_MAX_FILE_BODY_MB: "off" }, "STUDIO"), { ordinaryBytes: 2 * MB, fileBytes: null });
  assert.deepEqual(readBodyLimits({ STUDIO_MAX_BODY_MB: "2" }, "RUNTIME"), { ordinaryBytes: 10 * MB, fileBytes: 200 * MB }, "another app's setting is not read");
  assert.equal(readBodyLimits({ RUNTIME_MAX_BODY_MB: "nonsense" }, "RUNTIME").ordinaryBytes, 10 * MB);
  assert.equal(readBodyLimits({ RUNTIME_MAX_BODY_MB: "0" }, "RUNTIME").ordinaryBytes, null);
  assert.equal(readBodyLimits({ RUNTIME_MAX_BODY_MB: "0.5" }, "RUNTIME").ordinaryBytes, MB / 2);
});

test("an ordinary request over the ceiling is refused; at the ceiling it passes; reads are never judged", () => {
  const l = readBodyLimits({}, "STUDIO");
  assert.deepEqual(bodyVerdict(l, { method: "POST", pathname: "/api/surveys/x/draft", contentLength: String(10 * MB) }), { allowed: true });
  assert.deepEqual(bodyVerdict(l, { method: "POST", pathname: "/api/surveys/x/draft", contentLength: String(10 * MB + 1) }), { allowed: false, limitBytes: 10 * MB, declaredBytes: 10 * MB + 1 });
  assert.equal(bodyVerdict(l, { method: "PATCH", pathname: "/api/copilot/turn", contentLength: String(50 * MB) }).allowed, false);
  assert.equal(bodyVerdict(l, { method: "GET", pathname: "/api/copilot/turn", contentLength: String(50 * MB) }).allowed, true);
});

test("routes that receive files get the larger ceiling, and it still holds", () => {
  const l = readBodyLimits({}, "STUDIO");
  for (const p of ["/api/import/analyze", "/api/surveys/x/import-data", "/api/surveys/x/qual/recordings/chunk", "/api/ai/transcribe", "/api/copilot/documents", "/api/localization/import", "/api/session/dictate", "/api/live/media/upload", "/api/surveys/x/brand-guide"]) {
    assert.equal(isFileRoute(p), true, p);
    assert.equal(bodyVerdict(l, { method: "POST", pathname: p, contentLength: String(150 * MB) }).allowed, true, p);
    assert.equal(bodyVerdict(l, { method: "POST", pathname: p, contentLength: String(201 * MB) }).allowed, false, p);
  }
  for (const p of ["/api/session/save", "/api/surveys/x/draft", "/api/important", "/api/mediator"]) assert.equal(isFileRoute(p), false, p);
});

test("no declared length, or one that is not a number, is let through — the limit of what middleware can know", () => {
  const l = readBodyLimits({}, "RUNTIME");
  for (const contentLength of [null, "", "abc", "-5"]) assert.equal(bodyVerdict(l, { method: "POST", pathname: "/api/session/save", contentLength }).allowed, true);
});

test("the refusal names the ceiling in megabytes", () => {
  const r = tooLargeBody({ limitBytes: 10 * MB });
  assert.equal(r.status, 413);
  assert.equal(r.body.code, "body_too_large");
  assert.match(r.body.error, /10 MB/);
});
