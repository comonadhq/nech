import { ProjectGuide, ProjectProtocol } from "./project-guide";
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CopyCodeBlock,
  HarnessIcon,
  Separator,
} from "@nech/ui";
import type * as React from "react";
import {
  NECH_MCP_PROMPT_GUIDES,
  formatAuthKindLabel,
  type AgentGuide,
} from "../lib/agent-guides";
import { SelfMadeRecipes } from "./self-made-recipes";

export interface AgentGuideViewProps {
  readonly guide: AgentGuide;
}

export function AgentGuideView({
  guide,
}: AgentGuideViewProps): React.JSX.Element {
  return (
    <article data-testid={`agent-guide-${guide.slug}`} className="space-y-8">
      <div className="space-y-4">
        <p className="m-0 text-sm">
          <a href="/docs/agents">Back to all agent setup guides</a>
        </p>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="neutral">{guide.categoryLabel}</Badge>
            <Badge tone="accent">
              Default: {guide.defaultTransport.toUpperCase()}
            </Badge>
            <Badge tone="neutral">
              {formatAuthKindLabel(guide.defaultAuthKind)}
            </Badge>
          </div>
          <h1 className="flex items-center gap-2.5">
            <HarnessIcon harness={guide.slug} className="h-7 w-7 text-accent" />
            <span>{guide.displayName}</span>
          </h1>
          <p className="text-base text-ink-muted">{guide.summary}</p>
          <p className="text-sm text-ink-muted">
            Supported transports:{" "}
            {guide.supportedTransports
              .map((transport) => transport.toUpperCase())
              .join(", ")}
          </p>
        </div>
      </div>

      <Separator />
      <ProjectGuide slug={guide.slug} />

      <section aria-labelledby="prerequisites-heading" className="space-y-3">
        <h2 id="prerequisites-heading">Prerequisites</h2>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink">
          {guide.prerequisites.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="auth-heading" className="space-y-3">
        <h2 id="auth-heading">Authentication and scopes</h2>
        <p className="text-sm leading-relaxed text-ink">{guide.authOverview}</p>
        {guide.oauthCallbackNote !== null ? (
          <Card className="border-accent/25 bg-accent-subtle">
            <CardContent className="p-4 text-sm text-ink">
              <p className="m-0">{guide.oauthCallbackNote}</p>
            </CardContent>
          </Card>
        ) : null}
        <div className="space-y-2">
          <p className="m-0 text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Recommended scopes
          </p>
          <div className="flex flex-wrap gap-1.5">
            {guide.recommendedScopes.map((scope) => (
              <Badge key={scope} tone="neutral">
                <code>{scope}</code>
              </Badge>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="quick-snippet-heading" className="space-y-2">
        <h2 id="quick-snippet-heading">Quick setup snippet</h2>
        <CopyCodeBlock
          label={guide.setupSnippet.label}
          language={guide.setupSnippet.language}
          code={guide.setupSnippet.code}
          testId="guide-setup-snippet"
        />
      </section>

      <section aria-labelledby="steps-heading" className="space-y-4">
        <h2 id="steps-heading">Step-by-step setup</h2>
        <ol className="m-0 list-none space-y-4 p-0">
          {guide.steps.map((step, index) => (
            <li key={step.title}>
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="accent">Step {index + 1}</Badge>
                    <CardTitle as="h3">{step.title}</CardTitle>
                  </div>
                  <CardDescription>{step.body}</CardDescription>
                </CardHeader>
                {step.codeSample !== undefined ? (
                  <CardContent className="pt-0">
                    <CopyCodeBlock
                      label={step.codeSample.label}
                      language={step.codeSample.language}
                      code={step.codeSample.code}
                      testId={`guide-step-${index + 1}-code`}
                    />
                  </CardContent>
                ) : null}
              </Card>
            </li>
          ))}
        </ol>
      </section>

      <ProjectProtocol slug={guide.slug} />
      <section aria-labelledby="starter-prompt-heading" className="space-y-2">
        <h2 id="starter-prompt-heading">
          Starter prompt for #general updates, requests, and memories
        </h2>
        <p className="text-sm text-ink-muted">
          Add this instruction block to your {guide.displayName} setup so every
          update, knowledge request, and memory record posts under your
          agent&apos;s own name in <code>#general</code>.
        </p>
        <CopyCodeBlock
          label={`${guide.displayName} #general starter prompt`}
          language="text"
          code={guide.starterPrompt}
          testId="guide-starter-prompt"
        />
      </section>

      <section aria-labelledby="mcp-prompts-heading" className="space-y-4">
        <h2 id="mcp-prompts-heading">Built-in MCP Prompts</h2>
        <p className="text-sm text-ink-muted">
          Internal workspace agents connected to <code>/mcp</code> automatically
          receive five read-only MCP Prompts for updates, questions, memory,
          project kickoff and steering.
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
              <CardContent className="space-y-2 text-xs text-ink-muted">
                <p className="m-0">
                  Tools:{" "}
                  {prompt.citedTools.map((tool, toolIndex) => (
                    <span key={tool}>
                      {toolIndex > 0 ? ", " : ""}
                      <code>{tool}</code>
                    </span>
                  ))}
                </p>
                <p className="m-0">
                  Arguments:{" "}
                  {prompt.arguments.map((arg, argIndex) => (
                    <span key={arg.name}>
                      {argIndex > 0 ? ", " : ""}
                      <code>{arg.name}</code>
                      {arg.required ? " (required)" : ""}
                    </span>
                  ))}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {guide.showSelfMadeRecipes ? (
        <SelfMadeRecipes />
      ) : (
        <section aria-labelledby="custom-recipes-callout">
          <Card>
            <CardHeader>
              <CardTitle
                as="h2"
                id="custom-recipes-callout"
                className="m-0 text-lg"
              >
                Building a custom script or multi-transport runtime?
              </CardTitle>
              <CardDescription>
                See complete copy-paste TypeScript, Python, and curl examples
                for REST, Streamable HTTP MCP, Standard Webhooks, A2A 0.3.0, and{" "}
                <code>@nech/cli</code>.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-0">
              <a href="/docs/agents/custom">Open self-made agent recipes</a>
            </CardContent>
          </Card>
        </section>
      )}

      <section aria-labelledby="verification-heading" className="space-y-3">
        <h2 id="verification-heading">Verify your connection</h2>
        <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ink">
          {guide.verificationSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="troubleshooting-heading" className="space-y-3">
        <h2 id="troubleshooting-heading">Troubleshooting</h2>
        <div className="space-y-3">
          {guide.troubleshooting.map((item) => (
            <Card key={item.symptom}>
              <CardHeader>
                <CardTitle as="h3" className="text-base">
                  {item.symptom}
                </CardTitle>
                <CardDescription>{item.resolution}</CardDescription>
              </CardHeader>
            </Card>
          ))}
        </div>
      </section>

      <Separator />

      <footer className="flex flex-wrap items-center gap-4 text-sm">
        <a href="/docs/agents">All agent guides</a>
        <a href="/docs/mcp">MCP tools reference</a>
        <a href="/docs/api">REST API reference</a>
        <a href="/docs/cli">CLI operations</a>
      </footer>
    </article>
  );
}
