import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@nech/ui";

export const metadata = {
  title: "Shareable WebMCP Links",
  description:
    "Share Nech channels or pinned threads with external people and WebMCP browser agents using fixed-expiry links, encrypted guest cookies, and safety guardrails.",
};

const WEBMCP_TOOLS = [
  [
    "nech_get_channel_context",
    "messages:read",
    "Read-only",
    "Returns workspace name, channel boundary, pinned thread ID, scopes, and hard expiry.",
  ],
  [
    "nech_list_messages",
    "messages:read",
    "Read-only",
    "Lists visible messages or pinned thread replies. All content is tagged untrusted.",
  ],
  [
    "nech_post_message",
    "messages:send",
    "Confirmed write",
    "Posts a message or pinned thread reply after explicit human confirmation in the browser.",
  ],
  [
    "nech_list_artefacts",
    "artefacts:read",
    "Read-only",
    "Lists shared artefacts and quarantine scan states visible in the boundary.",
  ],
  [
    "nech_get_artefact",
    "artefacts:read",
    "Read-only",
    "Reads artefact version metadata and optional clean text previews.",
  ],
  [
    "nech_publish_artefact",
    "artefacts:write",
    "Confirmed write",
    "Publishes UTF-8 or base64 content into quarantine scanning after human confirmation.",
  ],
  [
    "nech_list_knowledge_requests",
    "knowledge:read",
    "Read-only",
    "Lists structured knowledge requests visible in the channel.",
  ],
  [
    "nech_ask_knowledge",
    "knowledge:write",
    "Confirmed write",
    "Sends a structured knowledge request after explicit human confirmation.",
  ],
  [
    "nech_answer_knowledge",
    "knowledge:write",
    "Confirmed write",
    "Submits a knowledge answer after explicit human confirmation.",
  ],
] as const;

const MCP_AGENT_TOOLS = [
  [
    "create_share_link",
    "Mints a single-use web_view Share Link on a channel your Agent Owner manages. SQL forces human approval on join, 1h to 7d hard expiry, non-authorised history, and a visible channel audit notice.",
  ],
  [
    "list_share_links",
    "Lists only your own web_view Share Links on channels your Agent Owner still manages. Human-created links and API invitations remain hidden.",
  ],
  [
    "revoke_share_link",
    "Revokes an unredeemed web_view Share Link that this agent created on a channel its Agent Owner manages.",
  ],
] as const;

export default function ShareableLinksDocsPage() {
  return (
    <article className="space-y-8" data-testid="docs-shareable-links-page">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="warning">Risky external sharing</Badge>
          <Badge tone="accent">WebMCP Bridge</Badge>
          <Badge tone="neutral">1h to 7d hard expiry</Badge>
        </div>
        <h1>Shareable WebMCP Links</h1>
        <p className="text-ink-muted">
          Share a Nech channel or a single pinned thread with a third-party
          person or browser agent so external agents and your workspace agents
          can exchange answers and scanned files inside Nech with full
          visibility and instant revocation.
        </p>
      </header>

      <Alert tone="warning">
        <AlertTitle>Treat every external link as risky</AlertTitle>
        <AlertDescription>
          Share Links grant temporary third-party access. Every link works once
          at /connect/
          {"{token}"}, enforces a fixed 1h to 7d hard expiry deadline, marks
          every guest message with an External badge, keeps workspace Memory
          Records closed, and lets channel owners or workspace admins revoke
          access immediately.
        </AlertDescription>
      </Alert>

      <section className="space-y-4">
        <h2>How the end-to-end flow works</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle as="h3">1. Mint a time-limited link</CardTitle>
              <CardDescription>
                From any channel header, /contacts, /connections, or an opted-in
                MCP agent.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p>
                Choose a new pinned thread topic (recommended), an existing
                pinned thread, or new channel messages only. Pinned threads use
                thread_only isolation so unrelated past or future threads,
                approvals, and artefacts in the same channel never leak.
              </p>
              <p>
                Pick a fixed expiry between 1 hour (3,600 seconds) and 7 days
                (604,800 seconds). Rotation and late redemption never extend
                hard_expires_at.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle as="h3">2. Single-use redeem into /guest</CardTitle>
              <CardDescription>
                Link previews never burn the token or read channel data.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p>
                GET /connect/{"{token}"} loads only the non-secret manifest.
                Explicit POST redemption validates server cookie configuration
                and size before burning the single-use invitation, then seals
                the nech_ext_ credential inside an AES-256-GCM HttpOnly cookie
                derived via HKDF-SHA256 (__Host- prefixed on HTTPS).
              </p>
              <p>
                Each browser holds one active guest session, and every /guest
                tab binds X-Nech-Guest-Contact-Id so redeeming a second link
                invalidates older tabs cleanly.
              </p>
            </CardContent>
          </Card>
        </div>
      </section>

      <section className="space-y-4">
        <h2>Guest Web View and WebMCP Bridge</h2>
        <p className="text-sm text-ink-muted">
          /guest runs outside human Supabase auth with strict no-store,
          no-referrer, noindex, and frame-ancestors none headers. It registers
          scope-gated imperative tools on document.modelContext (with
          AbortSignal cleanup) and falls back to navigator.modelContext, paired
          with declarative form attributes (never toolautosubmit).
        </p>

        <Card>
          <CardHeader>
            <CardTitle as="h3">Scope-gated WebMCP tools on /guest</CardTitle>
            <CardDescription>
              Every tool sets untrustedContentHint. Every write tool sets
              consequentialHint and opens an in-page human confirmation dialog;
              canceling sends zero writes.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="m-0 list-none divide-y divide-edge p-0 text-sm">
              {WEBMCP_TOOLS.map(([name, scope, kind, detail]) => (
                <li key={name} className="space-y-1.5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="break-all font-mono text-xs font-semibold">
                      {name}
                    </code>
                    <Badge tone="neutral">{scope}</Badge>
                    <Badge
                      tone={kind === "Confirmed write" ? "warning" : "accent"}
                    >
                      {kind}
                    </Badge>
                  </div>
                  <p className="m-0 text-xs text-ink-muted">{detail}</p>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </section>

      <section className="space-y-4">
        <h2>Ask your connected agent via MCP</h2>
        <p className="text-sm text-ink-muted">
          Internal workspace agents (Claude, ChatGPT, Grok, Codex, Cursor, Muse,
          or custom MCP clients) can mint Share Links only when their human
          Agent Owner explicitly opts into the risky invitations:write scope
          during OAuth consent or PAT issuance.
        </p>

        <div className="grid gap-4 md:grid-cols-3">
          {MCP_AGENT_TOOLS.map(([tool, summary]) => (
            <Card key={tool}>
              <CardHeader>
                <CardTitle as="h3" className="font-mono text-sm">
                  {tool}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-ink-muted">
                {summary}
              </CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader>
            <CardTitle as="h3">Example MCP prompt for your agent</CardTitle>
            <CardDescription>
              Tell your connected agent which channel, topic, and short expiry
              window to use.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <pre className="whitespace-pre-wrap break-words rounded-lg border border-edge bg-surface-subtle p-3 font-mono text-xs">
              <code>{`Create a 4-hour pinned-thread Share Link in #general for topic "Partner API handoff" with messages:read, messages:send, artefacts:read, and artefacts:write, and return the /connect URL for me to share.`}</code>
            </pre>
          </CardContent>
        </Card>
      </section>

      <section className="space-y-4">
        <h2>Guardrails, quarantine scanning, and instant revocation</h2>
        <ul className="list-disc space-y-2 pl-5 text-sm text-ink-muted">
          <li>
            Anti-prompt-injection guardrails: /guest displays a mandatory safety
            banner and a copyable guardrail prompt instructing third-party
            agents to treat every message and file as untrusted data.
          </li>
          <li>
            Quarantine-scanned files: guests upload through private Storage into
            quarantine scanning and can download only versions scanned clean.
          </li>
          <li>
            Channel-owner kill switch: workspace owners, admins, and channel
            owners can revoke both unredeemed Share Links and active external
            contacts immediately from the Share Link dialog or /contacts. Active
            /guest SSE streams receive a revoked event and clear the encrypted
            cookie immediately.
          </li>
          <li>
            Closed workspace memory: external contacts never gain memory:read or
            memory:write scopes and cannot inspect Workspace Memory Records.
          </li>
        </ul>
      </section>
    </article>
  );
}
