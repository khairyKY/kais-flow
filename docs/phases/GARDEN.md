# The focus garden

Every focus round grows a tree. It stands in this season's plot, in its Area's bed. Full spec: Kai's Vault, `05 - Projects/Kai's Flow/Kai's Flow — Garden build spec.md`.

**Status (2026-12-27): part 1 built on `claude/garden-build`, waiting for Kai's test. Not merged, not released.** Part 2 (small life plants for tasks, routines and journal days) starts only on Kai's go.

## What part 1 has

- Focus page: this round's tree beside the timer (in the ring on a phone), a window onto the plot with the glowing tile, a seed chip, Give up with a question. The long break shows the plot at night in place of the seven old beds.
- `/garden`: the season's plot (drag, wheel or pinch, Fit), a card per tree, past seasons, points, the 27 seeds. In the sidebar and the phone's More sheet.
- `garden_plants` (`20261227120000_garden_plants.sql`): one row per finished tree. The migration also plants the focus rounds logged since 1 Sep 2026, once.
- One round length (`roundSec`) drives the timer, timeline, log and tree. Fixes two old bugs: after +5 min a round was logged 5 minutes short, and ✓ on a paused round logged nothing.

## Defaults Kai accepted (2026-12-27)

1. Past rounds since 1 Sep are planted once. 2. Points count from 1 Sep. 3. Ten species skip the budding picture. 4. Switching blocks keeps the tree. 5. Trees first, life plants later.

## Notes: what the spec didn't say

- **Prayer never earns points** (Kai's standing rule: never score prayer). Tasks and routines whose name is just a prayer are left out (`useGarden.ts`).
- Switching blocks mid-round also logs the minutes done, as "Focused block (switched blocks)". They weren't logged before.
- A stopwatch tree uses the seed chosen when the time is logged.
- A chosen seed stays usable if points later drop below its opening.
- Stake shadows are smaller than the spec's (they spilled off the land). Grass tiles overlap by 3 px, not 1 (seams showed when scaled down).
- The phone plot is `100dvh − 340px` tall, so there is always page around it to scroll.
- The MCP's `start_focus` / `stop_focus` record time on the server and plant nothing (out of scope).
- Words changed: "bud N" → "round N", "Bud N bloomed ✿" → "{Species} grown ✿", "N blooms on the block" → "N trees on the block", "The bud rests" → "The garden rests", "the bud waits" → "the {species} waits", "End early" → "Give up". The timeline's small flowers stay as they were.

## Checked

- 3,159 unit tests in UTC, Cairo, Los Angeles and Tokyo; types, lint, build.
- The migration on PGlite (`docs/log/assets/garden/pglite-check.mjs`): right rounds planted, a second run adds none, each person sees only their own.
- The real app against a fake backend (`docs/log/assets/garden/verify.mjs`): Focus and Garden on desktop and phone, every way a round ends, three styles by day and night, the long break.
- Not checked: the real server, the Windows and Android apps, a real phone's pinch, growing a tree offline.

## Before release

1. [KAI] OK the winter, spring, summer and night colours (`docs/log/assets/garden/seasons.png`). Only autumn was approved.
2. [KAI] Put the migration on the server (`supabase db push`), before any build that has the garden.
3. A test build on Kai's PC, then their go.
