# Security

## Reporting a vulnerability

Report a suspected vulnerability privately; do not open a public issue.

- If you have access to this repository: use **Security → Report a vulnerability** (GitHub private vulnerability
  reporting). It has to be enabled in the repository settings; until it is, write to the owner directly.
- If you are a customer or a researcher without access: write to the support address shown in the product. A
  dedicated security address and a `/.well-known/security.txt` are not set up yet (security plan, P1).

Say what you found, how to reproduce it, and what an attacker could do with it. Please do not test against
production data that is not yours, and do not run denial-of-service or social-engineering tests.

## What happens next

| Severity | Mitigation | Fix |
| --- | --- | --- |
| Critical | within 24 hours | within 7 days |
| High | — | within 30 days |
| Medium | — | within 90 days |
| Low | — | next planned release, or accepted in writing |

Every report becomes one tracked item with an owner, a deadline, the fix, the test that proves it and the retest.
The same scale applies to findings of a penetration test and to dependency advisories.

## What guards the code

- `verify` (GitHub Actions) on every push to `main` and every pull request: build, type checks, tests, the
  authorization, tenancy, row-level-security and migration audits, and every migration replayed on a clean database.
- `pnpm audit:deps`: a high or critical advisory in a production dependency fails the build unless
  `security/accepted-advisories.json` accepts its package with a reason and a date that has not passed.
- Dependabot opens update pull requests (`.github/dependabot.yml`).

## What is not in place yet

No independent penetration test has been run, and no certification is held. Branch protection, required review and
secret scanning are repository settings and are not confirmed here.
