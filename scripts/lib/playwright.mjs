// Playwright resolver for the browser suites (audit ARCH-10). The suites used to import it from an
// absolute path on one machine. Resolution order: the installed `playwright` package (a devDependency),
// then PLAYWRIGHT_MODULE (a path to playwright/index.mjs), then the common global install locations.
import { existsSync } from "node:fs";
const tried = [];
async function load() {
  const candidates = ["playwright", process.env.PLAYWRIGHT_MODULE, "/home/claude/.npm-global/lib/node_modules/playwright/index.mjs"].filter(Boolean);
  for (const c of candidates) {
    try {
      const mod = await import(c);
      /* a package none of whose browser builds is installed (2026-10-29: a lockfile bump past the downloaded
         revision) is skipped for the next candidate that can launch.
         2026-12-14: the question used to be asked of Chromium only, so the Firefox and WebKit jobs of the browser
         matrix, which install only their own browser, were told "Playwright is not installed" and had never run.
         A package is usable if ANY of its three browsers is there; a suite that then asks for one that is missing
         gets the launch error naming it. */
      const missing = [];
      let anyInstalled = false, anyKnown = false;
      for (const name of ["chromium", "firefox", "webkit"]) {
        const type = mod[name] ?? mod.default?.[name];
        let exe = "";
        try { exe = type?.executablePath?.() ?? ""; } catch { exe = ""; }
        if (!exe) continue;
        anyKnown = true;
        if (existsSync(exe)) anyInstalled = true; else missing.push(exe);
      }
      if (anyKnown && !anyInstalled) { tried.push(`${c}: no browser installed (looked at ${missing.join(", ")})`); continue; }
      return mod;
    } catch (e) { tried.push(`${c}: ${e.code ?? e.message}`); }
  }
  throw new Error(`Playwright is not installed. Run \`pnpm install\` (it is a devDependency) or set PLAYWRIGHT_MODULE. Tried:\n  ${tried.join("\n  ")}`);
}
const pw = await load();
export const chromium = pw.chromium ?? pw.default?.chromium;
export const firefox = pw.firefox ?? pw.default?.firefox;
export const webkit = pw.webkit ?? pw.default?.webkit;
export const devices = pw.devices ?? pw.default?.devices;
