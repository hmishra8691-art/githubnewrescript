import { createRequire } from "node:module";
import { relative } from "node:path";

/*
 * The ffmpeg binary's path, found rather than typed (audit R-9). The config
 * used to name `ffmpeg-static@5.2.0` inside pnpm's store, so a version bump
 * broke MP4 export with no build error — the trace simply stopped including
 * the binary. Asking the package where it put the binary survives an upgrade;
 * if it cannot be resolved the old path is the fallback.
 */
const ffmpegFile = (() => {
  try { return relative(process.cwd(), createRequire(import.meta.url)("ffmpeg-static")); }
  catch { return "../../node_modules/.pnpm/ffmpeg-static@5.2.0/node_modules/ffmpeg-static/ffmpeg"; }
})();

/** @type {import('next').NextConfig} */
const nextConfig = {
  /*
   * The story-report renderer's native pieces stay outside the server bundle:
   * resvg's platform binding (a .node file webpack cannot parse) and the
   * ffmpeg binary's path. They are required from node_modules at run time —
   * listed here as well as in serverComponentsExternalPackages because they
   * are imported through a workspace package, which that list does not reach.
   */
  webpack: (config, { isServer }) => {
    if (isServer) config.externals = [...(Array.isArray(config.externals) ? config.externals : [config.externals].filter(Boolean)), { "@resvg/resvg-js": "commonjs @resvg/resvg-js", "ffmpeg-static": "commonjs ffmpeg-static", /* pdfkit reads its font metrics from its own data/ folder at run time (M6) */ pdfkit: "commonjs pdfkit" }];
    return config;
  },
  transpilePackages: ["@rescript/schema", "@rescript/engine", "@rescript/designs", "@rescript/exporters", "@rescript/import", "@rescript/templates", "@rescript/analytics", "@rescript/renderer", "@rescript/mail", "@rescript/ai", "@rescript/media"],
  eslint: { ignoreDuringBuilds: true },
  // The UI typeface is a plain <link> with a system fallback (see app/layout.tsx). Next.js 14 needed
  // `optimizeFonts: false` so the build did not depend on the font host; Next.js 15 removed that inlining
  // and the option with it.
  /*
   * WHY THIS APP CAN BUILD SOMEWHERE OTHER THAN `.next`.
   *
   * `scripts/p0-cookie-test.mjs` proves the session gate on the wire, which
   * needs a PRODUCTION build of this app (`next start`) while the ordinary dev
   * server is usually running on the same working tree. Both default to
   * `.next`: the production build overwrites the dev server's chunks, and the
   * dev server then serves 404s for its own assets — a failure that looks
   * exactly like a broken application and costs an hour to recognise.
   *
   * Honouring NEXT_DIST_DIR lets that one suite build and start in a
   * directory of its own and leave `.next` untouched. Unset — which is every
   * normal `dev`, `build` and deployment — this is Next's own default.
   */
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  /* the public documentation pages are read from disk at request time (Phase 7): a traced deploy must carry them */
  /* the story-report renderer: native modules and a binary, loaded from node_modules at run time, never bundled.
     Both options left `experimental` in Next.js 15 (2026-12-13): the old names are ignored with a warning, which
     would have bundled the native modules and dropped the fonts from the deployment. */
  serverExternalPackages: ["@resvg/resvg-js", "ffmpeg-static", "pdfkit"],
  outputFileTracingIncludes: {
      "/api/surveys/*/stories/**": ["./public/report-fonts/**", ffmpegFile],
      "/api/cron/story-renders": ["./public/report-fonts/**", ffmpegFile],
      "/docs": ["./content/docs/**"], "/docs/[slug]": ["./content/docs/**"], "/docs/search-index.json": ["./content/docs/**"], "/sitemap.xml": ["./content/docs/**"],
      /* Help (2026-11-09): the guides and the documentation are its knowledge base, read at request time */
      "/api/help/ask": ["./content/help/**", "./content/docs/**"], "/api/help/article": ["./content/help/**", "./content/docs/**"],
  },
};
export default nextConfig;
