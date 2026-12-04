---
date: 2026-12-04
session: codex-finish-partner-sharing
type: status
---

Partner sharing P1 and P2 are integrated on the released v1.6.5 base, with the user's locked decisions retained. Completion work adds connection-scoped event/list notices, the Notification settings entry and three per-kind controls, widget status/free-window content with expiry masking, Android invite routing and debug-only native widget review states, themed proposal pickers, upstream Google privacy masking, and pending privacy-write labels. Focus task selection now replaces an idle plan and clears expired idle plans while preserving a running timer's progress.

The recorded browser groups total 417 assertions (including the previous quick-add/selection checks and Focus regressions). Full local unit tests are 3,066 passing. Rainmeter's actual Lua has 59 checks; installer archive 15 checks. The 1.3 archive was built from the checked source. Review images and an HTML gallery are beside browser-checks.json under docs/log/assets/sharing-completion/.

Live-source downloads showed notify differs only in the grouped-list formatter, and google-sync only in the upstream privacy marker. share-widget previously bundled the unrelated MCP store; its connection and recurrence adapter is now a small, version-pinned local module so deploying the widget cannot bundle older MCP tools. The sharing_only release mode applies the pending additive migration and deploys only notify, share-widget and google-sync. Other live functions, auth/email configuration, cron-key configuration and backup pruning are preserved. Backup, gate, fresh-chain/production-copy rehearsals, exact-tree merge and live commit verification remain required. The release also attaches the tested desktop widgets archive.

No production changes have been made by this completion work. The final rehearsal, native invite/widget screenshots and local preship gate are being completed. Earlier rehearsal failures were the unsupported Ubuntu 26.04 browser installer and two fixture errors (an invalid project type, and an INSERT return=representation asking for protected widget-key columns); both fixtures were corrected. The expanded Android test caught a signed-out warm-invite reload; native routing now falls back to the page router when the signed-in widget bridge is absent.
