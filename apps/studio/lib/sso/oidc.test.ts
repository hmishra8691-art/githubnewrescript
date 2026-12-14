import assert from "node:assert/strict";
import { createHash, createSign, generateKeyPairSync, randomUUID, type KeyObject } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { beginOidc, completeOidc, forgetOidcConfigurations, type OidcAttempt, type OidcSettings } from "./oidc.ts";

/**
 * THE WHOLE EXCHANGE AGAINST A PROVIDER THIS TEST STARTS.
 *
 * A small OpenID Connect provider on localhost: discovery, keys, an authorization endpoint that hands out a code,
 * and a token endpoint that checks the client's secret and the PKCE verifier and signs an ID token. `tamper` lets a
 * test make it misbehave in one way at a time, which is how each control of the design is shown to hold.
 */

const b64 = (v: Buffer | string) => Buffer.from(v).toString("base64url");
const keyPair = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
let key = keyPair();
const other = keyPair();
const kid = "test-key-1";

function jwt(claims: Record<string, unknown>, signer: KeyObject = key.privateKey, header: Record<string, unknown> = { alg: "RS256", kid, typ: "JWT" }): string {
  const head = b64(JSON.stringify(header)), body = b64(JSON.stringify(claims));
  const sig = header.alg === "none" ? "" : createSign("RSA-SHA256").update(`${head}.${body}`).sign(signer).toString("base64url");
  return `${head}.${body}.${sig}`;
}

interface Tamper {
  claims?: (c: Record<string, unknown>) => Record<string, unknown>;
  signer?: KeyObject;
  header?: Record<string, unknown>;
  tokenError?: { status: number; body: Record<string, unknown> };
  authMethods?: string[];
  discoveryIssuer?: string;
  dropIdToken?: boolean;
  /** what Okta does: compares the secret in the Authorization header as sent, without percent-decoding it */
  noDecode?: boolean;
  /** answer a bad secret the way Okta does: 401 with a WWW-Authenticate challenge */
  challenge?: boolean;
}
let tamper: Tamper = {};
let person: Record<string, unknown> = {};
const codes = new Map<string, { challenge: string; nonce: string; redirectUri: string; used: boolean }>();
const seen: { tokenAuth: string[] } = { tokenAuth: [] };
/* shaped like a real provider's secret: Okta's are letters, digits, "-" and "_" */
const CLIENT_ID = "0oa1test_client-id", CLIENT_SECRET = "aB3-dE_fG.h~" + "x".repeat(24);

let server: Server;
let ISSUER = "";
const body = (req: IncomingMessage) => new Promise<string>((resolve) => { let s = ""; req.on("data", (d) => (s += d)); req.on("end", () => resolve(s)); });

before(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", ISSUER);
    const json = (status: number, o: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (url.pathname === "/.well-known/openid-configuration") {
      return json(200, {
        issuer: tamper.discoveryIssuer ?? ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/jwks`,
        response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"],
        ...(tamper.authMethods ? { token_endpoint_auth_methods_supported: tamper.authMethods } : {}),
      });
    }
    if (url.pathname === "/jwks") return json(200, { keys: [{ ...key.publicKey.export({ format: "jwk" }), kid, use: "sig", alg: "RS256" }] });
    if (url.pathname === "/token" && req.method === "POST") {
      const form = new URLSearchParams(await body(req));
      const basic = req.headers.authorization?.startsWith("Basic ") ? Buffer.from(req.headers.authorization.slice(6), "base64").toString() : null;
      seen.tokenAuth.push(basic ? "basic" : form.get("client_secret") ? "post" : "none");
      const rawSecret = basic ? basic.slice(basic.indexOf(":") + 1) : null;
      const offered = basic ? (tamper.noDecode ? rawSecret : decodeURIComponent((rawSecret ?? "").replace(/\+/g, " "))) : form.get("client_secret");
      if (offered !== CLIENT_SECRET) {
        if (tamper.challenge) { res.writeHead(401, { "content-type": "application/json", "www-authenticate": 'Basic realm="provider"' }); return res.end(JSON.stringify({ error: "invalid_client" })); }
        return json(401, { error: "invalid_client", error_description: "bad secret" });
      }
      if (tamper.tokenError) return json(tamper.tokenError.status, tamper.tokenError.body);
      const c = codes.get(form.get("code") ?? "");
      if (!c || c.used) return json(400, { error: "invalid_grant", error_description: "unknown or used code" });
      c.used = true;
      if (form.get("redirect_uri") !== c.redirectUri) return json(400, { error: "invalid_grant", error_description: "redirect_uri" });
      if (createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url") !== c.challenge) return json(400, { error: "invalid_grant", error_description: "pkce" });
      const now = Math.floor(Date.now() / 1000);
      const base: Record<string, unknown> = { iss: ISSUER, aud: CLIENT_ID, iat: now, exp: now + 300, nonce: c.nonce, ...person };
      const claims = tamper.claims ? tamper.claims(base) : base;
      return json(200, { access_token: randomUUID(), token_type: "Bearer", expires_in: 300, ...(tamper.dropIdToken ? {} : { id_token: jwt(claims, tamper.signer ?? key.privateKey, tamper.header) }) });
    }
    json(404, { error: "not_found" });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  ISSUER = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => { tamper = {}; person = { sub: "00u-sarah", email: "Sarah.Lee@Acme.example", email_verified: true, name: "Sarah Lee" }; seen.tokenAuth.length = 0; forgetOidcConfigurations(); });

const REDIRECT = "https://studio.example.test/api/auth/sso/callback";
const settings = (over: Partial<OidcSettings> = {}): OidcSettings => ({ issuer: ISSUER, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, ...over });
const opts = { allowInsecure: true, timeoutSeconds: 3 };

/** what the browser does at the provider: follow the authorization address, get sent back with a code */
function providerSendsBack(authUrl: string, change: (back: URL) => void = () => {}): URL {
  const u = new URL(authUrl);
  assert.equal(u.origin + u.pathname, `${ISSUER}/authorize`);
  const code = randomUUID();
  codes.set(code, { challenge: u.searchParams.get("code_challenge") ?? "", nonce: u.searchParams.get("nonce") ?? "", redirectUri: u.searchParams.get("redirect_uri") ?? "", used: false });
  const back = new URL(u.searchParams.get("redirect_uri")!);
  back.searchParams.set("code", code);
  back.searchParams.set("state", u.searchParams.get("state") ?? "");
  change(back);
  return back;
}
async function start(s = settings()): Promise<{ url: string; attempt: OidcAttempt }> {
  const b = await beginOidc(s, REDIRECT, opts);
  assert.ok(b.ok, !b.ok ? `${b.code}: ${b.detail}` : "");
  return b as { ok: true; url: string; attempt: OidcAttempt };
}
async function rejected(prepare: () => void, change?: (back: URL) => void, attemptChange?: (a: OidcAttempt) => OidcAttempt) {
  const b = await start();
  prepare();
  const r = await completeOidc(settings(), providerSendsBack(b.url, change), attemptChange ? attemptChange(b.attempt) : b.attempt, opts);
  assert.equal(r.ok, false, "the answer must not be accepted");
  return r as Extract<typeof r, { ok: false }>;
}

test("what the browser is sent with: code flow, PKCE, a state and a nonce, and only id, e-mail and name asked for", async () => {
  const b = await start();
  const u = new URL(b.url);
  assert.equal(u.searchParams.get("response_type"), "code");
  assert.equal(u.searchParams.get("client_id"), CLIENT_ID);
  assert.equal(u.searchParams.get("redirect_uri"), REDIRECT);
  assert.equal(u.searchParams.get("scope"), "openid email profile");
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert.equal(u.searchParams.get("code_challenge"), createHash("sha256").update(b.attempt.verifier).digest("base64url"));
  assert.equal(u.searchParams.get("state"), b.attempt.state);
  assert.equal(u.searchParams.get("nonce"), b.attempt.nonce);
  assert.ok(!b.url.includes(CLIENT_SECRET) && !b.url.includes(b.attempt.verifier), "neither the secret nor the verifier travels through the browser");
  const again = await start();
  assert.notEqual(again.attempt.state, b.attempt.state);
  assert.notEqual(again.attempt.nonce, b.attempt.nonce);
});

test("a good answer says who signed in; the address is lower-cased", async () => {
  const b = await start();
  const r = await completeOidc(settings(), providerSendsBack(b.url), b.attempt, opts);
  assert.deepEqual(r, { ok: true, identity: { subject: "00u-sarah", email: "sarah.lee@acme.example", emailVerified: true, name: "Sarah Lee" } });
  assert.deepEqual(seen.tokenAuth, ["basic"], "the secret goes in the Authorization header unless the provider says otherwise");
});

test("a provider that takes the secret only in the form body is given it there", async () => {
  tamper.authMethods = ["client_secret_post"];
  const b = await start();
  const r = await completeOidc(settings(), providerSendsBack(b.url), b.attempt, opts);
  assert.equal(r.ok, true);
  assert.deepEqual(seen.tokenAuth, ["post"]);
});

test("Entra's shape: no e-mail claim, the sign-in name in preferred_username, nothing said about verification", async () => {
  person = { sub: "AAAA-entra", preferred_username: "Sarah@Acme.example", name: "Sarah Lee" };
  const b = await start();
  const r = await completeOidc(settings(), providerSendsBack(b.url), b.attempt, opts);
  assert.deepEqual(r.ok && r.identity, { subject: "AAAA-entra", email: "sarah@acme.example", emailVerified: null, name: "Sarah Lee" });
  person = { sub: "AAAA-entra", preferred_username: "sarah.lee", email_verified: false };
  const c = await start();
  const r2 = await completeOidc(settings(), providerSendsBack(c.url), c.attempt, opts);
  assert.deepEqual(r2.ok && r2.identity, { subject: "AAAA-entra", email: null, emailVerified: false, name: null }, "a sign-in name that is not an address is not taken for one");
});

test("refused: a state that is not the one this browser was given (an answer started elsewhere)", async () => {
  const r = await rejected(() => {}, (back) => back.searchParams.set("state", "someone-elses-state"));
  assert.equal(r.code, "answer_rejected");
});

test("refused: an answer replayed against another attempt's one-time values", async () => {
  const first = await start();
  const back = providerSendsBack(first.url);
  const second = await start();
  const r = await completeOidc(settings(), back, second.attempt, opts);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.code, "answer_rejected");
});

test("refused: the same answer used twice (the provider gives a code once)", async () => {
  const b = await start();
  const back = providerSendsBack(b.url);
  assert.equal((await completeOidc(settings(), back, b.attempt, opts)).ok, true);
  const again = await completeOidc(settings(), back, b.attempt, opts);
  assert.equal(again.ok, false);
  assert.equal(!again.ok && again.code, "provider_refused");
});

test("refused: a token signed with a key that is not the provider's", async () => {
  const r = await rejected(() => { tamper.signer = other.privateKey; });
  assert.equal(r.code, "answer_rejected");
});

test("refused: an unsigned token (alg none)", async () => {
  const r = await rejected(() => { tamper.header = { alg: "none", typ: "JWT" }; });
  assert.equal(r.code, "answer_rejected");
});

test("refused: a token from another issuer, for another audience, expired, or with another nonce", async () => {
  const cases: [string, (c: Record<string, unknown>) => Record<string, unknown>][] = [
    ["issuer", (c) => ({ ...c, iss: "https://evil.example" })],
    ["audience", (c) => ({ ...c, aud: "some-other-client" })],
    ["expired", (c) => ({ ...c, iat: Number(c.iat) - 7200, exp: Number(c.iat) - 3600 })],
    ["nonce", (c) => ({ ...c, nonce: "not-the-nonce" })],
    ["no nonce", (c) => { const { nonce: _n, ...rest } = c; return rest; }],
  ];
  for (const [name, change] of cases) {
    const r = await rejected(() => { tamper.claims = change; });
    assert.equal(r.code, "answer_rejected", name);
    assert.match(r.message, /could not be verified, so nobody was signed in/, name);
  }
});

test("refused: an answer with no ID token, and one with no subject", async () => {
  assert.equal((await rejected(() => { tamper.dropIdToken = true; })).code, "answer_rejected");
  const r = await rejected(() => { tamper.claims = (c) => { const { sub: _s, ...rest } = c; return rest; }; });
  assert.ok(r.code === "answer_rejected" || r.code === "no_identity", r.code);
});

test("refused: the PKCE verifier of another attempt", async () => {
  const r = await rejected(() => {}, undefined, (a) => ({ ...a, verifier: "x".repeat(43) }));
  assert.equal(r.code, "provider_refused");
});

test("the provider's own refusals are told apart: a wrong secret, and access denied", async () => {
  const b = await start(settings({ clientSecret: "wrong-secret" }));
  const r = await completeOidc(settings({ clientSecret: "wrong-secret" }), providerSendsBack(b.url), b.attempt, opts);
  assert.equal(!r.ok && r.code, "provider_refused");
  assert.match(!r.ok ? r.message : "", /did not accept ResLens's client ID or secret/);

  const c = await start();
  const denied = providerSendsBack(c.url, (back) => { back.searchParams.delete("code"); back.searchParams.set("error", "access_denied"); });
  const r2 = await completeOidc(settings(), denied, c.attempt, opts);
  assert.equal(!r2.ok && r2.code, "provider_refused");
  assert.match(!r2.ok ? r2.message : "", /did not let you in \(access denied\)/);
});

test("an issuer that is not a provider, describes another one, or does not answer", async () => {
  tamper.discoveryIssuer = "https://someone-else.example";
  const other1 = await beginOidc(settings(), REDIRECT, opts);
  assert.equal(!other1.ok && other1.code, "provider_misconfigured");
  forgetOidcConfigurations(); tamper = {};
  const notProvider = await beginOidc(settings({ issuer: `${ISSUER}/nothing-here` }), REDIRECT, opts);
  assert.equal(notProvider.ok, false);
  const dead = await beginOidc(settings({ issuer: "http://127.0.0.1:9" }), REDIRECT, opts);
  assert.equal(!dead.ok && dead.code, "provider_unreachable");
  assert.match(!dead.ok ? dead.message : "", /could not be reached/);
});

test("an http issuer is refused unless the test asks for it; the application never does", async () => {
  const r = await beginOidc(settings(), REDIRECT, { timeoutSeconds: 3 });
  assert.equal(r.ok, false);
});

test("requests to the provider go through the fetch it is given", async () => {
  const asked: string[] = [];
  const b = await beginOidc(settings(), REDIRECT, { ...opts, fetch: ((u: RequestInfo | URL, init?: RequestInit) => { asked.push(String(u)); return fetch(u, init); }) as typeof fetch });
  assert.equal(b.ok, true);
  assert.deepEqual(asked, [`${ISSUER}/.well-known/openid-configuration`]);
  const refusing = await beginOidc(settings({ clientId: "another" }), REDIRECT, { ...opts, fetch: (async () => { throw Object.assign(new Error("private"), { name: "EndpointRefused" }); }) as typeof fetch });
  assert.equal(!refusing.ok && refusing.code, "provider_misconfigured");
});

test("a provider that does not decode the Authorization header (Okta) still gets the right secret", async () => {
  tamper.noDecode = true;
  const b = await start();
  const r = await completeOidc(settings(), providerSendsBack(b.url), b.attempt, opts);
  assert.equal(r.ok, true, !r.ok ? `${r.code}: ${r.detail}` : "");
  assert.deepEqual(seen.tokenAuth, ["basic"]);
});

test("a wrong secret answered with a 401 challenge, as Okta answers it, is named as the client's id or secret", async () => {
  tamper.challenge = true;
  const wrong = settings({ clientSecret: "not-the-secret" });
  const b = await start(wrong);
  const r = await completeOidc(wrong, providerSendsBack(b.url), b.attempt, opts);
  assert.equal(!r.ok && r.code, "provider_refused");
  assert.match(!r.ok ? r.message : "", /did not accept ResLens's client ID or secret/);
});
