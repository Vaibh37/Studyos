# StudyOS MCP — public preview

This standalone public-only prototype exposes two read-only tools:
`studyos_info` and `plan_exam`. The second reuses the existing workspace
exam scheduler without creating tasks, contacting the database, or storing
syllabus text. It preserves the scheduler's capacity and unscheduled-work
reporting. No account data or credentials are available to this server.

Run from a StudyOS checkout with Node 24:

```sh
node --test client/tests/studyosMcp.test.mjs
node mcp/server.mjs
```

The local endpoint is `http://127.0.0.1:8737/mcp`. Configure a Secure MCP
Tunnel to the local endpoint, then create a private custom MCP server
connection in ChatGPT Plugins. The tunnel must preserve an allowed local
Host and omit browser Origin. Choose no authentication **only for this
public-only preview**. A hosted adapter is provided in api/mcp.mjs for a separate Vercel project. A public HTTPS deployment and ChatGPT interoperability test are still required. This is a small legacy Streamable HTTP JSON implementation,
supporting the 2025 handshake revisions. It does not implement the 2026
stateless discovery protocol, SSE, sessions, or the complete MCP SDK.
Use the official SDK for a production account-enabled service.

## Account-linked version (not enabled)

Existing Firebase Auth, App Check and account ownership controls must stay
intact. Introduce a reviewed OAuth 2.1 authorization server with PKCE,
explicit StudyOS sign-in and consent, exact client redirect allowlisting,
resource/audience-bound scoped expiring tokens, revocation/disconnect,
and discovery metadata. Integrate the existing Firebase user identity
without exposing raw Firebase credentials or service accounts to ChatGPT.
Use an authenticated request context to derive the owner on each operation;
never accept user IDs, tokens, arbitrary URLs, Mongo filters or collections
as tool arguments. Keep guest-only data on the user's browser.

Initial account tools should be read-only task summaries, subjects, calendar
events and progress; private notes and flashcards require explicit scopes
and bounded responses. Later create/update tools should use existing
application validation, idempotency/revision checks, and user confirmation.
No leaderboard XP, synthetic focus sessions, moderation, account deletion,
group messages or administrative tools. Require two-user isolation, expired
and revoked credentials, scope/audience checks, replay, App Check and
account-deletion regression tests before connecting private accounts.

See [ChatGPT custom MCP setup](https://developers.openai.com/api/docs/guides/custom-mcp-server)
and [MCP authentication](https://developers.openai.com/plugins/build/auth).
The isolated hosted adapter has no credentials, database access or live app route changes. Deploy it as a separate project, not into the existing StudyOS Vercel project. Use the exact tested sources, including the workspace scheduler imported from client/src/services/examPlan.mjs; preserve the directory layout. Vercel's system hostname variables must be enabled, and its project-specific protection must permit remote MCP clients. Never relax protection on the main StudyOS application. Keep this preview limited to the public planner and do not attach account credentials.
