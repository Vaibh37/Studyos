# StudyOS contributor and agent instructions

These instructions apply to the repository. They are for human contributors and any coding assistant; no particular AI product or subscription is required.

## Start here

- Read [the maintainer handoff](docs/MAINTAINER-HANDOFF.md), [README](README.md), and the actual files involved in your task.
- Use Node 24.x, as specified by both application manifests and CI. Install from the committed lockfiles with `npm ci --prefix client` and `npm ci --prefix server` at the repository root.
- Treat the current implementation, manifests, tests and CI configuration as authoritative when older documentation differs. Do not assume an endpoint, environment variable or feature exists without inspecting it.

## Avoid conflicts between concurrent contributors

1. Fetch current `main`; inspect open PRs, changed files and relevant recent merges before selecting a task.
2. Use a separate narrowly scoped branch and checkout/worktree for each workstream. Do not edit another contributor's working tree or branch.
3. State the intended scope and expected files in the PR. If another open change touches the same files or behavior, coordinate before modifying them; prefer independent work.
4. Review your diff against current `main`, update the branch as required, and rerun checks after conflict resolution. Never force-push or commit directly to protected `main`.
5. Keep the PR focused: include a reproduction or rationale, regression evidence, impact and limitations. Do not merge just to increase contribution counts.

## Architecture and safety

- `client/`: React/Vite UI, Firebase client authentication, guest IndexedDB/local storage and Socket.IO client.
- `server/`: Express REST API, Firebase Admin verification, Mongoose core/social data, Socket.IO and R2 attachment handling.
- `ops/`: operational scripts and isolated browser/infrastructure fixtures.
- `.github/workflows/`: required checks and production monitoring.

Preserve account ownership checks, revision/conflict semantics, guest/account separation, privacy and leaderboard integrity. Treat Firebase identity, App Check and authorization as distinct controls. Do not weaken security, erase regression tests or loosen required checks to ship a change.

Use disposable databases, emulator identities and synthetic content for tests. Never point integration tests, fixture cleanup or backup drills at production services. Do not print secrets, private study content or credentials in logs, commits, PRs or chat. Read-only production monitoring is not permission to mutate live data.

## Validate and release

- Run relevant local tests and the frontend build/bundle budget where applicable. The exact integration and browser commands are maintained in [security CI](.github/workflows/ip-ban-security-checks.yml) and [browser CI](.github/workflows/browser-e2e-shard.yml).
- Require successful current `security-checks` and aggregate `browser-journeys` on PRs, including documentation changes. Verify relevant Vercel previews and respect branch protection; do not bypass required, pending or failed checks. Follow the narrowly scoped preview scheduling and quota policy in the deployment runbook; do not treat a deferred preview as a successful deployment.
- Follow the [deployment runbook](docs/DEPLOYMENT-RUNBOOK.md) for release verification and incident response. Follow [dependency maintenance](docs/DEPENDENCY-MAINTENANCE.md) for upgrades.
- Do not restore production data, rotate credentials, change provider settings or roll back live deployments without explicit operator authorization and a recovery plan.
- Update documentation when a change alters development, architecture, security or operations. Explain any unverified step honestly.

The maintainer must remain able to understand, reproduce and operate StudyOS without access to the original conversation or its author.
