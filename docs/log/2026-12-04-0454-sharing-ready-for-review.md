---
date: 2026-12-04T04:54:00Z
session: codex-finish-partner-sharing
type: status
supersedes: 2026-12-04-sharing-release-candidate.md
---

Partner sharing P1/P2 and the Focus corrections are implemented on codex/finish-partner-sharing and ready for Kai's manual preview. No production deployment or master merge has occurred. Live remains v1.6.5 at 72367a9a; the candidate is v1.6.6. The locked October/November choices are retained.

Verified on application source 97861af7:

- Local preship record 8c1d7b36: 3,066 tests pass in UTC, Africa/Cairo, America/Los_Angeles and Asia/Tokyo; lint, design-system checks, app/site builds, 1,342 internal links, all Edge Function type checks and birthday duplicate checks pass.
- Final rehearsal: https://github.com/khairyKY/kais-flow/actions/runs/47269148300 — both fresh-chain and production-schema-copy jobs pass. The new completion suite has 25 passing database assertions, covering scoped event/list notices, unrelated connections, Google privacy masking, widget levels and helper ACLs. The existing sharing/event/Classroom/ICS/security suites also pass.
- Real two-account browser proof passes against local Supabase: partner adds, owner receives live, owner ticks, partner receives completion, both immediate reloads retain the server state, no page errors. Six checks are recorded beside the review gallery.
- Android: https://github.com/khairyKY/kais-flow/actions/runs/47266363505 — build and emulator smoke pass, including cold and warm invite routing. All twelve native widget images (six states, day/night) were inspected. The debug gallery is excluded from release builds.
- Mocked browser groups total 417 passing checks, including desktop/phone sharing, lists, events, notifications, widget setup, existing inline quick add and bulk selection, Focus selection and previous Focus states. The final shared-list run is 33/33. The delayed-loading Focus regression is 12/12.
- Rainmeter Lua: 59/59; source-matching version 1.3 installer archive: 15/15.

The pasted Android log was an earlier test failure: a join link received by the already-running signed-out app reloaded instead of routing inside the app. The fallback now uses the page router when the signed-in widget bridge is absent; the replacement run above passes. Later browser verification caught an accessible-label mismatch on the list checkbox, now fixed. Startup now refreshes restored data when Realtime opens, so a quick reload cannot pin a fresh-looking older disk snapshot. The real-browser regression intentionally has no wait for the disk persister before reload. One CI attempt had a runner-only Docker port collision; its failed job was rerun successfully.

Focus: clicking the large task title/down arrow opens task selection. Choosing another task replaces an idle plan with that task's own block or estimate; an expired idle Economics plan no longer stays pinned. Loading must finish before repairing a restored plan. During a running round, task selection preserves the clock and completed rounds and drops the unrelated calendar link. Choosing a task does not create a calendar event; duration chips choose round length, while Fill the block uses the existing plan.

Review: [final screenshot gallery](assets/sharing-completion/review-final.html), [security review](assets/sharing-completion/security-review.md), [real-browser results](assets/sharing-completion/real-browser-results.json). Working preview: http://127.0.0.1:5271/settings/sharing and http://127.0.0.1:5271/focus. Opening the preview may require sign-in; it uses the real backend, while all automated two-account writes used disposable local Supabase only.

Manual review remains the release condition in docs/CONDUCTOR.md: "Kai tests the batch (preview or his dev server) and says OK. No OK, no merge." Check Sharing settings against the saved choices and choose another Focus task, confirming both the title and plan change together. Synthetic two-account and native states can be reviewed in the gallery without connecting another real account.

After that approval, the scoped sharing_only release path retains backup, rehearsal and exact-tree gates, applies the pending additive migration and deploys only notify/share-widget/google-sync. It preserves classroom-connect and other live functions, auth/email and cron-key configuration. The tested Windows widgets archive is attached by the release. Documentation-only review assets added after the local source gate will cause the release workflow to run its standard CI gate again.

The calendar creation chooser/reuse of the old chooser, linked task/block title consistency, wider notebook and A4/PDF formatting, and remaining phone planning/overflow concerns remain in the deferred backlog. Family/group sharing is deferred beyond P1/P2.
