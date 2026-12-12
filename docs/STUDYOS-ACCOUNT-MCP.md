# StudyOS account MCP — disabled integration candidate

This branch adds 25 explicit tools for the signed-in workspace: dashboard counts, tasks, subjects, note summaries and chunked note reading, calendar events, flashcards, focus history, progress, visit streaks, and saving validated exam plans. Create and edit operations use the same named domain handlers as the existing Firebase-protected routes. Task edits also accept an optional revision precondition.

No arbitrary API proxy, database filters, caller-supplied owner IDs, service credentials, account tokens in tool arguments, private group chats, destructive deletion, or focus-session fabrication are exposed.

## Security boundary

The existing anonymous StudyOS Connect endpoint remains unchanged. The account code is intentionally **not mounted** on the live Express app. The public tool list does not expose these tools.

`createAccountToolRunner` is an internal capability boundary. A future authenticated transport must inject a real access-token verifier, active Firebase account/revocation check, and trusted write confirmation. The runner validates exact issuer, audience, expiry and per-tool scope on every call, derives ownership solely from the verified principal, validates strict input schemas and bounds responses. Missing confirmation denies writes by default. Test doubles are not production authorization. Existing Firebase ID-token/App Check HTTP middleware is unchanged.

## Resource-server verifier

`server/mcp/accountAuthorization.mjs` now implements signed RFC 9068 RS256 access-token verification with the already locked `jose` version, exact issuer/resource/client binding, a ten-minute maximum token age, explicit persisted grant lookup, mandatory token-activity verification and current Firebase account/revocation checks. No subject/email-to-Firebase inference. It includes protected-resource metadata generation and offline signed-token regression tests. It is not an issuer, grant database, OAuth consent interface, or mounted production transport. The provider must supply a trusted token activity check (e.g. RFC 7662), the persisted account-link record and a verified Firebase account lookup. Those interfaces intentionally fail closed until configured. No private tools are added to the public server.

Before enabling account access:

1. Configure a reviewed OAuth 2.1 issuer and Firebase account-linking consent, PKCE S256, exact callback/client allowlists, resource binding, expiring scoped tokens, revocation and disconnect. Never accept a Firebase ID token as an MCP access token or infer a Firebase UID from an arbitrary external token.
2. Add protected-resource and authorization metadata, standards-compliant challenges, per-grant and per-account rate limits (including the existing exam-plan write budget), and an authenticated official MCP SDK transport. Keep public and authenticated endpoints separated until mixed-auth setup is reviewed.
3. Implement trusted confirmation bound to the exact user and operation; a model-supplied boolean is not permission. Do not expose account reset, deletion, admin, leaderboard manipulation, fabricated focus sessions, or private messages. Subject renaming and social operations need separate cascade/membership review.
4. Require current security and browser checks, two-user disposable database/Firebase emulator tests and independent authorization/data-ownership review. Verify actual ChatGPT login, read, explicit write, expiry, revocation and disconnect with synthetic accounts before connecting real accounts.

This is staged account functionality, not a claim of deployed OAuth or connected account access. See [OpenAI plugin OAuth](https://developers.openai.com/plugins/build/auth).

## Mutation approval candidate (not mounted)

`server/mcp/mutationApproval.js` provides a private, five-minute approval gate bound to the exact validated tool arguments and verified account link. The Mongo adapter atomically consumes approved operations once; concurrent retries cannot reuse a consumed approval. A new request never authorizes itself. The browser identity callback must be supplied by the existing Firebase Auth/App Check protected route, not a model-provided UID. The future consent UI must display the exact operation and digest before approval. Before mounting, require a bounded rate limiter, initialized unique/TTL indexes, disposable Mongo concurrency tests, Firebase account-deletion cleanup of approval records, and verified browser consent. Pending payloads are private, short-lived, and must never be logged. This candidate is not deployed and does not enable deletion or account reset.

## Persisted account-link candidate (not mounted)

`accountGrantStore.js` persists a verified OAuth subject/client/resource to an explicitly consenting Firebase UID, with unique binding, grant rotation, expiry and owner-scoped revocation. Different accounts cannot overwrite that binding even after revocation. The CI-only private-data suite exercises the real Mongo grant and approval stores, including concurrent single-use approval consumption. This does not implement the issuer or trusted consent adapter; account deletion must remove these collections and rate limits/index initialization must be reviewed before enabling routes.

For immediate manual workspace cleanup, use the existing signed-in [Danger Zone](https://studyos37.space/app/settings?section=danger) and its Delete all StudyOS data flow, not account deletion. The authenticated MCP must not bypass that confirmation.

## Auth0 initial read-only authorization candidate

The initial Auth0 compatibility policy is explicitly named `auth0-read-only-grant`. It accepts only the two separately configured read scopes (workspace overview and task read), RFC 9068 tokens signed by the exact configured Auth0 tenant, the configured audience/client, a maximum ten-minute token lifetime, and an explicit current StudyOS grant with matching Firebase account. It denies all write scopes and fails closed on missing/revoked grants or unavailable account verification. The original introspection-required policy remains the default. This is a policy candidate, not a deployed connection. Auth0 logout or refresh-token revocation alone does not invalidate outstanding JWTs; StudyOS-side grant disconnect is required for immediate resource-side denial. Before mounting, independently review that risk, confirm exact discovery metadata and token claims with synthetic accounts, implement trusted Firebase/Auth0 consent, grant cleanup and disconnect, and verify the official MCP transport. See [Auth0 access-token invalidation](https://support.auth0.com/center/s/article/Invalidate-the-API-token-after-user-logout) and [OpenAI OAuth guidance](https://developers.openai.com/plugins/build/auth).

## Dual-authentication account consent service (unmounted)

`accountLinkConsent.mjs` implements a separate browser authorization-code + PKCE flow against Auth0, with fresh Firebase authentication at each step, one-use owner-bound state, nonce, signed ID-token verification and explicit final consent. It requires a separate public Auth0 linking client configured for the exact browser callback (not the confidential ChatGPT OAuth client). It uses the verified issuer/subject, never an email match or model-supplied UID. The initial grant is read-only for overview/tasks and expires after seven days. Email is only shown for the approval UI; no provider credentials are stored in the grant. The Mongo consent collection has one pending flow per account and TTL indexes. Before mounting, implement the trusted Firebase/App Check browser routes and UI, consent/connection record cleanup on account deletion, verify actual Auth0 client and callback configuration, review concurrent disconnect/link races, test Mongo and synthetic provider flows, then complete official SDK transport and live verification. No deployed route or existing user data is changed by this commit.

## Browser route adapter (unmounted)

`accountLinkRouter.mjs` adds the browser HTTP boundary for the consent service. It requires the exact StudyOS browser origin, a Firebase ID token verified with revocation enabled, fresh authentication, an App Check token from an explicitly configured app ID, strict request fields, no-store responses and separate IP/account budgets. It never trusts a model-supplied UID or scope. HTTP regression tests exercise the actual Express boundary with synthetic provider dependencies. This adapter is intentionally not mounted until the exact provider/client settings, UI, startup indexes, consent/disconnect concurrency and deletion cleanup have been verified. The production caller must use the existing Firebase Admin SDK, not test doubles.

## Official SDK read-only transport (unmounted)

The isolated `server/mcp/sdk-package` candidate uses the official MCP TypeScript server v2.4.0. It advertises only the overview and task-read tools, publishes protected-resource metadata, delegates every invocation to the existing account authorization runner, and rejects unexpected hosts/origins. The disposable CI step resolves dependencies without lifecycle scripts, audits them and tests the actual SDK transport with synthetic accounts. Its generated lockfile is retained as a review artifact; check in the reviewed lock before production use. The candidate does not mount any route or grant account access. It still needs verified live provider configuration, a browser consent UI, bounded production account budgets, account-deletion cleanup and independently reviewed deployment integration. References: [official MCP HTTP serving](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/http.md) and [OpenAI plugin OAuth](https://developers.openai.com/plugins/build/auth).

## Consent page and reproducible SDK lock

The reviewed CI artifact supplies the checked-in SDK lockfile. CI installs only the locked package versions. The browser consent page is at `/mcp-link`, disabled unless the frontend flag `VITE_STUDYOS_MCP_READ_ONLY_ENABLED=true` is explicitly configured. The page uses the existing Firebase/App Check API client and the exact StudyOS Auth0 tenant, shows the read-only scope before approval, clears OAuth callback parameters from the browser URL, and supports listing and disconnecting the current user's grants. No OAuth credentials are stored in browser storage. The backend status action must be mounted with the existing protected router. The callback for the separate linking client will be `https://studyos37.space/mcp-link`. Do not enable the flag before backend integration, provider configuration, consent concurrency and live review. The existing public plugin is unchanged.

## Disabled application runtime

Account-link approval and disconnect use MongoDB transactions with majority write concern. The backend must use a replica set or sharded cluster before enabling the account routes. Approval consumption and grant creation commit together, and disconnect clears pending consent and revokes the selected grant in the same transaction. A disconnect against an older grant ID never revokes a separately approved replacement.

The branch wires the real Mongo collections, Firebase Admin verification, existing owner-scoped data adapter, IP ban/rate limits, per-account read budget, consent router and official MCP SDK into the Express application under `STUDYOS_MCP_READ_ONLY_ENABLED=true`. Without that explicit flag no account endpoint is mounted; initialization errors fail closed without taking the existing application offline. The tested SDK dependencies are now in the primary server lockfile, so the existing Render `npm ci` build installs them. The SDK can expose only three read tools; no mutation or deletion functionality is enabled. Required environment keys are documented in `server/.env.example`. Do not turn the flag on before provider configuration, checking the exact web App Check app ID, consent concurrency/account-deletion lifecycle review, independent security approval, and synthetic-account login/read/revoke verification. The feature is not deployed by this commit.

## Account deletion

The existing authenticated StudyOS account-deletion route replaces pending MCP consent with a deletion marker and removes all grants belonging to that Firebase UID before deleting the Firebase identity. Cleanup also runs when the read-only pilot is disabled. The marker blocks new consent, serializes against an in-flight approval and contains only the Firebase UID and lifecycle state. It expires ten minutes after successful Firebase deletion so a previously verified browser request cannot recreate consent. If Firebase deletion fails, the marker stays in place and the signed-in user can retry account deletion. A study-data reset preserves connections. The unmounted mutation approval candidate has no production collection and must add its own lifecycle integration before enablement.

For the read-only Auth0 profile, an RFC 9068 access token may also include the issuer's exact UserInfo audience and the provider's listed OIDC identity scopes when ChatGPT requests them. StudyOS requires its own audience and at least one of its two read scopes. OIDC scopes grant no StudyOS permissions. Other audiences, unknown scopes and offline access continue to be denied. Discover the authorization server from the issuer's OpenID configuration and the StudyOS resource from the backend's protected-resource metadata.

## AI-assisted security review

The review covered the read-only production entry points, Auth0 token validation, Firebase and App Check, consent and disconnect, database ownership, account deletion, and deployment settings. It was performed by the coding assistant on this PR. GitHub's protected main branch requires the security and browser checks and an up-to-date PR. The current rules do not require an approving review. No independent reviewer has signed off.

| Finding | Resolution |
| --- | --- |
| OAuth and Firebase timestamps have one-second resolution, so a token or grant from the same second as a replaced grant or revocation could appear newer. | Require OAuth tokens issued in a later second than consent. Reject grants created in the same second as Firebase revocation. Follow Firebase semantics for an active account with no recorded revocation timestamp. |
| Disconnect could require reauthentication after five minutes, even with a valid StudyOS session. | Require fresh authentication for starting, completing and approving a link. A verified, unrevoked Firebase session and enrolled App Check still guard connection status and removal. |
| Standalone MongoDB could start the MCP runtime before failing at the first transactional operation. | Check transaction-capable topology before publishing the optional runtime. |
| The OAuth callback inherited the normal frontend referrer and caching rules. | Apply no-referrer, no-store and no-index headers to the callback. |

Signed-token fixtures cover missing, invalid, expired, wrong-client, wrong-audience, and revoked authorization. Two-account MongoDB tests cover owner isolation and deletion; a disposable replica-set exercise checked concurrent approval and deletion. GitHub checks and synthetic local tests do not demonstrate an Auth0 user token exchange, production App Check, the Business workspace's OAuth redirect, or live access. Keep both production enablement flags off until the end-to-end synthetic provider test covers those points. Keep the additional tools behind the existing allowlist until each scope and its consent flow are verified.

## Register the workspace connector

Set `STUDYOS_MCP_DISCOVERY_ENABLED=true` on Render with the configured issuer and resource. Keep the backend and frontend account access flags off. In discovery mode the same endpoint publishes OAuth metadata and the three scoped tool schemas. An invocation without a bearer token returns a tool-level OAuth challenge so ChatGPT can start the sign-in test after installation. An invocation with a bearer token returns an unavailable result. The browser linking routes remain unmounted and MCP performs no account queries. If both backend flags are set, the normal read-only runtime takes precedence and must pass its startup checks.

Use the workspace's custom MCP server form with the dedicated StudyOS ChatGPT OAuth client. Set the resource URL to `https://studyos-iego.onrender.com/mcp/account` and select OAuth. Copy the exact redirect URI from the connector configuration into the Auth0 client allowlist. Enter any confidential client secret only in the workspace form. Confirm both OAuth flows and App Check with isolated synthetic accounts before allowing real account reads.

For the hosted two-account check, configure `STUDYOS_MCP_TEST_FIREBASE_UIDS` with the exact two synthetic Firebase UIDs before enabling account linking. The runtime stores consent and grants in the separate `studyos_mcp_synthetic` database and queries only its study collections. Firebase and App Check still run on the real browser link, and other Firebase UIDs cannot link or use a grant while this mode is active. Confirm session freshness, same-account reads, cross-account denial and disconnect before switching off the test rollout. The existing application continues to use its own database.

For an owner-only rollout, set `STUDYOS_MCP_OWNER_FIREBASE_UID` and `STUDYOS_MCP_OWNER_AUTH0_SUBJECT` together. Check both immutable identifiers in the provider dashboards. Keep the synthetic settings in place so older releases stay restricted to the isolated database on a code rollback. This mode reads the owner's existing StudyOS data after explicit consent, verifies the pinned subject on both OAuth flows, and rejects all other Firebase accounts. It leaves the two read scopes and normal application sign-in in place. To restore synthetic mode, remove both owner settings in one deployment. Any owner grant can be disconnected first from the StudyOS connection page.

## Task write rollout

For a pinned owner who wants to stay linked, set `STUDYOS_MCP_KEEP_OWNER_LINKED=true`. At startup the service preserves the currently active owner grant with its existing scopes, ID and authorization time. It never renews an expired or revoked link. The connection remains revocable and still requires valid, short-lived OAuth access tokens. Unset the flag to restore the grant's original expiry policy.

`STUDYOS_MCP_TASK_WRITES_ENABLED=true` is available only for the pinned-owner or isolated two-account deployment. It advertises `create_task` and revision-checked `update_task` with the new `studyos:tasks:write` scope. The operator must add that permission to the dedicated Auth0 API and grant it to the ChatGPT client, then refresh tool discovery. The existing read-only grant does not gain write access. A user must explicitly select task writes during linking and authorize a new OAuth token with the write scope.

A write first proposes the exact fields. Review it under **Check connections** and **Check pending changes** on `/mcp-link`. The browser requires Firebase authentication, enrolled App Check, and a fresh session to approve. Retry the exact operation once after approval. The grant check, single-use approval and task mutation share a MongoDB transaction. An unconfirmed result warrants reading the current task before retrying. Approval expires after five minutes. Disconnect and account deletion invalidate outstanding requests, and account deletion clears their stored payloads.

Before enabling production writes, require green CI and verify the full provider flow against the isolated rollout: allowlisting, scope consent, first proposal, an approved and rejected change, repeat prevention, revision conflicts, and disconnect. To disable this tranche, unset its flag and remove the client write scope. If an older release was restored, re-link the account with read-only scopes to restore reads. Other proposed write tools remain excluded from this rollout.

For the pinned owner who requests standing task-write permission, set `STUDYOS_MCP_DIRECT_OWNER_TASK_WRITES=true` with the task-write flag enabled. The existing consent and `studyos:tasks:write` scope are still required. The owner can create and edit tasks without an individual approval in StudyOS. An identical retry on the same grant reuses a five-minute receipt saved in the same transaction as the task. Unset the direct-write flag to restore the per-change approval workflow.

`STUDYOS_MCP_OWNER_WORKSPACE_ACCESS=true` expands the pinned, direct-write owner's catalog to subjects, notes, standalone calendar events, flashcards, study history, progress and exam plans. Declare `studyos:workspace:read` and `studyos:workspace:write` in Auth0 and grant those scopes only to the configured ChatGPT client. The owner must opt into each scope in StudyOS and authorize them in ChatGPT. Existing task-only grants are unaffected. Workspace mutations and their retry receipts commit in the same transaction as the grant lock. Backup, account settings, deletion, social and fabricated study activity remain outside this catalog.

## Continuous ChatGPT authorization

Set `STUDYOS_MCP_KEEP_OAUTH_SESSION=true` only for the persistent owner rollout. Set `STUDYOS_MCP_CHATGPT_CALLBACK` to the dedicated client's exact ChatGPT callback and store a 32-byte hex `STUDYOS_MCP_RENEWAL_SECRET` in Render.

In the existing ChatGPT connector's Advanced OAuth settings, set the token URL to `https://studyos-iego.onrender.com/mcp/oauth/token` and keep the Auth0 authorization URL, dedicated client and `client_secret_post` settings. Authorize the connector once after that change. If the StudyOS grant lacks any desired workspace scopes, select them on the linking page first.

The token exchange forwards the original PKCE code to Auth0. StudyOS then rotates its own refresh credentials and issues ten-minute access tokens. Refresh credentials have no time-based expiry. Every exchange and tool call checks the original grant and Firebase identity. Disconnecting, replacing the grant or deleting the account invalidates the old credentials. Confirm an authenticated tool call again after ten minutes to verify real ChatGPT renewal.

To restore direct Auth0 token exchange, disable the renewal flag, restore the Auth0 token URL in ChatGPT and authorize again.
