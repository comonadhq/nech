"use client";

import {
  describeCheckedOn,
  listAiApps,
  AI_APP_SLUGS,
  type AiApp,
  type AiAppSlug,
  type AiAppSources,
  type AiAppStep,
} from "@nech/contracts";
import { Button, buttonVariants, CopyCodeBlock, HarnessIcon } from "@nech/ui";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import type { AiSetupLinks } from "../../lib/env";

const AI_SETUP_CHOICES = [...AI_APP_SLUGS, "coding", "own"] as const;

export type AiSetupChoice = AiAppSlug | "coding" | "own";

export function parseAiSetupChoice(value: string | null): AiSetupChoice | null {
  return AI_SETUP_CHOICES.find((choice) => choice === value) ?? null;
}

function ChoiceHeading({
  children,
}: {
  readonly children: string;
}): React.JSX.Element {
  const headingRef = React.useRef<HTMLHeadingElement | null>(null);
  React.useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <h3
      ref={headingRef}
      tabIndex={-1}
      className="text-sm font-semibold text-ink"
    >
      {children}
    </h3>
  );
}

export function AiSetupPicker({
  mcpUrl,
  onChoose,
}: {
  readonly mcpUrl: string;
  readonly onChoose: (choice: AiSetupChoice) => void;
}): React.JSX.Element {
  const choices: readonly {
    readonly choice: AiSetupChoice;
    readonly label: string;
    readonly harness: string;
  }[] = [
    ...listAiApps(mcpUrl).map((app) => ({
      choice: app.slug,
      label: app.name,
      harness: app.harness,
    })),
    { choice: "coding", label: "A coding tool", harness: "claude-code" },
    { choice: "own", label: "I build my own", harness: "custom" },
  ];
  return (
    <ul className="grid grid-cols-2 gap-2" data-testid="ai-setup-picker">
      {choices.map(({ choice, label, harness }) => (
        <li key={choice}>
          <Button
            type="button"
            variant="secondary"
            className="h-auto w-full justify-start gap-2 whitespace-normal px-3 py-2.5 text-left"
            onClick={() => onChoose(choice)}
          >
            <HarnessIcon harness={harness} className="h-4 w-4 shrink-0" />
            <span className="min-w-0 wrap-anywhere">{label}</span>
          </Button>
        </li>
      ))}
    </ul>
  );
}

function StepBody({
  step,
  mcpUrl,
}: {
  readonly step: AiAppStep;
  readonly mcpUrl: string;
}): React.JSX.Element {
  switch (step.kind) {
    case "text":
      return <span>{step.text}</span>;
    case "address":
      return (
        <div className="space-y-1.5">
          <p>{step.text}</p>
          <CopyCodeBlock
            label="Address"
            code={mcpUrl}
            testId="ai-setup-address"
            className="my-0"
          />
        </div>
      );
    case "say":
      return (
        <div className="space-y-1.5">
          <p>{step.text}</p>
          <CopyCodeBlock
            label="Sentence"
            code={step.sentence}
            testId="ai-setup-sentence"
            className="my-0"
          />
        </div>
      );
    default: {
      const unreachable: never = step;
      return unreachable;
    }
  }
}

export function AiSetupStepList({
  steps,
  mcpUrl,
}: {
  readonly steps: readonly AiAppStep[];
  readonly mcpUrl: string;
}): React.JSX.Element {
  return (
    <ol className="list-decimal space-y-2.5 pl-5 text-sm text-ink">
      {steps.map((step) => (
        <li key={step.text}>
          <StepBody step={step} mcpUrl={mcpUrl} />
        </li>
      ))}
    </ol>
  );
}

export function AiSetupSources({
  sources,
}: {
  readonly sources: AiAppSources;
}): React.JSX.Element {
  return (
    <p className="text-xs text-ink-muted">
      Read on {describeCheckedOn(sources)}:{" "}
      {sources.pages.map(({ name, url }, index) => (
        <React.Fragment key={url}>
          {index === 0 ? null : ", "}
          <a href={url} target="_blank" rel="noreferrer" className="underline">
            {name}
          </a>
        </React.Fragment>
      ))}
    </p>
  );
}

export function AiSetupApp({
  app,
  mcpUrl,
}: {
  readonly app: AiApp;
  readonly mcpUrl: string;
}): React.JSX.Element {
  if (!app.connects) {
    return (
      <section className="space-y-2" data-testid="ai-setup-other-way">
        <ChoiceHeading>{app.headline}</ChoiceHeading>
        <p className="text-sm text-ink-secondary">{app.reason}</p>
        <p className="text-sm text-ink">{app.otherWay}</p>
        {app.needsAddress ? (
          <CopyCodeBlock
            label="Address"
            code={mcpUrl}
            testId="ai-setup-address"
            className="my-0"
          />
        ) : null}
        <AiSetupSources sources={app} />
      </section>
    );
  }
  return (
    <section className="space-y-3" data-testid="ai-setup-app">
      <ChoiceHeading>{`Connect ${app.name}`}</ChoiceHeading>
      <div className="space-y-1 text-sm text-ink-secondary">
        <p>{app.device}</p>
        <p>{app.plan}</p>
      </div>
      <a
        href={app.open.url}
        target="_blank"
        rel="noreferrer"
        data-testid="ai-setup-open-app"
        className={buttonVariants({ variant: "primary" })}
      >
        <span>{app.open.label}</span>
        <ExternalLink className="h-4 w-4" aria-hidden="true" />
      </a>
      <AiSetupStepList steps={app.steps} mcpUrl={mcpUrl} />
      <AiSetupSources sources={app} />
    </section>
  );
}

export function AiSetupOwnClient({
  workspaceSlug,
  docsUrl,
}: {
  readonly workspaceSlug: string;
  readonly docsUrl: AiSetupLinks["docsUrl"];
}): React.JSX.Element {
  return (
    <section className="space-y-3" data-testid="ai-setup-own">
      <ChoiceHeading>Connect your own program</ChoiceHeading>
      <p className="text-sm text-ink-secondary">
        Create a connection on the page Connections and keys. You get a token
        there for your program.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          size="sm"
          render={
            <Link
              href={`/w/${encodeURIComponent(workspaceSlug)}/connections`}
            />
          }
        >
          Open Connections and keys
        </Button>
        <a
          href={docsUrl}
          target="_blank"
          rel="noreferrer"
          className="text-sm font-medium text-accent underline"
        >
          Read the API guide
        </a>
      </div>
    </section>
  );
}
