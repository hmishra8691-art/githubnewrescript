"use client";
import React from "react";
import type { ExitRule } from "@rescript/schema";
import {
  checkExitRules, exitCondition, exitFields, EXIT_STATUSES, EXIT_STATUS_WORDS, moveExitRule, readExitCondition, resolveExit, validateRedirectUrl,
  type ExitField, type ExitStatus,
} from "@rescript/engine";
import { useStudio, uid } from "./store";
import { ConditionEditor, conditionToText } from "./ConditionBuilder";
import { Grip, usePointerDrag } from "./visualBuilderKit";
import { VendorsPanel } from "./VendorsPanel";

/**
 * EXIT REDIRECTS (2026-12-25): who goes to which link when the survey ends.
 *
 * An ordered list of rules on the survey (`def.exitRules`): "respondents like this, leaving this way, go to this
 * link". The first rule that applies wins. A rule's "who" is picked, not written: a vendor, a hidden value from
 * the link, or an answer, and the values that count are ticked. Someone who needs more opens the ordinary
 * condition editor for that one rule.
 *
 * This screen decides nothing itself. The engine's `resolveExit` is what the respondent app calls at every end,
 * and the "Try it" box at the bottom calls the same function, so what it shows is what a respondent gets.
 */
export function ExitRulesPanel() {
  const s = useStudio();
  const def = s.def;
  const rules = def.exitRules ?? [];
  const fields = React.useMemo(() => exitFields(def), [def]);
  const checks = React.useMemo(() => checkExitRules(def), [def]);
  const root = React.useRef<HTMLDivElement>(null);
  const [custom, setCustom] = React.useState<Record<string, boolean>>({});
  const setRules = (label: string, f: (list: ExitRule[]) => ExitRule[]) => { s.labelNextEdit?.(label); s.update((d) => { d.exitRules = f([...(d.exitRules ?? [])] as ExitRule[]) as never; }); };
  const patch = (id: string, label: string, change: (r: ExitRule) => void) => { s.labelNextEdit?.(label); s.update((d) => { const r = (d.exitRules ?? []).find((x) => x.id === id); if (r) change(r as ExitRule); }); };
  const vendors = (def.panels ?? []).filter((p) => p.enabled !== false);

  const drag = usePointerDrag<{ at: number }>({
    root, accepts: () => "[data-rule-at]", halves: () => true,
    onDrop: (p, drop) => {
      const onto = Number(drop.el.dataset.ruleAt);
      if (onto === p.at) return;
      const to = onto + (drop.after ? 1 : 0) - (p.at < onto ? 1 : 0);
      setRules("reorder redirect rules", (list) => moveExitRule(list, p.at, to));
    },
  });

  const add = (preset?: Partial<ExitRule>) => setRules("add redirect rule", (list) => [...list, { id: uid("exit"), name: "", enabled: true, outcomes: ["complete"], quotaIds: [], url: "", ...preset } as ExitRule]);

  return (
    <div className="xr" data-testid="exit-rules" ref={root}>
      <h2 style={{ margin: 0, fontSize: 17 }}>Vendors &amp; Exit Redirects</h2>
      <p className="muted" style={{ fontSize: 13, margin: 0 }}>Who sends respondents to this survey, and where each respondent goes when it ends.</p>

      <VendorsPanel />

      <div className="row" style={{ flexWrap: "wrap", gap: 8, marginTop: 6 }}>
        <h3 className="xr-h3">Redirect rules</h3>
        <span className="muted" style={{ fontSize: 12.5 }}>Optional. For anything a vendor&apos;s own links do not cover: one link for several vendors, a link by a value on the survey link, a special link when a quota is full.</span>
        <span className="grow" />
        <button className="btn small primary" data-testid="xr-add" onClick={() => add()}>+ Add a rule</button>
      </div>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        Rules are read from the top; the first one that applies to a respondent is used. With no rule that applies, the respondent
        leaves by their vendor&apos;s link, or as the survey already says. A rule&apos;s link can carry values: <code>{"{{ed.rp}}"}</code> is the
        vendor&apos;s identifier, <code>{"{{ed.NAME}}"}</code> any value from the survey link.
      </p>

      <ol className="xr-order" data-testid="xr-order">
        <li><strong>These rules</strong>, top to bottom ({rules.filter((r) => r.enabled !== false).length} on).</li>
        <li><strong>The respondent&apos;s vendor&apos;s own link</strong> for that way of leaving{vendors.length ? ` (${vendors.map((p) => p.label).join(", ")})` : " (no vendor is set up on this study)"}.</li>
        <li><strong>What the end itself says</strong>: a quota&apos;s over-quota link, or the link on the end of the survey.</li>
        <li>Otherwise the end message is shown and nobody is redirected.</li>
      </ol>
      <p className="muted" style={{ fontSize: 12.5 }}>
        A full quota still ends or redirects by its own setting (Quotas). A rule only changes that when it is written for “Quota full”.
        A Redirect element in the Survey Flow is not an end and is never rerouted.
      </p>

      {!rules.length && <div className="qv-empty" data-testid="xr-empty">No rules yet: everyone leaves by their vendor&apos;s link or the end of the survey, as before. Press <strong>Add a rule</strong> to send some respondents elsewhere.</div>}

      {rules.map((rule, i) => {
        const who = readExitCondition(def, rule.when);
        const isCustom = who.kind === "advanced" || custom[rule.id];
        const field = who.kind === "simple" ? fields.find((f) => f.key === who.fieldKey) : undefined;
        const values = who.kind === "simple" ? who.values : [];
        const url = validateRedirectUrl(rule.url ?? "", def as never);
        const mine = checks.filter((c) => c.ruleId === rule.id && !/Enter a URL|must start with https|not a valid URL|no domain name/.test(c.message));
        /* a field chosen with nothing ticked yet is kept as "one of: (none)", which applies to nobody and is said so, rather than silently becoming "anyone" */
        const setWho = (f: ExitField | undefined, vals: string[]) => patch(rule.id, "redirect rule condition", (r) => { if (!f) { delete r.when; return; } r.when = (exitCondition(f, vals) ?? { type: "rule", source: { kind: f.source.kind, ref: f.source.ref }, operator: "in", value: [] }) as never; });
        const forQuota = !rule.outcomes?.length || rule.outcomes.includes("quota_full");
        return (
          <div key={rule.id} className={`xr-rule ${rule.enabled === false ? "off" : ""}`} data-testid="xr-rule" data-rule-at={i} data-rule-name={rule.name ?? ""}>
            <div className="xr-head" {...(rules.length > 1 ? drag.handle({ at: i }, rule.name || `Rule ${i + 1}`) : {})}>
              {rules.length > 1 && <Grip label={`Drag to change the priority of rule ${i + 1}`} />}
              <span className="lv-rank" title="Priority: lower is read first">{i + 1}</span>
              <input className="input xr-name" placeholder={`Rule ${i + 1} (a name for your team)`} aria-label="Rule name" data-testid="xr-name" value={rule.name ?? ""} onChange={(e) => patch(rule.id, "redirect rule name", (r) => { r.name = e.target.value; })} />
              <label className="qv-radio"><input type="checkbox" data-testid="xr-enabled" checked={rule.enabled !== false} onChange={(e) => patch(rule.id, "redirect rule on/off", (r) => { r.enabled = e.target.checked; })} /> on</label>
              <span className="grow" />
              {rules.length > 1 && (
                <span className="qv-move">
                  <button className="btn small" data-testid="xr-up" aria-label="Higher priority" disabled={i === 0} onClick={() => setRules("reorder redirect rules", (l) => moveExitRule(l, i, i - 1))}>↑</button>
                  <button className="btn small" data-testid="xr-down" aria-label="Lower priority" disabled={i === rules.length - 1} onClick={() => setRules("reorder redirect rules", (l) => moveExitRule(l, i, i + 1))}>↓</button>
                </span>
              )}
              <button className="btn small danger" data-testid="xr-remove" aria-label="Delete this rule" onClick={() => setRules("delete redirect rule", (l) => l.filter((x) => x.id !== rule.id))}>×</button>
            </div>

            <div className="xr-line">
              <span className="xr-word">If the respondent</span>
              {isCustom ? (
                <div className="xr-custom" data-testid="xr-custom">
                  <div className="muted" style={{ fontSize: 12.5 }}>{rule.when ? conditionToText(rule.when, def) : "no condition yet: everyone"}</div>
                  <ConditionEditor value={rule.when ?? { type: "group", op: "and", children: [] } as never}
                    workspace={{ title: "Redirect rule — who it is for", subject: rule.name || `Rule ${i + 1}`, description: "This rule applies to a respondent when the following condition is met:" }}
                    onChange={(when) => patch(rule.id, "redirect rule condition", (r) => { r.when = when as never; })} />
                  {who.kind !== "advanced" && <button className="btn small" onClick={() => setCustom((c) => ({ ...c, [rule.id]: false }))}>Back to the simple choice</button>}
                </div>
              ) : (
                <>
                  <select className="select" style={{ width: 240 }} data-testid="xr-field" aria-label="Which respondents" value={field?.key ?? ""}
                    onChange={(e) => { const f = fields.find((x) => x.key === e.target.value); setWho(f, f?.values.length === 1 ? [f.values[0].value] : []); }}>
                    <option value="">is anyone (no condition)</option>
                    {(["Vendor", "Hidden values", "Questions"] as const).map((g) => { const list = fields.filter((f) => f.group === g); return list.length ? <optgroup key={g} label={g}>{list.map((f) => <option key={f.key} value={f.key}>{g === "Vendor" ? "comes from the vendor" : f.label}</option>)}</optgroup> : null; })}
                  </select>
                  {field && field.values.length > 0 && (
                    <span className="xr-values" data-testid="xr-values">
                      {field.values.map((v) => (
                        <label key={v.value} className={`chip qs-chip-check ${values.includes(v.value) ? "on" : ""}`}>
                          <input type="checkbox" data-testid={`xr-value-${v.value}`} checked={values.includes(v.value)} onChange={(e) => setWho(field, e.target.checked ? [...values, v.value] : values.filter((x) => x !== v.value))} /> {v.label}
                        </label>
                      ))}
                    </span>
                  )}
                  {field && !field.values.length && (
                    <label className="qv-radio">is
                      <input className="input" style={{ width: 240 }} placeholder="a value, or several separated by commas" aria-label="Values" data-testid="xr-text-values" defaultValue={values.join(", ")} key={`${rule.id}:${field.key}`}
                        onBlur={(e) => setWho(field, e.target.value.split(",").map((x) => x.trim()).filter(Boolean))} />
                    </label>
                  )}
                  <button className="btn small ghost" data-testid="xr-custom-open" title="For a condition that is not one value of one field" onClick={() => setCustom((c) => ({ ...c, [rule.id]: true }))}>custom condition…</button>
                </>
              )}
            </div>
            {field && !values.length && !isCustom && <div className="chip warn qd-note" data-testid="xr-need-value">{field.values.length ? "Tick at least one" : "Type at least one value"}, or this rule applies to nobody.</div>}

            <div className="xr-line">
              <span className="xr-word">and leaves as</span>
              <span className="xr-values" data-testid="xr-outcomes">
                {EXIT_STATUSES.map((o) => (
                  <label key={o} className={`chip qs-chip-check ${rule.outcomes?.includes(o) ? "on" : ""}`}>
                    <input type="checkbox" data-testid={`xr-outcome-${o}`} checked={!!rule.outcomes?.includes(o)}
                      onChange={(e) => patch(rule.id, "redirect rule outcome", (r) => { const set = new Set<ExitStatus>(r.outcomes ?? []); if (e.target.checked) set.add(o); else set.delete(o); r.outcomes = EXIT_STATUSES.filter((x) => set.has(x)); if (!r.outcomes.includes("quota_full") && r.outcomes.length) r.quotaIds = []; })} /> {EXIT_STATUS_WORDS[o]}
                  </label>
                ))}
              </span>
              {!rule.outcomes?.length && <span className="muted" style={{ fontSize: 12.5 }}>none ticked: every way of leaving</span>}
            </div>
            {forQuota && rule.outcomes?.includes("quota_full") && def.quotas.length > 0 && (
              <div className="xr-line">
                <span className="xr-word">when the full quota is</span>
                <span className="xr-values" data-testid="xr-quotas">
                  {def.quotas.map((q) => (
                    <label key={q.id} className={`chip qs-chip-check ${rule.quotaIds?.includes(q.id) ? "on" : ""}`}>
                      <input type="checkbox" data-testid={`xr-quota-${q.id}`} checked={!!rule.quotaIds?.includes(q.id)} onChange={(e) => patch(rule.id, "redirect rule quota", (r) => { r.quotaIds = e.target.checked ? [...(r.quotaIds ?? []), q.id] : (r.quotaIds ?? []).filter((x) => x !== q.id); })} /> {q.name}
                    </label>
                  ))}
                </span>
                {!rule.quotaIds?.length && <span className="muted" style={{ fontSize: 12.5 }}>none ticked: any quota</span>}
              </div>
            )}

            <div className="xr-line">
              <span className="xr-word">send them to</span>
              <input className="input xr-url" placeholder="https://…" aria-label="Destination link" data-testid="xr-url" value={rule.url ?? ""} onChange={(e) => patch(rule.id, "redirect rule link", (r) => { r.url = e.target.value; })} />
            </div>
            {!url.ok && <div className="chip warn qd-note" data-testid="xr-url-error">{url.error}. Until this is a full web address the rule sends nobody anywhere and the next rule is tried.</div>}
            {url.ok && url.warning && <div className="muted xr-hint" data-testid="xr-url-warning">{url.warning}</div>}
            {url.ok && !url.tokens.length && <div className="muted xr-hint">To carry a value on the link, write it as <code>{"{{ed.NAME}}"}</code> (a hidden value) or <code>{"{{response.id}}"}</code>.</div>}
            {mine.map((c, k) => <div key={k} className={`chip ${c.level === "problem" ? "warn" : ""} qd-note`} data-testid="xr-check" data-level={c.level}>{c.message}</div>)}
          </div>
        );
      })}

      {rules.length > 0 && (
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button className="btn small" data-testid="xr-add-default" title="A rule with no condition, for whoever no rule above applies to" onClick={() => add({ name: "Everyone else", outcomes: ["complete"] })}>+ Add a default for everyone else</button>
          <span className="muted" style={{ fontSize: 12.5 }}>A default is a rule with no condition. Keep it at the bottom: rules below it are never reached.</span>
        </div>
      )}

      <TryExit />
    </div>
  );
}

/** One imagined respondent, sent through the same function the respondent app uses. */
function TryExit() {
  const s = useStudio();
  const def = s.def;
  const vendors = (def.panels ?? []).filter((p) => p.enabled !== false);
  const [vendor, setVendor] = React.useState("");
  const [status, setStatus] = React.useState<ExitStatus>("complete");
  const [quota, setQuota] = React.useState("");
  const [hidden, setHidden] = React.useState<Record<string, string>>({});
  const used = [...new Set((def.exitRules ?? []).flatMap((r) => (r.when && r.when.type === "rule" && (r.when.source as { kind?: string }).kind === "embedded" ? [String((r.when.source as { ref: string }).ref)] : [])))].filter((n) => n !== "rp");
  const panel = vendors.find((p) => p.key === vendor);
  const embedded: Record<string, string> = { ...Object.fromEntries(Object.entries(hidden).filter(([, v]) => v !== "")), ...(panel ? { rp: panel.key, [panel.idParam]: "TEST-ID" } : {}) };
  const ownLink = status === "quota_full"
    ? (def.quotas.find((q) => q.id === quota) ?? def.quotas[0])?.onFull?.url
    : (def.flow as { type: string; status?: string; redirectUrl?: string }[]).find((n) => n.type === "end" && n.status === status)?.redirectUrl;
  const out = resolveExit(def, { embedded, sessionId: "preview", answers: {}, calculated: {}, flags: [] } as never, { status, current: ownLink, quotaFull: status === "quota_full" ? [quota || def.quotas[0]?.id].filter(Boolean) as string[] : [] });
  const rule = (def.exitRules ?? []).find((r) => r.id === out.ruleId);
  return (
    <div className="lv-preview" data-testid="xr-try">
      <div className="flabel">Try it: where would this respondent go?</div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <label className="qv-radio">comes from
          <select className="select" style={{ width: 180 }} data-testid="xr-try-vendor" value={vendor} onChange={(e) => setVendor(e.target.value)}>
            <option value="">no vendor</option>
            {vendors.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
        </label>
        {used.map((n) => (
          <label key={n} className="qv-radio">{n} =
            <input className="input" style={{ width: 130 }} data-testid={`xr-try-${n}`} value={hidden[n] ?? ""} onChange={(e) => setHidden((h) => ({ ...h, [n]: e.target.value }))} />
          </label>
        ))}
        <label className="qv-radio">leaves as
          <select className="select" style={{ width: 150 }} data-testid="xr-try-status" value={status} onChange={(e) => setStatus(e.target.value as ExitStatus)}>
            {EXIT_STATUSES.map((o) => <option key={o} value={o}>{EXIT_STATUS_WORDS[o]}</option>)}
          </select>
        </label>
        {status === "quota_full" && def.quotas.length > 0 && (
          <label className="qv-radio">full quota
            <select className="select" style={{ width: 160 }} data-testid="xr-try-quota" value={quota || def.quotas[0].id} onChange={(e) => setQuota(e.target.value)}>{def.quotas.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}</select>
          </label>
        )}
      </div>
      <div className="lv-result" data-testid="xr-try-result" data-by={out.by}>
        <div className="lv-result-row"><strong data-testid="xr-try-url">{out.url ?? "No redirect: the end message is shown."}</strong></div>
        <div className="muted">Because: {out.by === "rule" ? `rule ${(def.exitRules ?? []).indexOf(rule!) + 1}${rule?.name ? ` (“${rule.name}”)` : ""} applies first` : out.why}.</div>
        {out.skipped.map((x) => <div key={x.ruleId} className="warn" data-testid="xr-try-skipped">{x.why}.</div>)}
        <div className="muted" style={{ fontSize: 12 }}>Answers to questions are not set in this box: a rule that depends on an answer is treated as not applying. A respondent&apos;s own id is shown as TEST-ID.</div>
      </div>
    </div>
  );
}
