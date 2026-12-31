import test from "node:test";
import assert from "node:assert/strict";
import { completeJson, isProviderError, resetNativeRefusals, resetOutputCeilings, resetProviderState, resetStreamRefusals, setProviderLogger } from "./index.js";

/**
 * AN ANSWER THAT IS STILL BEING WRITTEN IS NOT CUT (2026-12-31). A stand-in provider that writes slowly, over a
 * stubbed fetch that honours the call's abort signal the way the network does.
 */
const enc = new TextEncoder();
const KEYS = ["AI_API_URL", "AI_API_KEY", "AI_MODEL", "AI_MODEL_SMALL", "AI_FALLBACK_API_URL", "AI_FALLBACK_API_KEY", "AI_FALLBACK_MODEL"];
const REPLY = { kind: "answer", reply: "a long answer, written slowly", actions: [] as unknown[] };
const TEXT = JSON.stringify(REPLY);
const line = (d: unknown) => `data: ${typeof d === "string" ? d : JSON.stringify(d)}\n\n`;

/** a chat-completions stream: `pieces` of the answer, `gapMs` apart (a number, or one gap per piece); `finish` false never ends it */
function slowStream(pieces: string[], gapMs: number | number[], signal: AbortSignal | undefined, finish = true): Response {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      let i = 0;
      const fail = () => { if (timer) clearTimeout(timer); try { c.error(Object.assign(new Error("aborted"), { name: "AbortError" })); } catch { /* closed */ } };
      signal?.addEventListener("abort", fail, { once: true });
      const step = () => {
        if (signal?.aborted) return;
        if (i < pieces.length) {
          c.enqueue(enc.encode(line({ choices: [{ index: 0, delta: { content: pieces[i] }, finish_reason: null }] })));
          const gap = Array.isArray(gapMs) ? gapMs[i] ?? 0 : gapMs;
          i++;
          timer = setTimeout(step, gap);
          return;
        }
        if (!finish) return; // silent for ever
        c.enqueue(enc.encode(line({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) + line({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 10 } }) + line("[DONE]")));
        c.close();
      };
      step();
    },
    cancel() { if (timer) clearTimeout(timer); },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

async function withProvider(reply: (signal: AbortSignal | undefined, body: Record<string, unknown>) => Response | Promise<Response>, fn: () => Promise<void>) {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const real = globalThis.fetch;
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, { AI_API_URL: "https://api.openai.com/v1", AI_API_KEY: "k", AI_MODEL: "gpt-4o-mini" });
  globalThis.fetch = (async (_url: string, init: { body: string; signal?: AbortSignal }) => reply(init.signal, JSON.parse(init.body))) as never;
  resetProviderState(); resetNativeRefusals(); resetOutputCeilings(); resetStreamRefusals();
  const logged: { event: string; data: Record<string, unknown> }[] = [];
  setProviderLogger((event, data) => { logged.push({ event, data: data as Record<string, unknown> }); });
  try { await fn(); } finally { globalThis.fetch = real; setProviderLogger(null); for (const k of KEYS) { delete process.env[k]; if (saved[k] !== undefined) process.env[k] = saved[k]; } }
  return logged;
}
const pieces = (n: number) => { const size = Math.ceil(TEXT.length / n); return Array.from({ length: n }, (_, i) => TEXT.slice(i * size, (i + 1) * size)).filter(Boolean); };
const timedOut = async (p: Promise<unknown>): Promise<string> => { try { await p; } catch (e) { assert.ok(isProviderError(e), String(e)); assert.equal((e as { kind: string }).kind, "timeout"); return String((e as { detail?: string }).detail ?? ""); } assert.fail("the call should have timed out"); };

test("a streamed answer that takes longer than the timeout, but never goes quiet, finishes", async () => {
  await withProvider((signal) => slowStream(pieces(8), 300, signal), async () => {
    const started = Date.now();
    const value = await completeJson(["SYSTEM"], "u", 500, { timeoutMs: 1_000, deadline: Date.now() + 8_000, onText: () => {} });
    assert.deepEqual(value, REPLY);
    assert.ok(Date.now() - started > 1_800, `it ran well past the 1 s timeout: ${Date.now() - started} ms`);
  });
});

test("a streamed answer that goes quiet for the timeout is ended, and says it went silent", async () => {
  await withProvider((signal) => slowStream(pieces(4), [100, 100, 100, 100], signal, false), async () => {
    const started = Date.now();
    const detail = await timedOut(completeJson(["SYSTEM"], "u", 500, { timeoutMs: 1_000, deadline: Date.now() + 8_000, onText: () => {}, retries: 0 }));
    const ran = Date.now() - started;
    assert.ok(ran > 1_200 && ran < 3_000, `ended one timeout after the last piece: ${ran} ms`);
    assert.match(detail, /^went silent for 1 seconds after writing for \d+ seconds$/);
    try { await completeJson(["SYSTEM"], "u", 500, { timeoutMs: 1_000, deadline: Date.now() + 8_000, onText: () => {}, retries: 0 }); } catch (e) { assert.match((e as Error).message, /the analysis provider went silent for 1 seconds/); }
  });
});

test("an answer still being written when the request's own time ends is ended there, and says so", async () => {
  await withProvider((signal) => slowStream(Array.from({ length: 200 }, () => "x"), 100, signal), async () => {
    const started = Date.now();
    const detail = await timedOut(completeJson(["SYSTEM"], "u", 500, { timeoutMs: 1_000, deadline: Date.now() + 2_500, onText: () => {}, retries: 0 }));
    const ran = Date.now() - started;
    assert.ok(ran > 2_200 && ran < 3_600, `ended at the deadline, not at the timeout and not later: ${ran} ms`);
    assert.match(detail, /^was still writing after \d+ seconds, when the time this request has ended$/);
  });
});

test("without a deadline from the caller, a streamed call keeps the one clock it had", async () => {
  await withProvider((signal) => slowStream(pieces(10), 200, signal), async () => {
    const started = Date.now();
    const detail = await timedOut(completeJson(["SYSTEM"], "u", 500, { timeoutMs: 700, onText: () => {}, retries: 0 }));
    assert.ok(Date.now() - started < 1_500, `${Date.now() - started} ms`);
    assert.equal(detail, "was still writing when its 1 seconds ended");
  });
});

test("a provider that never answers is ended at the timeout, with the plain message", async () => {
  await withProvider((signal) => new Promise<Response>((_res, rej) => { signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true }); }), async () => {
    const started = Date.now();
    const detail = await timedOut(completeJson(["SYSTEM"], "u", 500, { timeoutMs: 1_000, deadline: Date.now() + 8_000, onText: () => {}, retries: 0 }));
    assert.ok(Date.now() - started < 2_500);
    assert.equal(detail, "1 seconds");
  });
});

test("a call that is not streamed keeps one clock for the whole answer", async () => {
  await withProvider((signal) => new Promise<Response>((res, rej) => {
    const t = setTimeout(() => res(new Response(JSON.stringify({ choices: [{ message: { content: TEXT }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } })), 2_000);
    signal?.addEventListener("abort", () => { clearTimeout(t); rej(Object.assign(new Error("aborted"), { name: "AbortError" })); }, { once: true });
  }), async () => {
    const detail = await timedOut(completeJson(["SYSTEM"], "u", 500, { timeoutMs: 1_000, deadline: Date.now() + 8_000, retries: 0 }));
    assert.equal(detail, "1 seconds");
  });
});

test("the timeout is logged with how much had been written and whether the clock had been extended", async () => {
  const logged = await withProvider((signal) => slowStream(Array.from({ length: 200 }, () => "xy"), 100, signal), async () => {
    await timedOut(completeJson(["SYSTEM"], "u", 500, { timeoutMs: 1_000, deadline: Date.now() + 2_000, onText: () => {}, retries: 0, operation: "copilot_edit" }));
  });
  const t = logged.find((l) => l.event === "timeout");
  assert.ok(t, JSON.stringify(logged.map((l) => l.event)));
  assert.ok(Number(t!.data.wroteChars) > 10);
  assert.equal(t!.data.extended, true);
});
