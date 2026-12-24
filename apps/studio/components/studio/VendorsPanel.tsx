"use client";
import React from "react";
import type { PanelConfig } from "@rescript/schema";
import {
  addVendor, checkVendors, pasteVendorLinks, previewVendorLink, removeVendor, renameVendorKey, updateVendor, vendorLinkQuery, vendorTestTable, VENDOR_OUTCOMES,
  type VendorEdit, type VendorOutcome, type VendorTestRow,
} from "@rescript/engine";
import { useStudio } from "./store";

/**
 * VENDORS (2026-12-27): the sample suppliers of a study, set up on a form.
 *
 * A vendor is a name, an identifier that travels on the survey link, and one return link per way of leaving. The
 * records are the ones the product has had since November (`def.panels`); what is new is that they can be added
 * and edited here by hand, each link is shown filled in as a respondent would get it, and one table tests every
 * vendor against every way of leaving. The test calls the function the respondent app calls; nothing is sent.
 */

const WORDS: Record<VendorOutcome, { label: string; hint: string }> = {
  complete: { label: "Completed", hint: "finished the survey" },
  screenout: { label: "Screened out", hint: "did not qualify" },
  quota_full: { label: "Quota full", hint: "their group was already full" },
  terminate: { label: "Terminated", hint: "ended by a quality check" },
};

export function VendorsPanel() {
  const s = useStudio();
  const def = s.def;
  const vendors = def.panels ?? [];
  const [name, setName] = React.useState("");
  const [note, setNote] = React.useState<{ text: string; ok: boolean } | null>(null);
  const [open, setOpen] = React.useState<string | null>(null);
  const checks = React.useMemo(() => (vendors.length ? checkVendors(def).checks.filter((c) => !c.ok) : []), [def, vendors.length]);

  /** run an edit on the draft; its refusal is shown, and nothing is changed when it refuses */
  const edit = (label: string, f: (d: typeof def) => VendorEdit, said?: (key: string) => string | null): string | null => {
    /* a dry run on a copy first: only a change that is accepted reaches the survey */
    const result = f(JSON.parse(JSON.stringify(def)) as typeof def);
    if (!result.ok) { setNote({ text: result.error, ok: false }); return null; }
    s.labelNextEdit?.(label);
    s.update((d) => { f(d as never); });
    const text = said ? said(result.key) : null;
    setNote(text ? { text, ok: true } : null);
    return result.key;
  };

  return (
    <section className="vn" data-testid="vendors">
      <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
        <h3 className="xr-h3">Vendors</h3>
        <span className="muted" style={{ fontSize: 12.5 }}>The suppliers who send respondents. Each gets its own survey link and its own return links.</span>
      </div>
      {note && <div className={`chip ${note.ok ? "on" : "warn"} qd-note`} data-testid="vn-note" role="status">{note.text}</div>}

      {!vendors.length && (
        <div className="qv-empty" data-testid="vn-empty">
          No vendor yet. Add one to give it its own survey link, and to send its respondents back to it when they finish, are screened out or hit a full quota.
        </div>
      )}

      {vendors.map((p) => <VendorCard key={p.key} p={p} open={open === p.key} onOpen={(v) => setOpen(v ? p.key : null)} edit={edit} onRenamed={(k) => setOpen(k)} />)}

      <form className="vn-add" data-testid="vn-add" onSubmit={(e) => { e.preventDefault(); const k = edit("add vendor", (d) => addVendor(d, name), () => "Vendor added. Paste or type its return links below, then give it its survey link."); if (k) { setName(""); setOpen(k); } }}>
        <input className="input" style={{ width: 260 }} placeholder="Vendor name (for example Acme Panels)" aria-label="New vendor's name" data-testid="vn-new-name" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn small primary" type="submit" data-testid="vn-add-button" disabled={!name.trim()}>+ Add vendor</button>
      </form>

      {checks.length > 0 && (
        <div className="qv-warnings" data-testid="vn-checks">
          <div className="flabel">To fix before fieldwork</div>
          <ul>{checks.map((c) => <li key={c.id}><span><strong>{c.label}:</strong> {c.detail}</span></li>)}</ul>
        </div>
      )}

      {vendors.length > 0 && <VendorTest />}
    </section>
  );
}

function VendorCard({ p, open, onOpen, edit, onRenamed }: {
  p: PanelConfig; open: boolean; onOpen: (open: boolean) => void;
  edit: (label: string, f: (d: any) => VendorEdit, said?: (key: string) => string | null) => string | null; onRenamed: (key: string) => void;
}) {
  const [paste, setPaste] = React.useState("");
  const [copied, setCopied] = React.useState(false);
  const set = VENDOR_OUTCOMES.filter((o) => p.redirects[o]?.trim()).length;
  const previews = Object.fromEntries(VENDOR_OUTCOMES.map((o) => [o, previewVendorLink(p, o)])) as Record<VendorOutcome, ReturnType<typeof previewVendorLink>>;
  const problems = VENDOR_OUTCOMES.filter((o) => previews[o].problems.length).length;
  const query = `?${vendorLinkQuery(p)}`;
  const tokens = ["pid", "vendor", ...p.params.map((x) => x.param), "outcome"];
  return (
    <details className="vn-card" data-testid="vn-card" data-vendor={p.key} open={open} onToggle={(e) => { const now = (e.currentTarget as HTMLDetailsElement).open; if (now !== open) onOpen(now); }}>
      <summary>
        <strong data-testid="vn-title">{p.label}</strong>
        <span className="chip qv-tag" data-testid="vn-key-chip">identifier: {p.key}</span>
        <span className={`chip qv-tag ${problems ? "warn" : set === 4 ? "on" : ""}`} data-testid="vn-status">{problems ? `${problems} link${problems === 1 ? "" : "s"} to fix` : `${set} of 4 return links set`}</span>
        {p.enabled === false && <span className="chip qv-tag warn">switched off</span>}
      </summary>
      <div className="vn-body">
        <div className="vn-row">
          <label className="vn-field">Name
            <input className="input" style={{ width: 240 }} data-testid="vn-name" defaultValue={p.label} key={`n:${p.label}`} onBlur={(e) => { if (e.target.value !== p.label) edit("rename vendor", (d) => updateVendor(d, p.key, { label: e.target.value })); }} />
          </label>
          <label className="vn-field">Identifier
            <input className="input mono" style={{ width: 180 }} data-testid="vn-key" defaultValue={p.key} key={`k:${p.key}`} aria-describedby={`vn-key-help-${p.key}`}
              onBlur={(e) => { const v = e.target.value.trim().toLowerCase(); if (v !== p.key) { const k = edit("change vendor identifier", (d) => renameVendorKey(d, p.key, v), (nk) => `Identifier changed to “${nk}”. A survey link already given to ${p.label} still carries “${p.key}”: send them the new link below.`); if (k) onRenamed(k); else e.target.value = p.key; } }} />
          </label>
          <label className="qv-radio" style={{ alignSelf: "flex-end" }}><input type="checkbox" data-testid="vn-enabled" checked={p.enabled !== false} onChange={(e) => edit("vendor on/off", (d) => updateVendor(d, p.key, { enabled: e.target.checked }))} /> on</label>
          <span className="grow" />
          <button className="btn small danger" type="button" data-testid="vn-remove" onClick={() => edit("remove vendor", (d) => removeVendor(d, p.key), () => `${p.label} removed. No other vendor was changed.`)}>Remove vendor</button>
        </div>
        <div className="muted vn-help" id={`vn-key-help-${p.key}`}>The identifier tells the survey which vendor a respondent came from. It travels on the survey link as <code>rp={p.key}</code>. Lowercase letters, digits, - and _; unique on this study.</div>

        <div className="vn-block">
          <div className="flabel">1 · The survey link to give {p.label}</div>
          <div className="vn-link"><code data-testid="vn-entry">your survey link{query}</code>
            <button className="btn small" type="button" data-testid="vn-copy" onClick={() => { void navigator.clipboard?.writeText(query).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {}); }}>{copied ? "Copied" : "Copy what to add"}</button>
          </div>
          <div className="muted vn-help">Add this to the end of your survey link. {p.label} replaces <code>[{p.idParam.toUpperCase()}]</code> with each respondent&apos;s id{p.params.length ? `, and ${p.params.map((x) => `[${x.param.toUpperCase()}]`).join(", ")} with ${p.params.length === 1 ? "its value" : "their values"}` : ""}. The published survey link is on Distribution.</div>
        </div>

        <div className="vn-block">
          <div className="flabel">2 · Where to send {p.label}&apos;s respondents when the survey ends</div>
          <details className="vn-paste">
            <summary>Paste all the links the vendor sent, at once</summary>
            <textarea className="input" rows={4} style={{ width: "100%" }} placeholder={"Complete: https://…\nScreenout: https://…\nQuota full: https://…\nTerminate: https://…"} aria-label="The vendor's links" data-testid="vn-paste" value={paste} onChange={(e) => setPaste(e.target.value)} />
            <button className="btn small" type="button" data-testid="vn-paste-read" disabled={!paste.trim()} onClick={() => { let filled = 0; const k = edit("paste vendor links", (d) => { const r = pasteVendorLinks(d, p.key, paste); if (r.ok) filled = r.filled?.length ?? 0; return r; }, () => `${filled} link${filled === 1 ? "" : "s"} read and put in ${filled === 1 ? "its box" : "their boxes"} below. Check each one.`); if (k) setPaste(""); }}>Read the links</button>
          </details>
          {VENDOR_OUTCOMES.map((o) => {
            const v = previews[o];
            return (
              <div key={o} className="vn-url" data-testid="vn-url-row" data-outcome={o}>
                <label className="vn-url-label" htmlFor={`vn-${p.key}-${o}`}><strong>{WORDS[o].label}</strong><span className="muted">{WORDS[o].hint}</span></label>
                <div className="vn-url-main">
                  <input className="input" id={`vn-${p.key}-${o}`} placeholder="https://… (leave empty if the vendor has no link for this)" data-testid="vn-url" value={p.redirects[o] ?? ""} onChange={(e) => edit("vendor link", (d) => updateVendor(d, p.key, { redirects: { [o]: e.target.value } }))} />
                  {v.problems.length > 0 && <div className="chip warn qd-note" data-testid="vn-url-problem">This link {v.problems.join("; ")}. Until it is fixed it sends nobody anywhere.</div>}
                  {v.url && <div className="vn-preview" data-testid="vn-url-preview"><span className="muted">a respondent with id TEST12345 goes to</span> <code>{v.url}</code></div>}
                  {!p.redirects[o]?.trim() && <div className="muted vn-help">No link: {p.label}&apos;s respondents who leave this way see the end message{o === "quota_full" ? " (or a screen-out link, if one is set)" : ""}, unless a redirect rule below sends them somewhere.</div>}
                </div>
              </div>
            );
          })}
          <div className="muted vn-help" data-testid="vn-tokens">Values that can be put in a link: {tokens.map((t, i) => <React.Fragment key={t}>{i ? ", " : ""}<code>{`{{${t}}}`}</code>{t === "pid" ? " the respondent’s id" : t === "vendor" ? ` this vendor’s identifier (${p.key})` : t === "outcome" ? " how they left" : ""}</React.Fragment>)}. Example: <code>https://vendor.example/back?vendor_id={"{{vendor}}"}&amp;id={"{{pid}}"}</code>. Values are encoded for you.</div>
        </div>

        <details className="vn-block vn-adv" data-testid="vn-advanced">
          <summary>Values on the link (the respondent&apos;s id, and anything else to carry back)</summary>
          <div className="vn-row">
            <label className="vn-field">The respondent&apos;s id arrives as
              <input className="input mono" style={{ width: 140 }} data-testid="vn-idparam" defaultValue={p.idParam} key={`i:${p.idParam}`} onBlur={(e) => { if (e.target.value.trim() !== p.idParam && !edit("vendor id parameter", (d) => updateVendor(d, p.key, { idParam: e.target.value }), () => `The respondent's id is now read from “${e.target.value.trim()}” on the link. Give ${p.label} the new link above.`)) e.target.value = p.idParam; }} />
            </label>
            <label className="vn-field">Other values to carry back (names, separated by commas)
              <input className="input mono" style={{ width: 280 }} placeholder="for example proj, wave" data-testid="vn-params" defaultValue={p.params.map((x) => x.param).join(", ")} key={`p:${p.params.map((x) => x.param).join(",")}`}
                onBlur={(e) => { const names = e.target.value.split(",").map((x) => x.trim()).filter(Boolean); if (names.join(",") !== p.params.map((x) => x.param).join(",") && !edit("vendor values", (d) => updateVendor(d, p.key, { params: names }), () => (names.length ? `${names.join(", ")} will be kept from the link and can be used as ${names.map((n) => `{{${n}}}`).join(", ")}.` : "No extra values are carried."))) e.target.value = p.params.map((x) => x.param).join(", "); }} />
            </label>
          </div>
          <div className="muted vn-help">The id is what <code>{"{{pid}}"}</code> becomes in the links above. A value from the link is cleaned of spaces and symbols before it is used, so nothing on a link can change where a respondent is sent.</div>
        </details>
      </div>
    </details>
  );
}

/** Every vendor, nobody's respondent and an unknown identifier, by every way of leaving: where each would go, and why. */
function VendorTest() {
  const s = useStudio();
  const rows = React.useMemo(() => vendorTestTable(s.def), [s.def]);
  const whos = [...new Set(rows.map((r) => r.who))];
  const bad = rows.filter((r) => !r.ok);
  const BY: Record<string, string> = { vendor: "vendor's link", rule: "redirect rule", survey: "survey's own link", none: "no redirect" };
  const cell = (r: VendorTestRow) => (
    <td key={r.outcome} className={r.ok ? "" : "bad"} data-testid="vn-test-cell" data-who={r.who} data-outcome={r.outcome} data-by={r.decision.by} data-ok={r.ok ? "1" : "0"}>
      <span className={`chip qv-tag ${r.decision.by === "none" ? (r.ok ? "" : "warn") : "on"}`}>{BY[r.decision.by]}</span>
      {r.decision.url ? <code className="vn-test-url" title={r.decision.url}>{r.decision.url}</code> : <span className="muted vn-test-url">{r.note}</span>}
    </td>
  );
  return (
    <div className="vn-test" data-testid="vn-test">
      <div className="flabel">Test: where would each respondent be sent?</div>
      <p className="muted vn-help" style={{ marginTop: 0 }}>Worked out by the same function the survey uses, with the test id TEST12345. Nothing is sent to a vendor and no response is recorded.</p>
      <div className={`chip ${bad.length ? "warn" : "on"} qd-note`} data-testid="vn-test-verdict">
        {bad.length ? `${bad.length} case${bad.length === 1 ? "" : "s"} where a vendor's respondent has nowhere to go: ${[...new Set(bad.map((r) => `${r.who}, ${WORDS[r.outcome].label.toLowerCase()}`))].slice(0, 4).join("; ")}${bad.length > 4 ? "…" : ""}.` : "Every vendor's respondents have a destination for every way of leaving."}
      </div>
      <div className="table-wrap qm-wrap">
        <table className="qm-grid vn-test-table">
          <thead><tr><th>Respondent from</th>{VENDOR_OUTCOMES.map((o) => <th key={o}>{WORDS[o].label}</th>)}</tr></thead>
          <tbody>{whos.map((w) => <tr key={w}><th scope="row">{w}</th>{rows.filter((r) => r.who === w).map(cell)}</tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}
