# Bounded task rendering experiment

## Measured baseline

The 108-sample large-history route profile completed at
https://github.com/Vaibh37/Studyos/actions/runs/48611737358.
On the 10,000-task synthetic fixture (also 10,000 sessions, 1,000 notes,
50 subjects and 2,000 events), median cold content readiness was 5,588.4 ms
desktop and 15,581.8 ms mobile (4x CPU throttle). Both rendered 214,916 DOM
elements. Mobile task GET median was 244.15 ms, script time 3,414.98 ms,
layout 2,417.10 ms, and observed long tasks 16,720 ms. This strongly
identifies eager row rendering, not network latency, as the main task
page bottleneck in that environment. It does not establish real-user
production latency. The same profile measured mobile medium (1,000 tasks)
2,145 ms / 21,716 elements and small (12 tasks) 711 ms / 504 elements.

## Candidate

Render the first 100 matching rows per deadline group. The complete
owned library, sorting, grouping, statistics and search remain unchanged.
Every group retains its full count and exposes the remaining count with
Show more / Show all controls. Revealing rows preserves original order,
keys and references; focus moves to the first newly exposed row. Editing,
deleting, global-search selection, adding and toggling retain acted-on
rows beyond the prefix for the visit, so inserting or moving a task
does not discard an otherwise matching unsaved inline draft. Changing
filters still excludes nonmatching rows as before. Expansion and retention
are local to the mounted page; no persistence or API changes.

Trade-off: initial browser find-in-page covers mounted rows only; full
library search still covers every task, and Show all restores the full
DOM for a group on demand. A user who deliberately reveals all 10,000
rows can incur the old rendering cost. Retaining acted-on rows means the
initial bound is not a hard cap after interaction.

## Evidence gate

The paired workflow compares pinned main and candidate with identical
lockfiles, the same measurement harness, synthetic authenticated account
sizes and same runner per size/device. Four counterbalanced blocks,
three fresh cold task-route observations each, 6 per revision/size/device.
The harness asserts that rendered plus explicitly remaining rows equal the
full seeded total. Small fixtures retain all rows; medium/large initial
candidate mount at most 500 rows (five groups of 100). It records full
samples, latency, script/layout, long tasks, DOM and API body size/count.
Do not claim transfer savings; the task list API is unchanged. Existing
full route/startup, security, browser and preview gates remain mandatory.
A real guest browser regression test checks search beyond the prefix,
counts, retained inline editing during insertion, a completed-group move,
reveal focus, full access and reload persistence. No production speed
claim before actual paired results.
