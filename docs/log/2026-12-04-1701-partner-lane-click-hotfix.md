---
date: 2026-12-04T17:01:16.746013+00:00
session: codex-partner-lane-click
type: test-run
---

Kai's v1.6.6 paired test found clicking a partner lane opened personal event creation. Reproduced using a physical Playwright mouse click: elementFromPoint hit the correct .kf-her block, but .kf-quickcreate opened and the partner summary did not appear. The existing listener stopped native pointerdown only. FullCalendar 6's PointerDragging actually listens to mousedown and touchstart, so its date selection began before click.

The shared CalendarGrid event mount now stops pointerdown, mousedown and touchstart on partner background blocks. It keeps the existing read-only shared summary, adds a named keyboard button with Enter/Space activation and uses the existing focus-ring token. PhoneGrid's existing pointer handler already blocks its own selection; it is covered as a regression. No data contract, permissions, event details sharing or backend changes.

The reusable sharing browser harness now has ONLY=lane-click: 35 checks pass covering desktop day/night, Busy-only masking, a touch-capable desktop, phone Details/Busy, keyboard activation, a drag starting on a partner lane, zero task/event writes, normal creation from the adjacent empty slot and normal own-event controls. The full unit suite is 3,066/3,066; lint has no errors. Full release gate and frontend_only workflow will verify the final v1.6.7 tree again. The existing v1.6.6 release authorization applies to this same-feature regression repair so Kai and his girlfriend can continue their paired test; no new design decision is introduced.

Reproduce/check: in PowerShell set $env:ONLY='lane-click', then run node docs/log/assets/v166-sharing/verify.mjs OUTPUT http://127.0.0.1:5291 PLAYWRIGHT_INDEX_MJS chrome. Browser writes use synthetic mocked rows. Before/after repro and test output remain in .local-sharing/partner-click-*; selected evidence is under assets/partner-lane-click/.
