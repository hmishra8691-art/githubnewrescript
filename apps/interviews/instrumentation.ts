/**
 * EVERY UNCAUGHT SERVER ERROR IS REPORTED (platform audit 2026-12-30, gap 4).
 *
 * Next.js calls `onRequestError` for an error thrown by a route handler, a page render or a server action that
 * nothing caught. It becomes one `[rescript:error]` line with an incident id and — when ERROR_WEBHOOK_URL is set —
 * one alert, at most once a minute for the same failure (`@rescript/storage/observe`).
 *
 * What this does not see: a handler that catches its own error and answers 500 itself, and anything in the
 * browser. Routes wrapped in `observed` report for themselves and never reach this hook.
 */
import { requestErrorReporter } from "@rescript/storage/observe";

export const onRequestError = requestErrorReporter("interviews");
