# Calendar and planning follow-ups

Built locally on `codex/calendar-product-followups`, based on `eb076c52`. The daily goal and performance work are in their separate checkouts.

- An ordinary task block uses the linked task title. Rename from the calendar menu uses task rename, including its recurrence scope. Standalone and external events and named time blocks keep their own titles. A synthetic mismatch with the correct task ID reproduced the old independent titles. The original personal event was not inspected or relinked.
- A continuation label gets its own space on a tall enough day segment. Short segments keep a compact title. The overnight fixture produced separate 14px and 67px segments with no intersecting title and continuation text.
- Partner details use the existing masked calendar response. Mouse, touch, and keyboard activation open a card. The partner chip controls lane visibility. The phone uses a slim range underline and shows More on blocks with sufficient space. Stationary holds clear the lifted state after opening actions. Taps inspect the block and the overdue task still has Replan under actions.
- Timed empty slots offer Task, Event, and Time block before title entry. The desktop modifier shortcut and existing bulk actions remain available.
- The wider notebook uses fixed page dimensions in print and avoids splitting a task row or separating a heading from its first row. A4 and Letter produced one page for the long fixture, with two pages on A5 and A6. All six pages were rendered and inspected.
- Focus has direct plus/minus controls before starting, with break lengths included in the estimated end. Auto-fit follows the existing setting. A narrow desktop layout regression was corrected so the timer stays in its column.
- The scrollable app shell reserves its scrollbar gutter. The phone browser fixture had no horizontal overflow. The original shift was not measured on a physical phone.

Verification includes a full 3,067-test pass during implementation, a final production build, type check, lint, design baseline, and desktop/phone mock browser checks. The change uses the existing backend contracts. Physical device and production verification remain separate.

Local HTML reviews are in `design-export/Calendar follow-ups preview.html` and `design-export/Global shortcut options.html`. Plain Ctrl/⌘+K now ignores keyboard repeat and alternate Shift/Alt chords. The destination panel is pending the product choice shown in the shortcut preview. The installed app’s system-wide capture hotkey remains a separate setting.
