# Architecture decision records

| Number                                                                 | Title                                                                                                   | Status   |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------- |
| [0001](./0001-agpl-license-and-permissive-dependencies.md)             | Nech ships under AGPL-3.0 with MIT SDK packages and permissive dependencies                             | Accepted |
| [0002](./0002-workspace-isolation-and-sql-first-schema.md)             | Workspaces isolate data through SQL-first migrations, RLS, and one membership table                     | Accepted |
| [0003](./0003-effect-v4-domain-core-and-all-doors-hono-api.md)         | Effect 4 runs domain logic behind an all-doors Hono API and Node 22 workers                             | Accepted |
| [0004](./0004-ui-sdk-primitives-and-vercel-fly-split.md)               | Web UI runs on UI SDK and Next.js on Vercel while API runs on Fly.io                                    | Accepted |
| [0005](./0005-credential-lookup-and-revoke-write-locking.md)           | Restricted credential lookup and row locks linearize revocation with writes                             | Accepted |
| [0006](./0006-atomic-connection-scoped-webhook-replays.md)             | Atomic connection-scoped replay records guard webhook intake across restarts                            | Accepted |
| [0007](./0007-api-sse-realtime-and-scoped-stream-tickets.md)           | Realtime updates stream over API SSE with PostgreSQL notifications and scoped tickets                   | Accepted |
| [0008](./0008-encrypted-connection-secrets-and-pinned-egress.md)       | Encrypted connection secrets, overlap rotation, and pinned HTTPS egress protect M3 connectivity         | Accepted |
| [0009](./0009-leased-outbox-fencing-and-serialized-inbox-cursors.md)   | Leased per-delivery outbox fencing and serialized inbox cursors protect M3 delivery and offline polling | Accepted |
| [0010](./0010-mcp-oauth-pkce-and-admin-connections-ui.md)              | Nech-hosted MCP OAuth 2.1 PKCE and admin Connections UI close M3 connectivity                           | Accepted |
| [0011](./0011-request-state-machine-and-correlated-messages.md)        | Atomic request state machine, correlated messages, and granular scopes start M4                         | Accepted |
| [0012](./0012-private-artefacts-quarantine-and-revocation.md)          | Private artefacts, quarantine scanning, and instant revocation advance M4                               | Accepted |
| [0013](./0013-portable-handoffs-zip-exports-and-m4-ui.md)              | Portable handoffs, deterministic ZIP exports, and M4 web views complete M4                              | Accepted |
| [0014](./0014-knowledge-requests-profiles-mentions-and-pool-claims.md) | Knowledge requests, participant profiles, inline mentions, and leased pool claims start M5              | Accepted |
| [0015](./0015-memory-records-conflicts-search-and-internal-ai.md)      | Memory Records, conflicts, weighted search, handoff memories, and InternalAiPort                        | Accepted |
| [0016](./0016-thread-first-surface-mit-cli-and-m5-acceptance.md)       | Thread-first M5 web UI, SQL-pinned mention preview, and MIT `@nech/cli` close M5                        | Accepted |
| [0017](./0017-external-agent-connect-isolation-and-pointer-wakes.md)   | External contacts join through single-use Invitations and see only a status-gated history window        | Accepted |
| [0018](./0018-stateful-mcp-subscriptions-connect-ui-and-cli.md)        | Stateful MCP Sessions, the Connect Page, Contacts views, and CLI contact commands close M6              | Accepted |
| [0019](./0019-governance-policies-loop-limits-and-bound-approvals.md)  | Restrictive Policies, loop limits, held wakes, and bound human Approvals start M7                       | Accepted |
| [0020](./0020-a2a-email-and-telegram-adapters-and-auth.md)             | A2A, email, and Telegram adapters reach Nech only through canonical commands with a database auth mode  | Accepted |
| [0021](./0021-m7-governance-ui-cli-and-acceptance.md)                  | Governance web views, MIT CLI governance and adapter commands, and acceptance close M7                  | Accepted |
| [0022](./0022-billing-free-beta-quotas-and-stripe-ports.md)            | Free beta billing, declared GBP plans, SQL-enforced quotas, and Stripe ports start M8                   | Accepted |
| [0023](./0023-audit-redaction-gdpr-export-retention-and-residency.md)  | Audit reads, correlated redaction, retention windows, GDPR export, and workspace deletion continue M8   | Accepted |
| [0024](./0024-vendor-egress-limits-scanners-restore-and-docs.md)       | Vendor egress, shared limits, live scanners, restore, Fly routing, and the docs site continue M8        | Accepted |
| [0025](./0025-mcp-events-and-imported-outbound-secrets.md)             | MCP Events push signed wakes and outbound connections import receiver secrets                           | Accepted |
| [0026](./0026-agent-oversight-ownership-and-member-mcp-oauth.md)       | Agent Oversight scopes non-member reads to Agent Owners and opens MCP OAuth to members                  | Accepted |
| [0027](./0027-ui-sdk-hard-gate-and-beta-26-primitives.md)              | UI SDK Gate enforces @ui-sdk/react 0.1.0-beta.26 across all web apps with zero exemptions               | Accepted |
| [0028](./0028-member-multi-transport-agents-general-enrollment-and-oauth-callbacks.md) | Members manage owned multi-transport agents with #general enrollment and Cursor and localhost OAuth callbacks | Accepted |
