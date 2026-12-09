/**
 * THE RESPONDENT-VERIFICATION GUIDE (2026-12-10) — how Intelligent Mode places a verification question, marks an
 * attention check, and branches on what the survey knows about the respondent while the interview runs (engine
 * `securityActions.ts`, `verification.ts`; schema `timer.ts` BEHAVIOR_SOURCES). Sent only when a request is about
 * bots, captchas, human verification, fraud, duplicates or attention checks (`verificationIntent`), lifted into the
 * cached system prefix like every guide. Every `{"op":…}` line is applied by the engine as written
 * (`verificationGuide.test.ts`).
 */
export const COPILOT_VERIFICATION_GUIDE = `RESPONDENT VERIFICATION — bots, captchas, fraud, duplicates and attention checks are native settings, never a script.
A CAPTCHA / "prove you are human" QUESTION is a verification question: add an open-text question, then set_verification {target, kind typed|count, onFail block|flag}. typed = type the word shown in a picture; count = count the shapes in a picture. block keeps the page until it is right (what a captcha does); flag lets the interview go on and records it. It is drawn here: no reCAPTCHA, nothing fetched from a third party — never promise reCAPTCHA or a "score from Google".
A CHALLENGE AT THE LINK, before the first page: set_deployment {"botChallenge": true}. ONE RESPONSE PER RESPONDENT: set_deployment {"allowRetake": false}.
AN ATTENTION CHECK is an ordinary choice question marked with set_attention_check {target, kind explicit|instruction|trap|reverse|repeat|knowledge, expected: [the option codes that pass — for trap, the codes that FAIL], paired (repeat: the earlier question)}. A miss is flagged for review; it never ends the interview by itself. To end it, add a branch on the answer.
BRANCHING ON THE RESPONDENT: any condition may read the behaviour values human_score (0–1, 1 = no reason to doubt; low early in an interview means little), fraud_score (0–130; 30+ is doubtful), duplicate (true: this browser already finished this survey), duplicate_score (0|100), verified (true|false after a verification question), channel (live|test|preview), language. Example condition: behavior.human_score <= 0.5, behavior.duplicate = true. These are this survey's own measures, not a third party's.
SCORING AFTER THE INTERVIEW (speeders, straight-lining, gibberish or AI-like open ends, duplicate devices) is set_quality_settings.
{"op":"set_deployment","botChallenge":true,"allowRetake":false}
{"op":"set_verification","target":"VERIFY","kind":"typed","onFail":"block"}
{"op":"set_attention_check","target":"AC1","kind":"instruction","expected":[3]}
{"op":"set_verification","target":"VERIFY","on":false}`;

/** a request about bots, captchas, human verification, fraud, duplicate respondents or attention checks */
export function verificationIntent(text: string): boolean {
  return /\bcaptchas?\b|\bre-?captcha\b|\bbots?\b|\bbot[- ](?:detection|check|protection|prevention)\b|\bhuman (?:verification|check)\b|\bprove (?:you|they) are (?:human|not a robot)\b|\bnot a robot\b|\banti-?spam\b|\bfraud\w*|\bduplicate (?:respondents?|responses?|submissions?|entries)\b|\bballot[- ]?box\b|\battention[- ]checks?\b|\btrap questions?\b|\binstructed[- ]response\b|\brespondent verification\b|\bverification questions?\b|\bverify (?:the )?respondents?\b|\brelevant ?id\b/i.test(text);
}
