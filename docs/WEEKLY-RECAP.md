# Weekly study recap

The Progress header's **Weekly recap** opens a preview of a square 1080×1080
PNG that a learner can download and optionally share anywhere. It uses the
same rolling seven local calendar days as the Progress chart.

The image contains the date range, recorded focus time, days with focus,
completed task count, and relative daily activity bars. Usernames, email,
IDs, task/note/subject text and group information are excluded. The image is
drawn locally with Canvas, and no upload, social post, clipboard operation,
third-party request, or leaderboard change occurs. The user decides whether
and where to share the downloaded file.

The preview is a snapshot taken on explicit opening; close and reopen it for
updated metrics. It is not a verified leaderboard credential. Browser
download behavior inside a native mobile wrapper is not covered here.

## Validation

```sh
node --test client/tests/studyRecap.test.mjs
npm run build:budget --prefix client
```

For real PNG download verification at desktop and mobile viewport sizes,
start the isolated frontend fixture with the locked client dependencies:

```sh
npm run prebuild --prefix client
STUDYOS_E2E=isolated-local-only node client/e2e/frontend.mjs
```

Then run the standalone synthetic browser test using the installed Playwright:

```sh
STUDYOS_E2E=isolated-local-only PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
  node ops/e2e/studyRecap.mjs
```

The fixture blocks external traffic and validates aggregate date boundaries,
a real PNG download, file dimensions and responsive layout.
