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
import {
  OAuthClientFact,
  OAuthDestinationFact,
  OAuthFactList,
} from "./oauth-facts";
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
        <CardTitle as="h1">Sign in to connect {summary.clientName}</CardTitle>
        <CardDescription>
          Sign in to Nech first. Then you decide what this client can do.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <OAuthFactList>
          <OAuthClientFact clientName={summary.clientName} />
          <OAuthDestinationFact redirectUri={summary.redirectUri} />
        </OAuthFactList>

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
              ? "Opening sign-in..."
              : "Sign in to continue"}
          </span>
        </Button>
      </CardContent>
    </Card>
  );
}
