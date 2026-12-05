# Exam Lab

Exam Lab (workspace → Exam Lab, or the Exam Lab link on a flashcard deck)
is a private, formative self-assessment tool. It uses existing flashcards,
not generated facts or an AI grading service.

- Select up to eight decks, five to forty questions (or fewer if the selected
  decks are smaller), mixed/written/choice format, balanced or weak-first
  coverage, and optional five to thirty minute limit.
- Balanced selection interleaves shuffled deck pools. Weak-first selection
  prioritizes review lapses, learning stage, overdue and new cards. Choice
  questions sample three distinct answers from the same deck, avoiding
  identical prompts; insufficient alternatives fall back to recall.
- No source answers are revealed before submission. Choice questions score
  against the original answer. Written answers require learner self-marking;
  normalized exact-text matches are a hint, not semantic grading.
- Reports summarize observed recall, uncertainty, unanswered questions, and
  per-deck accuracy. Retry missed or flagged items as untimed written recall.
  These are formative results, not an external examination score or mastery
  guarantee.
- Optionally create a new practice deck from the missed/flagged source cards.
  The existing owner-scoped idempotent flashcard create endpoint (or guest
  IndexedDB equivalent) saves it; retries reuse the same frozen payload and
  ID. Original decks and review scheduling are never modified by an exam.

## Privacy and lifecycle

A session exists only in active tab memory (see `examMemory.mjs`). It survives
SPA navigation, but reload, closing the tab, identity changes, logout or
confirmed study-data reset in this tab clear it. The user object is checked by identity
rather than only UID. The optional timer uses an absolute deadline, checked
after backgrounding and before every action. The app warns before leaving a
tab with an unfinished exam. No XP, focus sessions, analytics events or
leaderboard credit are produced. Only selected deck data is requested at
Start; the setup uses the existing summary library.

The optional practice deck is the only persisted change. Exam responses and
results are never stored in shared-browser localStorage/sessionStorage or
sent to another service. Account/guest backups include saved practice decks
via existing flashcard support, not transient exam attempts.

## Verification

Run `node --test client/tests/examLab.test.mjs` and
`npm run build:budget --prefix client`. The isolated guest Chromium
walkthrough `ops/e2e/examLab.mjs` uses two synthetic decks, blocks external
network access, and covers desktop/mobile layout, mixed examination, route
resume, self-marking, reports, practice-deck persistence, unchanged original decks, weak-question retry and timeout. Use the
existing isolated frontend fixture (`client/e2e/frontend.mjs`) and explicit
`STUDYOS_E2E=isolated-local-only` opt-in. The guest-and-chaos CI shard runs this walkthrough alongside Smart Agenda,
Recall Builder, and Workspace Search; the existing required security and
browser checks remain mandatory before merge.
