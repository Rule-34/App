# Premium Cloud Sync

Read before changing premium sync (PocketBase) or debugging its performance. Linked from the root [AGENTS.md](../AGENTS.md), which keeps the short rules; this file has the full detail.

## Premium Cloud Sync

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
