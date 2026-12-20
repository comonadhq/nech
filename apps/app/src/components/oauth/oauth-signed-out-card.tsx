"use client";

import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { LogIn } from "lucide-react";
import * as React from "react";
import type { PendingOAuthRequestParams } from "../../lib/oauth-cookie";
import { useOptionalQueryClient } from "../providers";
import { submitOAuthPending } from "./oauth-api";
import { OAuthClientMetadata } from "./oauth-client-metadata";
import type { VerifiedOAuthSummary } from "./oauth-consent-types";

export function OAuthSignedOutCard({
  summary,
  rawParams,
}: {
  readonly summary: VerifiedOAuthSummary;
  readonly rawParams: PendingOAuthRequestParams;
}): React.JSX.Element {
  const queryClient = useOptionalQueryClient();
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const continueMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: () => submitOAuthPending(rawParams),
      onSuccess: (outcome) => {
        if (outcome.kind === "redirect") {
          window.location.assign(outcome.redirectTo);
        } else {
          setErrorMessage(outcome.message);
        }
      },
      onSettled: () => {
        continueMutation.reset();
      },
    },
    queryClient,
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h1">Sign in to authorize {summary.clientName}</CardTitle>
        <CardDescription>
          Sign in to an active Nech workspace before granting MCP access.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="space-y-2 rounded-lg border border-edge bg-surface-subtle p-3 text-xs">
          <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5">
            <dt className="shrink-0 text-ink-muted">Client</dt>
            <dd className="min-w-0 break-words font-medium text-ink">
              {summary.clientName}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5">
            <dt className="shrink-0 text-ink-muted">Target MCP resource</dt>
            <dd className="min-w-0 break-all font-mono text-ink">
              {summary.resource}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5">
            <dt className="shrink-0 text-ink-muted">Requested scopes</dt>
            <dd className="min-w-0 break-words font-mono text-ink">
              {summary.scopes.join(" ")}
            </dd>
          </div>
        </dl>

        <OAuthClientMetadata summary={summary} />

        {errorMessage !== null ? (
          <Alert tone="danger">
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        ) : null}

        <Button
          type="button"
          variant="primary"
          size="lg"
          className="w-full"
          disabled={continueMutation.isPending}
          onClick={() => {
            if (continueMutation.isPending) return;
            setErrorMessage(null);
            continueMutation.mutate();
          }}
        >
          <LogIn className="h-4 w-4" aria-hidden="true" />
          <span>
            {continueMutation.isPending
              ? "Preparing sign-in..."
              : "Sign in to continue"}
          </span>
        </Button>
      </CardContent>
    </Card>
  );
}
