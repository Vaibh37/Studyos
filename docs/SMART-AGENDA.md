# Smart agenda

The Dashboard's **Your next move** panel is a local, deterministic study
planner for both guest and signed-in workspaces. It uses the tasks and focus
goal already loaded by the Dashboard; no AI model, third-party service,
additional API call, or persisted plan is required.

- **Auto** suggests up to 90 minutes based on the remaining daily focus goal.
  A completed goal offers an optional break instead of prescribing more work.
- Choose 15, 30, 60, or 90 available minutes manually.
- The planner ranks incomplete tasks by overdue/today/imminent deadlines,
  then priority and other deadlines. Each block shows its reason. A plan has
  up to three distinct tasks and a five-minute break between blocks; unused
  time is shown rather than inventing extra work. Blocks are time suggestions,
  not predictions of how long a task takes to complete.
- **Open focus** prepares the recommended duration and subject; the student
  always starts the timer themselves. Running, paused, and unsaved timers
  take precedence. The suggestion defaults to private and cannot award XP.
- Tasks are never completed automatically, and agenda suggestions are
  recalculated on Dashboard visits/updates. Use **Review cards** to review
  memory in the existing Flashcards workspace.

The plan does not write task records or new preferences. Route state includes
only the workspace identity, minutes and subject ID, and the receiving Focus
controller validates the identity and matches the subject against its loaded
list. No task titles are transferred in navigation state or sent externally.

## Validation

Run the planner tests and normal frontend checks from the repository root:

```sh
node --test client/tests/studyPlan.test.mjs
node --test client/tests/*.test.mjs
npm run lint --prefix client
npm run build:budget --prefix client
```

The synthetic guest browser journey checks mobile and desktop layouts, time
selection and expansion, subject/duration setup, no implicit timer start, and
preservation of a paused timer when selecting another plan. Run the isolated
frontend fixture in one terminal (after locked frontend dependencies and
`npm run prebuild --prefix client`):

```sh
STUDYOS_E2E=isolated-local-only node client/e2e/frontend.mjs
```

In another terminal, use the absolute path to the separately installed
Playwright `index.mjs` from the browser test guide:

```sh
STUDYOS_E2E=isolated-local-only PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
  node ops/e2e/smartAgenda.mjs
```

The test launches a disposable browser, blocks remote traffic, and creates
synthetic guest records only. No production credentials or services are used.
