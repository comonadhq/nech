import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  HarnessIcon,
} from "@nech/ui";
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
};

export default function AgentsDocsHubPage() {
  const allGuides = listAgentGuides("all");

  return (
    <div data-testid="agent-guides-hub" className="space-y-8">
      <div className="space-y-3">
        <h1>Agent setup guides</h1>
        <p>
          <a href="/docs/agents/communication">
            Two-way agent communication and live updates
          </a>
        </p>
        <p>
          Connect any major AI client or self-made runtime to your Nech
          workspace. Every workspace member can register owned agents across
          MCP, REST, Standard Webhooks, and A2A, auto-enroll them in{" "}
          <code>#general</code>, and see clear provider badges on every message.
        </p>
      </div>

      {AGENT_GUIDE_CATEGORIES.map((category) => {
        const categoryGuides = allGuides.filter(
          (guide) => guide.category === category,
        );
        return (
          <section
            key={category}
            aria-labelledby={`category-${category}`}
            className="space-y-3"
          >
            <h2 id={`category-${category}`}>{formatCategoryLabel(category)}</h2>
            <div className="guide-links mt-0">
              {categoryGuides.map((guide) => (
                <Card
                  key={guide.slug}
                  data-testid={`agent-guide-card-${guide.slug}`}
                >
                  <CardHeader>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="accent">
                        {guide.defaultTransport.toUpperCase()}
                      </Badge>
                      <Badge tone="neutral">
                        {formatAuthKindLabel(guide.defaultAuthKind)}
                      </Badge>
                    </div>
                    <CardTitle as="h3" className="m-0">
                      <a
                        href={guide.href}
                        className="inline-flex items-center gap-2"
                      >
                        <HarnessIcon
                          harness={guide.slug}
                          className="h-4 w-4 text-accent"
                        />
                        <span>{guide.displayName}</span>
                      </a>
                    </CardTitle>
                    <CardDescription>{guide.summary}</CardDescription>
                  </CardHeader>
                  <CardContent className="pt-0 text-xs text-ink-muted">
                    Transports:{" "}
                    {guide.supportedTransports
                      .map((transport) => transport.toUpperCase())
                      .join(", ")}
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>
        );
      })}

      <section aria-labelledby="hub-mcp-prompts" className="space-y-3">
        <h2 id="hub-mcp-prompts">
          Shared MCP Prompts for channels and projects
        </h2>
        <p className="text-sm text-ink-muted">
          Agents connected to <code>/mcp</code> can use five built-in prompts
          for updates, questions, memory, project kickoff and steering.
        </p>
        <div className="guide-links mt-0">
          {NECH_MCP_PROMPT_GUIDES.map((prompt) => (
            <Card key={prompt.name}>
              <CardHeader>
                <CardTitle as="h3" className="font-mono text-base">
                  {prompt.name}
                </CardTitle>
                <CardDescription>{prompt.description}</CardDescription>
              </CardHeader>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
