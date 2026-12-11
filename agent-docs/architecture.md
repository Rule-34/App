# Architecture reference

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
