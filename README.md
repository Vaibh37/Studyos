<div align="center">

# StudyOS

**Plan. Focus. Study together.**

An open-source study workspace for organizing your work, building consistent
study habits, and focusing alongside other learners.

Created by [Vaibh37](https://github.com/Vaibh37). The upstream repository was created on September 8, 2026. Find the maintained service at [studyos37.space](https://studyos37.space/) and see our [branding policy](BRANDING.md).

[Open StudyOS](https://studyos37.space) · [Free Exam Planner](https://studyos37.space/comeback) · [Help Center](https://studyos37.space/help) · [Changelog](https://studyos37.space/changelog) · [System Status](https://studyos37.space/status)

[![Latest release](https://img.shields.io/github/v/release/Vaibh37/Studyos?style=flat-square&label=release)](https://github.com/Vaibh37/Studyos/releases)
[![Security checks](https://github.com/Vaibh37/Studyos/actions/workflows/ip-ban-security-checks.yml/badge.svg?branch=main)](https://github.com/Vaibh37/Studyos/actions/workflows/ip-ban-security-checks.yml)
[![Browser journeys](https://github.com/Vaibh37/Studyos/actions/workflows/browser-e2e.yml/badge.svg?branch=main)](https://github.com/Vaibh37/Studyos/actions/workflows/browser-e2e.yml)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square)](LICENSE)

![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-24-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-222222?style=flat-square&logo=express)
![MongoDB](https://img.shields.io/badge/MongoDB-47A248?style=flat-square&logo=mongodb&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase-FFCA28?style=flat-square&logo=firebase&logoColor=black)
![Socket.IO](https://img.shields.io/badge/Socket.IO-222222?style=flat-square&logo=socketdotio)

</div>

---

## Overview

StudyOS brings personal productivity, structured study and real-time collaboration
into one responsive web application. Start without an account using browser-local
storage for your study data, or sign in to sync your workspace and join other learners.

This README describes the current source on the default branch, which has evolved
beyond the latest tagged **v4.0.0** release. Study Rooms V6 is a feature milestone,
not a new version of the entire application.

- [Workspace](#workspace)
- [Focus and Zen](#focus-and-zen)
- [Live Study Rooms](#live-study-rooms)
- [Study Groups and chat](#study-groups-and-chat)
- [Architecture](#architecture)
- [Engineering and reliability](#engineering-and-reliability)
- [Local development](#local-development)
- [Operations and documentation](#operations-and-documentation)

## Free Academic Comeback Calculator

[Make a study plan](https://studyos37.space/comeback) without creating an account.
Enter an exam date, available daily focus hours and remaining topics to build a
day-by-day schedule with revision time when capacity allows. Plans are calculated
locally in the browser and can be copied or downloaded. The optional share card
contains only study days and planned hours, not syllabus content or exam dates.
This is an equal-topic planning estimate, not a grade prediction.

## Workspace

| Feature | What you can do |
| --- | --- |
| Dashboard | See daily focus, weekly activity, XP, streaks, pending tasks and upcoming events. |
| Tasks | Create, prioritize, filter and complete assignments; set subject links and deadlines. |
| Subjects | Organize tasks and notes by color-coded subject and review subject-level study metrics. |
| Notes | Write rich-text and Markdown notes, read/search local PDFs, capture passages with page citations, pin, filter and recover drafts. |
| Calendar | Manage events and task deadlines, and review study sessions by date. |
| Flashcards | Create private decks, import tab-separated cards and review with scheduled spaced repetition. |
| Progress | Explore study history, focus duration, completed tasks, daily/weekly activity and subject breakdowns. |
| Leaderboard | Choose whether to participate in weekly rankings based on eligible study activity. |
| Settings | Manage appearance, privacy, notifications, backups, study-data reset and account deletion. |

The workspace includes a guided interactive onboarding tour, illustrated appearance
themes (including Coffee, Cloud, Rain and Stargaze), responsive mobile navigation,
keyboard-accessible controls and reduced-motion support.

[Browse repository screenshots](docs/screenshots) or [explore the live workspace](https://studyos37.space).

### Document study

Open a PDF from Notes, select passages, and save an ordinary reading note with
clickable citations. Remember an original PDF on a trusted browser to reopen
its exact cited pages. [Document study details](docs/DOCUMENT-STUDY.md).

### Flashcards

- Four review ratings: Again, Hard, Good and Easy.
- Custom decks, card editing, search, due-card scheduling and review progress.
- Optional Japanese starter library: 230 original cards across hiragana, katakana,
  N5 vocabulary, kanji and grammar.
- Keyboard shortcuts and Japanese pronunciation using installed device voices.
- Guest IndexedDB support, account-scoped synchronization, backup/restore and
  revision-aware edits, reviews and deletion.

The starter library is not a complete JLPT syllabus. The lightweight scheduler
is not Anki's FSRS algorithm.

## Focus and Zen

- Preset or custom timer durations in minutes or hours, optional subjects, pause
  and resume, persistent timer state and session history.
- Cinematic Zen mode for distraction-free focus, plus a completion receipt after
  a successful session save.
- Live browser-tab countdown and recovery of completed sessions after failures.
- Signed-in server-issued Focus runs provide verified timing and single-use
  leaderboard credit; guest sessions use local persistence.
- Study streaks reward eligible study activity; daily visit streaks track check-ins
  independently. Simply opening the application does not award study XP.

## Live Study Rooms

Study Rooms are quiet, synchronous study spaces, separate from group chat.
There is no webcam or microphone.

**Study Rooms V6** includes:

| Capability | Description |
| --- | --- |
| Live discovery | Four public rooms (Quiet Room, Rain Room, Cloud Room and Night Study), aggregate occupancy, plus member-only group rooms. |
| Persistent presence | Live desk status, independent Focus timers, remembered room selection and a mini dock that persists across workspace navigation. |
| Shared Zen | Full-screen scenery, live participant desks and uninterrupted ambient audio. |
| Living Desks | Customize illustrated characters, lamps, activities and accessories; unlock plants with verified study sessions. |
| Dynamic Environments | Animated rain, mist, stars and snowfall; automatic day/night scenery based on the device clock. |
| Sound mixer | Blend four locally synthesized ambient sounds with separate volume levels and a master control. No autoplay. |
| Quiet encouragement | Optional consent-based reactions, milestones and subject sharing. |
| Invitations | Share room links with explicit join confirmation; private-room links never grant group membership. |

[Study Rooms technical documentation](docs/STUDY-ROOMS.md)

## Study Groups and chat

- Create public or private groups, join by invitation code or link, manage
  membership and view group activity and leaderboards.
- Real-time messaging with replies, reactions, typing indicators, read receipts,
  deletion controls and attachment sharing.
- Authorized direct uploads to Cloudflare R2 with signed URLs, metadata verification
  and access checks before downloads.
- Immediate live access revocation when membership ends, with authorization
  rechecks around asynchronous reads and attachment operations.

## Guest and account modes

| | Guest | Signed in |
| --- | --- | --- |
| Core private workspace | IndexedDB on the current browser | Owner-scoped MongoDB records |
| Authentication | Not required | Firebase (Google or email/password) |
| Collaboration | Not available | Groups, chat and live rooms |
| Progress | Local study history | Account-based history and optional rankings |
| Data control | Local export/import, reset and guest-to-account migration | Export/import, confirmed study-data reset and account deletion |

Atomic guest task writes and Focus completion protect against cross-tab races;
notes, calendar events, subjects and flashcard decks also have stale-edit safeguards. Account migration is tied to
the approving identity. Private study data is not intended for public display,
and analytics are opt-in.

The Android internal preview has server-side native App Check support for HTTP,
Socket.IO and group actions. The native app source and a public Android
distribution are not part of this repository.

## Architecture

```mermaid
flowchart LR
    U[Web browser] --> WEB[React 19 / Vite 8]
    WEB --> LOCAL[(IndexedDB / local preferences)]
    WEB --> AUTH[Firebase Authentication]
    WEB -->|REST + ID token / App Check| API[Express API / Node 24]
    WEB <-->|Socket.IO| RT[Realtime server]
    API --> ADMIN[Firebase Admin]
    RT --> ADMIN
    API --> CORE[(MongoDB core)]
    API --> SOCIAL[(MongoDB social)]
    RT --> SOCIAL
    API -->|Signed URLs| R2[(Cloudflare R2)]
    WEB <-->|Authorized object transfer| R2
    subgraph Vercel
        WEB
    end
    subgraph Render
        API
        RT
    end
```

| Layer | Technology |
| --- | --- |
| Frontend | React 19, Vite 8, React Router, JavaScript/JSX, CSS, Phosphor icons, Geist fonts, TipTap |
| Local data and audio | IndexedDB, browser storage, SVG, Web Audio |
| API | Node.js 24.x, Express 5, Mongoose |
| Authentication and abuse protection | Firebase Auth/Admin, optional configured Firebase App Check and Cloudflare Turnstile, IP/account/socket rate limits |
| Realtime | Socket.IO |
| Persistence | MongoDB Atlas (separate core and social databases) |
| Attachments | Cloudflare R2 via S3-compatible SDK and presigned URLs |
| Delivery | Vercel frontend, Render backend, GitHub Actions |

StudyOS currently uses a single backend instance with process-local Study Room
presence. Multi-instance operation would require shared presence state and a
compatible Socket.IO adapter. See the [Study Rooms documentation](docs/STUDY-ROOMS.md)
for boundaries.

### Repository structure

```text
Studyos/
├── client/                 React workspace and public site
│   ├── src/                Pages, components, hooks, services and styles
│   ├── scripts/            Asset synchronization and bundle budgets
│   └── tests/              Frontend regression tests
├── server/                 Express API and Socket.IO
│   ├── config/             Database and service configuration
│   ├── middleware/         Auth, request safety and abuse protection
│   ├── models/             Core and social data models
│   ├── routes/             REST endpoints
│   ├── services/           Application services
│   ├── socket/             Realtime events and room authorization
│   └── tests/              Backend and integration tests
├── ops/                    Isolated E2E, benchmarks, monitoring and recovery
├── docs/                   Technical documentation and operational runbooks
├── .github/                GitHub Actions workflows and Dependabot
├── LICENSE
└── README.md
```

## Engineering and reliability

### Security and data integrity

- Firebase identity and revocation checks, owner-scoped records, request validation,
  rate limiting, persistent IP bans and privacy-safe error responses.
- Configurable web App Check and Turnstile defenses, plus enrolled Android
  attestation. These complement authentication; they do not replace authorization.
- Verified Focus run receipts, task XP integrity checks and account-scoped
  flashcard revisions.
- Conflict-aware note and calendar writes, safe guest migrations, atomic local
  Focus completions and recovery from interrupted saves.
- Group membership checks, signed attachment authorization and orphan-cleanup
  safeguards; live sockets lose access when authorization is revoked.
- Private study-data reset requires explicit confirmation and uses scoped deletion
  operations. It is not a multi-collection atomic transaction.

See [security review](docs/FINAL-DEFENSE-REVIEW.md),
[bot protection](docs/BOT-PROTECTION.md) and
[privacy and recovery](docs/PRIVACY-AND-RECOVERY-REVIEW.md).

### Performance

StudyOS uses route-level code splitting, bounded list reads, cached dashboard
data, indexed MongoDB queries, compact flashcard summaries, optimized chat
history, lazy attachment previews and memoized workspace components. Timer and
ambient effects avoid unnecessary background work. Bundle budgets are checked
in CI.

A controlled local mobile Chromium comparison measured a reduction from
261.5 kB to 191.2 kB in gzip-equivalent JS/CSS loaded during dashboard startup
([PR #67](https://github.com/Vaibh37/Studyos/pull/67)). These are local build
measurements, not live-user performance metrics.

An isolated API benchmark completed 1,200/1,200 mixed operations successfully.
At 20 concurrent synthetic journeys, it measured approximately 388 successful
requests/second and 69 ms p95 latency. This used disposable local services and
emulated authentication, not production traffic or a production capacity guarantee.

[Performance notes](docs/PERFORMANCE.md) · [Capacity benchmark and reproduction](docs/CAPACITY-BENCHMARK.md)

### CI/CD and operational readiness

| Area | Implementation |
| --- | --- |
| Required checks | Security checks and browser journeys run on every PR; protected main requires passing gates. |
| Browser regression | Parallel guest/adversarial and authenticated Playwright Chromium suites using disposable MongoDB, Firebase Auth Emulator and loopback object storage. |
| Security verification | Locked dependency audits, tracked-secret detection, unit and integration tests, isolated MongoDB backup/restore drills. |
| Deployment | Vercel PR previews and main builds; Render deploys applicable changes after CI checks pass. Node 24 and `npm ci` keep installs aligned. |
| Monitoring | Hourly public read-only production checks, a staggered recovery schedule and privacy-safe aggregate backend metrics. |
| Maintenance | Bounded weekly Dependabot proposals, rollback and disaster recovery runbooks, a graceful backend shutdown path. |

Production probes are separate from deployment gates. GitHub schedule delivery
is best effort, and isolated backup drills do not verify real provider backup
availability, recovery objectives or uptime guarantees.

[GitHub Actions](https://github.com/Vaibh37/Studyos/actions) · [Production status](https://studyos37.space/status)

---

## Local Development

See [reproducible local development](docs/LOCAL-DEVELOPMENT.md) for the safe setup command, environment templates, and isolated service configuration.

### Prerequisites

- Node.js 24.x
- npm
- Git
- MongoDB configuration
- Firebase configuration
- Cloudflare R2 configuration for attachments

### Clone Repository

```bash
git clone https://github.com/Vaibh37/Studyos.git
cd Studyos
```

### Install Dependencies

Frontend:

```bash
cd client
npm ci
```

Backend:

```bash
cd ../server
npm ci
```

On Windows PowerShell, use `npm.cmd`
if execution policies block `npm.ps1`.

### Frontend Environment

Create `client/.env`.

```env
VITE_API_URL=http://localhost:5000

VITE_FIREBASE_API_KEY=your_api_key
VITE_FIREBASE_AUTH_DOMAIN=your_auth_domain
VITE_FIREBASE_PROJECT_ID=your_project_id
VITE_FIREBASE_STORAGE_BUCKET=your_storage_bucket
VITE_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
VITE_FIREBASE_APP_ID=your_app_id
```

### Backend Environment

Create `server/.env`.

```env
PORT=5000

MONGO_URI=your_mongodb_uri
MONGO_SOCIAL_URI=your_social_mongodb_uri

FRONTEND_URL=http://localhost:5173

FIREBASE_PROJECT_ID=your_project_id
FIREBASE_CLIENT_EMAIL=your_service_account_email
FIREBASE_PRIVATE_KEY="your_private_key"

R2_REGION=auto
R2_ENDPOINT=your_r2_endpoint
R2_ACCESS_KEY_ID=your_r2_access_key
R2_SECRET_ACCESS_KEY=your_r2_secret_key
R2_BUCKET_NAME=your_bucket_name
```

Use separate development services and credentials; never reuse production settings.
Never commit environment files containing credentials.

### Start Backend

```bash
cd server
npm run dev
```

Default local API:

```text
http://localhost:5000
```

### Start Frontend

Open another terminal:

```bash
cd client
npm run dev
```

Default frontend:

```text
http://localhost:5173
```

### Production Build

```bash
cd client
npm run build
```

The production frontend is generated in `client/dist`.

---

## API

The Express backend provides REST resources under `/api`, including:

| Resources | Purpose |
| --- | --- |
| `/api/auth`, `/api/account` | Account, streak and data management |
| `/api/dashboard`, `/api/tasks`, `/api/subjects`, `/api/notes`, `/api/events` | Personal workspace |
| `/api/flashcards`, `/api/study-sessions`, `/api/leaderboard` | Review, Focus and study progress |
| `/api/groups` | Membership, messaging history and authorized attachments |
| `/api/health`, `/api/status`, `/api/uptime` | Public service health and readiness |

Authenticated requests require Firebase identity verification. Realtime chat
and presence use Socket.IO, with independent event and authorization checks.

## Testing

After installing both sets of locked dependencies:

```bash
node --test client/tests/*.test.mjs
npm run lint --prefix client
npm run build:budget --prefix client
```

Run the backend integration and full browser journeys on disposable local
services only; follow [Browser E2E](docs/BROWSER-E2E.md) and the
[security workflow](.github/workflows/ip-ban-security-checks.yml) for the exact
commands and test infrastructure. Never point integration tests or
backup/restore drills at production databases.

## Operations and documentation

| Guide | Description |
| --- | --- |
| [Study Rooms](docs/STUDY-ROOMS.md) | Presence, timers, desk personalization and ambient environments |
| [Browser E2E](docs/BROWSER-E2E.md) | Isolated end-to-end verification |
| [Edge cases and chaos](docs/EDGE-CASE-CHAOS.md) | Failure injection and recovery journeys |
| [Performance](docs/PERFORMANCE.md) | Build, request and startup optimizations |
| [Capacity benchmark](docs/CAPACITY-BENCHMARK.md) | Reproducible, synthetic API load measurement |
| [Bot protection](docs/BOT-PROTECTION.md) · [IP bans](docs/IP-BANS.md) | Abuse prevention configuration |
| [R2 orphan cleanup](docs/R2-ORPHAN-CLEANUP.md) | Attachment lifecycle and cleanup |
| [Live session index](docs/LIVE-SESSION-INDEX.md) | Uniqueness and safe legacy index conversion |
| [Production monitoring](docs/PRODUCTION-MONITORING.md) | Public smoke probes, recovery scheduling and metrics |
| [Deployment and rollback](docs/DEPLOYMENT-RUNBOOK.md) | CI-aligned Vercel and Render deployment guidance |
| [Disaster recovery](docs/DISASTER-RECOVERY-RUNBOOK.md) | Isolated restoration and provider recovery procedures |
| [Dependency maintenance](docs/DEPENDENCY-MAINTENANCE.md) | Safe, reviewed update workflow |

## Roadmap

- Keep expanding security, concurrency, accessibility and failure-recovery tests.
- Continue improving mobile ergonomics and validating on real devices.
- Measure performance under larger representative workloads before scaling infrastructure.
- Maintain deployment, recovery and contributor documentation.
- Refresh product screenshots as the interface evolves.

Optional commercial services or premium features may be developed separately;
they are not a promise of currently available functionality.

## Contributing

Issues and focused pull requests are welcome. Students and contributors can help by sharing reproducible feedback, suggesting improvements, reviewing accessibility and mobile behavior, or improving documentation. Keep contributions constructive and use a distinct identity for independent deployments; see [the branding policy](BRANDING.md).

1. Describe the problem, expected behavior and intended scope.
2. Create a branch from the current `main`; avoid unrelated changes.
3. Use separate development services and never commit credentials or private user data.
4. Add regression coverage for behavior changes and run relevant local tests.
5. Review CI checks and the Vercel preview before merging.

[Open issues](https://github.com/Vaibh37/Studyos/issues) · [Pull requests](https://github.com/Vaibh37/Studyos/pulls) · [Releases](https://github.com/Vaibh37/Studyos/releases)

## License

Copyright 2026 Vaibh37.

StudyOS Core is distributed under the [Apache License 2.0](LICENSE). It permits
personal and commercial use, modification and redistribution subject to its
conditions, including required license and attribution notices. See [NOTICE](NOTICE).

Third-party libraries and assets remain subject to their respective licenses.
Section 6 of the Apache License does not grant permission to use the licensor's
product names or trademarks beyond its stated attribution exception. See the
[StudyOS branding policy](BRANDING.md) for guidance on accurate attribution and
distinguishing independent deployments. This policy does not change the software
license or claim registered trademark status. Future separately developed proprietary modules or commercial services
may use other terms; code already released under Apache 2.0 remains subject to
that license.

---

<div align="center">

**Built by [Vaibh37](https://github.com/Vaibh37).**

[StudyOS](https://studyos37.space) · [Source](https://github.com/Vaibh37/Studyos)

If StudyOS helps you learn, consider starring the repository.

**Plan. Focus. Study together.**

</div>
