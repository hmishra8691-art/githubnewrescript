import test from "node:test";
import assert from "node:assert/strict";
import { confirmUpload, beginUpload, relayUpload, resetBucketCache, sniffImage, MediaError } from "./store.js";
import { mediaStores, supabaseObjectStore, type ObjectStore, type SupabaseStorageLike } from "./objectStore.js";
import { stub } from "./store.test.js";

/*
 * WHEN AN UPLOAD DOES NOT ARRIVE, THE ROW HAS TO SAY WHY.
 *
 * Production held eleven `media_objects` rows — six question videos and five
 * survey assets, over two days — all at `status = 'pending'` with `error`
 * NULL, all on the R2 provider, none of them ever stored. Every one of them
 * was a browser that had been refused by the store.
 *
 * That combination of nulls was indistinguishable from the one legitimate
 * reason a row sits at `pending`: somebody closed the tab mid-transfer. So
 * eleven failures of a single, fixable, configuration fault looked exactly
 * like eleven people changing their minds — and the product had no way to
 * tell anyone otherwise, because the one code path that knew threw without
 * writing anything down:
 *
 *     catch (e) { throw new MediaError(`could not confirm the upload: …`); }
 *
 * The object's absence was recorded. The store's REFUSAL TO SAY was not.
 * These tests hold both branches to the same standard.
 */

/** An object store that answers a question with a slammed door. */
function refusingStore(message: string, status = 502): ObjectStore {
  const boom = () => { const e = new Error(message) as Error & { status: number }; e.status = status; throw e; };
  return {
    name: "cloudflare-r2",
    multipart: true,
    async ceiling(_bucket: string, wanted: number) { return wanted; },
    async grantUpload() { return { url: "https://store.test/signed", uploadId: null, parts: [], partBytes: 0, partCount: 1 } as never; },
    async resumeUpload() { return { uploaded: [], parts: [], partBytes: 0, partCount: 1 }; },
    async completeUpload() { return boom(); },
    async abortUpload() { /* nothing to abort */ },
    async head() { return boom(); },
    async signDownload() { return "https://store.test/read"; },
    async read() { return boom(); },
    async remove() { return { removed: 0, warnings: [] } as never; },
    async copy() { return boom(); },
  } as unknown as ObjectStore;
}

const BEGIN = {
  kind: "survey_asset" as const,
  customerId: "cust-1",
  surveyId: "sv-1",
  questionId: "q-1",
  fileName: "logo.png",
  mimeType: "image/png",
  bytes: 483_940,
  now: 1_700_000_000_000,
};

test("a store that refuses the HEAD writes its refusal onto the row", async () => {
  resetBucketCache();
  const store = refusingStore("Reading the object failed (403) — AccessDenied: token is not authorised", 502);
  const s = stub({ stores: mediaStores(store) });
  const ticket = await beginUpload(s.db, BEGIN);

  await assert.rejects(
    () => confirmUpload(s.db, ticket.mediaId, { bytes: BEGIN.bytes }),
    (e: MediaError) => e.status === 502 && /AccessDenied/.test(e.message),
    "the store's own words have to reach the caller, not a generic 500",
  );

  const row = s.rows.get(ticket.mediaId)!;
  assert.notEqual(row.error, null, "THE REGRESSION: the row was left with no reason at all");
  assert.match(
    String(row.error), /AccessDenied/,
    "the reason on the row has to be the store's, not a paraphrase — 'AccessDenied' and "
    + "'NoSuchBucket' are different faults with different fixes",
  );
});

test("…and stays `pending`, because nobody has been able to look", async () => {
  /*
   * Deliberately NOT `failed`. A refused HEAD says the store could not be
   * asked; the object may well be sitting in the bucket. Marking it failed
   * would be asserting something nobody checked, and `sweepAbandonedUploads`
   * already knows what to do with an old pending row.
   */
  resetBucketCache();
  const s = stub({ stores: mediaStores(refusingStore("Reading the object failed (403) — AccessDenied")) });
  const ticket = await beginUpload(s.db, BEGIN);
  await assert.rejects(() => confirmUpload(s.db, ticket.mediaId, {}));
  assert.equal(s.rows.get(ticket.mediaId)!.status, "pending");
});

test("an object that is definitively absent is still marked failed, as before", async () => {
  /*
   * The other branch, unchanged — and asserted here so that the fix above
   * cannot be "simplified" by collapsing the two. A store that ANSWERS
   * "not there" is evidence; a store that will not answer is not.
   */
  resetBucketCache();
  const s = stub();                       // legacy store, no object written
  const ticket = await beginUpload(s.db, BEGIN);
  await assert.rejects(
    () => confirmUpload(s.db, ticket.mediaId, {}),
    (e: MediaError) => e.status === 409 && /did not reach storage/.test(e.message),
  );
  const row = s.rows.get(ticket.mediaId)!;
  assert.equal(row.status, "failed");
  assert.match(String(row.error), /not found in storage/);
});

/* ================================================= the emulated HEAD's reach */

/**
 * A Supabase Storage double whose `list` behaves like the real one: capped by
 * `limit`, paged by `offset`, narrowed by `search`.
 */
function pagedStorage(names: string[], opts: { honourSearch?: boolean } = {}): SupabaseStorageLike {
  return {
    listBuckets: async () => ({ data: [{ name: "rescript-assets" }], error: null }),
    createBucket: async () => ({ error: null }),
    from: () => ({
      createSignedUploadUrl: async (path: string) => ({ data: { signedUrl: "https://s/x", token: "t", path }, error: null }),
      createSignedUrl: async () => ({ data: { signedUrl: "https://s/read" }, error: null }),
      download: async () => ({ data: null, error: { message: "no" } }),
      remove: async () => ({ data: null, error: null }),
      list: async (_folder: string, o?: { limit?: number; offset?: number; search?: string }) => {
        const pool = opts.honourSearch !== false && o?.search
          ? names.filter((n) => n.includes(o.search!))
          : names;
        const from = o?.offset ?? 0;
        const page = pool.slice(from, from + (o?.limit ?? 100));
        return { data: page.map((name) => ({ name, metadata: { size: 11, mimetype: "image/png" } })), error: null };
      },
    }),
  } as SupabaseStorageLike;
}

test("the emulated HEAD finds an object past the first page of its folder", async () => {
  /*
   * A single `list(folder, { limit: 1000 })` answered "not there" for any
   * object with more than a thousand siblings — and `confirmUpload` reads
   * that answer as proof the upload failed, marks the row `failed` and tells
   * the researcher their file did not arrive. For a file that did.
   *
   * An assets folder reaches a thousand objects on its own. The failure would
   * have begun at one particular upload and never stopped.
   */
  const names = Array.from({ length: 1500 }, (_, i) => `file-${i}.png`);
  const store = supabaseObjectStore(pagedStorage(names, { honourSearch: false }));
  const late = await store.head("rescript-assets", "sv-1/question/file-1400.png");
  assert.ok(late, "an object at position 1400 was reported absent");
  assert.equal(late!.size, 11);

  const early = await store.head("rescript-assets", "sv-1/question/file-3.png");
  assert.ok(early, "and the first page still works");
});

test("…and asks for the one name when the store can narrow it", async () => {
  const names = Array.from({ length: 1500 }, (_, i) => `file-${i}.png`);
  const store = supabaseObjectStore(pagedStorage(names, { honourSearch: true }));
  assert.ok(await store.head("rescript-assets", "sv-1/question/file-1400.png"));
});

test("an object that truly is not there is still absent, however many pages", async () => {
  /*
   * The paging loop must not turn "not found" into "keep looking for ever",
   * and must not accidentally match a sibling — `file-14.png` is a prefix of
   * `file-140.png`, which is exactly the confusion a `search` filter invites.
   */
  const names = Array.from({ length: 1500 }, (_, i) => `file-${i}.png`);
  const store = supabaseObjectStore(pagedStorage(names));
  assert.equal(await store.head("rescript-assets", "sv-1/question/file-9999.png"), null);
  const exact = await store.head("rescript-assets", "sv-1/question/file-14.png");
  assert.ok(exact, "and an exact name is matched exactly, not by prefix collision");
});

/* ============================================ the day the address changed (2027-01-01) */

/*
 * Fifteen image uploads failed in a row in production, each recorded as "the object was not found in storage" and
 * each answered with "Try the upload again". The product had moved to a new address that the bucket's CORS policy
 * did not list, so no browser on it could send anything. Two things are held here: the row and the reply now say
 * that, and a small file can be carried by the application instead.
 */

/** An object store that works, kept in a map, and is named like the production one. */
function workingStore(objects = new Map<string, Uint8Array>()): ObjectStore & { objects: Map<string, Uint8Array> } {
  const k = (b: string, p: string) => `${b}/${p}`;
  return {
    objects,
    name: "cloudflare-r2",
    multipart: true,
    async ceiling(_b: string, wanted: number) { return wanted; },
    async grantUpload(_b: string, _p: string, o: { bytes?: number | null }) {
      return (o.bytes ?? 0) > 16 * 1024 * 1024
        ? { kind: "multipart", uploadId: "mp-1", partBytes: 8 * 1024 * 1024, partCount: 3, parts: [] }
        : { kind: "single", url: "https://store.test/signed" };
    },
    async resumeUpload() { return { uploaded: [], parts: [], partBytes: 0, partCount: 1 }; },
    async completeUpload() { throw new Error("not used"); },
    async abortUpload() { /* nothing */ },
    async head(b: string, p: string) { const o = objects.get(k(b, p)); return o ? { size: o.length, contentType: null, etag: "e1" } : null; },
    async signDownload() { return "https://store.test/read"; },
    async read(b: string, p: string) { return objects.get(k(b, p))!; },
    async remove() { return { removed: [], failed: [] }; },
    async put(b: string, p: string, bytes: Uint8Array) {
      if (objects.has(k(b, p))) throw new Error("An object already exists at that key.");
      objects.set(k(b, p), bytes); return { size: bytes.length, contentType: null, etag: "e1" };
    },
    async copy() { throw new Error("not used"); },
  } as unknown as ObjectStore & { objects: Map<string, Uint8Array> };
}

const PNG = (n: number) => { const b = new Uint8Array(n); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return b; };

test("a missing object from an address the bucket does not list: the row and the reply name the setting", async () => {
  resetBucketCache();
  const s = stub({ stores: mediaStores(workingStore()) });
  const ticket = await beginUpload(s.db, BEGIN);
  const asked: string[] = [];
  await assert.rejects(
    () => confirmUpload(s.db, ticket.mediaId, {
      origin: "https://studio.example.ai",
      probe: async (url, origin) => { asked.push(`${url} ${origin}`); return { allowed: false, detail: `the bucket's CORS policy does not list ${origin}` }; },
    }),
    (e: MediaError) => e.status === 409 && /CORS policy does not list this address/.test(e.message) && /studio\.example\.ai/.test(e.message) && !/Try the upload again/.test(e.message),
  );
  assert.deepEqual(asked, ["https://store.test/signed https://studio.example.ai"]);
  const row = s.rows.get(ticket.mediaId)!;
  assert.equal(row.status, "failed");
  assert.match(String(row.error), /not found in storage — the bucket's CORS policy does not list https:\/\/studio\.example\.ai/);
});

test("…and when the store allows the address, or cannot be asked, nothing is claimed", async () => {
  resetBucketCache();
  for (const [allowed, detail] of [[true, "the bucket's CORS policy allows it"], [null, "the store could not be asked (timeout)"]] as const) {
    const s = stub({ stores: mediaStores(workingStore()) });
    const ticket = await beginUpload(s.db, BEGIN);
    await assert.rejects(
      () => confirmUpload(s.db, ticket.mediaId, { origin: "https://studio.example.ai", probe: async () => ({ allowed, detail }) }),
      (e: MediaError) => e.status === 409 && /did not reach storage\. Try the upload again/.test(e.message),
    );
    assert.match(String(s.rows.get(ticket.mediaId)!.error), /^the object was not found in storage \(/);
  }
  /* no origin given (a server-to-server caller): the store is not asked at all */
  const s = stub({ stores: mediaStores(workingStore()) });
  const ticket = await beginUpload(s.db, BEGIN);
  await assert.rejects(() => confirmUpload(s.db, ticket.mediaId, { probe: async () => { throw new Error("must not be asked"); } }));
  assert.equal(s.rows.get(ticket.mediaId)!.error, "the object was not found in storage");
});

test("the application carries a small file: written once, then confirmed by asking the store like any other", async () => {
  resetBucketCache();
  const store = workingStore();
  const s = stub({ stores: mediaStores(store) });
  const ticket = await beginUpload(s.db, BEGIN);
  const file = PNG(BEGIN.bytes);
  const out = await relayUpload(s.db, ticket.mediaId, file);
  assert.equal(out.bytes, BEGIN.bytes);
  assert.equal(store.objects.size, 1);
  assert.equal(s.rows.get(ticket.mediaId)!.status, "pending", "relaying does not mark it stored; confirming does");
  /* an answer that was lost and a second try: the same bytes are there, and that is success, not a second object */
  assert.equal((await relayUpload(s.db, ticket.mediaId, file)).bytes, BEGIN.bytes);
  assert.equal(store.objects.size, 1);
  const stored = await confirmUpload(s.db, ticket.mediaId, { bytes: BEGIN.bytes });
  assert.equal(stored.bytes, BEGIN.bytes);
  assert.equal(s.rows.get(ticket.mediaId)!.status, "stored");
});

test("what the relay refuses: the wrong size, too large, not an image, an upload in parts, an unknown id", async () => {
  resetBucketCache();
  const store = workingStore();
  const s = stub({ stores: mediaStores(store) });
  const ticket = await beginUpload(s.db, BEGIN);
  await assert.rejects(() => relayUpload(s.db, ticket.mediaId, PNG(BEGIN.bytes + 1)), (e: MediaError) => e.status === 400 && /was opened for 483940/.test(e.message));
  await assert.rejects(() => relayUpload(s.db, ticket.mediaId, new Uint8Array(0)), (e: MediaError) => e.status === 400);
  const notImage = new Uint8Array(BEGIN.bytes); notImage.set([0x4d, 0x5a, 0x90, 0x00]);   // an executable named logo.png
  await assert.rejects(() => relayUpload(s.db, ticket.mediaId, notImage), (e: MediaError) => e.status === 415 && /not an image/.test(e.message));
  await assert.rejects(() => relayUpload(s.db, "media_objects-999", PNG(10)), (e: MediaError) => e.status === 404);
  assert.equal(store.objects.size, 0, "nothing refused was written");

  const big = await beginUpload(s.db, { ...BEGIN, fileName: "big.png", bytes: 5 * 1024 * 1024, clientToken: "b" });
  await assert.rejects(() => relayUpload(s.db, big.mediaId, PNG(5 * 1024 * 1024)), (e: MediaError) => e.status === 413 && /at most 4 MB/.test(e.message));
  const parts = await beginUpload(s.db, { ...BEGIN, fileName: "film.mp4", mimeType: "video/mp4", bytes: 40 * 1024 * 1024, clientToken: "c" });
  await assert.rejects(() => relayUpload(s.db, parts.mediaId, PNG(1024)), (e: MediaError) => e.status === 409 && /in parts/.test(e.message));
});

test("an image is known by its first bytes, not by its name", () => {
  const bytes = (...v: number[]) => { const b = new Uint8Array(32); b.set(v); return b; };
  assert.equal(sniffImage(PNG(32)), "png");
  assert.equal(sniffImage(bytes(0xff, 0xd8, 0xff, 0xe0)), "jpeg");
  assert.equal(sniffImage(new TextEncoder().encode("GIF89a.............")), "gif");
  assert.equal(sniffImage(new TextEncoder().encode("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ")), "webp");
  assert.equal(sniffImage(new TextEncoder().encode("\u0000\u0000\u0000\u0020ftypavif....")), "avif");
  assert.equal(sniffImage(new TextEncoder().encode("\u0000\u0000\u0000\u0020ftypheic....")), "heic");
  assert.equal(sniffImage(new TextEncoder().encode('<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg"/>')), "svg");
  assert.equal(sniffImage(new TextEncoder().encode("<html><script>alert(1)</script></html>")), null);
  assert.equal(sniffImage(new TextEncoder().encode("%PDF-1.7 ....")), null);
  assert.equal(sniffImage(new Uint8Array(0)), null);
});
