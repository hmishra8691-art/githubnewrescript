"use client";
import React from "react";

/**
 * THE METHOD LIBRARY (2026-11-09) — every research method, grouped, readable: dark names, readable descriptions,
 * clear hover, focus and selected states. Replaces the native drop-down whose group headings browsers draw pale.
 * Shared by Design Generators and Study design.
 *
 * `accordion` (2026-12-31, Design Generators): every group in the list was open at once, so finding a method meant
 * scrolling past all the others. With it, each group is a heading with a plus; opening one closes the one that was
 * open, and clicking the open one closes it. The first group is open when nothing is chosen; the group of the selected method opens by itself — also when the
 * selection comes from somewhere else (a request carried over from Intelligent Mode). While something is typed in
 * the search box every matching group is shown open: a search whose results are folded away finds nothing.
 */
export interface LibraryMethod { id: string; name: string; description: string }
export interface LibraryGroup { key: string; label: string; note?: string; methods: LibraryMethod[] }

export function MethodLibrary({ groups, selected, onSelect, compact, accordion, testId = "method-library" }: { groups: LibraryGroup[]; selected: string | null; onSelect(id: string): void; compact?: boolean; accordion?: boolean; testId?: string }) {
  const [q, setQ] = React.useState("");
  const query = q.trim().toLowerCase();
  const groupOf = React.useCallback((id: string | null) => (id ? groups.find((g) => g.methods.some((m) => m.id === id))?.key ?? null : null), [groups]);
  /* nothing chosen yet: the first group is open, so the screen does not open as a column of closed headings */
  const [open, setOpen] = React.useState<string | null>(() => groupOf(selected) ?? (accordion ? groups[0]?.key ?? null : null));
  React.useEffect(() => { const g = groupOf(selected); if (g) setOpen(g); }, [selected, groupOf]);
  const shown = groups.map((g) => ({ ...g, methods: g.methods.filter((m) => !query || `${m.name} ${m.description} ${g.label}`.toLowerCase().includes(query)) })).filter((g) => g.methods.length);
  return (
    <div className={`ml${compact ? " compact" : ""}`} data-testid={testId}>
      <input className="input ml-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a method…" aria-label="Find a method" />
      <div className="ml-groups">
        {shown.map((g) => (
          <section key={g.key} className={`ml-group${accordion ? ` fold${!!query || open === g.key ? " open" : ""}` : ""}`} aria-label={g.label} data-testid={`method-group-${g.key}`} data-open={!accordion || !!query || open === g.key ? "1" : "0"}>
            {accordion ? (
              <h4 className="ml-group-h">
                <button type="button" className="ml-fold" aria-expanded={!!query || open === g.key} aria-controls={`ml-items-${g.key}`} onClick={() => setOpen(open === g.key ? null : g.key)} data-testid={`method-group-toggle-${g.key}`}>
                  <span className="ml-plus" aria-hidden="true">{!!query || open === g.key ? "−" : "+"}</span>
                  <span className="ml-fold-label">{g.label}</span>
                  <span className="ml-fold-count">{g.methods.length}</span>
                </button>
                {g.note && (!!query || open === g.key) && <span className="ml-group-note">{g.note}</span>}
              </h4>
            ) : <h4 className="ml-group-h">{g.label}{g.note && <span className="ml-group-note">{g.note}</span>}</h4>}
            {(!accordion || !!query || open === g.key) && <div className="ml-items" role="listbox" aria-label={g.label} id={`ml-items-${g.key}`}>
              {g.methods.map((m) => (
                <button key={m.id} type="button" role="option" aria-selected={selected === m.id} className={`ml-item${selected === m.id ? " on" : ""}`} onClick={() => onSelect(m.id)} data-testid={`method-${m.id}`}>
                  <span className="ml-name">{m.name}</span>
                  {!compact && <span className="ml-desc">{m.description}</span>}
                </button>
              ))}
            </div>}
          </section>
        ))}
        {!shown.length && <p className="ml-empty">No method matches “{q}”.</p>}
      </div>
    </div>
  );
}
