# Notes to flashcards

Open a note, then choose **Recall** in the note editor. The builder drafts up
to twelve editable question/answer cards from Markdown headings, definition
lines (`Term: definition` or `Term — definition`), and explicit `Q:` / `A:`
pairs. It uses literal note text; it does not call an LLM, infer facts, or verify
the note's accuracy. Some unstructured notes will need manually authored cards.

- Review a suggested question and answer by expanding its row. Edit either
  field; exclude unwanted cards or add a blank one.
- Name the deck and explicitly choose **Create deck**. Cancelling before
  creation does not write a deck or modify the note.
- The deck uses the existing private Flashcards storage and review scheduler
  (guest IndexedDB or account-owned API). Uncertain network writes can be
  retried with the same deck and card IDs. Review in Flashcards once ready.
- The builder is loaded on demand, uses a snapshot of the note (including
  unsaved edits if present), and does not send notes to an external service.
  Code fences, URL lines and oversized sections are skipped; the user must
  check all prompts and answers.

## Validation

```sh
node --test client/tests/noteRecall.test.mjs
node --test client/tests/*.test.mjs
npm run lint --prefix client
npm run build:budget --prefix client
```

Start the isolated frontend fixture with locked dependencies in one terminal:

```sh
npm run prebuild --prefix client
STUDYOS_E2E=isolated-local-only node client/e2e/frontend.mjs
```

In another terminal, run the synthetic desktop and mobile journey using the
separately installed Playwright path from the browser test guide:

```sh
STUDYOS_E2E=isolated-local-only PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
  node ops/e2e/noteRecall.mjs
```

The journey checks draft suggestions, editing, excluding a card, cancellation,
exact saved content, navigation to Flashcards, unchanged note content, responsive
modal focus/background isolation during viewport changes, and no horizontal layout
overflow. All test data is synthetic guest IndexedDB data,
with external network requests blocked.
