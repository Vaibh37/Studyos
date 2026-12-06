# Reproducible local development

## Prepare a checkout

Install Git, Node 24.x and npm. From the repository root run:

```sh
node ops/setup-local.mjs --install
```

This installs the two committed npm lockfiles using `npm ci` and creates
`client/.env` and `server/.env` from their tracked examples only if missing.
Run without `--install` to prepare the files without installing packages.
An existing file is never overwritten. This command does not start servers or
provision cloud services. On a new machine, the blank fields still require
configuration. Do not reuse cloud production values for development.

## Configure isolated services

| Service | Local configuration |
| --- | --- |
| MongoDB | Start a disposable MongoDB 7 instance at 127.0.0.1:27017, or configure two dedicated development database URIs. The examples use different core and social database names. |
| Firebase | Register a separate development project and web app. Copy its public web config into `client/.env`; set its three Admin credentials in `server/.env` or use the ignored `server/firebase-service-account.json`. Enable the sign-in methods you need in the development project. |
| R2 | Configure a separate development bucket, endpoint and bucket-scoped credentials in `server/.env`. The backend requires R2 configuration at startup. |
| API and CORS | Keep the local port and API URL in sync. The normal Vite origin is localhost:5173, already permitted by the backend. |

The Firebase Admin private key may contain escaped newline sequences; the
backend converts them before initializing Admin. Keep it out of Git, browser
variables, terminal output and screenshots. All `VITE_` variables are
client-visible. Only the public Firebase web configuration and public challenge
site keys belong there.

The local template intentionally sets proxy hops to zero for direct connections,
keeps R2 cleanup off and disables account deletion and optional bot protection.
These are **local** settings, not a recommendation to weaken production. See
[BOT-PROTECTION.md](BOT-PROTECTION.md), [IP-BANS.md](IP-BANS.md) and
[R2-ORPHAN-CLEANUP.md](R2-ORPHAN-CLEANUP.md) for operational configuration.
Use the actual provider settings and [deployment runbook](DEPLOYMENT-RUNBOOK.md)
for production; never upload these local templates to production.

For testing without any live Firebase or object-storage credentials, follow
[BROWSER-E2E.md](BROWSER-E2E.md) and the current
[browser CI workflow](../.github/workflows/browser-e2e-shard.yml). That isolated
harness uses synthetic identities, database names and loopback object storage.
It does not prove real-provider integration.

## Start and verify

After filling the development environment files, run the offline configuration
checker before starting services:

```sh
node ops/check-local-config.mjs
```

It reports missing settings and common isolation mistakes without printing
credentials or connecting to providers. See [configuration diagnostics](LOCAL-CONFIG-CHECK.md)
for the checks and limitations.

From two terminals in the repository root:

```sh
npm run dev --prefix server
npm run dev --prefix client
```

Open http://localhost:5173. Confirm the API is reachable at
http://localhost:5000/api/health. If startup fails, check required values in the
local files and service availability without printing secrets. The examples
mirror the app's runtime settings but are not themselves live credentials.

```sh
node --test ops/setup-local.test.mjs ops/check-local-config.test.mjs ops/local-bootstrap-integration.test.mjs
node --test client/tests/*.test.mjs
npm run build:budget --prefix client
```

For the full-history secret audit, use a non-shallow checkout and run
`node server/scripts/auditHistorySecrets.js`. The scanner streams expanded
Git objects instead of allocating one buffer for the entire history; it still
checks the same reachable refs, text objects and credential filenames. Binary
objects remain excluded from text-pattern matching, and a single object's
contents must fit in memory. Object-list metadata is still bounded. A missing
or truncated Git object fails the audit; detected values are never printed.

Use the [security workflow](../.github/workflows/ip-ban-security-checks.yml)
for additional integration tests on disposable systems.
