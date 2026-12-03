"use client";
import React from "react";
import type { Question } from "@rescript/schema";
import { SurveyDefinition } from "@rescript/schema";
import { normaliseQuestionOrder, canonicalizeSurveyConditions, ensureElementIds, migrateLegacyCustomCode, autoCodeAfterEdit, protectCollectedData, reconcileStale, mergeSurveys, type ProtectedItem } from "@rescript/engine";
import { serialRunner, isOwnWrite, rememberSent } from "@/lib/draftSave";
import { sendJson } from "@/lib/compressedBody";
import { codesFrozenBy } from "@/lib/responseSummary";

/**
 * Central Studio state — the single source of truth for the survey being
 * edited.
 *
 * The editing model has two levels, deliberately:
 *
 *   DRAFT    what you are editing. Autosaved to `surveys.draft_definition`
 *            about a second after you stop typing. Never served to a
 *            respondent. Survives refresh, navigation and browser crashes.
 *
 *   VERSION  an immutable snapshot, cut when you press "Save version". Only a
 *            version can be deployed, and a deployed version can never change
 *            — a respondent mid-survey must not have the questionnaire move
 *            under them.
 *
 * Before this split, the only persistence was the explicit save, so any edit
 * not followed by a click was lost silently on refresh, and every settings
 * tweak had to become a publishable version.
 */

export type SaveState =
  | { kind: "clean"; savedAt: string | null }
  | { kind: "dirty" }
  | { kind: "saving" }
  | { kind: "saved"; savedAt: string }
  | { kind: "error"; message: string }
  /**
   * The server refused the write because this editor is behind. Nothing was
   * overwritten. Autosave STOPS until the programmer decides what to do —
   * retrying would be the very thing that loses work.
   */
  | { kind: "conflict"; message: string; serverRevision: number | null }
  /**
   * THE SAVE WAS REFUSED BECAUSE THIS SESSION NO LONGER HOLDS THE PROJECT —
   * not because anybody's work disagrees. Distinct from `conflict`, and that
   * distinction is a bug fix.
   *
   * Both arrive as HTTP 409, and this store used to treat every 409 as a
   * revision conflict. So an editor who lost the lock for a moment — which is
   * exactly what happens when the same person signs in from a second machine
   * (P0-2) — was told "this survey was changed somewhere else", which was
   * false, and had autosave permanently blocked until they reloaded the page,
   * which is where the reports of "I signed in on my laptop and then could
   * not save at all" come from.
   *
   * Nothing is overwritten and nothing is discarded: the draft in this editor
   * is still the newest version of the work. `recoverable` says whether taking
   * editing back is possible from here, so the UI can offer a button rather
   * than an apology.
   */
  | { kind: "lock_lost"; message: string; recoverable: boolean; heldByName: string | null }
  /**
   * The session ended mid-edit. Also NOT data loss, and the message must say
   * so first: the person's fear on reading any of this is that their work is
   * gone (§24).
   */
  | { kind: "signed_out"; message: string }
  /** the draft columns are missing — migration 0003 has not been applied */
  | { kind: "unavailable"; message: string };

export interface StudioState {
  def: SurveyDefinition;
  surveyDbId: string;
  currentVersionId: string | null;
  /** true when the draft differs from the last saved version */
  dirty: boolean;
  /** autosave status, for the header indicator */
  saveState: SaveState;
  selectedQuestionId: string | null;
  /**
   * True once this survey has collected LIVE responses.
   *
   * Code re-sequencing rewrites references across the definition, but it
   * cannot rewrite answers already stored against the old codes — a
   * respondent who chose code 4 is recorded as having chosen 4, and moving
   * that option to 3 rewrites what they said. So once this is true, codes
   * freeze: the inputs go read-only and `resequence` refuses.
   *
   * LIVE only, deliberately. Test data is disposable and a programmer editing
   * a survey through its test link would otherwise find the codes frozen by
   * their own pilot interviews.
   */
  codesFrozen: boolean;
  /**
   * DELETION PROTECTION (2026-11-15, engine dataProtection.ts). While the survey has live responses (`codesFrozen`),
   * an edit that removes a question, option, row or column that holds data is turned into a hide — in `update` and
   * `replace`, where every edit passes. This is what the last such edit kept, for the notice the Studio shows.
   */
  dataProtectNotice: { items: ProtectedItem[]; at: number } | null;
  dismissDataProtectNotice(): void;
  /**
   * THE PASTE ENGINE'S REPORT (2026-11-17, engine pasteClean.ts): what a paste's programmer notes were turned into,
   * and the ones that could not be read with confidence (kept in the question's Notes) — shown once by the Studio.
   */
  pasteNotice: { applied: string[]; review: string[]; questions?: number; undoDepth?: number; at: number } | null;
  notePaste(n: { applied: string[]; review: string[]; questions?: number; /** the undo depth before the paste: "Undo the paste" goes back to it */ undoDepth?: number }): void;
  dismissPasteNotice(): void;
  /** a control that hid something itself instead of deleting it reports it here, for the same notice */
  noteDataProtected(items: ProtectedItem[]): void;
  /** ask the server again whether live responses exist (after publishing, when the window regains focus) */
  refreshDataLock(): void;
  /**
   * READ-ONLY MODE (§19).
   *
   * True whenever this session does not hold the project's edit lock — the
   * starting assumption, and the settled state for a viewer, a reviewer, and
   * an editor whose lock a colleague holds or took away. An edit-capable user
   * who opens a free project leaves it within one collaboration tick, without
   * pressing anything.
   *
   * It is a MIRROR of the server's answer, refreshed by the collaboration
   * poll, never a decision made here. `update` and `replace` refuse while it
   * is set, and the autosave will not run — so a client that somehow keeps
   * editing cannot silently queue a write that the backend is going to reject
   * anyway. The backend refusing is what makes it safe; this makes it kind.
   */
  readOnly: boolean;
  readOnlyReason: string | null;
  setReadOnly(readOnly: boolean, reason?: string | null): void;
  update(mutator: (draft: SurveyDefinition) => void): void;
  /**
   * Undo / redo across every edit that went through `update` or `replace`
   * (req §21). Structural drags move a lot at once, so being able to take one
   * back is what makes dragging safe to try.
   */
  /** returns false when there was nothing to undo — a caller reverting a
      failed save must not believe it reverted something */
  undo(): boolean;
  redo(): boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** What undo would take back, for the button's tooltip. */
  undoLabel: string | null;
  redoLabel: string | null;
  /** how many edits undo can take back — a caller (and a browser suite) can tell an edit was NOT made */
  undoDepth: number;
  /** S3b: this session's undo history (oldest first) — the definition before each labelled edit (per-script history) */
  editHistory: { def: SurveyDefinition; label: string }[];
  /** Name the edit the next `update` performs, so undo can describe it. */
  labelNextEdit(label: string): void;
  /** switch the centre panel — lets one panel point at another */
  goToTab?(tab: string): void;
  setGoToTab(fn: (tab: string) => void): void;
  /**
   * A panel with unsaved local edits (the Quota Dashboard's inline edit, for
   * one) registers a guard; the leftnav asks it before switching tabs and the
   * guard may refuse. Null when nothing is pending.
   */
  setLeaveGuard(fn: (() => boolean) | null): void;
  canLeaveTab(): boolean;
  replace(def: SurveyDefinition): void;
  select(questionId: string | null): void;
  /**
   * A version was cut (or restored): this editor is now that version.
   *
   * `opts.saved` is the definition object that was SENT — pass it and anything
   * typed during the round trip keeps its pending autosave instead of being
   * silently dropped. `opts.version` is the number the server assigned, merged
   * without counting as an edit.
   */
  markSaved(versionId: string, revision?: number | null, opts?: { saved?: SurveyDefinition; version?: string }): void;
  /**
   * True once a write has been refused because this editor is behind the
   * server. Read the REF, not `saveState`: any edit after the conflict (even
   * the blur-commit a button click causes) flips the visible state to "dirty"
   * for a render, and a guard on the visible state let a stale editor cut a
   * version right over newer work.
   */
  hasConflict(): boolean;
  /**
   * Record that the server refused a write because this editor is behind.
   * The draft autosave sets this itself on a 409; cutting a VERSION can be
   * refused the same way, and must land the editor in the same terminal
   * state — otherwise the programmer keeps clicking a button that will never
   * work and is told only by a toast that fades.
   */
  noteConflict(serverRevision: number | null, message?: string): void;
  /** flush any pending autosave now; resolves when the draft is stored */
  flushDraft(): Promise<boolean>;
  /**
   * The definition the store holds RIGHT NOW — after `replace` normalised
   * question order and option codes — for code that must record exactly
   * what was written (the Intelligent history's "after"; comparing against
   * the proposal's own result instead gave a false "the survey has changed"
   * on revert, the audit's R21). Read through a ref: valid straight after
   * `replace`, before React has re-rendered.
   */
  currentDef(): SurveyDefinition;
  /** the save state right now, for code that runs after `await flushDraft()` (the rendered `saveState` is a render behind) */
  currentSaveState(): SaveState;
  /** the revision right now — for code that runs after an await */
  currentRevision(): number | null;
  /**
   * The revision this editor is working on top of. Sent with every write so
   * the server can refuse one that is behind; null means migration 0004 is
   * not applied and writes are unguarded.
   */
  revision: number | null;
  /** true when stale-write protection is NOT active, so the header can say so */
  unguarded: boolean;
  toast(msg: string, kind?: "ok" | "err"): void;
  /** P7: what the last reconcile with another editor's work brought in, and what clashed */
  coeditNotice: { sentence: string; conflicts: { where: string; what: string; mine: string; theirs: string }[]; touched: string[]; at: number } | null;
  dismissCoeditNotice(): void;
  syncFromServer(serverDraft: unknown, serverRevision: number | null, who?: string | null): boolean;
}

const Ctx = React.createContext<StudioState | null>(null);
export const useStudio = () => {
  const v = React.useContext(Ctx);
  if (!v) throw new Error("useStudio outside provider");
  return v;
};

/** How long to wait after the last edit before autosaving. */
const AUTOSAVE_DEBOUNCE_MS = 900;

export function StudioProvider({
  initial, surveyDbId, versionId, draftSavedAt, revision: initialRevision,
  readOnly: initialReadOnly, children,
}: {
  initial: SurveyDefinition;
  surveyDbId: string;
  versionId: string | null;
  /**
   * Start read-only, and stay that way until the SERVER says otherwise.
   *
   * This is a safe default, not a workflow: the collaboration poll asks for
   * the lock as soon as the editor mounts on an editing tab and clears this
   * within a tick if the project is free. What it prevents is the window in
   * between — a client that assumed it could edit, let someone type, and then
   * discovered at save time that a colleague had the lock.
   *
   * It used to be a workflow, and that was the bug: the editor opened in view
   * mode and waited for the user to find an "Enter edit mode" button, which
   * reads as "the project became read-only on its own" and, for anyone who
   * started typing first, as "my changes did not persist".
   */
  readOnly?: boolean;
  /** when the loaded draft was last autosaved, if it came from a draft */
  draftSavedAt?: string | null;
  /** the row revision this editor loaded; null before migration 0004 */
  revision?: number | null;
  children: React.ReactNode;
}) {
  /*
   * A survey saved with the old Custom code fields opens with that JavaScript
   * already in Styles, animations & scripts — the one place it runs — so the
   * editor never shows a field that no longer exists, or a script twice.
   */
  const [def, setDef] = React.useState<SurveyDefinition>(() => migrateLegacyCustomCode(initial).def);
  const [dirty, setDirty] = React.useState(!!draftSavedAt);
  const [saveState, setSaveStateRaw] = React.useState<SaveState>(
    draftSavedAt ? { kind: "clean", savedAt: draftSavedAt } : { kind: "clean", savedAt: null },
  );
  /*
   * The save state in a ref as well, written with it: an awaited
   * flushDraft() reads the outcome before the next render. Every write goes
   * through here, so the ref IS the latest state — an updater is applied to
   * it at once rather than at render time (where it would run after, and
   * overwrite, a refusal that a flush set in the same tick).
   */
  const saveStateRef = React.useRef(saveState);
  const setSaveState = React.useCallback((next: SaveState | ((prev: SaveState) => SaveState)) => {
    const v = typeof next === "function" ? next(saveStateRef.current) : next;
    saveStateRef.current = v;
    setSaveStateRaw(v);
  }, []);
  const [selectedQuestionId, setSelected] = React.useState<string | null>(null);
  const [currentVersionId, setVersionId] = React.useState<string | null>(versionId);
  const [toastMsg, setToastMsg] = React.useState<{ msg: string; kind: "ok" | "err" } | null>(null);
  const [codesFrozen, setCodesFrozen] = React.useState(false);
  const codesFrozenRef = React.useRef(false);
  codesFrozenRef.current = codesFrozen;
  const [dataProtectNotice, setDataProtectNotice] = React.useState<{ items: ProtectedItem[]; at: number } | null>(null);
  const [pasteNotice, setPasteNotice] = React.useState<{ applied: string[]; review: string[]; questions?: number; undoDepth?: number; at: number } | null>(null);
  /** hide instead of delete once live data exists; never loses the edit if the check itself fails */
  const keepCollectedData = (prev: SurveyDefinition, next: SurveyDefinition): SurveyDefinition => {
    if (!codesFrozenRef.current) return next;
    try {
      const kept = protectCollectedData(prev, next);
      if (!kept.changed && !kept.restored.length) return next;
      setDataProtectNotice({ items: kept.restored, at: Date.now() });
      return kept.def;
    } catch (e) {
      console.warn("[rescript:data-protection] check failed", e);
      return next;
    }
  };
  const [revision, setRevision] = React.useState<number | null>(initialRevision ?? null);
  const [unguarded, setUnguarded] = React.useState(false);
  const [readOnly, setReadOnlyState] = React.useState(initialReadOnly ?? true);
  const [readOnlyReason, setReadOnlyReason] = React.useState<string | null>(null);
  /* refs, because `update` and the autosave read this from closures that were
     created before the poll changed it */
  const readOnlyRef = React.useRef(readOnly);
  readOnlyRef.current = readOnly;
  const readOnlyReasonRef = React.useRef(readOnlyReason);
  readOnlyReasonRef.current = readOnlyReason;
  const goToTabRef = React.useRef<((tab: string) => void) | undefined>(undefined);
  const leaveGuardRef = React.useRef<(() => boolean) | null>(null);
  const toastTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  /* a standalone raiser: `value.toast` cannot be called from inside the object
     literal that defines it */
  /*
   * OPTION CODES, ENFORCED HERE — beside the question order, at the one point
   * every edit passes through. Whatever wrote a condition (the visual
   * builder, the expression editor, the JSON tab, an import, the copilot), a
   * value that is an option's LABEL is stored as its CODE, so no screen can
   * leave a `Q3 = "Yes"` behind that never matches a respondent. Said once,
   * when it happens.
   */
  /** the unresolved-code problems the last edit was told about, so the same set is not toasted twice */
  const lastUnresolved = React.useRef("");
  const unresolvedTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const withOptionCodes = (d: SurveyDefinition): SurveyDefinition => {
    const legacy = migrateLegacyCustomCode(d);
    const r = canonicalizeSurveyConditions(legacy.def);
    const changes = [...legacy.changes, ...r.changes];
    /*
     * WHAT COULD NOT BE RESOLVED IS SAID TOO. A rule comparing with a code the
     * question no longer has (`Q1 = 2` after Blue became 20 by some path that
     * did not retarget it, or after Blue was deleted) can never be true, and
     * the only sign of it was a lint on another tab. Said once per distinct
     * set of problems — not on every keystroke while the set stays the same,
     * and not again when it has already been said for the previous edit.
     */
    const unresolvedKey = r.unresolved.join("\n");
    if (unresolvedTimer.current) { clearTimeout(unresolvedTimer.current); unresolvedTimer.current = null; }
    if (!unresolvedKey) lastUnresolved.current = "";
    else if (unresolvedKey !== lastUnresolved.current) {
      /* held for a moment: a code being typed ("2" → "20") is unresolved between keystrokes and resolved again when the field is left */
      const list = r.unresolved;
      unresolvedTimer.current = setTimeout(() => {
        unresolvedTimer.current = null;
        lastUnresolved.current = unresolvedKey;
        const more = list.length > 2 ? ` (+${list.length - 2} more)` : "";
        showToast(`Logic refers to codes that do not exist — ${list.slice(0, 2).join("; ")}${more}. See Logic › Check.`, "err");
      }, 800);
    }
    if (!changes.length) return d;
    showToast(`Logic tidied — ${changes.slice(0, 2).join("; ")}${changes.length > 2 ? ` (+${changes.length - 2} more)` : ""}.`);
    return r.def;
  };
  const showToast = React.useCallback((msg: string, kind: "ok" | "err" = "ok") => {
    setToastMsg({ msg, kind });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 3500);
  }, []);

  /**
   * Undo history.
   *
   * Each entry is the WHOLE definition as it was before an edit, which is
   * affordable because the definition is already cloned on every update and
   * bounded because only the last 50 are kept. Storing deltas instead would
   * mean a second model of what an edit is, and the two would drift.
   */
  const [past, setPast] = React.useState<{ def: SurveyDefinition; label: string }[]>([]);
  const [future, setFuture] = React.useState<{ def: SurveyDefinition; label: string }[]>([]);
  /*
   * …and the same two in refs, because `undo` is called from `await`ed code.
   *
   * Every other store method deliberately reads through a ref (`latest`,
   * `revisionRef`, `readOnlyRef`) so that a closure created before the last
   * edit still sees it; `undo` and `redo` read the render-time `past` and
   * `future` arrays instead. `QuotaDashboard` does `s.update(…)`, awaits
   * `flushDraft()`, and calls `s.undo()` on failure — and the `s` it awaited
   * cannot see the entry its own `update` pushed, so `undo` restored the state
   * from before the PRECEDING edit and `touched()` queued an autosave of it. A
   * failed quota save could overwrite an already-saved question edit.
   */
  const pastRef = React.useRef(past);
  pastRef.current = past;
  const futureRef = React.useRef(future);
  futureRef.current = future;
  const nextLabel = React.useRef<string | null>(null);
  const UNDO_LIMIT = 50;

  /* both halves move together, and the refs move FIRST — a caller that acts on
     the history before React has re-rendered must see what it just did */
  const setHistory = React.useCallback((
    p: { def: SurveyDefinition; label: string }[],
    f: { def: SurveyDefinition; label: string }[],
  ) => {
    pastRef.current = p; futureRef.current = f;
    setPast(p); setFuture(f);
  }, []);
  const pushHistory = React.useCallback((prev: SurveyDefinition, label: string) => {
    setHistory([...pastRef.current, { def: prev, label }].slice(-UNDO_LIMIT), []);
  }, [setHistory]);

  // The autosave always sends the LATEST definition, never a snapshot taken
  // when the timer was set — that distinction is the whole bug class this
  // replaces.
  const latest = React.useRef(def);
  latest.current = def;
  /** the revision every write is based on; kept in a ref so no save closes
   *  over a stale one */
  const revisionRef = React.useRef<number | null>(initialRevision ?? null);
  /** set once a write has been refused — no further autosave may run */
  const blocked = React.useRef(false);
  const autosaveTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  /*
   * ONE WRITE AT A TIME, IN ORDER (07-10 review, Suraj #5 — see lib/draftSave).
   * Every draft write goes through this queue, so no two read the same
   * revision; the "await whatever is in flight, then go" it replaces let two
   * waiters wake together and refuse each other as "changed elsewhere".
   */
  const saveQueue = React.useRef(serialRunner<boolean>()).current;
  /** the last few definitions this editor sent — how a refusal is told from a lost answer (`isOwnWrite`) */
  const sentRef = React.useRef<SurveyDefinition[]>([]);
  /*
   * P7 — THE SURVEY AS THIS EDITOR LAST HAD IT IN STEP WITH THE SERVER: what it loaded, then each save the server
   * took, then each server copy it reconciled with. It is the base of a three-way merge when a save is refused as
   * stale or the collaboration poll says the draft has moved on (packages/engine coedit.ts).
   */
  const syncedRef = React.useRef<SurveyDefinition>(def);
  const [coeditNotice, setCoeditNotice] = React.useState<{ sentence: string; conflicts: { where: string; what: string; mine: string; theirs: string }[]; touched: string[]; at: number } | null>(null);
  /**
   * Bring the server's copy and this editor's together. Returns false (and changes nothing) when the server's copy
   * cannot be read or the merge would not give a survey that runs. The undo history is carried across: each kept
   * step is merged with the server's copy too, so Undo takes back THIS editor's edits and never the other person's.
   */
  const reconcileRef = React.useRef<(serverRaw: unknown, serverRevision: number | null, who: string | null) => boolean>(() => false);
  reconcileRef.current = (serverRaw, serverRevision, who) => {
    const parsed = SurveyDefinition.safeParse(serverRaw);
    if (!parsed.success) return false;
    const server = ensureElementIds(parsed.data).def;
    const base = syncedRef.current, mine = latest.current;
    const r = reconcileStale(base, mine, server, who);
    if (!r.ok || !r.def) return false;
    const rebase = (stack: { def: SurveyDefinition; label: string }[]) => stack.slice(-30).flatMap((e) => { const m = mergeSurveys(base, e.def, server, { prefer: "mine" }); return m.ok && m.def ? [{ ...e, def: m.def }] : []; });
    if (r.incoming || r.conflicts.length) setHistory(rebase(pastRef.current), rebase(futureRef.current));
    syncedRef.current = server;
    if (serverRevision !== null) { revisionRef.current = serverRevision; setRevision(serverRevision); }
    if (r.def !== mine) { latest.current = r.def; setDef(r.def); }
    if (r.incoming || r.conflicts.length) setCoeditNotice({ sentence: r.sentence, conflicts: r.conflicts.map((c) => ({ where: c.where, what: c.what, mine: c.mine, theirs: c.theirs })), touched: r.touched, at: Date.now() });
    return true;
  };
  const sandbox = surveyDbId === "sandbox";
  /*
   * TEST SEAM — `window.__rescriptSaveFault(kind)`, honoured ONLY in the
   * sandbox (surveyDbId "sandbox"), which has no row and so never writes:
   * the next flushDraft / autosave resolves FALSE with the save state set to
   * `kind` ("conflict", "lock_lost" or "error") and the message a real
   * refusal of that kind carries — how a browser suite checks that the
   * editor says "not saved" when a save is refused (the Intelligent
   * history's save_failed, the copilot card's "Try saving again"). One-shot:
   * the save after it succeeds again. Ignored on a real survey.
   */
  const saveFault = React.useRef<"conflict" | "lock_lost" | "error" | null>(null);
  /** P7 seam: the "server's copy" a simulated stale save is refused against, so the reconcile path runs in the sandbox */
  const saveFaultDraft = React.useRef<unknown>(null);
  const faultShown = React.useRef(false);
  React.useEffect(() => {
    if (!sandbox) return;
    const w = window as unknown as { __rescriptSaveFault?: (kind: string, serverDraft?: unknown) => void };
    w.__rescriptSaveFault = (kind, serverDraft) => { saveFault.current = kind === "conflict" || kind === "lock_lost" || kind === "error" ? kind : null; saveFaultDraft.current = kind === "conflict" ? serverDraft ?? null : null; };
    return () => { delete w.__rescriptSaveFault; };
  }, [sandbox]);

  // S1c (SE-29): the sandbox's script audit log compares later saves with the fixture as this editor opened it
  React.useEffect(() => {
    if (!sandbox) return;
    void fetch(`/api/surveys/sandbox/script-audit`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ definition: latest.current, baseline: true }), cache: "no-store",
    }).then((r) => r.text()).catch(() => undefined); // the reply is read so the request ends (2026-11-10: left unread it stayed open for the life of the page)
  }, [sandbox]);

  const persistDraft = React.useCallback((): Promise<boolean> => saveQueue(async (): Promise<boolean> => {
    if (sandbox) {
      // the /sandbox fixture has no database row — except for the fault a suite asked for (see the seam above)
      const fault = saveFault.current;
      saveFault.current = null;
      if (fault === "conflict" && saveFaultDraft.current) {
        /* a stale save with the server's copy in hand: reconcile exactly as the real path does */
        const serverDraft = saveFaultDraft.current; saveFaultDraft.current = null;
        if (reconcileRef.current(serverDraft, null, "another editor")) return true;
        setSaveState({ kind: "conflict", message: "this survey changed elsewhere; your save was refused", serverRevision: null });
      }
      else if (fault === "conflict") setSaveState({ kind: "conflict", message: "this survey changed elsewhere; your save was refused", serverRevision: null });
      else if (fault === "lock_lost") setSaveState({ kind: "lock_lost", message: "This session is not currently holding the edit lock for the project.", recoverable: true, heldByName: null });
      else if (fault === "error") setSaveState({ kind: "error", message: "save failed (500)" });
      if (fault) { faultShown.current = true; return false; }
      // the save after a simulated refusal clears it, as the real one would
      if (faultShown.current) { faultShown.current = false; setSaveState({ kind: "dirty" }); }
      // S1c (SE-29): the sandbox writes no draft, so its script audit log is kept in the Studio's memory from here
      void fetch(`/api/surveys/sandbox/script-audit`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ definition: latest.current }), cache: "no-store",
      }).then((r) => r.text()).catch(() => undefined);
      return true;
    }
    // never overlap two writes to the same row: `saveQueue` runs this after the previous write has settled
    // A conflict means this editor is behind. Writing again would overwrite
    // whatever is newer, so autosave stops until the programmer resolves it.
    if (blocked.current) return false;
    /*
     * Never autosave without the lock. The route refuses it (409) regardless,
     * but attempting it would flip the header into an error state on every
     * debounce tick for a viewer who happened to trigger a mutation — noise
     * that describes a client bug rather than anything the user can act on.
     */
    if (readOnlyRef.current) return false;
    const attempt = async (retried: boolean): Promise<boolean> => {
    // the exact object being sent — compared after the round trip, so a save
    // that lands while newer edits exist never reports "all changes saved"
    const sent = latest.current;
    const baseRevision = revisionRef.current;
    const body = JSON.stringify({
      definition: sent,
      baseVersionId: versionId,
      baseRevision,
    });
    sentRef.current = rememberSent(sentRef.current, sent);
    setSaveState({ kind: "saving" });
    const startedAt = Date.now();
    console.debug("[rescript:save] draft start", { surveyId: surveyDbId, baseRevision, questions: sent.questions.length });
      try {
        // gzipped when large (lib/compressedBody.ts): ~5× smaller on the wire (Master Demo 196 KB → 37 KB)
        const r = await sendJson(`/api/surveys/${surveyDbId}/draft`, body, { method: "PUT", cache: "no-store" });
        const d = await r.json().catch(() => ({}));
        if (r.status === 501) {
          setSaveState({ kind: "unavailable", message: d.error ?? "autosave unavailable" });
          return false;
        }
        /*
         * A 409 is two completely different events and they must not be
         * confused (see the `lock_lost` note on SaveState). The revision
         * conflict is the one that carries `conflict: true`; a lock refusal
         * carries `keepChanges` and a lock `code`. Discriminating on the body
         * rather than the status is the fix.
         */
        if (r.status === 409 && d.conflict === true) {
          /*
           * NOT A CONFLICT WHEN THE "NEWER WORK" IS OUR OWN — an earlier save
           * the server took and whose answer never reached us. Adopt its
           * revision and send again, once. Anything this editor did not send
           * is a real conflict and is handled below as it always was.
           */
          if (!retried && typeof d.revision === "number" && ownWrite(d.serverDraft)) {
            console.info("[rescript:save] refusal was this editor's own earlier write — adopting revision", { surveyId: surveyDbId, baseRevision, serverRevision: d.revision });
            revisionRef.current = d.revision;
            setRevision(d.revision);
            return attempt(true);
          }
          /*
           * P7 — SOMEBODY ELSE'S WORK, NOT A DEAD END. The server's copy is merged with this editor's (their changes
           * come in, these stay, a clash keeps this editor's and is shown), the server's revision is adopted and the
           * merged survey is sent, once. If the merge cannot give a survey that runs, the refusal stands as before.
           */
          if (!retried && typeof d.revision === "number" && d.serverDraft && reconcileRef.current(d.serverDraft, d.revision, null)) {
            console.info("[rescript:save] stale save reconciled with the server's copy", { surveyId: surveyDbId, baseRevision, serverRevision: d.revision });
            return attempt(true);
          }
          console.warn("[rescript:save] draft REFUSED (stale)", { surveyId: surveyDbId, baseRevision, serverRevision: d.revision, ms: Date.now() - startedAt });
          blocked.current = true;
          setSaveState({
            kind: "conflict",
            message: d.error ?? "this survey changed elsewhere; your save was refused",
            serverRevision: typeof d.revision === "number" ? d.revision : null,
          });
          return false;
        }
        if (r.status === 409 || (r.status === 403 && d.code === "no_capability")) {
          console.warn("[rescript:save] draft REFUSED (lock)", { surveyId: surveyDbId, code: d.code, ms: Date.now() - startedAt });
          /*
           * Autosave is NOT blocked here. The lock is very often coming back
           * — the collaboration poll re-acquires it as soon as it is free —
           * and a save that succeeds thirty seconds later without the user
           * doing anything is the outcome they want. Blocking would turn a
           * momentary hiccup into a dead editor needing a reload, which is
           * the P0-2 behaviour being removed.
           */
          setSaveState({
            kind: "lock_lost",
            message: d.error ?? "This session is not currently holding the edit lock for the project.",
            recoverable: d.recoverable !== false,
            heldByName: d.lock?.name ?? null,
          });
          return false;
        }
        if (r.status === 401 || d.signedOut === true) {
          console.warn("[rescript:save] draft REFUSED (session)", { surveyId: surveyDbId, code: d.code });
          setSaveState({
            kind: "signed_out",
            message: d.error ?? "Your session has ended, so this save was not accepted.",
          });
          return false;
        }
        if (r.status === 423) {
          // the owner froze the project. Not recoverable by this user, and not
          // a conflict — their work is intact and they need to be told why.
          setSaveState({ kind: "error", message: d.error ?? "This project has been locked by its owner and cannot be changed." });
          return false;
        }
        if (!r.ok) {
          console.warn("[rescript:save] draft FAILED", { surveyId: surveyDbId, baseRevision, status: r.status, error: d.error, ms: Date.now() - startedAt });
          setSaveState({ kind: "error", message: d.error ?? `save failed (${r.status})` });
          return false;
        }
        console.debug("[rescript:save] draft done", { surveyId: surveyDbId, baseRevision, newRevision: d.revision, ms: Date.now() - startedAt });
        if (typeof d.revision === "number") {
          revisionRef.current = d.revision;
          setRevision(d.revision);
        }
        /* the server now holds what was sent: that is the base for the next reconcile */
        syncedRef.current = sent;
        if (d.unguarded) setUnguarded(true);
        /* the server kept something this editor had removed (live responses exist): lock on, and say what */
        if (Array.isArray(d.dataProtected) && d.dataProtected.length) {
          setCodesFrozen(true);
          setDataProtectNotice({ items: d.dataProtected as ProtectedItem[], at: Date.now() });
        }
        /*
         * The server's schema did not recognise part of what we sent, so that
         * part was not stored — better said than silently dropped.
         *
         * Newer servers send the list of paths; older ones sent `true`. An
         * empty list never reaches here (the server omits the key), because an
         * empty array is truthy and used to turn every lossless save into a
         * reported failure.
         */
        const lost = Array.isArray(d.droppedFields)
          ? d.droppedFields
          : d.droppedFields === true
            ? []
            : null;
        if (lost) {
          setSaveState({
            kind: "error",
            message:
              "Not stored: " +
              (lost.length ? lost.join(", ") : "some settings") +
              ". Everything else in this save was stored. The server does not know " +
              (lost.length === 1 ? "this setting" : "these settings") +
              " — reload the page; if it happens again, report the path shown here.",
          });
          return false;
        }
        // edits made during the round trip are not saved yet — say so; the
        // debounced autosave they scheduled will pick them up
        if (latest.current !== sent) setSaveState({ kind: "dirty" });
        else setSaveState({ kind: "saved", savedAt: d.savedAt ?? new Date().toISOString() });
        return true;
      } catch (e) {
        console.warn("[rescript:save] draft FAILED", { surveyId: surveyDbId, baseRevision, error: (e as Error).message });
        setSaveState({ kind: "error", message: (e as Error).message || "network error" });
        return false;
      }
    };
    return attempt(false);
  }), [sandbox, surveyDbId, versionId, setSaveState, saveQueue]);

  /** Is this draft one this editor sent? Compared in the form the server stores it (schema defaults, element ids). */
  const ownWrite = (serverDraft: unknown): boolean => {
    if (!serverDraft || !sentRef.current.length) return false;
    const stored = (x: unknown) => {
      const parsed = SurveyDefinition.safeParse(x);
      return parsed.success ? ensureElementIds(parsed.data).def : x;
    };
    try { return isOwnWrite(stored(serverDraft), sentRef.current.map(stored)); }
    catch { return false; }
  };

  /** Debounced autosave, rescheduled on every edit. */
  const scheduleDraftSave = React.useCallback(() => {
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(() => { void persistDraft(); }, AUTOSAVE_DEBOUNCE_MS);
  }, [persistDraft]);

  const flushDraft = React.useCallback(async (): Promise<boolean> => {
    if (autosaveTimer.current) {
      clearTimeout(autosaveTimer.current);
      autosaveTimer.current = null;
    }
    // queued behind any write in flight — see `saveQueue`
    return persistDraft();
  }, [persistDraft]);

  /**
   * Last line of defence: if work is still unsaved when the tab closes, warn.
   * Autosave makes this rare, but "rare" is not "never" — a save can be in
   * flight, or offline.
   */
  React.useEffect(() => {
    const unsaved = () =>
      saveState.kind === "dirty" || saveState.kind === "saving" ||
      saveState.kind === "error" || saveState.kind === "conflict" ||
      // a refused save is unsaved work, and these two are the states where
      // the user is most likely to close the tab believing it went through
      saveState.kind === "lock_lost" || saveState.kind === "signed_out" ||
      (saveState.kind === "unavailable" && dirty);
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!unsaved()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [saveState, dirty]);

  /*
   * One cheap probe on mount: a survey with live data must not have its codes
   * moved.
   *
   * THIS READ WAS WRONG FROM THE DAY IT WAS WRITTEN, and silently. It asked
   * for `d.total ?? d.rows?.length`, but the endpoint answers
   * `{ live: {…, total}, test: {…, total} }` — there is no top-level `total`
   * and no `rows`, so `n` was 0 on every survey that has ever existed and
   * `codesFrozen` was never once true. Every guard downstream was therefore
   * dead code: the "Codes are frozen once responses exist" tooltip never
   * appeared, the inputs were never disabled, and `resequence` renumbered
   * options on live surveys mid-field — the exact thing `renumber.ts` says in
   * its own header that its caller must refuse.
   *
   * A shape mismatch between two of our own files, with no type between them
   * and no test, cost the strongest data-integrity guard in the editor. The
   * shape now has ONE reader, `codesFrozenBy`, and a suite that runs it over
   * the real endpoint's real answer.
   */
  /*
   * ASKED AGAIN, NOT ONCE (2026-11-15). The first live response can arrive while the editor is open — a survey is
   * published and shared from this very tab — and from that moment a deletion must become a hide. So the probe runs
   * on mount, when the window regains focus, every two minutes, and on request (after a publish). It only ever
   * turns the lock ON here: live data does not un-arrive.
   */
  const probeDataLock = React.useCallback(() => {
    if (sandbox) {
      /* the /sandbox fixture has no responses table; a browser suite states that live data exists */
      if (typeof window !== "undefined" && (window as unknown as { __rescriptSandboxLive?: boolean }).__rescriptSandboxLive === true) setCodesFrozen(true);
      return;
    }
    fetch(`/api/surveys/${surveyDbId}/responses?format=summary`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d && codesFrozenBy(d)) setCodesFrozen(true); })
      .catch(() => { /* offline / not deployed yet — the server refuses a destructive save on its own */ });
  }, [surveyDbId, sandbox]);
  React.useEffect(() => {
    setCodesFrozen(false);
    probeDataLock();
    const onFocus = () => probeDataLock();
    window.addEventListener("focus", onFocus);
    const t = window.setInterval(probeDataLock, 120_000);
    return () => { window.removeEventListener("focus", onFocus); window.clearInterval(t); };
  }, [probeDataLock]);

  const touched = () => {
    setDirty(true);
    /*
     * A conflict is terminal until reload, and a signed-out session cannot be
     * recovered by typing — an edit made after either must not relabel the
     * header "Unsaved changes" as if autosave were still running.
     *
     * `lock_lost` deliberately is NOT sticky: it usually resolves itself
     * within one poll, autosave keeps trying, and going back to "Unsaved
     * changes" is the truth while it does.
     */
    setSaveState((prev) =>
      prev.kind === "conflict" || prev.kind === "signed_out" ? prev : { kind: "dirty" });
    scheduleDraftSave();
  };

  const value: StudioState = {
    def,
    surveyDbId,
    revision,
    unguarded,
    currentVersionId,
    dirty,
    saveState,
    selectedQuestionId,
    codesFrozen,
    dataProtectNotice,
    dismissDataProtectNotice: () => setDataProtectNotice(null),
    noteDataProtected: (items) => setDataProtectNotice({ items, at: Date.now() }),
    pasteNotice,
    notePaste: (n) => { if (n.applied.length || n.review.length || n.questions) setPasteNotice({ ...n, at: Date.now() }); },
    dismissPasteNotice: () => setPasteNotice(null),
    refreshDataLock: probeDataLock,
    goToTab: (tab) => goToTabRef.current?.(tab),
    setGoToTab(fn) { goToTabRef.current = fn; },
    setLeaveGuard(fn) { leaveGuardRef.current = fn; },
    canLeaveTab: () => (leaveGuardRef.current ? leaveGuardRef.current() : true),
    /**
     * `latest.current` is the previous definition, not `setDef`'s argument.
     *
     * Pushing onto the undo stack from inside a state updater would run twice
     * under React's development double-invocation and record every edit twice,
     * so one ⌘Z would appear to do nothing. The ref is kept in step on every
     * render and on every mutation below, which makes it the safe source.
     */
    readOnly,
    readOnlyReason,
    setReadOnly(next, reason) {
      setReadOnlyState(next);
      setReadOnlyReason(next ? reason ?? null : null);
      // leaving read-only clears a stale "refused" toast; entering it stops
      // the debounced save that an in-flight edit may already have scheduled
      if (next && autosaveTimer.current) {
        clearTimeout(autosaveTimer.current);
        autosaveTimer.current = null;
      }
    },
    update(mutator) {
      if (readOnlyRef.current) {
        showToast(readOnlyReasonRef.current ?? "This project is read-only. Your changes have not been made.", "err");
        return;
      }
      const label = nextLabel.current ?? "edit";
      nextLabel.current = null;
      const prev = latest.current;
      let draft = structuredClone(prev);
      mutator(draft);
      draft = withOptionCodes(draft);
      /* once live responses exist, removing something that holds data hides it instead (engine dataProtection.ts) */
      draft = keepCollectedData(prev, draft);
      /*
       * ONE QUESTION ORDER, ENFORCED HERE.
       *
       * Dragging a question rewrote the page's `questionIds` and left
       * `def.questions` alone, so the Questions panel and the flow showed one
       * order while every logic picker, the variable dictionary and the JSON
       * showed another — permanently, since nothing ever reconciled them.
       * Normalising at the single point every edit passes through means no
       * screen has to remember to sort, and none can disagree.
       */
      normaliseQuestionOrder(draft);
      /*
       * AUTOMATIC QUESTION CODES (2026-11-13, engine autoCode.ts). A block switched to automatic coding is
       * renumbered when its questions are added, removed or moved — here, where every edit passes — with every
       * reference following. Never once responses exist (codes are frozen then), and never while a code is typed.
       */
      if (!codesFrozenRef.current) {
        try {
          const auto = autoCodeAfterEdit(prev, draft);
          if (auto.changes.length) { draft = auto.def; normaliseQuestionOrder(draft); }
        } catch { /* numbering must never lose an edit */ }
      }
      latest.current = draft;
      pushHistory(prev, label);
      setDef(draft);
      touched();
    },
    replace(next) {
      if (readOnlyRef.current) {
        showToast(readOnlyReasonRef.current ?? "This project is read-only. Your changes have not been made.", "err");
        return;
      }
      const label = nextLabel.current ?? "replace survey";
      nextLabel.current = null;
      const prev = latest.current;
      /* an imported or restored definition arrives in whatever order it was
         written in; it joins the survey in flow order like everything else */
      next = withOptionCodes(next);
      /* an import, a restored version, pasted JSON or an AI rewrite must not drop collected data either */
      next = keepCollectedData(prev, next);
      normaliseQuestionOrder(next);
      latest.current = next;
      pushHistory(prev, label);
      setDef(next);
      touched();
    },
    labelNextEdit(label) { nextLabel.current = label; },
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undoLabel: past.length ? past[past.length - 1].label : null,
    redoLabel: future.length ? future[future.length - 1].label : null,
    undoDepth: past.length,
    editHistory: past,
    /** true when something was undone — a caller reverting a failed save needs to know */
    undo() {
      const stack = pastRef.current;
      if (stack.length === 0) return false;
      const entry = stack[stack.length - 1];
      const current = latest.current;
      latest.current = entry.def;
      setHistory(stack.slice(0, -1), [...futureRef.current, { def: current, label: entry.label }]);
      setDef(entry.def);
      touched();
      return true;
    },
    redo() {
      const stack = futureRef.current;
      if (stack.length === 0) return false;
      const entry = stack[stack.length - 1];
      const current = latest.current;
      latest.current = entry.def;
      setHistory([...pastRef.current, { def: current, label: entry.label }].slice(-UNDO_LIMIT), stack.slice(0, -1));
      setDef(entry.def);
      touched();
      return true;
    },
    select: setSelected,
    markSaved(vid, nextRevision, opts) {
      setVersionId(vid);
      if (typeof nextRevision === "number") {
        revisionRef.current = nextRevision;
        setRevision(nextRevision);
      }
      blocked.current = false;

      /*
       * "ALL CHANGES SAVED" MUST BE TRUE OF THE DEFINITION ON SCREEN.
       *
       * This cleared the pending autosave and declared the editor clean,
       * unconditionally. The version body was built from the definition as it
       * was BEFORE the POST and the versions route nulls `draft_definition`
       * server-side, so anything typed during the round trip scheduled an
       * autosave that this then cancelled: the header read "All changes
       * saved", the `beforeunload` guard stayed silent, and closing the tab
       * lost the edits.
       *
       * `opts.saved` is the object that was actually sent. The same identity
       * test `persistDraft` already makes — `latest.current !== sent` — answers
       * whether anything landed after it, and if something did, those
       * keystrokes are still pending and get an autosave rather than a lie.
       */
      const pending = !!opts?.saved && latest.current !== opts.saved;

      /*
       * The assigned version number is merged HERE rather than through
       * `update()`, which would push an undo entry and mark the editor dirty
       * for a number the server just chose.
       */
      if (opts?.version && latest.current.meta.version !== opts.version) {
        const merged = { ...latest.current, meta: { ...latest.current.meta, version: opts.version } };
        latest.current = merged;
        setDef(merged);
      }

      setDirty(pending);
      if (pending) {
        setSaveState({ kind: "dirty" });
        scheduleDraftSave();
      } else {
        // nothing is pending: cancel a queued autosave rather than letting it
        // recreate a draft that differs from the version by nothing at all
        if (autosaveTimer.current) {
          clearTimeout(autosaveTimer.current);
          autosaveTimer.current = null;
        }
        setSaveState({ kind: "clean", savedAt: new Date().toISOString() });
      }
    },
    flushDraft,
    currentDef: () => latest.current,
    currentSaveState: () => saveStateRef.current,
    currentRevision: () => revisionRef.current,
    hasConflict: () => blocked.current,
    noteConflict(serverRevision, message) {
      blocked.current = true;
      setSaveState({
        kind: "conflict",
        message: message ?? "this survey changed elsewhere; your save was refused",
        serverRevision,
      });
    },
    toast(msg, kind = "ok") { showToast(msg, kind); },
    coeditNotice,
    dismissCoeditNotice: () => setCoeditNotice(null),
    /*
     * P7: the collaboration poll says the server's draft has moved on. The server's copy is reconciled with this
     * editor's now, without waiting for a save to be refused. With nothing of its own pending the editor simply
     * shows the newer survey and stays clean; otherwise the merged survey is the next save.
     */
    syncFromServer(serverDraft, serverRevision, who) {
      if (blocked.current || saveStateRef.current.kind === "saving") return false;
      if (typeof serverRevision === "number" && revisionRef.current !== null && serverRevision <= revisionRef.current) return false;
      const before = latest.current;
      const hadOwn = JSON.stringify(before) !== JSON.stringify(syncedRef.current);
      if (!reconcileRef.current(serverDraft, serverRevision, who ?? null)) return false;
      if (hadOwn) { setDirty(true); setSaveState({ kind: "dirty" }); scheduleDraftSave(); }
      return true;
    },
  };

  /**
   * ⌘Z / ⌘⇧Z, except while typing.
   *
   * A text field has its own undo stack and the programmer expects it, so a
   * keystroke inside one is left to the browser; taking it over would make
   * undo mean two different things depending on focus.
   */
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
      const el = e.target as HTMLElement | null;
      const typing = !!el && (
        el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable
      );
      if (typing) return;
      e.preventDefault();
      if (e.shiftKey) value.redo();
      else value.undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /*
   * A SURVEY SAVED BEFORE option codes were enforced may hold conditions
   * that compare an answer with an option's text. Once this editor may write,
   * they are repaired once — as an ordinary, undoable edit, so the next save
   * (and publish) carries logic that actually matches respondents.
   */
  const repairedOnLoad = React.useRef(false);
  React.useEffect(() => {
    if (readOnly || repairedOnLoad.current) return;
    repairedOnLoad.current = true;
    if (!canonicalizeSurveyConditions(latest.current).changes.length && !migrateLegacyCustomCode(initial).changes.length) return;
    value.labelNextEdit("Tidy logic and scripts");
    value.update(() => { /* withOptionCodes does the work */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {toastMsg && <div className={`toast ${toastMsg.kind}`}>{toastMsg.msg}</div>}
    </Ctx.Provider>
  );
}

export function selectedQuestion(s: StudioState): Question | null {
  return s.def.questions.find((q) => q.id === s.selectedQuestionId) ?? null;
}

let seq = 0;
export const uid = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${(seq++).toString(36)}`;

/** All references usable in conditions / piping, for pickers. */
export function refOptions(def: SurveyDefinition): { value: string; label: string }[] {
  return [
    ...def.questions.map((q) => ({ value: q.id, label: `${q.code} — ${q.variableName}` })),
    ...def.calculations.map((c) => ({ value: c.targetVariable, label: `calc: ${c.targetVariable}` })),
    ...def.embeddedData.map((e) => ({ value: e.name, label: `embedded: ${e.name}` })),
  ];
}
