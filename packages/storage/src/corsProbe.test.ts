import { test } from "node:test";
import assert from "node:assert/strict";
import { corsBlockedMessage, probeBrowserUpload } from "./corsProbe.js";

const store = (answer: (origin: string) => { status: number; headers?: Record<string, string> }) =>
  (async (_url: unknown, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    assert.equal(init?.method, "OPTIONS");
    assert.equal(h.get("access-control-request-method"), "PUT");
    const a = answer(h.get("origin") ?? "");
    return new Response(null, { status: a.status, headers: a.headers });
  }) as typeof fetch;

const policy = (origins: string[]) => store((o) => origins.includes(o)
  ? { status: 204, headers: { "access-control-allow-origin": o, "access-control-allow-methods": "PUT, GET, HEAD" } }
  : { status: 403 });

test("an origin the policy lists is allowed; the one the product moved to is not, and the sentence names it", async () => {
  const f = policy(["https://old.example.app"]);
  assert.deepEqual((await probeBrowserUpload("https://store.example/k?sig=1", "https://old.example.app", { fetchImpl: f })).allowed, true);
  const moved = await probeBrowserUpload("https://store.example/k?sig=1", "https://studio.example.ai", { fetchImpl: f });
  assert.equal(moved.allowed, false);
  assert.match(moved.detail, /does not list https:\/\/studio\.example\.ai/);
  assert.match(corsBlockedMessage("https://studio.example.ai"), /CORS policy does not list this address/);
});

test("a wildcard policy allows; a policy without PUT does not", async () => {
  assert.equal((await probeBrowserUpload("https://s/k", "https://a.example", { fetchImpl: store(() => ({ status: 204, headers: { "access-control-allow-origin": "*" } })) })).allowed, true);
  const noPut = await probeBrowserUpload("https://s/k", "https://a.example", { fetchImpl: store((o) => ({ status: 204, headers: { "access-control-allow-origin": o, "access-control-allow-methods": "GET, HEAD" } })) });
  assert.equal(noPut.allowed, false);
  assert.match(noPut.detail, /does not allow PUT/);
});

test("anything short of a clear answer is 'could not tell', never a verdict", async () => {
  assert.equal((await probeBrowserUpload("https://s/k", "", { fetchImpl: policy([]) })).allowed, null);
  assert.equal((await probeBrowserUpload("https://s/k", "not an origin", { fetchImpl: policy([]) })).allowed, null);
  assert.equal((await probeBrowserUpload("https://s/k", "https://a.example", { fetchImpl: store(() => ({ status: 503 })) })).allowed, null);
  const down = await probeBrowserUpload("https://s/k", "https://a.example", { fetchImpl: (async () => { throw new Error("ECONNREFUSED"); }) as typeof fetch });
  assert.equal(down.allowed, null);
  assert.match(down.detail, /could not be asked/);
  const slow = await probeBrowserUpload("https://s/k", "https://a.example", { timeoutMs: 20, fetchImpl: ((_u: unknown, init?: RequestInit) => new Promise((_r, rej) => init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))))) as typeof fetch });
  assert.match(slow.detail, /no answer in time/);
});
