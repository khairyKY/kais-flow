---
date: 2026-12-04
session: codex-calendar-task-hotfix
type: handoff
---

# Calendar To plan bulk selection and inline quick add

Kai manually tested and approved Today and Calendar’s inline task entry on December 4, then requested bulk selection in To plan.

## Changes

Task selection is available in the To plan rail (Overdue, Today, Scheduled and task Lists) and full planning mode. Select tasks enters selection mode; checkboxes then select rather than complete. Ctrl/Cmd-click toggles tasks, Shift-click adds an inclusive range, Ctrl/Cmd+A selects the visible task rows (an input containing text retains native select-all), Escape or Cancel clears it. Filtering or collapsing a group prunes hidden selections. Inbox captures retain their existing filing behavior; task selection does not silently convert them to tasks.

Reuses BulkBar, PlanMenu, MovePicker, useListVerbs and existing Undo-backed task mutations: Complete, Tomorrow, Plan, Move, Top 3, Priority, Labels, Snooze, Duplicate and Trash. A selected card’s Plan control and task menu operate on the batch. Dragging a card retains its existing one-task scheduling behavior.

Today/other-day Add a task and Calendar’s rail/planning Quick add are real inline inputs. Enter makes a dated, unscheduled task and retains focus, with the existing Undo toast. The two previously approved entry points remain intact.

## Release base and scope

Isolated branch codex/calendar-task-hotfix in D:/Coding/kais-flow-hotfix, based directly on origin/master at 00eca11d (the commit currently reported by live /version.json, v1.6.4). It excludes the 100 unreleased development commits on claude/kai-bugs-1012. The newer development preview remains on codex/inline-task-entry.

The already-deployed Classroom scope fixes and corrected error text are also included so a subsequent normal release does not revert the live connector. No migration is introduced. A date-sensitive autoProject test now fixes its clock to its existing fixture date; product suggestion logic is unchanged.

## Verification

82 headless interaction assertions pass against a mocked backend: 46 inline-entry checks and 36 selection checks across the rail and planning mode. These cover modifier/range selection, selection without completion, ordinary click-to-open, select-all including input focus handling, batch Plan targeting, batch Tomorrow and Trash affecting only the selection, one Undo for each batch, filtering/folding hidden selections, and no page errors. Day/night screenshots are stored with the selection harness. Four pure range tests cover ordering, reversal, hidden-anchor fallback and immutability. Full preship results are recorded in .github/preship.txt once complete.

## Manual review and delivery

User approval already covers the inline-entry behavior. Newly added bulk selection is available for review on the running local preview; manual test it before merging this expanded batch. It uses the real account and normal sync, so test entries/actions are real and have Undo. Repository rule in docs/CONDUCTOR.md: “he tests manually and gives an explicit OK (looks good, push it) before anything lands on master.” No master merge, release tag or new production frontend deployment has been made in this batch.

Next planned work after release remains calendar task/block title consistency, restoring/adapting the old Task/Event/Time block chooser, notebook width/A4/PDF pagination, and phone planning/overflow. Those were not implemented here.
