import * as oidc from "openid-client";

/**
 * SINGLE SIGN-ON: THE OPENID CONNECT EXCHANGE (2026-12-14; docs/SSO-DESIGN-2026-12-14.md, patch 2).
 *
 * One flow only: authorization code with PKCE, started here. `beginOidc` builds the address the browser is sent to
 * and the three one-time values that go with it; `completeOidc` takes the address the provider sent the browser
 * back to and returns who the provider says the person is, or why the answer was not accepted.
 *
 * Nothing cryptographic is written here. The signature, issuer, audience, expiry, state and nonce checks are the
 * library's (`openid-client`); this file decides what to ask for, which claims to read, and how a refusal is
 * worded. It imports nothing from the server, so `oidc.test.ts` runs the whole exchange against a provider the
 * test starts itself, including forged, expired and replayed answers.
 */

export interface OidcSettings {
  issuer: string;
  clientId: string;
  clientSecret: string;
}

export interface OidcOptions {
  /** every request to the provider goes through this (the server passes a fetch that refuses private addresses) */
  fetch?: typeof fetch;
  /** seconds allowed for each request to the provider */
  timeoutSeconds?: number;
  /** http:// issuers. For the test's own provider on localhost; never set by the application. */
  allowInsecure?: boolean;
}

/** the one-time values of one sign-in attempt; kept, sealed, in the browser's cookie until the provider answers */
export interface OidcAttempt {
  state: string;
  nonce: string;
  verifier: string;
}

export interface OidcIdentity {
  /** the provider's stable id for the person */
  subject: string;
  /** lower case; null when the provider sent none that looks like an address */
  email: string | null;
  /** false only when the provider says so; null when it does not say */
  emailVerified: boolean | null;
  name: string | null;
}

export type OidcFailureCode =
  | "provider_unreachable"   // discovery or the token request did not complete
  | "provider_misconfigured" // the provider's own description is unusable (no endpoints, a different issuer)
  | "provider_refused"       // the provider answered with an error (access_denied, invalid_client, ...)
  | "answer_rejected"        // the answer failed a check: state, nonce, signature, issuer, audience, expiry
  | "no_identity";           // a valid answer with no subject

export type OidcResult<T> = ({ ok: true } & T) | { ok: false; code: OidcFailureCode; message: string; detail: string };

const CONFIG_TTL_MS = 10 * 60_000;
const configs = new Map<string, { at: number; config: oidc.Configuration }>();

async function configuration(s: OidcSettings, o: OidcOptions): Promise<oidc.Configuration> {
  const key = `${s.issuer}\n${s.clientId}\n${s.clientSecret.length}:${s.clientSecret.slice(-6)}`;
  const hit = configs.get(key);
  if (hit && Date.now() - hit.at < CONFIG_TTL_MS) return hit.config;
  const options: oidc.DiscoveryRequestOptions = { timeout: o.timeoutSeconds ?? 8 };
  if (o.fetch) options[oidc.customFetch] = o.fetch as oidc.CustomFetch;
  /*
   * The ID token's SIGNATURE is checked against the provider's published keys. The library leaves this off by
   * default for the code flow, because the token arrives straight from the provider over TLS and the standard lets
   * a client rely on that. The design promises the check, and the first run of this file's test showed a token
   * signed with a stranger's key being accepted without it.
   */
  options.execute = o.allowInsecure ? [oidc.enableNonRepudiationChecks, oidc.allowInsecureRequests] : [oidc.enableNonRepudiationChecks];
  /* the provider says how its token endpoint wants the secret; where it says nothing, the standard's default is
     the Authorization header. An app registered for one method refuses the other (Okta does). */
  let config = await oidc.discovery(new URL(s.issuer), s.clientId, undefined, basicAuth(s.clientSecret), options);
  const methods = config.serverMetadata().token_endpoint_auth_methods_supported;
  if (Array.isArray(methods) && !methods.includes("client_secret_basic") && methods.includes("client_secret_post")) {
    config = await oidc.discovery(new URL(s.issuer), s.clientId, undefined, oidc.ClientSecretPost(s.clientSecret), options);
  }
  if (configs.size > 200) configs.clear();
  configs.set(key, { at: Date.now(), config });
  return config;
}

/**
 * The client's id and secret in the Authorization header.
 *
 * Not the library's own `ClientSecretBasic`: that one percent-encodes `-`, `_` and `.` (as `%2D`, `%5F`, `%2E`),
 * which the standard allows and which a provider that does not decode the header reads as a different secret.
 * Okta's secrets are full of `-` and `_`, and the first test against a real Okta account (14 December 2026) was
 * refused at the token request for exactly this. Here only what has to be encoded is encoded, so a secret made of
 * letters, digits, `-`, `_`, `.` and `~` travels as it is: right for a provider that decodes and for one that does not.
 */
function basicAuth(clientSecret: string): oidc.ClientAuth {
  const enc = (v: string) => encodeURIComponent(v).replace(/%20/g, "+");
  return (_as, client, _body, headers) => {
    headers.set("authorization", `Basic ${Buffer.from(`${enc(client.client_id)}:${enc(clientSecret)}`).toString("base64")}`);
  };
}

/** Forget what was read from providers (after a connection's settings change; and between tests). */
export function forgetOidcConfigurations(): void {
  configs.clear();
}

function failure(e: unknown, during: "discovery" | "exchange"): { ok: false; code: OidcFailureCode; message: string; detail: string } {
  const err = e as { name?: string; code?: string; message?: string; error?: string; error_description?: string; cause?: { code?: string; message?: string; name?: string } };
  const detail = [err.name, err.code, err.error, err.error_description ?? err.message, err.cause?.code ?? err.cause?.message].filter(Boolean).join(" | ").slice(0, 400);
  const code = String(err.code ?? "");
  /* the provider answered the browser or the token request with an OAuth error of its own */
  /* the token request was answered 401 with a challenge: the provider did not accept the client's id and secret */
  if (code === "OAUTH_WWW_AUTHENTICATE_CHALLENGE") {
    return { ok: false, code: "provider_refused", detail, message: "The identity provider did not accept ResLens's client ID or secret. An administrator needs to check them on the single sign-on page." };
  }
  if (err.name === "AuthorizationResponseError" || err.name === "ResponseBodyError" || err.error) {
    const said = String(err.error ?? "");
    return {
      ok: false, code: "provider_refused", detail,
      message: said === "access_denied" ? "The identity provider did not let you in (access denied). Ask your administrator whether you are assigned to this application."
        : said === "invalid_client" ? "The identity provider did not accept ResLens's client ID or secret. An administrator needs to check them on the single sign-on page."
        : `The identity provider refused the sign-in${said ? ` (${said})` : ""}.`,
    };
  }
  if (err.name === "EndpointRefused" || err.cause?.name === "EndpointRefused") return { ok: false, code: "provider_misconfigured", detail, message: "The identity provider's address points somewhere ResLens will not connect to. Use the provider's public https address." };
  if (during === "discovery") {
    if (/OAUTH_(JSON_ATTRIBUTE_COMPARISON_FAILED|RESPONSE_IS_NOT_CONFORM|PARSE_ERROR|INVALID_RESPONSE|MISSING_SERVER_METADATA)|ERR_INVALID_URL/.test(code) || /does not match|issuer/i.test(String(err.message))) {
      return { ok: false, code: "provider_misconfigured", detail, message: "The issuer address does not describe an OpenID Connect provider, or describes a different one. Copy the issuer exactly as your provider shows it." };
    }
    return { ok: false, code: "provider_unreachable", detail, message: "The identity provider could not be reached. Check the issuer address; if it is right, the provider may be down." };
  }
  if (code === "OAUTH_TIMEOUT" || err.name === "TimeoutError" || err.name === "AbortError" || /fetch failed|ECONN|ENOTFOUND|network/i.test(detail)) {
    return { ok: false, code: "provider_unreachable", detail, message: "The identity provider did not answer in time. Try again." };
  }
  return { ok: false, code: "answer_rejected", detail, message: "The identity provider's answer could not be verified, so nobody was signed in. Start the sign-in again." };
}

/**
 * Where to send the browser, and the one-time values to remember for its return.
 * `scope` asks for the person's id, e-mail address and name and nothing else.
 */
export async function beginOidc(s: OidcSettings, redirectUri: string, o: OidcOptions = {}): Promise<OidcResult<{ url: string; attempt: OidcAttempt }>> {
  let config: oidc.Configuration;
  try { config = await configuration(s, o); } catch (e) { return failure(e, "discovery"); }
  if (!config.serverMetadata().authorization_endpoint || !config.serverMetadata().token_endpoint) {
    return { ok: false, code: "provider_misconfigured", detail: "no authorization or token endpoint in the provider's metadata", message: "The identity provider does not describe where to sign in. Check the issuer address." };
  }
  const attempt: OidcAttempt = { state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier() };
  const url = oidc.buildAuthorizationUrl(config, {
    redirect_uri: redirectUri,
    scope: "openid email profile",
    response_type: "code",
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: await oidc.calculatePKCECodeChallenge(attempt.verifier),
    code_challenge_method: "S256",
  });
  return { ok: true, url: url.href, attempt };
}

const looksLikeEmail = (v: unknown): v is string => typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

/**
 * The provider's answer, checked. `returned` is the full address the browser came back to (code and state in its
 * query string); `redirectUri` must be the one `beginOidc` was given.
 *
 * The e-mail address is the `email` claim; Microsoft Entra often sends none and puts the sign-in name in
 * `preferred_username`, which is used only when it is shaped like an address. Whether that address may sign in is
 * decided elsewhere (lib/sso/decide.ts): its domain has to be one the workspace has proved.
 */
export async function completeOidc(s: OidcSettings, returned: URL, attempt: OidcAttempt, o: OidcOptions = {}): Promise<OidcResult<{ identity: OidcIdentity }>> {
  let config: oidc.Configuration;
  try { config = await configuration(s, o); } catch (e) { return failure(e, "discovery"); }
  let claims: Record<string, unknown> | undefined;
  try {
    const tokens = await oidc.authorizationCodeGrant(config, returned, {
      expectedState: attempt.state,
      expectedNonce: attempt.nonce,
      pkceCodeVerifier: attempt.verifier,
      idTokenExpected: true,
    });
    claims = tokens.claims() as Record<string, unknown> | undefined;
  } catch (e) {
    return failure(e, "exchange");
  }
  const subject = typeof claims?.sub === "string" ? claims.sub : "";
  if (!subject) return { ok: false, code: "no_identity", detail: "the ID token has no sub", message: "The identity provider's answer did not say who signed in." };
  const email = looksLikeEmail(claims?.email) ? claims.email.trim().toLowerCase()
    : looksLikeEmail(claims?.preferred_username) ? claims.preferred_username.trim().toLowerCase() : null;
  const ev = claims?.email_verified;
  return {
    ok: true,
    identity: {
      subject, email,
      emailVerified: ev === true || ev === "true" ? true : ev === false || ev === "false" ? false : null,
      name: typeof claims?.name === "string" && claims.name.trim() ? claims.name.trim().slice(0, 200) : null,
    },
  };
}
