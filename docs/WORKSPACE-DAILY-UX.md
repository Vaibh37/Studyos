# Daily workspace behavior

The existing Tasks page groups filtered, sorted records by deadline: overdue,
today, upcoming, no deadline, completed. It preserves the existing date
context, priority/subject/search filters and completion/edit/delete handlers.
The display keeps task keys stable across sections, so moving an unrelated
row does not reset an active draft. An empty Notes library has one action,
rather than showing a second empty editor and irrelevant search controls.

Desktop navigation puts the primary study loop together. Mobile exposes
Notes directly; Leaderboard remains in More. The removed hidden drawer was
redundant with the mobile More sheet.

## Focus continuity

The account-scoped timer-storage observer already used for the browser title
also publishes the current countdown to the existing Focus navigation link.
Only the badge components subscribe to tick updates; the workspace routes do
not rerender each second. The observer schedules no timer work when idle.

During same-tab SPA navigation, a mounted Focus controller stays mounted
while its local timer is running or paused, including a completed session
awaiting retry. Normal completion still goes through the existing guest or
authenticated session-save implementation, not a second write path. Room
presence retains its existing independent lifetime. An external tab's
storage update releases the solo background controller; passive observer
tabs do not start their own controller. Reloading or opening a different
tab off Focus shows the stored timer, but uses the existing Focus entry
recovery behavior; this is not a service-worker background timer.

No backend, auth, XP rules, storage schema, or dependency changes.

## Verification

The isolated guest browser journey covers desktop and mobile task grouping,
unrelated row draft preservation, direct Notes navigation, the empty-note
flow, pause/resume, countdown navigation, and an exactly-once session save
while working on another route. It runs in the aggregate browser CI. Client
unit tests cover grouping and scoped timer indicator events; the existing
bundle budgets and authenticated CI are retained.
