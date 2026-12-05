# Adaptive learning in Notes

Open a saved note and select **Study**. Definitions, Q/A pairs, headings and
passages become recall prompts, with the exact note excerpt as evidence. Explain
from memory, reveal the passage, and rate your recall. Unsure concepts return
within the session (interleaved, with a bounded retry count). A **Review notes**
action appears when previously reviewed concepts are due. Notes without usable
text are not turned into fictional questions. Each study set is limited to 48
concepts per note (200,000 characters processed); shorter notes with distinct
headings, definitions and Q/A work best.

The scheduling model is a small, uncalibrated exponential forgetting model,
inspired by [half-life regression](https://aclanthology.org/P16-1174/).
It updates stability based on actual self-ratings and elapsed time. It is not
FSRS, a validated probability of exam success, or an automatic grading system.

## Optional, private AI

- **Check meaning** runs the pinned, quantized [MiniLM encoder](https://huggingface.co/Xenova/all-MiniLM-L6-v2/tree/da5f6eac91a9596269707e15ec694e50e25a0d14)
  inside a dedicated ONNX Runtime Web WASM worker. The first explicit use
  downloads a 22,972,370-byte public model plus its tokenizer and the site's
  inference runtime (roughly 14 MB); the model's SHA-256 is verified and public
  assets can be cached. No API key or inference service is required. The English
  model retrieves related passages, not factual correctness; contradictory
  sentences can have close embeddings.
- On supported browsers, optional generative feedback uses the browser's
  [Prompt API](https://developer.chrome.com/docs/ai/prompt-api), with evidence
  quotes checked against the note. Availability depends on device and browser;
  instructions are not guaranteed to be followed by a generative model.

Both are opt-in and neither determines recall ratings. Explanations are kept in
memory, never transmitted to an inference API or saved in the database. Only
public model downloads contact Hugging Face; browser-provided AI may download
its own model. No model download during normal note reading or study. If the
runtime, network or browser cannot provide feedback, self-rating remains fully
available.

## Storage and rollout

Guests use an atomic IndexedDB update. Accounts use the authenticated,
owner-scoped `POST /api/notes/:id/learning/review` endpoint: concept ID, rating,
attempt ID and independent review revision only. Content and note edit
timestamps are unchanged. A competing revision or changed source rejects a
stale review. Repeating the latest accepted attempt is idempotent. Note learning
is retained by backups and guest migration, and disappears with note deletion.

The frontend and updated server must be run together for signed-in review.
Guest mode does not require the updated server. Deploy and verify the server
before releasing the frontend to production users.

## Verification

- `node --test client/tests/noteLearning*.test.mjs`
- `npm --prefix client run build:budget`
- Isolated browser journeys exercise desktop and mobile guest learning including
  stale notes, persistence, due review, and blocked AI downloads.
- The private data authorization CI test covers owner scope, CAS, replay, note
  timestamps and learning restoration in disposable MongoDB.
- The WASM unit test executes a tiny synthetic ONNX graph (not MiniLM).
  A real MiniLM weights download/inference and browser-native generative
  inference still need verification on a network/device supporting them.
