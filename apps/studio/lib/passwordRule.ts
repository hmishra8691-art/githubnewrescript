/**
 * ONE MINIMUM LENGTH FOR A STAFF PASSWORD (2026-12-11; platform audit SEC-5).
 *
 * Sign-up and the profile page asked for 10 characters; the reset link accepted 8. So the easiest way to hold a
 * weaker password than the product allows was to "forget" it. Every place a researcher's password is set reads this
 * one rule. No import from the server: the reset page is a client component and states the rule before the attempt.
 *
 * The respondent portal has its own rule (`PASSWORD_MIN` in @rescript/access/respondent), which is also 10.
 */
export const STAFF_PASSWORD_MIN = 10;
export const passwordTooShort = (password: string): boolean => password.length < STAFF_PASSWORD_MIN;
export const PASSWORD_LENGTH_MESSAGE = `Use at least ${STAFF_PASSWORD_MIN} characters.`;
