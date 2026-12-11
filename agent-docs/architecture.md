# Architecture and commands reference

Read when you need to find where something lives in the repo. Linked from the root [AGENTS.md](../AGENTS.md), which keeps the short rules; this file has the full detail.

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

## Commands

Same commands as the list in the root AGENTS.md, in table form.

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
