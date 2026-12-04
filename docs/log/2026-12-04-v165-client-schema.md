---
date: 2026-12-04
session: codex-calendar-task-hotfix
type: correction
related: v1.6.5 release
---

Restoring deployed migrations exposed the existing columns.test.ts guard: task reads lacked private, added_by and done_by from the already-live sharing schema. Synced only TASK_COLUMNS with its canonical development version. No sharing UI, new schema, permissions or mutation behavior was introduced. The schema guard remains unchanged. All 2,980 local Vitest tests and TypeScript build passed after this adjustment.

Both fresh-chain and production-copy rehearsals passed in run 47249926859, confirming the migration-history reconciliation. That run cannot deploy because its earlier client-column test failed. The next run tests the corrected source and retains frontend_only=true.
