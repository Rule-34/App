# AGENTS.md

## Stack

- **Nuxt 4** (SSR, Nitro server) with **Vue 3** + TypeScript
- **TailwindCSS v4** via `@tailwindcss/vite` Vite plugin (NOT PostCSS)
- **Vitest** + `@nuxt/test-utils` with Playwright browser mode for testing
- **Prettier** (formatting) + Nuxt flat ESLint via `@nuxt/eslint`

## Setup

```bash
cp .example.env .env   # then edit .env
pnpm install            # triggers nuxt prepare via postinstall
```

- **Node 24** required (`package.json` engines)
- **pnpm ≥ 11.2.2** required (`packageManager` pins the expected version)
- **Git submodule** at `app/assets/lib/rule-34-shared-resources` — clone with `--recursive`
- **External API**: the app calls a separate API service at `NUXT_PUBLIC_API_URL` (default `http://localhost:8081`). The
  API codebase is at [github.com/Rule-34/API](https://github.com/Rule-34/API).

## Commands

| Command           | What it does                                                                   |
| ----------------- | ------------------------------------------------------------------------------ |
| `pnpm dev`        | Dev server at `localhost:8080` via `HOST=127.0.0.1`                            |
| `pnpm build`      | Production build into `.output/`                                               |
| `pnpm generate`   | Static generation                                                              |
| `pnpm format`     | Prettier write                                                                 |
| `pnpm lint`       | ESLint flat config                                                             |
| `pnpm typecheck`  | `nuxt typecheck`                                                               |
| `pnpm test`       | `vitest run`                                                                   |
| `pnpm test:watch` | `vitest watch`                                                                 |
| `pnpm check`      | Strict local gate: format check, lint, typecheck, test typecheck, tests, build |
| `pnpm release`    | `commit-and-tag-version` for versioning + changelog                            |

## Featured tag preview assets

Homepage featured-tag cards use **400×600 JPG** previews at `public/img/featured/{domain}/`. Config lives in [`app/pages/index.vue`](app/pages/index.vue) → `featuredDomains`.

**Do not** add `sharp`, TensorFlow, or preview-generation deps to this repo. Regenerate assets with the private sibling tool:

```bash
cd ../booru-ops/featured-previews
bun run generate -- --app-dir ../App --domain rule34.xxx --tags "-ai_generated" --prefix no-ai --count 8
```

See [`../booru-ops/AGENTS.md`](../booru-ops/AGENTS.md) for batch commands, verification, and headless safety constraints. Review output via `featured-previews/manifest.json` and `featured-previews/output/` — do not open image popups in public environments.

## Architecture

Single Nuxt app. Key directories:

| Dir                  | Purpose                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `app/`               | Nuxt 4 app source (`app.vue`, router options, assets, components, composables, layouts, middleware, pages, plugins, app-local types) |
| `config/`            | Centralized root config (`project.ts` for branding/URLs, `i18n.ts` for locales)                                                      |
| `server/api/`        | Nitro server API routes                                                                                                              |
| `server/middleware/` | Nitro middleware                                                                                                                     |
| `server/plugins/`    | Nitro plugins                                                                                                                        |
| `app/assets/js/`     | Shared app JS utilities, DTOs, custom providers                                                                                      |
| `app/assets/lib/`    | Git submodule for shared resources                                                                                                   |
| `i18n/locales/`      | i18n JSON files (en, ru, es, ja, pt, de, fr, zh, ko, id, tr, it, vi)                                                                 |
| `app/components/`    | Vue components — **auto-imported flat** (`pathPrefix: false`, no folder prefix)                                                      |
| `test/`              | Page tests, server tests, mocks                                                                                                      |

## Conventions & Gotchas

### UI Conventions

- Before editing a modal, card, banner, or button, read at least two sibling components in `app/components/`.
- Preserve the siblings' shared header, spacing, border, and Close-button chrome unless a full redesign is requested.
- For modal prompts, follow `DialogManager.vue` and the existing prompt structure. Keep `HeadlessDialogTitle`, the `mt-5 sm:mt-6` content spacing, and the standard action layout.
- Keep the modal panel tokens from `DialogManager.vue`, including `bg-base-1000`, `rounded-lg`, and `ring-1 ring-base-0/10`.
- Use the existing full-width Close button pattern from the modal prompts, including `rounded-md`, `px-3 py-2`, `ring-base-0/20`, `hover:hover-bg-util`, and `focus-visible:focus-outline-util`.
- Give each button or CTA at most one icon. Do not combine duplicate icons with the same action.
- Reuse Tailwind v4 utility patterns and design tokens such as `base-*`, `primary-*`, `accent-*`, and the shared hover and focus utilities.
- Avoid one-off colors, spacing values, glows, or border treatments when an existing token or sibling pattern fits.
- Keep customer-facing strings plain and scannable on phone screens. Add new user-visible text to all 13 locale files in `i18n/locales/`.
- Verify UI changes at 375px first and at 320px when longer locales need it, then check desktop width.
- Check long translated strings and interactive states, including hover, focus, loading, disabled, and Close states.

### Private monetization notes

- Sensitive ad revenue baselines are kept in ignored local files under `.opencode/ad-monetization/`, not committed. Check there before answering future provider-performance comparisons.

### Dependencies

- Do not carry local dependency patches (`pnpm patch`, `patch-package`, `patchedDependencies`) in this repo. For
  third-party bugs, prefer an upstream release, a supported configuration/workaround, or ignoring the specific Sentry
  issue when it is non-user-facing noise.
- With pnpm 11 workspace projects, put repo-level dependency resolution overrides in `pnpm-workspace.yaml`; package-level
  overrides can be ignored during lockfile resolution.
- Do not add `minimumReleaseAgeExclude` entries for routine dependency updates. It bypasses the repo's supply-chain
  delay. Only use it for urgent security/blocking fixes with explicit user approval, and explain why in the commit.

### Component auto-imports

Components are registered **without path prefix** (`nuxt.config.ts` → `components: [{ pathPrefix: false }]`). Import
them as `<DomainSelector>` not `<Input/DomainSelector>`.

### Local dev host

- Keep `HOST=127.0.0.1` in local `.env`/`.example.env` for `pnpm dev`. On macOS, `localhost` can resolve to `::1`
  first; Nuxt/Vite can then answer normal browser requests with a plain `426 Upgrade Required` from the IPv6 listener.
- If Chrome shows only `Upgrade Required`, verify with `curl -I http://localhost:8080/...`,
  `curl -I http://127.0.0.1:8080/...`, and `lsof -nP -iTCP:8080 -sTCP:LISTEN`, then restart the dev server with the
  IPv4 host binding.

### i18n

- Locales are defined in `config/i18n.ts` (single source of truth). Retired prefixes (`hi`, `fil`, `pl`, `th`)
  live in `removedLocaleCodes` and 301 to English via `server/middleware/redirect-removed-locales.ts` (server-only).
- Non-default locales get URL prefixes (`prefix_except_default`). Route rules in `nuxt.config` are mirrored via the
  `mirroredRouteRules()` helper so prefixed paths get the same caching/SSR rules.
- **Known bug**: `canonicalQueries` in the i18n module config is a no-op in v10. A two-part workaround is required:
  1. SSR: `server/plugins/fix-canonical-queries.ts` patches the canonical `<link>` in rendered HTML.
  2. CSR: `app/pages/posts/[domain]/index.vue` uses `useHead` to re-apply the canonical after i18n overwrites it on hydration.
     See the removal checklist in `fix-canonical-queries.ts` for when upstream fixes this.
- **Locale usage analytics (Matomo vs GSC)** — do not conflate them when deciding whether to keep or retire a locale:
  - **Matomo** (`app/plugins/040.matomo.client.ts` tracks `to.fullPath`): all visits to `/{locale}/…` regardless of
    channel (organic, direct, in-app language switch). Bucket `Actions.getPageUrls` by URL prefix for share-of-traffic.
  - **GSC Performance**: organic search clicks/impressions only, attributed to the URL shown in the SERP.
  - A market can have heavy GSC traffic (e.g. Russia) while most clicks land on **unprefixed English** URLs; Matomo
    can still show high `/ru/` share from UX navigation after arrival. Both can be true.
- **GSC locale filters (domain property `sc-domain:r34.app`)** — easy to get false zeros:
  - **Use** Performance → Add filter → Page → **URLs containing** `/ru/` (no trailing `*`).
  - **Do not use** `+/ru/*` or URL params like `page=*%2Fru%2F*` — on this property they report **0** even when
    `Page: +/ru/` shows real traffic (e.g. `/ru/` ~21k clicks / 90d vs `/ru/*` falsely 0).
  - **Country → Pages** is the right cross-check: filter by country (e.g. Russia), open Pages tab, scan for
    `/{locale}/` URLs in the top list.
  - **Insights/blog paths** can overlap locale filters (e.g. `/insights/it/…` vs `/it/posts/…`). Retired-locale 301s in
    `server/middleware/redirect-removed-locales.ts` only match root prefixes `^/(code)(/|$)`, so `/insights/{code}/` is
    unaffected.
- **Locale portfolio discipline** — each active locale is ongoing translation, QA, and SEO surface area. Do not expand
  the locale list without GSC evidence of organic demand. Retire prefixes with negligible prefixed-URL GSC traffic via
  `removedLocaleCodes` + permanent 301 (e.g. `hi`/`fil`/`pl`/`th` were <100 GSC clicks each per 90d while `es`/`ru`
  are ~40k/27k). Keep `it` when blog paths (`/insights/it/…`) carry most of the signal even if `/it/posts/` is small.

### Server-first defaults

Prefer Nitro/server for URL, SEO, and redirect behavior unless the feature genuinely needs client interactivity.
Crawlers, bookmarks, and cold loads should get the correct response on the first HTTP round-trip — not after Vue Router
or client middleware runs.

- **Permanent redirects are server-only** — use Nitro middleware + `sendRedirect(..., 301)`. Do not duplicate the same
  redirect in `app/middleware/*.global.ts`; that ships client logic crawlers never need and can disagree after hydration.
- **Do not add client middleware “for parity”** when the server already handles the case. Retired-locale redirects are
  the reference pattern: one file, `server/middleware/redirect-removed-locales.ts`, inlined and config-driven.
- **Head/meta without a hydration bug** should run on the server (`import.meta.server` in `app/app.vue`, Nitro plugins,
  SSR `useSeoMeta` in pages). Client re-application is only for known i18n overwrite cases (canonical workaround).
- **SEO equity lives on the wire** — canonicals, 301 targets, and production `link rel="canonical"` must be correct in
  SSR HTML. Client-only fixes are invisible to many crawlers and waste first-load JS.

### SEO & Head Management

- **Static global tags** (favicon, rating, monetization, color-scheme) can live in `nuxt.config.ts` `head.meta`.
- **Dynamic global tags** that need the request host (description, keywords, OG image) belong in `app/app.vue` using
  `useSeoMeta` inside an `if (import.meta.server)` guard — `nuxt.config.ts` runs too early to know the host.
- **OG image must be absolute**: Open Graph requires absolute URLs. Build it dynamically with
  `useRequestURL().origin` on the server only (`app/app.vue`). i18n does not touch `og:image` during hydration.
- **Canonical URLs must point to production** (`https://r34.app/…`) even when served from clone domains. This is
  intentional for SEO — canonicals prevent duplicate content. Use `project.urls.production` for canonicals.
- **Schema.org breadcrumb source item URLs should stay local/locale-relative**. Do not convert breadcrumb items in page
  code to `project.urls.production`; `nuxt-schema-org` resolves the rendered JSON-LD output against `site.url`.
- **Page-specific tags** (title, description) should use `useSeoMeta` in the page component.

### Router

- Custom scroll behavior: skips scroll-to-top when only the `page` query param changes between same-route navigations.
- Query filters intentionally use flat bracket keys (`filter[sort]`, `filter[rating]`, etc.) with Vue Router's default
  query handling. Do not re-add `qs` for nested `route.query.filter` objects unless the URL contract changes; `qs` puts
  a measurable parser/stringifier cost on the first-load router path.
- Legacy redirect: `server/middleware/redirect-to-posts.get.ts` redirects `/?domain=x&page=…&tags=…` →
  `/posts/x?page=…&tags=…` (301).
- Removing or renaming a booru in the shared-resources submodule turns its indexed `/posts/<domain>/**` URLs into 404s.
  Check its GSC pages first. When a successor serves the same (or owner-approved replacement) posts, add it to `renamedBoorus` in
  `server/middleware/redirect-renamed-boorus.ts` (301 that keeps the locale, path and query, e.g. e6ai.net → floofgens.net, e926.net → e621.net).

### Images

A custom `imgproxy` provider is registered for `<NuxtImg>` (see `nuxt.config.ts` → `image.providers`). Images are
deliberately generated at 1x density only (webp format) to reduce bandwidth.

- `@nuxt/image` v2 supports `preload: { fetchPriority: 'high' }`. Use the module API for image preload priority instead
  of patching rendered HTML in Nitro.
- `PostMedia` uses imgproxy for SSR post images, including local development. Non-premium SPA navigations keep the direct
  image path; validate image delivery in an environment where imgproxy can resolve the source URL.
- Gelbooru media is routed through Cloudflare Worker media proxies before imgproxy because Gelbooru rate-limits the VM
  egress IP. Worker fetches must use clean upstream headers instead of forwarding inbound `CF-*`, `X-Forwarded-*`,
  `X-Real-IP`, cookies, or authorization headers; leaked caller metadata can make imgproxy fetches return `429`.

- `<video>` has no `referrerpolicy` attribute, so videos follow the page policy. By agreement e621 gets the origin
  referrer and no other booru does: `useBooruReferrerPolicy` (called once in `app/app.vue`) renders a single
  `<meta name="referrer">`, `origin` on `/posts/e621.net` routes and `no-referrer` everywhere else. A meta tag, unlike a
  route-rule header, follows client-side navigation, and it must never be removed because removing a referrer meta does
  not revert the policy. Give it no `key`: the SSR tag has none, so the client would append a duplicate. Post media
  sets its own per-element policy (`getMediaReferrerPolicy`) and favicons (third-party) are pinned to `no-referrer`;
  our own scripts and the ad scripts are not.

### Fluid Player layout

- Fluid wraps the `<video>` in an inline-block `.fluid_video_wrapper` and sets `overflow: hidden` plus `roundedCorners`
  (any CSS radius string at runtime) inline. `PostMedia` lifts the clip so the context menu can escape and sets
  `vertical-align: top`; without it the wrapper sits on the text baseline and adds a ~6px gap, shifting content when the
  upgrade happens. Check layout shift with a `PerformanceObserver` or Lighthouse.

### Headless UI

- Do not add `provideHeadlessUseId` in `app/app.vue` while the project uses Vue 3.5+ and `@headlessui/vue` 1.7.23+; those
  versions use Vue's native `useId` and the Nuxt Headless UI workaround is only for older versions.

### Vue template refs

- For DOM refs collected from `v-for`, prefer Vue 3.5's `useTemplateRef()` API over a hand-rolled `ref([])` or
  `shallowRef([])`. Vue implements `useTemplateRef()` with a shallow ref internally, which is the right behavior for DOM
  nodes that are read after render for measurement or imperative integration. Keep a null fallback at the call site
  (`templateRef.value ?? []`) when the consumer expects an array.

### Toasts

- `useLazyToast()` lazy-loads `vue-sonner` and renders `ClientToaster` on first use. The first toast must wait for
  `ClientToaster` to mount before calling `toast.*`; a plain `nextTick()` can fire before `<LazyClientToaster>` has
  finished loading and silently drop the toast.

### Dialogs

- When a premium prompt is triggered from inside a bottom sheet or dialog, let the sheet/dialog owner close the local UI,
  open the premium prompt, and restore the local UI after the prompt closes. Opening the premium prompt directly from a
  nested child can leave stacked Headless UI dialogs that require multiple close clicks.

### Performance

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

### PWA

The service worker is intentionally disabled (`selfDestroying: true`). Do not add service worker logic.

### TailwindCSS

Tailwind v4 uses CSS-based config (`app/assets/css/main.css`), NOT PostCSS. The `tailwind.config.js` remains only for
the `@headlessui/tailwindcss` plugin.

### Sentry

- Client: configured in `sentry.client.options.ts` (replay, third-party error filter, deny URLs).
- Server: `sentry.server.config.ts` reads DSN from env vars directly (before Nuxt boots).
- Source map uploads only happen in production Docker builds (needs `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN`
  build args).

### Testing

- Prefer end-to-end browser tests that exercise the app the way users do. Add unit tests only when they are critical
  and clearly better than an end-to-end test.
- Tests use `@nuxt/test-utils` with Playwright inside `describe` blocks that call `await setup({ browser: true })`.
- Server-side API calls are mocked via a test-only Nitro plugin at `test/server-mocks/plugin.ts`, injected through
  `nuxt.config.ts` → `$test.nitro.plugins`.
- In test mode, `$test.runtimeConfig.public.apiUrl` is set to `''` so `$fetch(baseURL: '')` routes to the local Nitro
  test server.
- Sentry is fully disabled in tests via `$test.sentry.enabled: false` in `nuxt.config.ts`.
- Debug mode: import `debugBrowserOptions` from `test/helper.ts` for headful playback with slowMo.
- Plain Vitest suites that import app modules directly do not get Nuxt's runtime alias resolution; keep repository/pure
  modules importable through relative paths or import them directly from their app path in those suites.
- Vue warnings (hydration mismatches included) are stripped from the production build the e2e tests run against, so
  assert on the SSR HTML (for example an `h1` inside a `p`) or on `pageerror`/console errors via `collectConsoleProblems`
  in `test/pages/posts.test.ts`. Use `pushRoute` there for client-side navigation that keeps the document alive.
- **`@nuxt/test-utils` `$fetch` has no `.raw`** — it is a path-resolving wrapper around `ofetch`. For redirect status
  and `Location` headers, use `fetch` from `@nuxt/test-utils` with `{ redirect: 'manual' }` (see
  `test/server/redirect-removed-locales.test.ts`).
- Locale-related tests should import `localeCodes`, `prefixedLocaleCodes`, and `removedLocaleCodes` from `config/i18n`
  (or `vi.mock('~~/config/i18n', () => import('../../config/i18n'))`) instead of hardcoding locale lists.
- For premium and PocketBase flows, use a real authenticated browser session for final investigation when possible.
  Unit tests can prove payload and repository behavior, but real-browser traces catch request bursts, realtime echo
  refreshes, auth redirects, and UI state changes that are easy to miss in isolated tests.

### Shared HTML must not depend on the visitor

Cloudflare caches SSR HTML (`s-maxage=300`) without looking at cookies, so server output must be identical for everyone.
A cached premium render once leaked a user's email and license and crashed hydration for other premium visitors.

- Never read `pb_auth` or build account state on the server (`app/plugins/030.pocketbase.ts`, `usePocketbase()`); the
  server payload must carry no email, license or token. `test/pages/auth-agnostic-ssr.test.ts` guards this.
- `useUserData().isPremium` is for rendering and stays false until hydration has finished, so the first client render
  matches the anonymous HTML. Use `hasPremiumAccess` (known immediately on the client) for logic: route middleware, ad
  loading. The flag flips on `app:suspense:resolve`, not `app:mounted`, which fires before async page components hydrate.
- Settings live in `localStorage` (client only), so the server renders defaults. Validate stored values where they are
  read (`postsPerPage` in `useUserSettings`) and show setting-driven states that differ from the SSR HTML only after
  hydration (the blocked-tag error in `pages/posts/[domain]/index.vue`). The posts query keeps `defaultPostsPerPage`
  until hydration, then tracks the `postsLimit` computed so a stored size is fetched without changing the shared
  payload. `test/pages/settings-edge-cases.test.ts` cold-loads pages with unusual stored settings.
- Never flip a `v-if` on SSR'd markup right after mount when it contains a `Lazy*` component or sits next to a
  `<ClientOnly>` swap: unmounting un-hydrated async nodes throws `insertBefore ... not a child of this node`. Render the
  placeholder for everyone (see the AI placeholder in `PostComponent.vue`) and let the client swap it.
- Premium-only boorus are indexable previews, not redirects: everyone gets the first 12 posts
  (`premiumBooruPreviewLimit`), then the Additional Boorus promotion (`isPreviewOnly` in
  `pages/posts/[domain]/index.vue`). It keys on `isPremium`, so SSR and hydration
  show the preview to everyone and premium visitors get the full list after mount.
  Tag landings (`pages/posts/[domain]/[tag].vue`) also show 12 posts on every booru, so neither looks thin (soft 404)
  to crawlers.
- `server/middleware/i18n-messages-guard.ts` 404s `/_i18n/**` hashes from another build: the module's messages route
  ignores the hash ([nuxt-modules/i18n#3970](https://github.com/nuxt-modules/i18n/issues/3970)), so a rollout could
  cache another build's messages as `immutable`.

### Premium Cloud Sync

- Empty cloud state means "no user-authored cloud override"; do not seed PocketBase from local defaults during initial
  load. Only write premium cloud records after explicit user edits.
- PocketBase realtime subscriptions echo local writes. When debugging sync performance, inspect real network traces and
  separate write requests from realtime-triggered refreshes.
- Saved posts use the same premium cloud realtime runtime as tag collections, custom boorus, and the custom blocklist.
  Empty saved-post cloud state means there are no saved posts, unlike empty user-authored sync collections where local
  defaults can still apply.
- Premium auth transitions are reload-backed in the dashboard/sign-in flow, so premium sync state does not need
  per-user owner scoping in `useState`; rely on the page reload to clear memory state instead of tracking PocketBase
  user ids.
- In `/premium/saved-posts`, unsaving a post intentionally should not remove the row or prune cached infinite-query data.
  Keep the viewer stable so users do not lose scroll/progress; the save button can update immediately and the row can
  disappear on a later reload/refetch.
- Active blocklist filtering is client-only visibility state. Keep TanStack infinite-query data raw and apply blocklist
  hiding in page-level computed rows for both posts and saved-posts pages; do not mutate query pages in `select` with
  `selectedBlockList`.
- Use PocketBase batch writes for multi-record replacement/reorder operations. Reordering positioned records should not
  emit one HTTP write per changed row when the SDK batch API is available.
- VueUse `moveArrayElement()` applies the array move on `nextTick`. For state that is immediately persisted, build the
  reordered array synchronously instead of reading it before VueUse has applied the move.

### Docker production build

- Multi-stage: build stage uses `pnpm install --frozen-lockfile`. Source map uploads need `SENTRY_ORG`,
  `SENTRY_PROJECT`, and `SENTRY_AUTH_TOKEN`; set `SENTRY_UPLOAD_SOURCE_MAPS=false` to skip them. The production stage
  copies only `.output/` (no `node_modules` needed — Nitro bundles everything).
- `NITRO_PRESET` build arg selects the deployment target.

### Prettier

Key settings: 120-char print width, no semicolons, single quotes, trailing commas removed, single attribute per line in
Vue templates.
