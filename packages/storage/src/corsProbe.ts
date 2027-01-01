/**
 * WOULD A BROWSER ON THIS ORIGIN BE ALLOWED TO PUT TO THE STORE? (2027-01-01)
 *
 * A browser upload goes straight to the store on a signed address. It is a cross-origin request, so the browser
 * first asks the store — a preflight — whether the page's origin may send it, and the answer comes from the
 * BUCKET's CORS policy, which lists origins exactly. When the product moved to a new address and the policy still
 * listed the old one, every upload failed in the one place nothing is logged: the browser refused to send, the
 * store never saw a request, and the server's confirmation found no object and could only say so.
 *
 * The server cannot see what the browser was told, but it can ask the same question the same way: an OPTIONS to a
 * signed address with the page's Origin. That turns "the object was not found in storage" into the sentence that
 * names the setting. It is evidence, not proof — a store could answer a server differently from a browser — so
 * the verdict has three values, and anything but a clear answer is `null`.
 */
export interface CorsProbe {
  /** true: the store said this origin may PUT. false: it answered and did not allow it. null: could not tell. */
  allowed: boolean | null;
  /** the store's answer in a phrase, for a log line and a row's `error` */
  detail: string;
}

export async function probeBrowserUpload(
  signedPutUrl: string,
  origin: string | null | undefined,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<CorsProbe> {
  const o = (origin ?? "").trim();
  if (!/^https?:\/\/[^/\s]+$/i.test(o)) return { allowed: null, detail: "no origin to ask about" };
  const doFetch = opts.fetchImpl ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 4000);
  try {
    const res = await doFetch(signedPutUrl, {
      method: "OPTIONS",
      headers: { origin: o, "access-control-request-method": "PUT", "access-control-request-headers": "content-type" },
      signal: ctl.signal,
    });
    const allow = (res.headers.get("access-control-allow-origin") ?? "").trim();
    const methods = (res.headers.get("access-control-allow-methods") ?? "").toUpperCase();
    if (allow === "*" || allow.toLowerCase() === o.toLowerCase()) {
      if (methods && !/\bPUT\b/.test(methods) && methods !== "*") return { allowed: false, detail: `the bucket's CORS policy lists ${o} but does not allow PUT` };
      return { allowed: true, detail: `the bucket's CORS policy allows ${o}` };
    }
    /* a store with a policy that omits the origin answers the preflight without the header (R2: 403) */
    if (res.status === 403 || res.status === 400 || res.status === 204 || res.status === 200) {
      return { allowed: false, detail: `the bucket's CORS policy does not list ${o}` };
    }
    return { allowed: null, detail: `the store answered the preflight with ${res.status}` };
  } catch (e) {
    return { allowed: null, detail: `the store could not be asked (${(e as Error).name === "AbortError" ? "no answer in time" : (e as Error).message})` };
  } finally {
    clearTimeout(timer);
  }
}

/** The sentence for a person who can change the setting. */
export function corsBlockedMessage(origin: string): string {
  return `Storage did not accept the upload from ${origin}: the storage bucket's CORS policy does not list this address, `
    + "so the browser was not allowed to send the file. An administrator needs to add it to the bucket's allowed origins "
    + "(Cloudflare R2 → the bucket → Settings → CORS policy).";
}
