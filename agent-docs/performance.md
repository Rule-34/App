# Performance

Read before any performance work or when revisiting a measured decision. Linked from the root [AGENTS.md](../AGENTS.md), which keeps the short rules; this file has the full detail.

## Performance

- **Run Lighthouse before merging** (`mcp__lighthouse__get_core_web_vitals`, one URL at a time; parallel audits fail).
  Audit the address the server actually listens on: a dev server bound to a LAN or VPN IP refuses `127.0.0.1`,
  which Lighthouse reports as `CHROME_INTERSTITIAL_ERROR`. Plain http works; no cert flag is needed. Prefer a production
  build for final numbers.
- **Server over client when equivalent** — every global route middleware, duplicated redirect helper, and client-only SEO
  shim is bundle + hydration cost on routes that never needed it. Default to Nitro middleware, server plugins, and SSR
  head tags; reach for `app/middleware` only when SPA navigation truly requires client-side routing behavior.
- Prefer high-impact, measurable optimizations over small rewrites. Keep battle-tested dependencies unless replacing one
  has a clear, measured payoff.
- Preserve interaction-gated loading for post UI features: components, composables, and heavy dependencies that are only
  needed after a user opens a menu/sheet/dialog should stay behind Nuxt `Lazy*` components, dynamic imports, or similarly
  deferred boundaries instead of entering the first-load route chunk.
- After substantial performance changes, verify with a production build, relevant tests, request traces, and Lighthouse
  against the built app before deciding the change is worth keeping.
- Production is behind Cloudflare, which Brotli-compresses HTML responses. Do not add app-level HTML compression unless
  a direct-origin deployment needs it and the change is verified with headers, byte sizes, warm TTFB, and Lighthouse.
- Keep the global TanStack Vue Query plugin unless a larger measured payoff appears. A route-scoped `QueryClient`
  experiment on 2026-05-17 saved only about 8 KB compressed on the homepage and did not move Lighthouse, while adding
  custom SSR hydration logic.
- Keep `features.inlineStyles: false` unless new measurements justify revisiting it. Enabling it on 2026-05-17 doubled
  homepage HTML from about 51 KB to 106 KB, increased Lighthouse byte weight from 361 KiB to 406 KiB, and did not improve
  the performance score.
- Keep `@formkit/auto-animate` route-scoped unless it is used broadly. The Nuxt module registers a global directive and
  puts the runtime in the first-load entry; local `vAutoAnimate` imports on the premium CSR pages saved about 3 KB gzip.
- For URL validation/parsing, prefer `URL.canParse()` or `URL.parse()` over constructor `try/catch`; use `URL.parse()`
  when the parsed URL object is needed, with a `URL.canParse()` fallback in browser code if compatibility matters.
- Static `URL.parse()` / `URL.canParse()` browser support comes from `@teages/nuxt-legacy` `customPolyfills` and
  `app/polyfills/url-static-methods.ts`. Do not re-add `@vitejs/plugin-legacy` URL polyfill config for this path; it
  can emit extra legacy assets without loading the modern URL static-method polyfill before the app entry.
