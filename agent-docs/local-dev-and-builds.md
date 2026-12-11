# Local dev host, Sentry and Docker builds

Read when the dev server misbehaves, or when touching Sentry or the Docker build. Linked from the root [AGENTS.md](../AGENTS.md), which keeps the short rules; this file has the full detail.

## Local dev host

- Keep `HOST=127.0.0.1` in local `.env`/`.example.env` for `pnpm dev`. On macOS, `localhost` can resolve to `::1`
  first; Nuxt/Vite can then answer normal browser requests with a plain `426 Upgrade Required` from the IPv6 listener.
- If Chrome shows only `Upgrade Required`, verify with `curl -I http://localhost:8080/...`,
  `curl -I http://127.0.0.1:8080/...`, and `lsof -nP -iTCP:8080 -sTCP:LISTEN`, then restart the dev server with the
  IPv4 host binding.

## Sentry

- Client: configured in `sentry.client.options.ts` (replay, third-party error filter, deny URLs).
- Server: `sentry.server.config.ts` reads DSN from env vars directly (before Nuxt boots).
- Source map uploads only happen in production Docker builds (needs `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN`
  build args).

## Docker production build

- Multi-stage: build stage uses `pnpm install --frozen-lockfile`. Source map uploads need `SENTRY_ORG`,
  `SENTRY_PROJECT`, and `SENTRY_AUTH_TOKEN`; set `SENTRY_UPLOAD_SOURCE_MAPS=false` to skip them. The production stage
  copies only `.output/` (no `node_modules` needed — Nitro bundles everything).
- `NITRO_PRESET` build arg selects the deployment target.
