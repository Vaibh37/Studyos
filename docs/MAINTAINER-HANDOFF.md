# Maintainer handoff

StudyOS must remain operable by its maintainer without a particular AI assistant,
chat history, subscription or development machine. This page is the entry point
for recovering project context; it is not a claim that every recovery path has
already been exercised with production data.

## 1. Reacquire access

Keep a separate, encrypted owner-only recovery inventory (for example, in a
password manager with an offline recovery method). Do not put its secrets or
account recovery codes in this public repository. Record the account owner,
project identifier, billing/renewal responsibility, recovery method and
credential **names** for each service. Verify you can sign in directly:

| Resource | Role | Where to look |
| --- | --- | --- |
| GitHub | Source, branches, PRs, CI, release history | [Studyos](https://github.com/Vaibh37/Studyos) and repository settings |
| Vercel | Frontend hosting and environment configuration | [Dashboard](https://vercel.com/dashboard) |
| Render | Express/Socket.IO backend and environment configuration | [Dashboard](https://dashboard.render.com/) |
| MongoDB Atlas | Core and social application databases | [Atlas](https://cloud.mongodb.com/) |
| Firebase | Authentication, Admin credentials and App Check configuration | [Console](https://console.firebase.google.com/) |
| Auth0 (account MCP, if enabled) | OAuth issuer, dedicated clients, API audience and scope configuration | [Dashboard](https://manage.auth0.com/) |
| ChatGPT workspace (account MCP, if enabled) | Custom connector registration, workspace access and OAuth settings | Workspace plugin settings |
| Cloudflare | R2 attachment objects and access credentials | [Dashboard](https://dash.cloudflare.com/) |
| Domain registrar / DNS provider | Domain ownership, renewal and DNS records | Record the actual providers in the private inventory; do not assume hosting owns DNS |

Confirm ownership and recovery for the sign-in email as well. Save encrypted
recovery codes separately from the laptop. Never include actual passwords,
private keys, database URIs, API tokens or deploy hooks in this document.
Record the last date each access check succeeded privately.

## 2. Recover the development environment

On a new machine, install Git, Node 24.x and npm, then run from a fresh
checkout:

```sh
git clone https://github.com/Vaibh37/Studyos.git
cd Studyos
node --version
npm --version
node ops/setup-local.mjs --install
npm run build:budget --prefix client
node --test client/tests/*.test.mjs
```

Both package manifests and CI specify Node 24.x. The setup command installs
from both committed lockfiles using `npm ci` and creates missing `.env` files
from tracked templates without overwriting existing files. It does not provision
services or start the application. Follow [local development](LOCAL-DEVELOPMENT.md)
for the frontend/backend setup; do not reuse an old `node_modules` directory.

For full application development, configure disposable MongoDB databases,
a dedicated non-production Firebase setup and non-production attachment
storage. Use separate local environment files, excluded from Git. Never use
production credentials for feature tests. Before starting either service, run
from the repository root:

```sh
node ops/check-local-config.mjs
```

Resolve reported errors and review warnings. This offline check reports setting
names rather than credential values; it detects common configuration mistakes,
but cannot establish provider connectivity, credential validity or actual
production isolation. See [configuration diagnostics](LOCAL-CONFIG-CHECK.md)
for its limits. In separate terminals from the repository root:

```sh
npm run dev --prefix server
npm run dev --prefix client
```

For authenticated browser journeys, follow
[the browser test guide](BROWSER-E2E.md) and
[the isolated browser workflow](../.github/workflows/browser-e2e-shard.yml):
it uses MongoDB 7, the Firebase Auth emulator, Chromium and pinned test-only
tools. The [security workflow](../.github/workflows/ip-ban-security-checks.yml)
is the source of truth for current unit and real-MongoDB integration suites.
Use only disposable resources; some tests perform cleanup writes.
When adding a top-level `server/tests/*.test.js` suite, include it explicitly
in the appropriate `run: node --test ...` step of security CI (with disposable
MongoDB configuration if required). A required inventory test rejects omitted
suites, including the Android App Check authorization regression.

## 3. Recover operational context

| Need | Repository source |
| --- | --- |
| Architecture, features and local environment overview | [README](../README.md) |
| Contributor rules and concurrent PR coordination | [AGENTS.md](../AGENTS.md) |
| Deployment, compatibility, rollback and post-release verification | [Deployment runbook](DEPLOYMENT-RUNBOOK.md) |
| Incident triage, readiness and scheduled monitoring | [Production monitoring](PRODUCTION-MONITORING.md) |
| Account MCP configuration, rollout and session renewal | [Account MCP guide](STUDYOS-ACCOUNT-MCP.md) |
| Data restore validation and authorization reconciliation | [Disaster recovery runbook](DISASTER-RECOVERY-RUNBOOK.md) |
| Dependency review and updates | [Dependency maintenance](DEPENDENCY-MAINTENANCE.md) |
| Data recovery and privacy follow-up | [Privacy and recovery review](PRIVACY-AND-RECOVERY-REVIEW.md) |
| MongoDB backup/restore mechanics (synthetic CI data only) | [Isolated backup drill](../ops/verify-backup-restore.sh) |
| Required security and browser checks | [GitHub Actions](https://github.com/Vaibh37/Studyos/actions) |

The hourly GitHub Actions production monitor runs independently of a ChatGPT
automation. Enable GitHub notifications for failed Actions runs, verify delivery
and periodically review the run history. Do not interpret successful health
probes as proof of authenticated or attachment functionality.

If production is unhealthy, use the monitoring guide first. Record live commits
and provider deployment identifiers. A failed deploy is not necessarily an
outage. Do not directly modify live data to diagnose a problem.

## 4. Data recovery boundaries

The CI backup drill verifies dump/restore and index integrity for two synthetic
MongoDB databases in a disposable container. It does **not** create production
backups, verify their age, or restore Firebase identities or R2 attachments.
The account-level JSON export described in the product is not an infrastructure
backup.

Before claiming disaster recovery is ready:

- Establish and document a production backup policy for both MongoDB databases,
  including frequency, retention, encryption and restricted access.
- Establish a separate recovery plan for Firebase identities/configuration,
  R2 objects/metadata and DNS/provider configuration. Preserve identity and
  object relationships with database records; verify consistency and reconcile
  prior account deletions before any live restore.
- Choose recovery-point and recovery-time targets based on actual requirements
  and supported backup capabilities. Do not assume a free provider plan has
  snapshots or point-in-time restore.
- Restore to isolated resources first and verify representative documents,
  indexes, ownership, sign-in and attachment access with synthetic or
  authorized recovery data. Record the result and elapsed time.
- Obtain explicit owner authorization and a verified recovery plan before
  restoring or replacing live data. A deploy rollback does not undo data
  mutations and may be incompatible with a newer data format.

Keep backup access and recovery evidence private. Never attach actual backup
archives to public issues, PRs or Actions artifacts.

### Account MCP recovery (when enabled)

Record the intended rollout mode, allowed scopes, issuer, resource audience,
separate browser-linking and ChatGPT OAuth clients, their exact callback
configuration, and the renewal mode in the private inventory. Record credential
names and recovery locations only; never export tokens, secrets, owner IDs or
account-link records into a public handoff. Follow the [account MCP guide](STUDYOS-ACCOUNT-MCP.md)
for the flags and provider settings supported by the checked-out revision.

Do not re-enable the account connector against a restored database until the
[disaster recovery runbook](DISASTER-RECOVERY-RUNBOOK.md) authorization checks
are complete. Verify the public planner independently; public discovery does
not prove signed-in access or successful OAuth renewal. Any change to the live
rollout requires the operator's separate approval.

## 5. Independence acceptance checklist

Complete these checks personally on a clean environment without relying on
the original assistant. Record the date and outcome in a private maintenance
log; repeat after major infrastructure or identity changes.

- [ ] Recover every required account using the private inventory and verify
  domain renewal and billing ownership.
- [ ] Clone a fresh checkout, install Node 24 and locked dependencies, and build.
- [ ] Configure isolated services, resolve offline configuration errors and review warnings.
- [ ] Run local tests and start an isolated application; sign in with a test
  identity, exercise a guest-to-account workflow and verify test attachment access.
- [ ] Open a scoped PR; confirm required checks and inspect a preview.
- [ ] Identify the currently live frontend/backend versions and follow the
  documented incident triage and safe rollout process.
- [ ] Verify independent monitor notification delivery.
- [ ] If account MCP is enabled, recover provider/workspace access and validate
  the isolated synthetic-account linking, scoped access, disconnect and renewal
  flow (when configured). Confirm revoked credentials remain unusable.
- [ ] Recover an isolated copy from an authorized backup and measure recovery
  time; confirm data, identity and attachments still agree.
- [ ] Refresh the recovery inventory and explain the development and release
  process without the original chat history.

A checklist item is complete only after evidence exists. A provider accessible
today, a passing CI fixture, and a versioned guide are useful foundations,
not proof of a tested production backup or full independent recovery.
