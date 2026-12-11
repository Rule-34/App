# AGENTS.md

Rules every task needs are below. Longer procedures, measurements and background live in [`agent-docs/`](agent-docs/);
sections that have a doc link it with a "read when" trigger. The rules here are binding even when you skip the doc.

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

- `pnpm dev`: Dev server at `localhost:8080` via `HOST=127.0.0.1`
- `pnpm build`: Production build into `.output/`
- `pnpm generate`: Static generation
- `pnpm format`: Prettier write
- `pnpm lint`: ESLint flat config
- `pnpm typecheck`: `nuxt typecheck`
- `pnpm test`: `vitest run`
- `pnpm test:watch`: `vitest watch`
- `pnpm check`: Strict local gate: format check, lint, typecheck, test typecheck, tests, build
- `pnpm release`: `commit-and-tag-version` for versioning + changelog

## Featured tag preview assets

Homepage featured-tag cards use **400×600 JPG** previews at `public/img/featured/{domain}/`. Config lives in [`app/pages/index.vue`](app/pages/index.vue) → `featuredDomains`.

**Do not** add `sharp`, TensorFlow, or preview-generation deps to this repo. Regenerate assets with the private sibling tool:

```bash
cd ../booru-ops/featured-previews
bun run generate -- --app-dir ../App --domain rule34.xxx --tags "-ai_generated" --prefix no-ai --count 8
```

See [`../booru-ops/AGENTS.md`](../booru-ops/AGENTS.md) for batch commands, verification, and headless safety constraints. Review output via `featured-previews/manifest.json` and `featured-previews/output/` — do not open image popups in public environments.

## Architecture

Single Nuxt app: `app/` (Nuxt 4 source), `config/` (`project.ts` branding/URLs, `i18n.ts` locales), `server/api/`,
`server/middleware/`, `server/plugins/` (Nitro), `app/assets/js/` (shared utils, DTOs, providers), `app/assets/lib/`
(git submodule), `i18n/locales/` (locale JSON), `test/`. Full table:
[agent-docs/architecture.md](agent-docs/architecture.md) — read before adding a file or when unsure which directory owns code.

## Conventions & Gotchas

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

### Local dev host, Sentry, Docker

- Keep `HOST=127.0.0.1` in local `.env`/`.example.env` for `pnpm dev` (on macOS `localhost` can hit the IPv6 listener,
  which answers `426 Upgrade Required`).
- Sentry: client in `sentry.client.options.ts`, server in `sentry.server.config.ts` (reads DSN from env before Nuxt
  boots). Source maps upload only in production Docker builds.
- Docker builds use `pnpm install --frozen-lockfile`; the production stage copies only `.output/`.
- Read [agent-docs/local-dev-and-builds.md](agent-docs/local-dev-and-builds.md) when Chrome shows only
  `Upgrade Required`, or before touching Sentry or the Docker build (build args, `NITRO_PRESET`).

### i18n

- Locales are defined in `config/i18n.ts` (single source of truth). Retired prefixes (`hi`, `fil`, `pl`, `th`)
  live in `removedLocaleCodes` and 301 to English via `server/middleware/redirect-removed-locales.ts` (server-only).
- Non-default locales get URL prefixes (`prefix_except_default`). Route rules in `nuxt.config` are mirrored via the
  `mirroredRouteRules()` helper so prefixed paths get the same caching/SSR rules.
- **Known bug**: `canonicalQueries` is a no-op in i18n v10. Keep both workarounds (SSR
  `server/plugins/fix-canonical-queries.ts`, CSR `useHead` in `app/pages/posts/[domain]/index.vue`) until the removal
  checklist in `fix-canonical-queries.ts` says upstream fixed it.
- Do not expand the locale list without GSC evidence of organic demand. Do not conflate Matomo (all visits) with GSC
  (organic only) when deciding whether to keep or retire a locale. In GSC (`sc-domain:r34.app`) use Page → URLs containing
  `/ru/`; do not use `+/ru/*` or `page=*%2Fru%2F*` params, they falsely report 0.
- Read [agent-docs/i18n-and-locales.md](agent-docs/i18n-and-locales.md) before adding, retiring or analysing a
  locale, or touching the canonical workaround.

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

### Images and video

- `<NuxtImg>` uses the custom `imgproxy` provider (`nuxt.config.ts` → `image.providers`), 1x density webp only. Set
  image preload priority with the module's `preload: { fetchPriority: 'high' }`, not by patching rendered HTML in Nitro.
  Validate image delivery where imgproxy can resolve the source URL.
- Gelbooru media go through Cloudflare Worker media proxies before imgproxy. Worker fetches must use clean upstream
  headers: never forward inbound `CF-*`, `X-Forwarded-*`, `X-Real-IP`, cookies, or authorization headers (imgproxy
  fetches then return `429`).
- Only e621 gets the `origin` referrer: `useBooruReferrerPolicy` (once, in `app/app.vue`) renders a single
  `<meta name="referrer">`. It must never be removed and must have no `key`.
- `PostMedia` keeps `vertical-align: top` on Fluid Player's wrapper; without it the upgrade shifts layout ~6px.
- Read [agent-docs/media.md](agent-docs/media.md) before changing image/video delivery, media proxies, referrer
  policy or Fluid Player layout.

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
- Server over client when equivalent: default to Nitro middleware, server plugins, and SSR head tags; use
  `app/middleware` only when SPA navigation truly requires client-side routing behavior.
- Prefer high-impact, measurable optimizations over small rewrites. Keep battle-tested dependencies unless replacing one
  has a clear, measured payoff.
- Preserve interaction-gated loading: components, composables and heavy deps needed only after opening a menu/sheet/dialog
  stay behind `Lazy*` components, dynamic imports, or similarly deferred boundaries, out of the first-load route chunk.
- Do not add app-level HTML compression (Cloudflare Brotli-compresses HTML) unless a direct-origin deployment needs it
  and the change is verified with headers, byte sizes, warm TTFB, and Lighthouse.
- After substantial performance changes, verify with a production build, relevant tests, request traces, and Lighthouse
  against the built app before deciding the change is worth keeping.
- Keep unless new measurements justify revisiting: the global TanStack Vue Query plugin; `features.inlineStyles: false`;
  `@formkit/auto-animate` route-scoped (local `vAutoAnimate` imports, not the module's global directive) unless it is
  used broadly.
- Prefer `URL.canParse()` / `URL.parse()` over constructor `try/catch` (`URL.parse()` when the object is needed, with a
  `URL.canParse()` fallback in browser code). Their polyfill is `@teages/nuxt-legacy` `customPolyfills` +
  `app/polyfills/url-static-methods.ts`; do not re-add `@vitejs/plugin-legacy` URL polyfill config (it does not load
  that polyfill before the app entry).
- Read [agent-docs/performance.md](agent-docs/performance.md) before performance work or running Lighthouse
  (measurements behind each decision).

### PWA

The service worker is intentionally disabled (`selfDestroying: true`). Do not add service worker logic.

### TailwindCSS

Tailwind v4 uses CSS-based config (`app/assets/css/main.css`), NOT PostCSS. The `tailwind.config.js` remains only for
the `@headlessui/tailwindcss` plugin.

### Testing

- Prefer end-to-end browser tests that exercise the app the way users do. Add unit tests only when they are critical
  and clearly better than an end-to-end test.
- Tests use `@nuxt/test-utils` with Playwright inside `describe` blocks that call `await setup({ browser: true })`.
  Server API calls are mocked in `test/server-mocks/plugin.ts`; Sentry is disabled in tests.
- `@nuxt/test-utils` `$fetch` has no `.raw`: for redirects use its `fetch` with `{ redirect: 'manual' }`.
- Vue warnings are stripped from the e2e build: assert on SSR HTML or on `collectConsoleProblems`.
- Locale tests import `localeCodes`, `prefixedLocaleCodes`, `removedLocaleCodes` from `config/i18n`; do not hardcode them.
- Plain Vitest suites get no Nuxt runtime alias resolution: keep repository/pure modules importable through relative
  paths or import them directly from their app path.
- For premium and PocketBase flows, use a real authenticated browser session for final investigation when possible.
- Read [agent-docs/testing.md](agent-docs/testing.md) when writing, running or debugging tests.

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

- Empty cloud state means "no user-authored cloud override": do not seed PocketBase from local defaults during initial
  load; only write premium cloud records after explicit user edits. Empty saved-post cloud state means there are no
  saved posts, unlike empty user-authored sync collections where local defaults can still apply.
- Blocklist hiding is client-only: apply it in page-level computed rows (posts and saved-posts); do not mutate query
  pages in `select` with `selectedBlockList`.
- In `/premium/saved-posts`, unsaving must not remove the row or prune cached infinite-query data.
- Use PocketBase batch writes for multi-record replacement/reorder. VueUse `moveArrayElement()` applies on `nextTick`,
  so build reordered arrays synchronously before persisting.
- Premium sync state needs no per-user owner scoping in `useState`: auth transitions in the dashboard/sign-in flow are
  reload-backed, so rely on the page reload to clear memory state.
- Read [agent-docs/premium-cloud-sync.md](agent-docs/premium-cloud-sync.md) before changing premium sync or debugging
  its performance (realtime echoes).

### Prettier

Key settings: 120-char print width, no semicolons, single quotes, trailing commas removed, single attribute per line in
Vue templates.
