<div align="center">

# StudyOS

**Plan. Focus. Study together.**

A free, open-source workspace for the way students actually study.<br>
Organize your syllabus, protect your focus, review what you've learned, and study alongside others.

[**Open StudyOS**](https://studyos37.space/) · [Exam planner](https://studyos37.space/comeback) · [Help](https://studyos37.space/help) · [Changelog](https://studyos37.space/changelog) · [Status](https://studyos37.space/status)

[![Release](https://img.shields.io/github/v/release/Vaibh37/Studyos?style=flat-square&label=release)](https://github.com/Vaibh37/Studyos/releases)
[![Security](https://github.com/Vaibh37/Studyos/actions/workflows/ip-ban-security-checks.yml/badge.svg?branch=main)](https://github.com/Vaibh37/Studyos/actions/workflows/ip-ban-security-checks.yml)
[![Browser journeys](https://github.com/Vaibh37/Studyos/actions/workflows/browser-e2e.yml/badge.svg?branch=main)](https://github.com/Vaibh37/Studyos/actions/workflows/browser-e2e.yml)
[![Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square)](LICENSE)

<br>

<a href="https://studyos37.space/"><img src="docs/screenshots/dashboard.png" alt="StudyOS dashboard with study activity, tasks and progress" width="100%"></a>

<sub>Repository screenshot · <a href="docs/screenshots">Explore the workspace gallery</a> · Interface may differ from the current hosted version.</sub>

</div>

StudyOS brings the everyday study loop into one place: decide what to work on,
focus on it, keep useful notes, revisit what you learned, and see how your
effort changes over time. Start in guest mode without an account. Sign in when
you want cloud synchronization or to study with other people.

The hosted workspace is free to use. StudyOS Core is available under the Apache
2.0 license. This README describes the source on the default branch; features
may be newer than the [latest tagged release](https://github.com/Vaibh37/Studyos/releases),
and optional integrations depend on deployment configuration.

[Product](#the-workspace) · [Privacy and offline access](#your-data-your-workspace) ·
[Architecture](#architecture) · [Engineering](#engineering-and-reliability) ·
[Develop locally](#local-development) · [Contribute](#contributing)

## The workspace

| Study loop | What StudyOS provides |
| --- | --- |
| **Plan** | Dashboard, subject organization, prioritized tasks, deadlines, calendar, exam plans, and a smart agenda that suggests a study block from your existing tasks. |
| **Focus** | Custom and preset timers, persistent session state, distraction-free Zen mode, ambient sound, and study history. |
| **Learn** | Rich-text and Markdown notes, local PDF reading and page citations, draft recovery, and private flashcard decks. |
| **Review** | Scheduled spaced repetition, four review ratings, note-to-flashcard drafts, and an optional 230-card Japanese starter library. |
| **Reflect** | Focus history, weekly activity, subject-level progress, study streaks, and a downloadable weekly recap. |
| **Study together** | Live study rooms, group workspaces, messaging, and optional participation in leaderboards. |

The agenda and note-to-flashcard builder are deterministic, local features,
not generative AI. Flashcard suggestions are editable before creation. The
Japanese starter library is not a complete JLPT syllabus, and the review
scheduler is not Anki's FSRS algorithm.

The interface supports mobile navigation, illustrated themes, keyboard
controls, reduced motion, and guided onboarding.

### Start with an exam plan

The [free Academic Comeback Calculator](https://studyos37.space/comeback) takes
an exam date, available daily study hours, and remaining topics and turns them
into a day-by-day plan, including revision time when capacity allows.
Calculation happens in the browser; no account is required. Copy or download
the result, or save a plan as workspace tasks through the supported flow.
It estimates a schedule, not grades or exam outcomes.

[Exam plans](docs/EXAM-PLANS.md) · [Smart agenda](docs/SMART-AGENDA.md) ·
[Document study](docs/DOCUMENT-STUDY.md) · [Note recall](docs/NOTE-RECALL.md) ·
[Weekly recap](docs/WEEKLY-RECAP.md)

### Focus, without the noise

<p align="center">
  <a href="docs/screenshots/focus.png"><img src="docs/screenshots/focus.png" alt="StudyOS Focus workspace" width="49%"></a>
  <a href="docs/screenshots/notes.png"><img src="docs/screenshots/notes.png" alt="StudyOS Notes workspace" width="49%"></a>
</p>

Use a timer alone or join a quiet public or member-only study room. Live Study
Rooms support independent timers, customizable living desks, changing scenery,
a locally synthesized ambient sound mixer, and optional consent-based
encouragement. There is no webcam or microphone.

Study Groups are separate from quiet rooms. Members can exchange messages,
replies, reactions and attachments, with typing indicators, read receipts,
invitation controls and membership management. Private room links do not grant
group membership.

[Study Rooms technical guide](docs/STUDY-ROOMS.md) ·
[Workspace and Focus behavior](docs/WORKSPACE-DAILY-UX.md)

## Your data, your workspace

| | Guest | Signed in |
| --- | --- | --- |
| Start studying | No sign-in required | Firebase Auth (Google or email/password) |
| Personal data | Browser-local IndexedDB | Owner-scoped MongoDB records |
| Offline access | Local workspace; optional app-shell download | Opt-in downloaded workspace and offline note editing |
| Collaboration | Not available | Groups, chat and live study rooms |
| Progress | Local history | Account history and optional rankings |
| Data controls | Export/import, reset, guest-to-account migration | Export/import, confirmed study-data reset, account deletion |

Guest-to-account migration requires the approving identity. Analytics and
leaderboard participation are opt-in.

Signed-in offline access downloads private workspace snapshots only when
explicitly enabled. Notes can be created or edited offline, with pending
changes synchronized after reconnection. Revision conflicts can be resolved
by keeping a separate copy or accepting the cloud version. Other downloaded
lists are read-only while offline. The service worker caches public application
assets, not private API responses; private snapshots use account-scoped
IndexedDB.

Use offline access on a trusted device: local records are not independently
encrypted, may remain accessible while disconnected, and can be evicted by the
browser. Offline copies and JSON exports are not infrastructure backups.

[Offline workspace details](docs/OFFLINE-WORKSPACE.md) ·
[Privacy and recovery](docs/PRIVACY-AND-RECOVERY-REVIEW.md)

## Architecture

StudyOS is a modular web application with a single Express/Socket.IO backend.
Local-first guest behavior, account persistence, real-time collaboration and
optional authenticated MCP access have distinct data and authorization
boundaries.

```mermaid
flowchart TD
    USER["Student / browser"] --> WEB["React 19 · Vite 8"]
    WEB --> LOCAL["IndexedDB · local workspace"]
    WEB --> SW["Service worker · public assets"]
    WEB --> FIREBASE["Firebase Authentication"]
    WEB -->|"REST · identity token · App Check"| API["Express 5 · Node.js 24"]
    WEB <-->|"Socket.IO"| RT["Real-time rooms and chat"]
    API --> ADMIN["Firebase Admin"]
    RT --> ADMIN
    API --> CORE[("MongoDB · core")]
    API --> SOCIAL[("MongoDB · social")]
    RT --> SOCIAL
    API -->|"Signed object URLs"| R2[("Cloudflare R2")]
    WEB <-->|"Authorized transfer"| R2
    AGENT["Authorized MCP client"] -->|"OAuth access token"| MCP["Optional account MCP runtime"]
    AGENT --> AUTH0["Auth0 · OAuth issuer"]
    MCP --> ADMIN
    MCP -->|"Scoped domain handlers"| API
    MCP -->|"Grants and transactional receipts"| CORE
    subgraph Vercel
        WEB
    end
    subgraph Render
        API
        RT
        MCP
    end
```

| Layer | Stack |
| --- | --- |
| Web | React 19, Vite 8, React Router, JavaScript/JSX, CSS, TipTap |
| Browser | IndexedDB, Service Worker, Web Locks, Canvas, Web Audio |
| Server | Node.js 24, Express 5, Mongoose, Socket.IO |
| Identity and protection | Firebase Auth/Admin, configurable App Check and Cloudflare Turnstile, IP/account/socket rate limits |
| Storage | MongoDB Atlas core/social databases; Cloudflare R2 with S3-compatible signed URLs |
| Optional agent integration | Official MCP SDK, Auth0 OAuth, scoped account links and MongoDB transactions |
| Delivery | Vercel, Render, GitHub Actions |

The current single-instance backend keeps Study Room presence in process
memory. Scaling beyond one instance requires shared presence state, a compatible
Socket.IO adapter, and measured capacity planning. Separate databases do not
imply separate microservices.

### Agent access through MCP

The repository includes an optional authenticated Model Context Protocol
(MCP) runtime for supported account operations. This is an integration
boundary, not an AI model or autonomous access to the entire application.

- Auth0 token verification, exact issuer/audience/client binding, explicit
  account linking, Firebase identity revalidation and per-tool scopes.
- A restricted rollout supports workspace reads, task creation and revision-aware
  edits, and additional workspace operations for a specifically authorized owner.
- Transactional mutations and retry receipts, with per-operation approval or
  explicitly granted standing owner access depending on the configured mode.
- Disconnect and revocation checks; no arbitrary database queries, private group
  chat, account deletion, administrative actions or fabricated focus activity
  through the tool catalog.

Account transport and discovery are feature-gated; source availability does
not establish which scopes or accounts are enabled on the hosted service.
The public planning connector is separate from the authenticated account runtime.

[Account MCP architecture, rollout and limitations](docs/STUDYOS-ACCOUNT-MCP.md)

### Repository map

```text
Studyos/
├── client/              React application
│   ├── src/             Pages, components, hooks, state and services
│   ├── scripts/         Assets and build budgets
│   └── tests/           Frontend regressions
├── server/              Express and Socket.IO
│   ├── config/          Service and database configuration
│   ├── middleware/      Authentication and request protection
│   ├── models/          Core and social data models
│   ├── routes/          REST resources and domain handlers
│   ├── mcp/             Optional account integration
│   ├── socket/          Real-time events and authorization
│   ├── services/        Application and storage services
│   └── tests/           Unit and integration tests
├── ops/                 Local setup, browser fixtures, benchmarks and operations
├── docs/                Technical guides, evidence and runbooks
└── .github/             CI workflows and dependency maintenance
```

## Engineering and reliability

### Measure first, optimize second

The repository includes reproducible browser and database profiling,
counterbalanced base/candidate comparisons, and an isolated API workload.
Changes use actual application paths and synthetic accounts rather than
production data.

| Controlled comparison | Before | After | Evidence |
| --- | ---: | ---: | --- |
| Mobile Tasks readiness · 10,000 tasks | 13,464 ms | **1,320 ms** (90.2% lower) | [#291](https://github.com/Vaibh37/Studyos/actions/runs/48615917437) |
| Desktop Tasks readiness · 10,000 tasks | 5,766 ms | **965 ms** | [#291](https://github.com/Vaibh37/Studyos/pull/291) |
| Mobile Notes readiness · 1,000 notes | 1,611 ms | **975 ms** | [#292](https://github.com/Vaibh37/Studyos/actions/runs/48953152469) |
| Mobile Notes layout · 1,000 notes | 405 ms | **61 ms** | [#292](https://github.com/Vaibh37/Studyos/pull/292) |
| Dashboard startup JS/CSS, gzip-equivalent | 261.5 kB | **191.2 kB** | [#67](https://github.com/Vaibh37/Studyos/pull/67) |

The Tasks improvement bounds initial rendering to 100 rows per deadline
group while retaining full-library search and explicit controls to reveal
remaining rows. It does **not** reduce task API transfer size, and readiness
does not mean every task is mounted. The Notes change defers offscreen layout
without removing note tiles.

A separate isolated API benchmark completed **1,200/1,200** mixed operations;
at 20 concurrent synthetic journeys it measured **387.82 successful requests/s**
and **68.80 ms p95**. These historical measurements use disposable services,
emulated authentication and local network conditions. They are not current
production-user telemetry, a capacity guarantee, or an uptime SLA.

[History benchmark results](docs/HISTORY-PERFORMANCE.md) ·
[Task experiment](docs/TASK-RENDER-PERFORMANCE.md) ·
[Database read profile](docs/DATABASE-READ-PROFILE.md) ·
[API capacity methodology](docs/CAPACITY-BENCHMARK.md) ·
[Performance notes](docs/PERFORMANCE.md)

### Security and data integrity

- Firebase token and revocation checks, owner-scoped queries, request
  validation, configurable attestation and challenge verification, persistent
  IP bans, and independent socket event controls.
- Revision-aware updates and conflict handling, cross-tab atomic guest writes,
  and stable session identifiers to prevent repeated completion credit.
- Server-issued verified Focus runs; visiting the application alone does not
  award study XP.
- Membership rechecks around asynchronous attachment operations, expiring
  signed object URLs, and live access revocation.
- Scoped, confirmed account and study-data deletion paths. Study-data reset
  is not a multi-collection atomic transaction.

[Security review](docs/FINAL-DEFENSE-REVIEW.md) ·
[Bot protection](docs/BOT-PROTECTION.md) · [IP bans](docs/IP-BANS.md) ·
[Attachment lifecycle](docs/R2-ORPHAN-CLEANUP.md)

### Release discipline

| Area | Practice |
| --- | --- |
| Required CI | Security checks and the aggregate browser-journeys gate on every PR, including documentation changes. |
| End-to-end testing | Six isolated Playwright Chromium shards: guest UI/chaos, guest study, documents/offline, authenticated private, Focus and social. |
| Test infrastructure | Disposable MongoDB, Firebase Auth emulator, loopback object storage, dependency audits, secret checks and bundle budgets. |
| Merge orchestration | Opt-in event-driven queue checks exact revisions, approval scope, conflicts, current-base validation and required CI before merging. |
| Deployment | Vercel frontend previews/builds and CI-aligned Render backend deployment; explicit CI-only exceptions for suitable changes. |
| Operations | Scheduled read-only production probes, recovery scheduling, privacy-safe metrics, and rollback/recovery procedures. |

Isolated backup/restore drills verify synthetic MongoDB data and indexes, not
production backup availability or disaster-recovery objectives. Monitoring is
best effort and does not establish all authenticated features are healthy.

[GitHub Actions](https://github.com/Vaibh37/Studyos/actions) ·
[Browser testing](docs/BROWSER-E2E.md) · [Merge queue](docs/MERGE-QUEUE.md) ·
[Production status](https://studyos37.space/status)

## Local development

### 1. Prepare a checkout

Install Git, Node.js 24.x and npm.

```sh
git clone https://github.com/Vaibh37/Studyos.git
cd Studyos
node ops/setup-local.mjs --install
```

The setup script installs committed lockfiles using `npm ci` and creates missing
local environment files from the tracked templates. It does not overwrite
existing files, provision services or start the application.

### 2. Configure isolated services

Use dedicated non-production MongoDB core and social databases, a separate
Firebase development project, and a development R2 bucket. Fill in the
[client environment template](client/.env.example) and
[server environment template](server/.env.example) in the generated `.env`
files. Never put service credentials in client-visible `VITE_` variables or
commit secret-bearing environment files.

```sh
node ops/check-local-config.mjs
```

Follow [local development](docs/LOCAL-DEVELOPMENT.md) for the exact provider
configuration, prerequisites and local isolation guidance.

### 3. Start the application

Run these commands in separate terminals at the repository root:

```sh
npm run dev --prefix server
npm run dev --prefix client
```

Frontend: [localhost:5173](http://localhost:5173) ·
API: [localhost:5000](http://localhost:5000)

### 4. Verify changes

```sh
node --test client/tests/*.test.mjs
npm run lint --prefix client
npm run build:budget --prefix client
```

Use the [security CI workflow](.github/workflows/ip-ban-security-checks.yml)
and [browser E2E guide](docs/BROWSER-E2E.md) for the backend integration suites,
emulator setup and isolated browser tests. Never point these tests, benchmarks,
or backup/restore drills at production services. The frontend production build
is generated under `client/dist` by `npm run build --prefix client`.

## API and documentation

The REST API serves workspace resources under `/api`, with Firebase
authentication for private operations. Socket.IO handles live collaboration
with independent authorization checks.

| Resources | Purpose |
| --- | --- |
| `/api/auth`, `/api/account` | Account, streak and data management |
| `/api/dashboard`, `/api/tasks`, `/api/subjects`, `/api/notes`, `/api/events` | Private workspace |
| `/api/flashcards`, `/api/study-sessions`, `/api/leaderboard` | Review, Focus and progress |
| `/api/groups` | Membership, messaging history and attachment access |
| `/api/health`, `/api/status`, `/api/uptime` | Service health and readiness |
| `/mcp/account` | Optional authenticated MCP transport, when configured |

### Maintainer resources

| Guide | Start here when you need to… |
| --- | --- |
| [Maintainer handoff](docs/MAINTAINER-HANDOFF.md) | Recover the project and operate it independently of any particular assistant or machine. |
| [Deployment and rollback](docs/DEPLOYMENT-RUNBOOK.md) | Release safely, investigate a failure or roll back application code. |
| [Production monitoring](docs/PRODUCTION-MONITORING.md) | Understand health checks, incident triage and recovery schedules. |
| [Disaster recovery](docs/DISASTER-RECOVERY-RUNBOOK.md) | Plan isolated restore verification and reconcile authorization. |
| [Edge cases and chaos](docs/EDGE-CASE-CHAOS.md) | Exercise recovery and failure scenarios. |
| [Dependency maintenance](docs/DEPENDENCY-MAINTENANCE.md) | Review and validate locked dependency upgrades. |
| [Live session index](docs/LIVE-SESSION-INDEX.md) | Understand uniqueness and safe index conversion. |

[Browse all technical documentation](docs/)

## What's next

Development prioritizes reliable everyday study, mobile responsiveness,
accessibility, data integrity and maintainability. Current engineering work
includes reducing full-history transfer and expanded-rendering costs,
strengthening failure-recovery coverage and measuring behavior before scaling
infrastructure.

An Android internal preview has server-side native App Check support; native
app source and public Android distribution are not part of this repository.

## Contributing

StudyOS welcomes reproducible bug reports, accessibility feedback, and focused
contributions. Start with [open issues](https://github.com/Vaibh37/Studyos/issues)
and [AGENTS.md](AGENTS.md), which applies to human and AI-assisted contributors
alike.

1. Describe the problem, expected behavior and scope.
2. Branch from current main; avoid overlapping or unrelated changes.
3. Preserve ownership, privacy and data integrity. Use isolated services.
4. Add relevant regression coverage and review the actual diff.
5. Pass the current required checks and verify the preview where applicable.

The project must remain understandable and operable without its original
development tools or conversation history. See the [maintainer handoff](docs/MAINTAINER-HANDOFF.md).

## License and identity

Copyright 2026 Vaibh37 and the respective contributors.

StudyOS Core is licensed under the [Apache License 2.0](LICENSE). Use,
modification, redistribution and commercial use are permitted subject to
the license terms and applicable notice requirements; see [NOTICE](NOTICE).
Third-party libraries and assets remain subject to their respective licenses.

Project branding is separate from the software license. The
[branding policy](BRANDING.md) explains attribution and how to distinguish
independent deployments without changing Apache 2.0 permissions or claiming
registered trademark status. The canonical repository was created on
September 8, 2026. Future separately developed services or modules may use
other terms; already released Apache-licensed code remains subject to that license.

---

<div align="center">

[**Start studying**](https://studyos37.space/) · [Source](https://github.com/Vaibh37/Studyos) · [Contact](https://studyos37.space/contact)

Maintained by <a href="https://github.com/Vaibh37">Vaibh37</a> and contributors.

**Plan. Focus. Study together.**

</div>
