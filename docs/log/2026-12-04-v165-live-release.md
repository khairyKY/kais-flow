---
date: 2026-12-04
session: codex-calendar-task-hotfix
type: release
related: v1.6.5
---

# v1.6.5 published and verified

Live app: https://kais-flow.kaidagoat.workers.dev
Released master: 72367a9ad1a7337aeb587a76b4b6c41d6e0582eb
Release run: https://github.com/khairyKY/kais-flow/actions/runs/47250508018
Downloads: https://github.com/khairyKY/kais-flow-releases/releases/tag/v1.6.5

Today and Calendar To plan quick-add inputs create tasks in place with the displayed day's deadline. To plan supports bulk selection and existing bulk actions with Undo. Task cards disable browser text selection; quick-add fields retain native text editing and selection. Classroom permission handling remains on the corrected deployed version 6.

The user approved inline entry and bulk selection, reported accidental text highlighting, then asked to continue. All required release jobs passed: lint, app/site builds, 2,980 tests in each of four timezones, fresh-chain and production-copy database rehearsals, private backup, deploy/live commit check, Android APK/emulator smoke, Windows installer, publication and attachment. Windows and Android downloads are attached. Mac and Microsoft Store builds were skipped by the existing workflow configuration.

Verified live version.json reports v1.6.5 at the released master commit, whose tree matches tested hotfix 2302036d. Rechecked the published production assets headlessly with an isolated fake account, backend requests mocked, service workers and WebSockets blocked: all 46 inline-entry and 42 selection assertions passed. No real task writes were made by these browser checks. Results: docs/log/assets/calendar-task-selection/live-v165-verification.json.

The live-asset test fixture initially omitted consent rows (the mock build suppresses the legal notice). Adding current fake consent/notice rows fixed the fixture; the production legal UI was not altered.

frontend_only=true was enforced: production migrations, Edge Functions and auth/email configuration were skipped. Confirmed classroom-connect version 6, ACTIVE, verify_jwt=false and updated_at=1796323538360 are unchanged after release. Migration files 0099–0105 only reconcile already-applied history. Three existing task columns were added to the read list to match that live schema; the schema guard was retained.

Deferred work remains: adapt the old Task/Event/Time block chooser; synchronize task/block titles across calendar views; improve notebook width and A4/PDF pagination; investigate phone overflow and planning discoverability. No deferred product changes were included in this release.
