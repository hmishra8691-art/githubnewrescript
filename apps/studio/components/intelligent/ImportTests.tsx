"use client";
import React from "react";

/**
 * REGRESSION TESTS FROM AN IMPORT (I9): the rules of the source that behave the same here, as cases for the
 * project's test suite. Generated on request from the import's session; stored only once the project exists, and
 * only the cases that pass on that project's own questionnaire.
 */
interface Case { id: string; name: string; notes?: string; input: unknown; expectations?: { asks?: string[]; skips?: string[]; endStatus?: string } }
interface Tests { cases: Case[]; summary: { scenarios: number; equivalent: number; generated: number; failed: number; notTestable: number; sentence: string } }

export function ImportTests({ sessionId, projectId }: { sessionId: string; projectId: string | null }) {
  const [tests, setTests] = React.useState<Tests | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [stored, setStored] = React.useState<{ added: number; skipped: { name: string; reason: string }[] } | null>(null);
  const generate = async () => {
    setBusy("Generating"); setError(null);
    try {
      const r = await fetch(`/api/import/sessions/${encodeURIComponent(sessionId)}/tests`, { method: "POST" });
      const j = await r.json().catch(() => ({}));
      if (r.ok) setTests(j as Tests); else setError(String(j.error ?? `The tests could not be generated (${r.status}).`));
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const store = async () => {
    if (!tests || !projectId) return;
    setBusy("Adding"); setError(null);
    try {
      const r = await fetch(`/api/surveys/${encodeURIComponent(projectId)}/tests`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "create_many", cases: tests.cases }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) setStored(j as NonNullable<typeof stored>); else setError(String(j.error ?? `The tests could not be added (${r.status}).`));
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const what = (c: Case) => [c.expectations?.asks?.length ? "a question is asked" : "", c.expectations?.skips?.length ? "a question is not asked" : "", c.expectations?.endStatus ? `ends ${c.expectations.endStatus}` : ""].filter(Boolean).join(", ");
  return (
    <div className="iqi-clarify" data-testid="iqi-tests">
      <p className="iqi-clarify-q">Regression tests from the source's logic</p>
      {!tests && <p className="iqi-dim">Each rule of the source that could be checked and behaves the same here can become a test in the project's suite, so a later edit that changes that behaviour is caught.</p>}
      {error && <p className="iqi-dim" role="alert" data-testid="iqi-tests-error">{error}</p>}
      {tests && (
        <>
          <p data-testid="iqi-tests-sentence">{tests.summary.sentence}</p>
          {tests.cases.length > 0 && (
            <details>
              <summary>{tests.cases.length} test{tests.cases.length === 1 ? "" : "s"}</summary>
              <ol data-testid="iqi-tests-list">{tests.cases.slice(0, 100).map((c) => <li key={c.id} data-testid="iqi-test">{c.name.replace(/^Import: /, "")} <span className="iqi-dim">checks that {what(c)}</span></li>)}</ol>
            </details>
          )}
          {stored && <p data-testid="iqi-tests-stored">{stored.added} added to the project's test suite{stored.skipped.length ? `; ${stored.skipped.length} not added: ${stored.skipped.slice(0, 3).map((s) => s.reason).join("; ")}${stored.skipped.length > 3 ? "…" : ""}` : ""}. Run them from the Tests tab after any edit.</p>}
          {!projectId && tests.cases.length > 0 && <p className="iqi-dim" data-testid="iqi-tests-wait">They are added to the suite once the project is created.</p>}
        </>
      )}
      <div className="iq-actions">
        {!tests && <button type="button" className="iq-btn" onClick={() => void generate()} disabled={!!busy} data-testid="iqi-tests-generate">{busy === "Generating" ? "Generating…" : "Generate regression tests"}</button>}
        {tests && projectId && tests.cases.length > 0 && !stored && <button type="button" className="iq-btn primary" onClick={() => void store()} disabled={!!busy} data-testid="iqi-tests-store">{busy === "Adding" ? "Adding…" : `Add ${tests.cases.length} to the test suite`}</button>}
      </div>
    </div>
  );
}
