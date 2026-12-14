# Single sign-on: design (14 December 2026)

Approved by the owner on 14 December 2026. Each customer workspace connects its own identity provider; its people
sign in through it and get the same ResLens session as today. Built inside the app, in six patches.

## Decisions

| # | Decision | Chosen |
|---|---|---|
| 1 | Protocol order | OpenID Connect first, SAML second |
| 2 | A person who arrives through SSO with no account | The account is created, as Viewer, with no project access |
| 3 | Passwords once a workspace turns SSO on | Stay on beside SSO ("allowed") until the administrator chooses "required" |
| 4 | Two-step sign-in after an SSO sign-in | Not asked by ResLens; the customer's provider enforces it |
| 5 | Proving a workspace owns an e-mail domain | A DNS TXT record, checked at the claim and daily |
| 6 | SCIM (automatic creation and removal from the directory) | Not in this round |

## What SSO replaces, and what it leaves alone

It replaces the password check. The session (`user_sessions`, one active session per account, idle and absolute
timeouts per workspace), roles, project access and the security log are unchanged: an SSO sign-in ends in the same
`rescript_login` call a password sign-in does.

## Domains

- A workspace may use SSO only for domains it has verified. A domain is verified for one workspace at a time.
- Proof: a TXT record at `_reslens-verify.<domain>` with the value `reslens-verify=<token>`.
- Checked daily. A verified domain whose record is missing has 7 days; then it lapses and SSO stops trusting it.
  A lookup that does not answer changes nothing.
- Public mailbox providers cannot be claimed.

## The three states of a workspace

| State | Password sign-in | SSO sign-in | Password reset by e-mail |
|---|---|---|---|
| off | yes | no | yes |
| allowed | yes | yes | yes |
| required | no, except break-glass accounts | yes | no, except break-glass accounts |

"Required" needs: a test sign-in that passed with the current settings, and at least one break-glass workspace
administrator who keeps a password and ResLens two-step sign-in. A platform administrator can switch a workspace
back to "allowed"; that is recorded in the customer's security log.

## Sign-in

E-mail first. If the address's domain is verified for a workspace with SSO on, the browser is sent to that
workspace's provider; otherwise the password field appears. Unknown domains and workspaces without SSO answer the
same. The provider's signed answer is checked (signature, issuer, audience, expiry, a one-time value bound to the
browser); the e-mail's domain must be verified for the workspace that owns the connection; a disabled account is
refused whatever the provider says. After the first sign-in a person is matched by the provider's stable id, not
by e-mail.

## Controls (each is a test case)

Forged or replayed answer; an answer meant for another workspace; one customer vouching for another's domain;
SAML signature wrapping; sign-in started at the provider; the client secret at rest (sealed, never returned);
open redirect after sign-in; a slow or absent provider (time limits, short caching); enumeration of customers.

## Patches

| Patch | Delivers | Migration |
|---|---|---|
| 1 | Tables for domains, connections and identities; domain claim and DNS check; nothing visible | 0127 |
| 2 | OpenID Connect sign-in behind the workspace setting, with the test button; setup page | no |
| 3 | E-mail-first sign-in page; the three states; break-glass accounts; password rules under "required" | small |
| 4 | Automatic account creation; guests under "required"; all security log events | no |
| 5 | SAML, including sign-in started at the provider | no |
| 6 | Certificate and secret expiry warnings; setup guide for Okta, Entra and Google; Security Overview text | no |

## Not in this round

SCIM; mapping provider groups to roles or projects; back-channel or single logout; more than one provider per
workspace; SSO for respondents or the client portal.

## What only the owner can do

A test against a real provider needs an account at one (a free Okta developer account or a Microsoft Entra test
tenant). Until that test has passed, the feature is "built and locally tested", not "verified with a named
provider".
