import { surveyIntegrity, type SurveyIntegrity } from "@rescript/engine";
import type { SurveyDefinition } from "@rescript/schema";

/**
 * "IS THIS QUESTION THE TYPE IT SAYS IT IS?" — FOR INTELLIGENT MODE, AS FACTS (2027-01-01).
 *
 * A request about a grid showing the wrong labels, a Numeric Matrix drawing radio buttons, or a question "behaving
 * like another type" carries the result of the engine's own check of this survey (`surveyIntegrity`): per question,
 * what was expected, what is there, and what corrects it. Deterministic — no model decides whether a column is
 * numeric. The model's part is to explain it and to propose the correction as ordinary survey actions.
 */
export function integrityIntent(text: string): boolean {
  const t = text.toLowerCase();
  const grid = /\b(grid|matrix|matrices|column|columns|row labels?|scale)\b/.test(t) || /ग्रिड|मैट्रिक्स|कॉलम/.test(text);
  const wrong = /\b(wrong|incorrect|generic|option 1|column 1|not showing|showing|displays?|displaying|instead of|mismatch|mis-?classif|rendered? as|behav(?:es|ing) like|looks like|becomes?|turned into|label|labels)\b/.test(t) || /गलत|ग़लत|लेबल|दिख/.test(text);
  if (grid && wrong) return true;
  return /\b(question types?|type)\b.*\b(wrong|incorrect|mismatch|audit|check|validate|verify|conflict)\b/.test(t) || /\b(audit|check|validate|verify)\b.*\bquestion types?\b/.test(t);
}

export function integrityBlock(def: SurveyDefinition, found: SurveyIntegrity = surveyIntegrity(def)): string {
  const lines: string[] = [];
  lines.push("QUESTION TYPES AND LABELS — THE ENGINE'S CHECK OF THIS SURVEY (computed by rule; state these findings, and do not report a type or label problem that is not listed).");
  lines.push("How a grid is read: a Single- or Multi-Select Matrix takes its scale from its options and nothing from columns; a Numeric, Text, Dropdown or Constant-Sum Matrix takes its columns, and each column's own type decides the control the respondent gets and how the answer is stored, analysed and exported.");
  lines.push(`${found.questions} questions read: ${found.counts.error} error, ${found.counts.warning} warning, ${found.counts.info} note.`);
  if (!found.findings.length) lines.push("- nothing found: every question's type, variant, columns and labels agree.");
  for (const f of found.findings.slice(0, 30)) {
    lines.push(`- ${f.severity.toUpperCase()} ${f.code} (${f.questionType}) [${f.rule}]: ${f.message} Expected: ${f.expected}. Found: ${f.actual}. Correction: ${f.correction}${f.fixable ? " (one click in the question's Properties panel)" : ""}`);
  }
  if (found.findings.length > 30) lines.push(`- … and ${found.findings.length - 30} more`);
  lines.push("What you can do: propose the correction with your normal actions (change a question's type, set a grid's columns or options, relabel), or tell the author where the one-click correction is. What you cannot do: see the respondent's screen or run a test — do not say a grid \"now renders correctly\"; say what the definition now contains.");
  return lines.join("\n");
}
