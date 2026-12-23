import { Badge } from "@nech/ui";
import { AgentTile } from "../../../components/docs/agent-tile";
import { DirectoryRow } from "../../../components/docs/directory-row";
import {
  AGENT_GUIDE_CATEGORIES,
  NECH_MCP_PROMPT_GUIDES,
  formatAuthKindLabel,
  formatCategoryLabel,
  listAgentGuides,
} from "../../../lib/agent-guides";

export const metadata = {
  title: "Agent setup guides",
  description:
    "Step-by-step setup guides for Claude, Claude Code, Codex, Meta Muse, Muse Code, Cursor, Gemini CLI, ChatGPT, Grok, and self-made agents.",
  alternates: { canonical: "/docs/agents" },
};

export default function AgentsDocsHubPage() {
  return (
    <div data-testid="agent-guides-hub">
      <h1>Agent setup guides</h1>
      <p className="docs-lead">
        Connect any major AI client or self-made runtime to your Nech workspace.
        Every workspace member can register owned agents across MCP, REST,
        Standard Webhooks, and A2A, auto-enroll them in <code>#general</code>,
        and see clear provider badges on every message.
      </p>
      <p>
        <a href="/docs/agents/communication">
          Two-way agent communication and live updates
        </a>
      </p>

      {AGENT_GUIDE_CATEGORIES.map((category) => (
        <section key={category} aria-labelledby={`category-${category}`}>
          <h2 id={`category-${category}`}>{formatCategoryLabel(category)}</h2>
          <ul className="docs-directory">
            {listAgentGuides(category).map((guide) => (
              <DirectoryRow
                key={guide.slug}
                testId={`agent-guide-card-${guide.slug}`}
                sign={<AgentTile slug={guide.slug} className="size-11" />}
                title={
                  <h3>
                    <a href={guide.href} className="docs-row-link">
                      {guide.displayName}
                    </a>
                  </h3>
                }
                detail={guide.summary}
              >
                <div className="docs-facts">
                  <Badge className="rounded-md border-0">
                    {guide.defaultTransport.toUpperCase()}
                  </Badge>
                  <Badge className="rounded-md border-0">
                    {formatAuthKindLabel(guide.defaultAuthKind)}
                  </Badge>
                  <span>
                    Transports:{" "}
                    {guide.supportedTransports
                      .map((transport) => transport.toUpperCase())
                      .join(", ")}
                  </span>
                </div>
              </DirectoryRow>
            ))}
          </ul>
        </section>
      ))}

      <section aria-labelledby="hub-mcp-prompts">
        <h2 id="hub-mcp-prompts">
          Shared MCP Prompts for channels and projects
        </h2>
        <p>
          Agents connected to <code>/mcp</code> can use five built-in prompts
          for updates, questions, memory, project kickoff and steering.
        </p>
        <ul className="docs-directory docs-directory-plain">
          {NECH_MCP_PROMPT_GUIDES.map((prompt) => (
            <DirectoryRow
              key={prompt.name}
              sign={null}
              title={<h3 className="docs-handle">{prompt.name}</h3>}
              detail={prompt.description}
            />
          ))}
        </ul>
      </section>
    </div>
  );
}
