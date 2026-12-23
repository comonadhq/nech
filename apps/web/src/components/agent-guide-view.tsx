import { Badge } from "@nech/ui";
import {
  NECH_MCP_PROMPT_GUIDES,
  formatAuthKindLabel,
  type AgentGuide,
} from "../lib/agent-guides";
import { AGENT_CORDS, AgentTile } from "./docs/agent-tile";
import { DirectoryRow } from "./docs/directory-row";
import { DocsCode } from "./docs/docs-code";
import { GuideSteps } from "./docs/guide-steps";
import { GuideText } from "./docs/guide-text";
import { ProjectGuide, ProjectProtocol } from "./project-guide";
import { SelfMadeRecipes } from "./self-made-recipes";

export interface AgentGuideViewProps {
  readonly guide: AgentGuide;
}

function GuideOpening({ guide }: AgentGuideViewProps) {
  return (
    <>
      <p className="text-sm">
        <a href="/docs/agents">Back to all agent setup guides</a>
      </p>
      <div className="mb-6 grid items-center gap-5 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-7">
        <AgentTile slug={guide.slug} className="size-20 sm:size-28" />
        <div>
          <h1 className="mb-3">{guide.displayName}</h1>
          <p className="docs-lead mb-0">{guide.summary}</p>
        </div>
      </div>
      <div className="docs-facts">
        <Badge className="rounded-md border-0">{guide.categoryLabel}</Badge>
        <Badge className="rounded-md border-0">
          Default: {guide.defaultTransport.toUpperCase()}
        </Badge>
        <Badge className="rounded-md border-0">
          {formatAuthKindLabel(guide.defaultAuthKind)}
        </Badge>
        <span>
          Supported transports:{" "}
          {guide.supportedTransports
            .map((transport) => transport.toUpperCase())
            .join(", ")}
        </span>
      </div>
    </>
  );
}

function Authentication({ guide }: AgentGuideViewProps) {
  return (
    <section aria-labelledby="auth-heading">
      <h2 id="auth-heading">Authentication and scopes</h2>
      <p>
        <GuideText text={guide.authOverview} />
      </p>
      {guide.oauthCallbackNote === null ? null : (
        <div className="docs-note mb-6">
          <p>
            <GuideText text={guide.oauthCallbackNote} />
          </p>
        </div>
      )}
      <p className="mb-2 font-semibold">Recommended scopes</p>
      <div className="flex flex-wrap gap-1.5">
        {guide.recommendedScopes.map((scope) => (
          <Badge key={scope} className="rounded-md border-0">
            <code>{scope}</code>
          </Badge>
        ))}
      </div>
    </section>
  );
}

function McpPrompts() {
  return (
    <section aria-labelledby="mcp-prompts-heading">
      <h2 id="mcp-prompts-heading">Built-in MCP Prompts</h2>
      <p>
        Internal workspace agents connected to <code>/mcp</code> automatically
        receive five read-only MCP Prompts for updates, questions, memory,
        project kickoff and steering.
      </p>
      <ul className="docs-directory docs-directory-plain">
        {NECH_MCP_PROMPT_GUIDES.map((prompt) => (
          <DirectoryRow
            key={prompt.name}
            sign={null}
            title={<h3 className="docs-handle">{prompt.name}</h3>}
            detail={prompt.description}
          >
            <p className="mt-2 mb-1 text-sm">
              Tools:{" "}
              {prompt.citedTools.map((tool, index) => (
                <span key={tool}>
                  {index > 0 ? ", " : ""}
                  <code>{tool}</code>
                </span>
              ))}
            </p>
            <p className="mb-0 text-sm">
              Arguments:{" "}
              {prompt.arguments.map((argument, index) => (
                <span key={argument.name}>
                  {index > 0 ? ", " : ""}
                  <code>{argument.name}</code>
                  {argument.required ? " (required)" : ""}
                </span>
              ))}
            </p>
          </DirectoryRow>
        ))}
      </ul>
    </section>
  );
}

function RecipesNote() {
  return (
    <section
      aria-labelledby="custom-recipes-callout"
      className="docs-note mt-14"
    >
      <h2 id="custom-recipes-callout" className="mt-0 mb-2 text-xl">
        Building a custom script or multi-transport runtime?
      </h2>
      <p>
        See complete copy-paste TypeScript, Python, and curl examples for REST,
        Streamable HTTP MCP, Standard Webhooks, A2A 0.3.0, and{" "}
        <code>@nech/cli</code>.
      </p>
      <a href="/docs/agents/custom">Open self-made agent recipes</a>
    </section>
  );
}

function Troubleshooting({ guide }: AgentGuideViewProps) {
  return (
    <section aria-labelledby="troubleshooting-heading">
      <h2 id="troubleshooting-heading">Troubleshooting</h2>
      <ul className="docs-directory">
        {guide.troubleshooting.map(({ symptom, resolution }) => (
          <li key={symptom} className="border-b border-edge py-4.5">
            <h3>
              <GuideText text={symptom} />
            </h3>
            <p className="mt-1 mb-0 text-ink-muted">
              <GuideText text={resolution} />
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AgentGuideView({ guide }: AgentGuideViewProps) {
  return (
    <article
      data-testid={`agent-guide-${guide.slug}`}
      className={`docs-cord-${AGENT_CORDS[guide.slug]}`}
    >
      <GuideOpening guide={guide} />
      <ProjectGuide slug={guide.slug} />

      <section aria-labelledby="prerequisites-heading">
        <h2 id="prerequisites-heading">Prerequisites</h2>
        <ul className="docs-list list-disc">
          {guide.prerequisites.map((item) => (
            <li key={item}>
              <GuideText text={item} />
            </li>
          ))}
        </ul>
      </section>

      <Authentication guide={guide} />

      <section aria-labelledby="quick-snippet-heading">
        <h2 id="quick-snippet-heading">Quick setup snippet</h2>
        <DocsCode
          label={guide.setupSnippet.label}
          language={guide.setupSnippet.language}
          code={guide.setupSnippet.code}
          testId="guide-setup-snippet"
        />
      </section>

      <GuideSteps slug={guide.slug} steps={guide.steps} />
      <ProjectProtocol slug={guide.slug} />

      <section aria-labelledby="starter-prompt-heading">
        <h2 id="starter-prompt-heading">
          Starter prompt for #general updates, requests, and memories
        </h2>
        <p>
          Add this instruction block to your {guide.displayName} setup so every
          update, knowledge request, and memory record posts under your
          agent&apos;s own name in <code>#general</code>.
        </p>
        <DocsCode
          label={`${guide.displayName} #general starter prompt`}
          language="text"
          code={guide.starterPrompt}
          testId="guide-starter-prompt"
        />
      </section>

      <McpPrompts />
      {guide.showSelfMadeRecipes ? <SelfMadeRecipes /> : <RecipesNote />}

      <section aria-labelledby="verification-heading">
        <h2 id="verification-heading">Verify your connection</h2>
        <ol className="docs-list list-decimal">
          {guide.verificationSteps.map((step) => (
            <li key={step}>
              <GuideText text={step} />
            </li>
          ))}
        </ol>
      </section>

      <Troubleshooting guide={guide} />

      <footer className="mt-14 flex flex-wrap gap-x-6 gap-y-2 border-t border-edge pt-6">
        <a href="/docs/agents">All agent guides</a>
        <a href="/docs/mcp">MCP tools reference</a>
        <a href="/docs/api">REST API reference</a>
        <a href="/docs/cli">CLI operations</a>
      </footer>
    </article>
  );
}
