"use client";

import { AI_SETUP_FAILURES } from "@nech/contracts";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@nech/ui";
import { ArrowRight, ShieldX } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { OAuthClientMetadata } from "./oauth-client-metadata";
import type { VerifiedOAuthSummary } from "./oauth-consent-types";
import {
  OAuthClientFact,
  OAuthDestinationFact,
  OAuthFactList,
} from "./oauth-facts";

export function OAuthNoWorkspaceCard({
  summary,
  error,
  submitting,
  onDeny,
}: {
  readonly summary: VerifiedOAuthSummary;
  readonly error: React.ReactNode;
  readonly submitting: boolean;
  readonly onDeny: () => void;
}): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h1">
          {AI_SETUP_FAILURES.workspace_missing.title}
        </CardTitle>
        <CardDescription>
          {AI_SETUP_FAILURES.workspace_missing.nextStep}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <OAuthFactList>
          <OAuthClientFact clientName={summary.clientName} />
          <OAuthDestinationFact redirectUri={summary.redirectUri} />
        </OAuthFactList>
        <OAuthClientMetadata summary={summary} />
        {error}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            variant="primary"
            size="lg"
            className="sm:flex-1"
            render={<Link href="/onboarding" />}
          >
            <span>Create a Workspace</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            className="sm:flex-1"
            disabled={submitting}
            onClick={onDeny}
          >
            <ShieldX className="h-4 w-4" aria-hidden="true" />
            <span>Deny</span>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
