# Ergon connection (operational)

Organic talks to the separate Ergon engineering tracker. **Per-user product path is MCP
OAuth** to Ergon’s MCP endpoint (default `https://ergon.coalescencelabs.app/mcp`), following
the same Chronos-style short-lived `@ai-sdk/mcp` client pattern used for Reed’s git tools.

## Per-user connection (MCP OAuth)

Each signed-in user connects their Ergon workspace in **Settings → Connectors**:

1. Click **Connect with Ergon (OAuth)**.
2. Organic starts AuthKit PKCE (`/api/profile/connectors/ergon/oauth/start`), redirects to
   Ergon’s authorization server, and completes the code exchange on
   `/api/profile/connectors/ergon/oauth/callback`.
3. Access (+ refresh) tokens are stored **server-side only**, encrypted, in the
   `ergon_connections` table ([migration](../migrations/ergon_connections.sql)), and never
   returned to the browser. The save must succeed before Settings reports "connected".

While connected:

- **Mira** (`agent-planner`, `tools.ergon`) loads docs / briefs / hooks / agent-run tools over
  **MCP** (`createErgonAgentTools` → `callErgonTool` / `callErgonMcpTool`). Chat dispatches her
  as a hard-set worker; **Stage** assigns the same persona as a Stage subagent
  (`agentId: "agent-planner"`) so Ergon work lands on the canvas —
  [Stage decision](../stage/decisions/20261120-stage-mira-ergon.md).
- **Main chat and Mira** can create, update, and comment on tickets with Organic `write` scope.
  Mira can also list projects, search tickets, and read issue details with `read` scope.
- Workbench shorthand: `connector:ergon` (status only — no credentials; routes to Mira).

There is **no second Ergon hard-set agent** — Mira owns `tools.ergon`. Disconnect clears stored
tokens; tools disappear until the user reconnects.

Deployments need `ERGON_OAUTH_CLIENT_ID` and a redirect
(`ERGON_OAUTH_REDIRECT_URI` or `NEXT_PUBLIC_APP_URL` +
`/api/profile/connectors/ergon/oauth/callback`). Optional: `ERGON_OAUTH_CLIENT_SECRET`,
`ERGON_OAUTH_ISSUER`, `ERGON_MCP_URL`.

Pasting a token is **not** supported (`PUT` returns 405).

## Personal connection storage and security

Each connection holds the user's delegated tokens and connection metadata. All personal
ticket and agent tools use that user's credentials exclusively.

- **Table:** `public.ergon_connections`, one row per profile. Row-level security is on with no
  policies and every privilege is revoked except for `service_role`; the browser never reads it.
  Apply [`docs/migrations/ergon_connections.sql`](../migrations/ergon_connections.sql) before
  deploying. It is not auto-applied.
- **Encryption:** tokens are AES-256-GCM ciphertext with a per-user key. In production
  (`NODE_ENV=production`, including previews) Organic refuses to store or read a token that is
  not encrypted, so `ORGANIC_LLM_ROOT_SECRET` is required.
- **Refresh:** a database lock plus a version compare-and-swap ensure one instance refreshes at
  a time and a stale writer never overwrites newer tokens.
- **Errors:** a store failure is never shown as "not connected". Settings returns 503, tools are
  unavailable for that turn, and logs carry only a short error code.

See [connected ticket tools](./decisions/20261016-connected-ticket-tools.md) and
[chat tools](../chat-tools.md).

## Agent bug reports

**Locked on 2026-12-20** · [Decision and trade-offs](./decisions/20261220-agent-bug-intake.md)

The optional [reporting tool](../chat-tools.md#report_organic_bug-opt-in-product-feedback)
uses a separate create-only credential bound by Ergon to the Organic LLM project.
Ergon accepts structured diagnostic codes, supplies a synthetic reproduction recipe and
files an unassigned Bug in Backlog. A successful response is an empty HTTP 204. There is
no ticket lookup, general intake call, user impersonation or fallback to personal OAuth.

1. Deploy the Ergon receiver with its database migration and `bug-token` CLI.
2. Apply the [consent migration](../migrations/agent_bug_report_consent.sql) in Supabase.
   Row-level security and table grants keep the consent table server-only.
3. Have the project owner issue a dedicated key with Ergon's `bug-token create` command.
   Store it as `ERGON_BUG_INTAKE_TOKEN` in the trusted Organic server and worker
   environments. Keep it out of client variables, untrusted previews, logs and source.
   The [sender](../../lib/bug-reports/intake.ts) always uses the product Ergon origin and
   `POST /api/intake/bugs`, regardless of connector or workspace URL settings.

Real admins opt in individually under **Preferences → Labs**. The server resolves the
account from the session for settings and the run owner for execution. It rechecks
membership and consent at tool registration and again before sending. Missing or failed
checks suppress delivery. There is a limit of ten attempts per account per rolling hour.
Opting out stops future sends and leaves previously received reports in team triage.

Rotate by installing a replacement before revoking the prior key ID in Ergon. To stop
all delivery, revoke the key. Removing the variable from every Organic process also
disables registration. People can still opt out while delivery is paused.
