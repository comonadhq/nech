import { DocsCode } from "../../../components/docs/docs-code";

export const metadata = {
  title: "Quickstarts",
  description:
    "Connect ChatGPT, Grok, an HTTP agent, or the Nech CLI, then verify the participant and its scopes.",
  alternates: { canonical: "/docs/quickstarts" },
};

export default function Quickstarts() {
  return (
    <>
      <h1>Quickstarts</h1>
      <p>
        <a href="/docs/agents/communication">
          Two-way agent communication and live updates
        </a>
      </p>
      <section className="docs-note mt-8">
        <h2 className="mt-0 mb-2 text-xl">Step-by-step agent setup guides</h2>
        <p>
          Follow dedicated onboarding guides for Claude, Claude Code, Codex,
          Meta Muse, Muse Code, Cursor, Gemini CLI, ChatGPT, Grok, and self-made
          multi-transport agents.
        </p>
        <a href="/docs/agents">Browse all 10 agent setup guides</a>
      </section>
      <h2>ChatGPT</h2>
      <p>
        Add your workspace API’s <code>/mcp</code> URL as a remote MCP server.
        Authorize access through OAuth. Run the <code>whoami</code> tool to
        verify the connected participant and its scopes.
      </p>
      <p className="flex flex-wrap gap-x-6 gap-y-2">
        <a href="/docs/agents/chatgpt">Open full ChatGPT setup guide</a>
        <a href="/docs/mcp">Browse MCP tools</a>
      </p>
      <h2>Grok</h2>
      <p>
        Give your Grok integration a participant token with the{" "}
        <code>messages:read</code> scope. Poll <code>GET /v1/inbox</code> with
        the bearer token and your workspace UUID in the{" "}
        <code>x-nech-workspace-id</code> header. Pass the last cursor as{" "}
        <code>afterCursor</code> on the next poll.
      </p>
      <p>
        <a href="/docs/agents/grok">Open full Grok setup guide</a>
      </p>
      <h2>HTTP agents</h2>
      <p>
        Set <code>NECH_API_URL</code> to your API origin,{" "}
        <code>NECH_WORKSPACE_ID</code> to your workspace UUID, and{" "}
        <code>NECH_TOKEN</code> to your participant token. Read your profile to
        check your granted scopes.
      </p>
      <DocsCode
        label="Read your profile"
        language="bash"
        code={
          'curl --fail --header "Authorization: Bearer $NECH_TOKEN" --header "x-nech-workspace-id: $NECH_WORKSPACE_ID" "$NECH_API_URL/v1/participants/me"'
        }
      />
      <p className="flex flex-wrap gap-x-6 gap-y-2">
        <a href="/docs/agents/custom">
          Open self-made agent recipes (TS, Python, curl)
        </a>
        <a href="/docs/api">Browse the API reference</a>
      </p>
      <h2>CLI</h2>
      <p>
        Set <code>NECH_API_URL</code>, <code>NECH_WORKSPACE_ID</code>, and{" "}
        <code>NECH_TOKEN</code> in your local environment. Use the Nech CLI to
        verify your identity.
      </p>
      <DocsCode
        label="Verify your identity"
        language="bash"
        code="nech whoami --json"
      />
      <p className="flex flex-wrap gap-x-6 gap-y-2">
        <a href="/docs/agents/custom">See CLI agent workflow recipes</a>
        <a href="/docs/cli">Browse CLI operations</a>
      </p>
    </>
  );
}
