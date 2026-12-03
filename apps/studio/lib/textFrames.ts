import type { TextFrame } from "@rescript/schema";

/**
 * A text frame as the lines a researcher types (M9), and back.
 *
 *   codes   CODE | Label | word, phrase, prefix* | NET | flags      flags: "not: a, b" and/or "unless negated"
 *   list    CODE | Label | other spelling, another
 *
 * A code left blank is made from the label. A net named on a line is declared with a label made from its code.
 * Lines that cannot be read are returned with the reason, never dropped silently.
 */
const key = (s: string) => { const k = s.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40); return /^[A-Z]/.test(k) ? k : k ? `C_${k}`.slice(0, 40) : ""; };
const list = (s: string | undefined) => (s ?? "").split(",").map((x) => x.trim()).filter(Boolean);
const title = (k: string) => k.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export function parseCodeLines(text: string): { codes: NonNullable<TextFrame["codes"]>; nets: NonNullable<TextFrame["nets"]>; problems: string[] } {
  const codes: NonNullable<TextFrame["codes"]> = [], nets: NonNullable<TextFrame["nets"]> = [], problems: string[] = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim(); if (!line) return;
    const [c = "", l = "", w = "", n = "", f = ""] = line.split("|").map((x) => x.trim());
    const label = l || c, code = key(c || l);
    if (!code || !label) { problems.push(`Line ${i + 1}: needs a code or a label.`); return; }
    const any = list(w);
    if (!any.length) { problems.push(`Line ${i + 1} (${code}): no words to look for.`); return; }
    if (codes.some((x) => x.code === code)) { problems.push(`Line ${i + 1}: the code ${code} is already used.`); return; }
    const net = key(n);
    if (net && !nets.some((x) => x.code === net)) nets.push({ code: net, label: title(net) });
    const not = /not:\s*([^;]+)/i.exec(f)?.[1];
    codes.push({ code, label, any, ...(net ? { net } : {}), ...(not ? { not: list(not) } : {}), ...(/unless negated/i.test(f) ? { unlessNegated: true } : {}) });
  });
  return { codes, nets, problems };
}
export function formatCodeLines(f: Pick<TextFrame, "codes">): string {
  return (f.codes ?? []).map((c) => { const flags = [c.not?.length ? `not: ${c.not.join(", ")}` : "", c.unlessNegated ? "unless negated" : ""].filter(Boolean).join("; "); return [c.code, c.label, c.any.join(", "), c.net ?? "", flags].join(" | ").replace(/( \| )+$/, ""); }).join("\n");
}
export function parseItemLines(text: string): { items: NonNullable<TextFrame["items"]>; problems: string[] } {
  const items: NonNullable<TextFrame["items"]> = [], problems: string[] = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim(); if (!line) return;
    const parts = line.split("|").map((x) => x.trim());
    /* one field is a name; two are code | name, or name | spellings when the second holds a comma or the first has a space */
    let c = "", l = "", a = "";
    if (parts.length === 1) l = parts[0]!; else if (parts.length === 2) { if (/,/.test(parts[1]!) || /\s/.test(parts[0]!)) [l, a] = parts as [string, string]; else [c, l] = parts as [string, string]; } else [c, l, a] = parts as [string, string, string];
    const code = key(c || l);
    if (!code || !l) { problems.push(`Line ${i + 1}: needs a name.`); return; }
    if (items.some((x) => x.code === code)) { problems.push(`Line ${i + 1}: ${code} is already on the list.`); return; }
    const aliases = list(a);
    items.push({ code, label: l, ...(aliases.length ? { aliases } : {}) });
  });
  return { items, problems };
}
export const formatItemLines = (f: Pick<TextFrame, "items">): string => (f.items ?? []).map((x) => [x.code, x.label, (x.aliases ?? []).join(", ")].join(" | ").replace(/( \| )+$/, "")).join("\n");
