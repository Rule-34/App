# Testing

Read when writing, running or debugging tests. Linked from the root [AGENTS.md](../AGENTS.md), which keeps the short rules; this file has the full detail.

## Testing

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
