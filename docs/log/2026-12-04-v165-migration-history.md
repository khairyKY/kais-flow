---
date: 2026-12-04
session: codex-calendar-task-hotfix
type: correction
related: v1.6.5 release
---

The first release rehearsal stopped before deployment because production records migrations 0099–0105, while the v1.6.4 source base ended at 0098. Restored those seven files byte-for-byte from origin/claude/kai-bugs-1012; confirmed all seven versions and names through a read-only query of live migration history. These files document already-applied changes, not new database work. Do not repair or alter live migration history.

The release remains frontend_only=true: no production migration, function, auth, or cron configuration deployment. The full fresh-chain and production-copy rehearsals must pass before publication. App, site, lint, four timezone suites, Android build/emulator smoke, and Windows build passed in run 47223640338; production-copy rehearsal was its only failure.
