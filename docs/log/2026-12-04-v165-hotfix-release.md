---
date: 2026-12-04
session: codex-calendar-task-hotfix
type: release
---

# v1.6.5 — approved calendar hotfix preparation

Kai approved both inline quick-add inputs, then approved the To plan bulk-selection behavior. He reported browser text highlighting during selection and explicitly asked to continue. Task cards now disable native text selection; quick-add/editor text fields remain selectable. Selection browser checks now assert both behaviors.

v1.6.5 is assigned to this isolated hotfix on codex/calendar-task-hotfix, based on released v1.6.4 at 00eca11d. The 100 unreleased development commits are excluded. The development branch’s planned sharing release must use a later version when it ships.

Release workflow now supports an explicit frontend_only input. For this release it must be true: production already has backend updates, including the Classroom fix, which must not be overwritten from an older frontend release base. This mode skips production linking/cron checks, migrations, function deployment, backup pruning and auth/email configuration updates in the deploy job. The existing gate, rehearsal, private backup, exact tested-tree merge, live commit verification, installer builds and publication are retained. Backend changes in this hotfix mirror the Classroom correction already deployed; they are not redeployed in this frontend-only run.

The Google site ownership tag is preserved in source so a later public-site deployment will retain it. Release notes describe only these fixes.

Local gate and browser evidence are recorded in .github/preship.txt and docs/log/assets/calendar-task-selection/results/results.json. Release dispatch and final results follow in a separate entry. No request for another approval is needed for the already-approved behavior and the reported text-highlight fix.
