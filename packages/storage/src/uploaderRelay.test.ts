import { test } from "node:test";
import assert from "node:assert/strict";
import { RELAY_MAX_BYTES } from "./upload.js";
import { RecordingUploader, forgetUnreachableStores, type UploadState } from "./uploader.js";

/*
 * THE DAY THE ADDRESS CHANGED (2027-01-01).
 *
 * The product moved to a new address; the bucket's CORS policy still listed the old one. A browser then refuses to
 * send the PUT at all — `fetch` throws, the store sees nothing — and every upload spent five retries on a request
 * that could not succeed before the confirmation reported the object missing. These hold the fallback: a small
 * file is handed to the application, at once, and the page remembers for the next one.
 */

const ENDPOINTS = { begin: "/api/x/begin", parts: "/api/x/parts", complete: "/api/x/complete", relay: "/api/x/relay" };
const STORE = "https://bucket.store.example";

function world(opts: { storeBlocked?: boolean; relay?: (bytes: number, ctx: Record<string, unknown>) => { status: number; body: unknown } } = {}) {
  const stored = new Map<string, number>();
  const log: string[] = [];
  let completeBody: Record<string, unknown> | null = null;
  let n = 0;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const doFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(STORE)) {
      log.push("PUT store");
      if (opts.storeBlocked !== false) throw new TypeError("Failed to fetch");   // what a blocked cross-origin request looks like
      stored.set(new URL(url).pathname.slice(1), (init!.body as Blob).size);
      return new Response(null, { status: 200, headers: { etag: '"direct"' } });
    }
    if (url === ENDPOINTS.begin) { const id = `m${++n}`; log.push("begin"); return json({ ok: true, mediaId: id, kind: "single", partBytes: 0, partCount: 1, uploadUrl: `${STORE}/${id}?sig=1`, uploadId: null, parts: [] }); }
    if (url === ENDPOINTS.relay) {
      const ctx = JSON.parse(decodeURIComponent(new Headers(init!.headers).get("x-upload-context")!));
      const size = (init!.body as Blob).size;
      log.push(`relay ${ctx.mediaId} ${size}`);
      const a = opts.relay?.(size, ctx) ?? { status: 200, body: { ok: true, etag: "relayed" } };
      if (a.status === 200) stored.set(String(ctx.mediaId), size);
      return json(a.body, a.status);
    }
    if (url === ENDPOINTS.complete) {
      completeBody = JSON.parse(String(init!.body));
      log.push("complete");
      const id = String(completeBody!.mediaId);
      return stored.has(id) ? json({ ok: true, mediaId: id, bytes: stored.get(id) }) : json({ error: "the recording did not reach storage. Try the upload again." }, 409);
    }
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  const states: UploadState[] = [];
  const upload = async (bytes: number, extra: Record<string, unknown> = {}) => {
    const up = new RecordingUploader({ endpoints: ENDPOINTS, mimeType: "image/png", estimatedBytes: bytes, completeExtra: extra, onState: (s) => states.push(s), fetchImpl: doFetch });
    await up.begin();
    up.push(new Blob([new Uint8Array(bytes)]));
    return up.finish(0);
  };
  return { upload, log, stored, states, completeBody: () => completeBody };
}

test("a store the browser cannot reach: the application carries the file, on the first failure, and says which way it went", async () => {
  forgetUnreachableStores();
  const w = world();
  const t0 = Date.now();
  const out = await w.upload(120_000, { sessionId: "s-1", questionId: "q1" });
  assert.equal(out.ok, true);
  assert.ok(Date.now() - t0 < 1500, "no waiting out retries of a request that cannot succeed");
  assert.deepEqual(w.log, ["begin", "PUT store", "relay m1 120000", "complete"]);
  assert.equal(w.completeBody()!.via, "relay");
  assert.equal(w.states.at(-1)!.phase, "stored");
});

test("…and the next file on the same page does not ask the store first", async () => {
  forgetUnreachableStores();
  const w = world();
  await w.upload(1000);
  const again = await w.upload(2000);
  assert.equal(again.ok, true);
  assert.deepEqual(w.log, ["begin", "PUT store", "relay m1 1000", "complete", "begin", "relay m2 2000", "complete"]);
});

test("the relay carries what the session was granted: its identifiers travel in the header, the file is the body", async () => {
  forgetUnreachableStores();
  let seen: Record<string, unknown> = {};
  const w = world({ relay: (_n, ctx) => { seen = ctx; return { status: 200, body: { ok: true } }; } });
  await w.upload(5000, { sessionId: "s-9", questionId: "q7" });
  assert.equal(seen.sessionId, "s-9");
  assert.equal(seen.questionId, "q7");
  assert.equal(seen.mediaId, "m1");
  assert.equal(seen.mimeType, "image/png");
});

test("a store that works is used directly and the application is never asked", async () => {
  forgetUnreachableStores();
  const w = world({ storeBlocked: false });
  const out = await w.upload(3_000_000);
  assert.equal(out.ok, true);
  assert.deepEqual(w.log, ["begin", "PUT store", "complete"]);
  assert.equal(w.completeBody()!.via, "direct");
});

test("when the application refuses the file, its reason is the message and nothing is retried", async () => {
  forgetUnreachableStores();
  const w = world({ relay: () => ({ status: 415, body: { error: "The file is not an image: its contents are not PNG, JPEG, GIF, WebP, AVIF, HEIC, BMP or SVG." } }) });
  const out = await w.upload(4000);
  assert.equal(out.ok, false);
  assert.match((out as { error: string }).error, /^The file is not an image/, "the refusal alone — not prefixed with the confirmation's 'try again'");
  assert.doesNotMatch((out as { error: string }).error, /Try the upload again/);
  assert.equal(w.log.filter((l) => l.startsWith("relay")).length, 1);
  assert.equal(w.log.filter((l) => l === "PUT store").length, 1);
});

test("a file too large to carry still needs the store, and the failure says so", async () => {
  forgetUnreachableStores();
  const w = world();
  const out = await w.upload(RELAY_MAX_BYTES + 1);
  assert.equal(out.ok, false);
  assert.equal(w.log.some((l) => l.startsWith("relay")), false);
  assert.match((out as { error: string }).error, /blocked cross-origin request looks exactly like this, and a file over 4 MB can only travel that way/);
});
