# Dependency maintenance

StudyOS uses committed npm lockfiles in `client/` and `server/` and installs
them with `npm ci` in CI and production. The daily security workflow and every
PR run audit production dependencies at moderate severity or higher.

The backend development command uses Node 24's built-in `node --watch`:
it restarts on imported source changes without a separate watcher dependency.
Nodemon and its vulnerable transitive minimatch dependency were removed instead
of forcing an incompatible major-version override; production `npm start`
is unchanged.

## Routine updates

[Dependabot configuration](../.github/dependabot.yml) schedules routine
version-update checks for the frontend, backend and GitHub Actions on Monday,
Tuesday and Wednesday at 07:00 Asia/Kolkata respectively. Isolated CI
tooling is checked on Thursday at the same time. It permits one open
routine update PR per ecosystem/directory, groups minor and patch version
updates, and leaves major version updates separate for deliberate review. New
versions age for seven days before routine proposals. The first scan may run
when the configuration is merged.

Dependabot security alerts and security updates are separate GitHub repository
settings; enable them if available. Security PRs are not subject to the routine
version-update limits or cooldown. Check the Security tab for advisories and
do not wait for the weekly maintenance window to fix a verified vulnerability.

## Review and release

- Review the changelog, affected dependencies and manifest/lockfile diff.
  Check major updates and any authentication, storage or runtime change for
  API compatibility; a minor/patch label is not a correctness guarantee.
- Require current `security-checks` and the aggregate `browser-journeys`
  result to succeed. The latter requires both independently isolated browser
  suites. Review the Vercel preview for client changes; if the bot cannot build
  a preview, validate the same diff on a trusted review branch.
- Merge only after review. There is no automatic merge or production deployment
  bypass for bot PRs. Apply the [deployment runbook](DEPLOYMENT-RUNBOOK.md).
- Playwright and Firebase CLI are separate test-only dependencies in
  `ops/ci-tools/package.json` and its committed lockfile. Browser and capacity
  CI install with `npm ci`; review those versions and lockfile changes separately
  from the application manifests. Dependabot proposes bounded weekly test-tool
  updates; run `npm audit --prefix ops/ci-tools` during review. Existing Firebase
  CLI transitive advisories can require upstream fixes outside its supported
  version ranges. Do not force incompatible overrides or downgrade the CLI
  simply to make an audit report green. Use only isolated demo-project tests;
  no production provider credentials belong in these jobs.
- If a routine update fails or conflicts with another PR, leave it unmerged
  until the branch has current main and passing checks. Do not disable
  protection or loosen an audit threshold to make a bot PR green.

Reference: [Dependabot configuration options](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference).
