---
date: 2026-12-04T17:14:53.870705+00:00
session: codex-partner-lane-click
type: release
---

v1.6.7 is live at https://kais-flow.kaidagoat.workers.dev with commit 84ba24b5da542017231dc335e8f64dee0eff6dbb. Release source ae3aca7e and the deployed merge have identical trees. Rollback point: 2db06a93 (v1.6.6). Workflow https://github.com/khairyKY/kais-flow/actions/runs/47382509167 succeeded, including four timezone jobs with 3,066 tests each, lint/design checks, builds, fresh-chain and production-copy rehearsals, private backup, native builds and Android emulator smoke. Local preship also passed at ae3aca7e (record cc4b1ecf).

This is the narrow regression repair within Kai's authorized sharing release/testing work. FullCalendar's abstract pointer layer listens to mousedown/touchstart; stopping native pointerdown alone did not prevent selection on partner background events. The shared mount now stops those starts before grid selection, preserves the masked read-only title/time summary and supports named Enter/Space activation. The existing phone handler remains unchanged. No event-description sharing or new details panel is introduced.

35 local browser checks passed, then the same 35 checks passed against the actual deployed v1.6.7 assets. They include physical mouse/touch clicks, day/night, Details/Busy-only, keyboard, drag-start from partner lanes, no task/event writes, adjacent empty-slot creation and own-event controls. Live asset tests use synthetic mocked data with all production writes blocked. No personal events or tasks were created, edited or removed during verification.

The release used frontend_only=true. Migration, function and auth/email steps were skipped. Function versions/timestamps/verify_jwt values and checked sign-in settings match the baseline. Classroom-connect remains v6. Both release repositories contain the v1.6.7 Android APK, signed Windows installer, updater metadata and unchanged Rainmeter 1.3 archive. The existing Mac job was skipped.

User action: refresh/reopen the web app, or update the native app to v1.6.7, then click the partner's narrow calendar lane. It now shows the partner name, shared title (or Busy) and start/end times without opening personal event creation. The broader read-only event-details panel remains future work.

Evidence: [verification](assets/partner-lane-click-live/verification.json), [Busy-only desktop](assets/partner-lane-click-live/busy-desktop.png), [night](assets/partner-lane-click-live/night.png), [phone](assets/partner-lane-click-live/phone.png). Downloads: https://github.com/khairyKY/kais-flow-releases/releases/tag/v1.6.7 .
