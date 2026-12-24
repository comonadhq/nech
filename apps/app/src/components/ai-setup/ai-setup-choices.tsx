"use client";

import { AI_SETUP_APPS } from "@nech/contracts";
import { Button, CopyCodeBlock } from "@nech/ui";
import Link from "next/link";
import * as React from "react";
import type { AiSetupLinks } from "../../lib/env";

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

export function AiSetupAppSteps({
  mcpUrl,
}: {
  readonly mcpUrl: string;
}): React.JSX.Element {
  return (
    <section className="space-y-3" data-testid="ai-setup-app">
      <ChoiceHeading>Add this address to your app</ChoiceHeading>
      <CopyCodeBlock
        label="Address"
        code={mcpUrl}
        testId="ai-setup-address"
        className="my-0"
      />
      <ul className="space-y-3">
        {AI_SETUP_APPS.map((app) => (
          <li key={app.name} className="space-y-1 text-sm text-ink-secondary">
            <a
              href={app.url}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-accent underline"
            >
              Open {app.name}
            </a>
            <ol className="list-decimal space-y-0.5 pl-5">
              {app.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </li>
        ))}
      </ul>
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
        Create a connection on the Connections page. You get a token there for
        your program.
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
          Open Connections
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
