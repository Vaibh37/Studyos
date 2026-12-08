# StudyOS MCP — public preview

This standalone, localhost-only prototype exposes two read-only tools:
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
public-only preview**. A public HTTPS deployment or a verified tunnel and
ChatGPT interoperability test is still required; neither has been done
by this change. This is a small legacy Streamable HTTP JSON implementation,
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
No deployment configuration, live app route, data access or auth policy is
changed by this preview.
