---
date: 2026-12-04
session: codex-finish-partner-sharing
type: audit
---

Kai's screenshot shows an Economics plan title/time above a different chosen task. A read-only check of his December 3–4 calendar found no Economics entry. FocusPage's task picker updated activeTask alone while the persisted Focus block always won, including an expired idle block. This explains the stale heading independently of the calendar's current events.

Selecting another task now replans an idle session from that task's block/estimate; an active session retains its timer, kept rounds and duration while removing the prior calendar association. An expired idle plan refreshes automatically. The title is now a keyboard-accessible task-choice button. No calendar event is moved or created by choosing a Focus task.

A headless mock-backend regression recreates an expired Economics plan with a different active task, chooses another task on desktop and phone, checks both task and plan, reloads, and checks a running session's clock and kept rounds: 12/12 assertions passed. Screenshots and results are held in the isolated worktree's .local-sharing/focus-selection-final until the release evidence is collected. Existing Focus D3 regression and full gate follow.
