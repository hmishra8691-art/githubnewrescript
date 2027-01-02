import { adjustForModel, endOfTurn, MAX_HOLD_MS, paceFloorMs, type TurnPatience, type TurnTakingDecision } from "@rescript/engine";

/**
 * HOLDING A PAUSE (2026-11-08) — the hands-free interview's answer-in-progress. The voice-activity detector still
 * cuts speech at short pauses (each piece is transcribed while the participant goes on talking), but a piece is no
 * longer a turn. Pieces are joined here into one answer, and the answer is sent only when the turn-taking engine
 * (`endOfTurn`, packages/engine) — and, when the words alone cannot tell, the model (`/api/ai-interview/listen`) —
 * says the participant has finished AND the silence has lasted that long. Speech starting again cancels the wait
 * at once. "I'm done" (a button, or saying it) sends straight away. Nothing waits past MAX_HOLD_MS of silence.
 *
 * Framework-free and clock-injected so it is tested without a browser (`turnHold.test.ts`).
 *
 * 2027-01-01 — ROOT CAUSE of "the moderator answered while I was still talking". A piece's text arrives one to three
 * seconds after the piece was spoken (that is the speech-to-text round trip), and by then the participant is often
 * already speaking the next sentence. `piece()` used to clear the "they are speaking" mark unconditionally and then
 * measured the silence from the END OF THAT PIECE — so the wait had already "elapsed" and the unfinished answer was
 * sent at that instant, in the middle of the participant's next sentence; the moderator's reply was then written
 * from half an answer and the rest of the sentence became the answer to a question they had not heard. Now every
 * start of speech is counted until ITS piece arrives: nothing is decided while a sentence is being spoken or is
 * still being turned into text, and the silence is measured from the end of the LAST speech.
 *
 * Also since then: a capture that is dropped (the participant pressed pause mid-word) no longer leaves the hold
 * waiting for a piece that will never come; the pauses this participant resumes from are measured and become the
 * floor of every later wait (`paceFloorMs`); a piece the service could not read is counted, not forgotten; and each
 * piece can carry a provisional English reading for the page to show beside the words.
 */
export type Verdict = "complete" | "continuing" | "unclear";
export interface HoldPart { id: number; text: string; language: string | null; /** the provisional English reading: undefined = not asked or not back yet, null = none could be made */ english?: string | null }
export interface HoldView { holding: boolean; text: string; signal: TurnTakingDecision["signal"] | null; waitMs: number; consulting: boolean; parts: HoldPart[]; /** pieces of speech that could not be turned into text */ unread: number; /** a sentence is being spoken, or is still being turned into text */ open: boolean }
export interface CommitInfo { durationMs: number; pieces: number; reason: string; unread: number; language: string | null; parts: HoldPart[] }
export interface TurnHoldOptions {
  patience?: TurnPatience;
  question: () => string;
  /** send the answer (all pieces joined) */
  commit: (text: string, info: CommitInfo) => void;
  /** the study's shortest pause (ms) before an answer may be taken as finished */
  minPauseMs?: number;
  /** the pauses this participant went on talking after — shared across the interview's holds, appended to here */
  pace?: number[];
  /** how long a finished piece of speech may take to come back as text before it is counted as unread (default 90 s — longer than the two attempts the page makes) */
  pieceTimeoutMs?: number;
  /** ask the model whether the answer is finished (optional) */
  consult?: (text: string) => Promise<Verdict>;
  onView?: (v: HoldView) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

export class TurnHold {
  private text = "";
  private pieces = 0;
  private durationMs = 0;
  private lastEnd = 0;
  private timer: unknown = null;
  private gen = 0;
  /** starts of speech whose piece has not arrived yet (being spoken, or being turned into text) */
  private open = 0;
  private decision: TurnTakingDecision | null = null;
  private consulting = false;
  private parts: HoldPart[] = [];
  private unread = 0;
  private nextId = 1;
  private readonly pace: number[];
  private wantDone = false;
  private overdue: unknown = null;
  private readonly o: Required<Omit<TurnHoldOptions, "consult" | "onView" | "patience" | "minPauseMs" | "pace" | "pieceTimeoutMs">> & Pick<TurnHoldOptions, "consult" | "onView" | "patience" | "minPauseMs" | "pieceTimeoutMs">;

  constructor(o: TurnHoldOptions) {
    this.pace = o.pace ?? [];
    this.o = { now: () => Date.now(), setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>), ...o };
  }

  get holding(): boolean { return this.pieces > 0; }
  get answer(): string { return this.text; }
  /** what is known of the held words: the language most of them are in, and how many pieces could not be read */
  snapshot(): { language: string | null; unread: number } {
    const by = new Map<string, number>();
    for (const p of this.parts) if (p.language) by.set(p.language, (by.get(p.language) ?? 0) + p.text.length);
    return { language: [...by.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null, unread: this.unread };
  }
  /** words are held, or a sentence is being spoken or read: the interview is not silent */
  get active(): boolean { return this.pieces > 0 || this.open > 0; }
  private get speaking(): boolean { return this.open > 0; }

  /** the participant started speaking again: whatever was pending waits for them */
  speechStart(): void {
    /* a pause they came back from, inside one answer: this is their pace */
    if (this.open === 0 && this.lastEnd > 0 && (this.pieces > 0 || this.unread > 0)) {
      const gap = this.o.now() - this.lastEnd;
      if (gap >= 400 && gap <= MAX_HOLD_MS) { this.pace.push(Math.round(gap)); if (this.pace.length > 12) this.pace.shift(); }
    }
    this.open++;
    this.gen++;
    this.cancel();
    this.view();
  }

  /** the speech just started ended at `endAt` (its text comes later, with `piece`) — the silence is measured from here */
  speechEnd(endAt: number = this.o.now()): void {
    this.lastEnd = Math.max(this.lastEnd, endAt);
    /* its text must come back: a piece that never does (a request lost for good) is counted as unread, not waited for forever */
    if (this.overdue !== null) this.o.clearTimer(this.overdue);
    this.overdue = this.o.setTimer(() => { this.overdue = null; while (this.open > 0) { this.unread++; this.speechAborted(); } }, this.o.pieceTimeoutMs ?? 90_000);
  }

  /** a start of speech will have no piece (the capture was dropped: paused mid-word, the microphone went) */
  speechAborted(): void {
    if (this.open === 0) return;
    this.open--;
    if (!this.speaking) this.clearOverdue();
    if (!this.speaking && this.pieces && this.wantDone) { this.commit("the participant said they were done"); return; }
    if (!this.speaking && this.pieces) { if (!this.lastEnd) this.lastEnd = this.o.now(); this.decide(); } else this.view();
  }

  /**
   * A transcribed piece ended at `endAt`. Empty text = noise, or speech the service could not read (`unread`: it was
   * speech and the service failed — counted, so the turn says a part is missing). Returns the part's id (0 when empty).
   */
  piece(text: string, durationMs: number, endAt: number = this.o.now(), extra: { language?: string | null; unread?: boolean } = {}): number {
    if (this.open > 0) this.open--;
    if (this.open === 0) this.clearOverdue();
    const t = String(text ?? "").trim();
    let id = 0;
    if (t) {
      this.text = this.text ? `${this.text} ${t}` : t; this.pieces++; this.durationMs += Math.max(0, durationMs);
      id = this.nextId++;
      this.parts.push({ id, text: t, language: extra.language ?? null });
    } else if (extra.unread) this.unread++;
    this.lastEnd = Math.max(this.lastEnd, endAt);
    if (!this.pieces) { this.view(); return id; }
    /* they are already saying the next sentence (or it is still being read): nothing is decided now */
    if (this.speaking) { this.decision = null; this.cancel(); this.view(); return id; }
    if (this.wantDone) { this.commit("the participant said they were done"); return id; }
    this.decide();
    return id;
  }

  /** the provisional English reading of a held piece arrived (null: none could be made) */
  setEnglish(id: number, english: string | null): void {
    const p = this.parts.find((x) => x.id === id);
    if (!p) return;
    p.english = english;
    this.view();
  }

  private decide(): void {
    const d = endOfTurn({ answer: this.text, question: this.o.question(), pieces: this.pieces, patience: this.o.patience, resumedGapsMs: this.pace, ...(this.o.minPauseMs ? { minPauseMs: this.o.minPauseMs } : {}) });
    this.decision = d;
    if (d.action === "commit") { this.commit(d.reason); return; }
    this.schedule();
    if (d.consultAi && this.o.consult) {
      const gen = ++this.gen;
      this.consulting = true; this.view();
      void this.o.consult(this.text).then((v) => {
        if (gen !== this.gen || this.speaking || !this.decision) return;
        this.consulting = false;
        const floor = this.decision.waitMs;
        const adjusted = adjustForModel(this.decision, v, this.o.patience);
        /* the model may shorten the words' wait, never the respondent's measured pace or the study's shortest pause */
        const keep = Math.max(this.o.minPauseMs ?? 0, paceFloorMs(this.pace));
        this.decision = keep > adjusted.waitMs ? { ...adjusted, waitMs: Math.min(floor, keep) } : adjusted;
        this.schedule();
      }).catch(() => { if (gen === this.gen) { this.consulting = false; this.view(); } });
    }
  }

  /** "I'm done": send what was said now */
  commitNow(): void {
    /* a sentence is still being read: it belongs to this answer — send when it is back */
    if (this.open > 0) { this.wantDone = true; this.view(); return; }
    if (this.pieces) this.commit("the participant said they were done");
  }
  private clearOverdue(): void { if (this.overdue !== null) { this.o.clearTimer(this.overdue); this.overdue = null; } }

  /** forget everything (a typed answer took over, the interview ended); returns the words that were held */
  reset(): string { const t = this.text; this.cancel(); this.gen++; this.text = ""; this.pieces = 0; this.durationMs = 0; this.decision = null; this.consulting = false; this.open = 0; this.parts = []; this.unread = 0; this.lastEnd = 0; this.wantDone = false; this.clearOverdue(); this.view(); return t; }

  private schedule(): void {
    this.cancel();
    if (!this.decision || this.speaking) return;
    const elapsed = Math.max(0, this.o.now() - this.lastEnd);
    const left = Math.max(0, Math.min(MAX_HOLD_MS, this.decision.waitMs) - elapsed);
    const reason = this.decision.reason;
    this.timer = this.o.setTimer(() => { this.timer = null; if (!this.speaking && this.pieces) this.commit(reason); }, left);
    this.view();
  }

  private cancel(): void { if (this.timer !== null) { this.o.clearTimer(this.timer); this.timer = null; } }

  private commit(reason: string): void {
    const text = this.text, pieces = this.pieces, durationMs = this.durationMs, unread = this.unread, parts = this.parts;
    const language = this.snapshot().language;
    /* a sentence still being read belongs to the NEXT answer's count, not to a reset */
    const open = this.open;
    this.reset();
    this.open = open;
    if (text) this.o.commit(text, { durationMs, pieces, reason, unread, language, parts });
  }

  private view(): void {
    this.o.onView?.({ holding: this.pieces > 0, text: this.text, signal: this.decision?.signal ?? null, waitMs: this.decision?.waitMs ?? 0, consulting: this.consulting, parts: this.parts.map((p) => ({ ...p })), unread: this.unread, open: this.open > 0 });
  }
}
