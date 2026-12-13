#!/usr/bin/env node
/**
 * DEPENDENCY AUDIT GATE (security plan P0 item 9, 2026-12-12).
 *
 *   node scripts/dependency-audit.mjs              run `pnpm audit --prod --json` and judge it
 *   node scripts/dependency-audit.mjs --self-test  check the judge on written cases (no network)
 *   node scripts/dependency-audit.mjs --file x.json judge a saved audit (for a machine without the registry)
 *
 * WHAT FAILS THE BUILD
 *   · a HIGH or CRITICAL advisory in a production dependency whose package is not accepted in
 *     security/accepted-advisories.json;
 *   · an accepted package whose `until` date has passed — an acceptance is a promise with a date, not a waiver;
 *   · an acceptance without a reason, a date or a way out.
 * Moderate and low advisories are printed and do not fail: they are worked through with the update PRs.
 * An acceptance that no longer matches anything is reported so it can be deleted.
 *
 * It judges by PACKAGE, not by advisory id: a package behind on a major version gathers a new advisory every few
 * weeks, and a list of ids would be edited weekly while saying nothing more than "next is behind".
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FAILING = new Set(["high", "critical"]);

/** @returns {{ problems: string[], notes: string[], counts: Record<string, number> }} */
export function judge(audit, acceptedFile, today) {
  const problems = [], notes = [], counts = {};
  const accepted = Array.isArray(acceptedFile?.accepted) ? acceptedFile.accepted : [];
  const byPackage = new Map();
  for (const a of accepted) {
    const name = typeof a?.package === "string" ? a.package : "";
    if (!name) { problems.push("an acceptance names no package"); continue; }
    if (!a.reason || !a.removedBy) problems.push(`${name}: an acceptance needs a reason and what removes it`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(a.until ?? ""))) problems.push(`${name}: an acceptance needs an "until" date (YYYY-MM-DD)`);
    byPackage.set(name, a);
  }
  const advisories = Object.values(audit?.advisories ?? {});
  const seen = new Set();
  const failing = new Map();
  for (const adv of advisories) {
    const sev = String(adv.severity ?? "").toLowerCase();
    counts[sev] = (counts[sev] ?? 0) + 1;
    seen.add(adv.module_name);
    if (!FAILING.has(sev)) continue;
    const list = failing.get(adv.module_name) ?? [];
    list.push(`${sev}: ${String(adv.title ?? "").slice(0, 110)} (${adv.url ?? adv.github_advisory_id ?? "no link"})`);
    failing.set(adv.module_name, list);
  }
  for (const [name, list] of failing) {
    const a = byPackage.get(name);
    if (!a) { problems.push(`${name}: ${list.length} high or critical advisor${list.length === 1 ? "y" : "ies"} and no acceptance — update it, or accept it with a reason and a date:\n    ${list.join("\n    ")}`); continue; }
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(a.until)) && a.until < today) problems.push(`${name}: accepted until ${a.until}, which has passed (${list.length} high or critical). ${a.removedBy ?? ""}`.trim());
    else notes.push(`${name}: ${list.length} high or critical, accepted until ${a.until} — ${a.removedBy}`);
  }
  for (const [name] of byPackage) if (!failing.has(name)) notes.push(`${name}: accepted, but no high or critical advisory names it any more — delete the acceptance${seen.has(name) ? " (lower-severity advisories remain)" : ""}`);
  return { problems, notes, counts };
}

function selfTest() {
  const adv = (module_name, severity, title = "t") => ({ module_name, severity, title, url: "https://example.test/a" });
  const audit = (...a) => ({ advisories: Object.fromEntries(a.map((x, i) => [i, x])) });
  const ok = (cond, what) => { if (!cond) { console.error(`self-test failed: ${what}`); process.exit(1); } };
  const acc = (o) => ({ accepted: [{ package: "next", until: "2027-01-31", reason: "r", removedBy: "upgrade", ...o }] });
  ok(judge(audit(), { accepted: [] }, "2026-12-12").problems.length === 0, "nothing found, nothing accepted");
  ok(judge(audit(adv("left-pad", "moderate"), adv("x", "low")), { accepted: [] }, "2026-12-12").problems.length === 0, "moderate and low do not fail");
  ok(judge(audit(adv("unzipper", "high")), { accepted: [] }, "2026-12-12").problems.length === 1, "a high advisory with no acceptance fails");
  ok(judge(audit(adv("next", "critical"), adv("next", "high")), acc({}), "2026-12-12").problems.length === 0, "an accepted package passes before its date");
  ok(judge(audit(adv("next", "critical")), acc({}), "2027-02-01").problems.length === 1, "and fails after it");
  ok(judge(audit(adv("next", "critical")), acc({}), "2027-01-31").problems.length === 0, "the date itself is still inside");
  ok(judge(audit(adv("next", "high")), acc({ reason: "" }), "2026-12-12").problems.some((p) => /needs a reason/.test(p)), "an acceptance needs a reason");
  ok(judge(audit(adv("next", "high")), acc({ until: "soon" }), "2026-12-12").problems.some((p) => /until/.test(p)), "and a real date");
  ok(judge(audit(adv("zod", "high")), acc({}), "2026-12-12").problems.length === 1, "an acceptance covers its own package only");
  ok(judge(audit(), acc({}), "2026-12-12").notes.some((n) => /delete the acceptance/.test(n)), "a stale acceptance is reported");
  ok(judge({}, null, "2026-12-12").problems.length === 0, "an empty audit and no file");
  console.log("dependency-audit: self-test passed (11 cases)");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  if (args.includes("--self-test")) { selfTest(); process.exit(0); }
  let raw;
  const fileAt = args.indexOf("--file");
  if (fileAt >= 0) raw = readFileSync(args[fileAt + 1], "utf8");
  else {
    try { raw = execFileSync("pnpm", ["audit", "--prod", "--json"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }); }
    catch (e) { raw = e.stdout || ""; if (!raw) { console.error(`dependency-audit: pnpm audit did not answer (${String(e.message).split("\n")[0]}). The registry may be unreachable; nothing was judged.`); process.exit(2); } }
  }
  let audit;
  try { audit = JSON.parse(raw); } catch { console.error("dependency-audit: the audit output is not JSON; nothing was judged."); process.exit(2); }
  if (audit?.error) { console.error(`dependency-audit: the registry answered with an error (${audit.error.code ?? ""} ${audit.error.message ?? ""}); nothing was judged.`); process.exit(2); }
  const accepted = JSON.parse(readFileSync(join(root, "security/accepted-advisories.json"), "utf8"));
  const today = new Date().toISOString().slice(0, 10);
  const { problems, notes, counts } = judge(audit, accepted, today);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`dependency-audit: ${total} advisor${total === 1 ? "y" : "ies"} in production dependencies (${["critical", "high", "moderate", "low"].map((s) => `${counts[s] ?? 0} ${s}`).join(", ")})`);
  for (const n of notes) console.log(`  note  ${n}`);
  for (const p of problems) console.error(`  FAIL  ${p}`);
  if (problems.length) { console.error(`dependency-audit: ${problems.length} problem(s)`); process.exit(1); }
  console.log("dependency-audit: 0 problem(s)");
}
