# Document study

The Notes page now offers **Read PDF**. The reader opens a real user-selected
PDF, renders one page at a time, fits the whole page by default, supports fit-width, zoom, a collapsible notes pane and page navigation, and can
search embedded text across the document. Select text on the page (or in Text
view), choose **Add passage**, write your own observations, and **Save to Notes**.
The result is an ordinary StudyOS note with genuine quotations, exact source
pages and clickable links. No generated answers or inferred claims are added.

The local document fingerprint is the SHA-256 of the original bytes. Citation
URLs identify that fingerprint and a 1-based page number. Clicking a citation
reopens the remembered file on the cited page; if it is not available, the user
must choose the exact original file, even if it was renamed. A different file
is never substituted. The **Remember PDF** button explicitly saves a local
copy and resumes the last page later. Leave the reader without saving and the
unsaved reading draft is discarded after confirmation.

## Storage and privacy

- Files are processed by pinned Mozilla PDF.js in a same-origin worker and
  are **never sent to a StudyOS server or an external document service**.
- Document JavaScript, interactive annotations and XFA rendering are not used.
  The parser's fonts, CMaps, image decoding resources and licenses are served
  from the same package version; there is no third-party asset CDN.
- Local storage is opt-in: only Remember PDF persists the bytes in IndexedDB.
  The device-wide limit is 8 documents/80 MiB, each at most 25 MiB and 500
  pages. The library index uses the guest workspace or authenticated UID.
  The stored copy is **not separately encrypted**; it survives sign-out on
  a trusted browser. Forget in the reader or explicit study/account deletion
  removes the appropriate local copies, never the original user files.
- Saved notes sync normally for signed-in users, including the source name,
  SHA-256 fingerprint, page numbers, selected passages and personal writing.
  Guest notes use existing guest storage. Raw PDF files are not part of the
  cloud backup or synced between devices; reselect the original file there.
- Scanned PDFs can be rendered and cited with **Add page reference**, but search and quotation capture require embedded text.
  Password-protected PDF files are not supported. Text order follows the
  PDF's text layer; formulas and multi-column layout may require selecting
  text carefully or adding your own explanation.
- Capture is bounded to 40 passages of at most 3,000 characters per note;
  the existing 200,000-character Notes limit still applies. Search yields
  between pages and caches a bounded amount of extracted text in memory.
  Search uses literal Unicode case-insensitive matching (not regular-expression
  queries or locale-specific linguistic search), with excerpts from the original text.
  The heavy PDF parser and worker load only when opening a document.

## Reproduce and verify

Use the standard client development setup (`npm ci --prefix client`,
`npm run dev --prefix client`) or the normal production build. The Vite
plugin publishes PDF.js versioned resources in dev and production, including
the isolated browser harness. There is no new server endpoint, environment
variable or paid AI dependency.

Run `node --test client/tests/documentStudy.test.mjs` and
`npm run build:budget --prefix client`. Both guest and authenticated
isolated browser CI suites exercise the original three-page synthetic
PDF fixture, text rendering, complete-document search, excerpt capture,
real Notes save, and exact citation reopening. The guest journey also
checks narrow viewports and forgotten/wrong-document behavior.
