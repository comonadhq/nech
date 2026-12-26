"use client";

import type { PreviewWorkspaceInviteResponseDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  FieldLabel,
  Input,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, LogIn, UserPlus } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { formatUtcDateTime } from "../../lib/shared";
import { BrandIcon } from "../brand-mark";
import { useOptionalQueryClient } from "../providers";
import { useEarlyText } from "../use-early-text";
import { redeemWorkspaceInvite, submitPendingInvite } from "./auth-api";

export type InviteAcceptViewState =
  | { readonly kind: "signed_out"; readonly rawToken: string }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "ready";
      readonly preview: PreviewWorkspaceInviteResponseDto;
      readonly rawToken?: string | undefined;
      readonly pendingFingerprint?: string | undefined;
    };

export function InviteAcceptView({
  state,
}: {
  readonly state: InviteAcceptViewState;
}): React.JSX.Element {
  const queryClient = useOptionalQueryClient();
  const [displayName, setDisplayName] = useEarlyText("invite-display-name");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [alreadyMemberSlug, setAlreadyMemberSlug] = React.useState<
    string | null
  >(null);
  const [isAnswerFinal, setIsAnswerFinal] = React.useState(false);

  const pendingInviteRef = React.useRef<{
    readonly rawToken: string;
    readonly mode: "signin" | "signup";
  } | null>(null);
  const pendingRedeemRef = React.useRef<{
    readonly rawToken?: string;
    readonly pendingFingerprint?: string;
    readonly displayName: string;
    readonly fallbackSlug: string;
  } | null>(null);

  const pendingMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: async () => {
        const pending = pendingInviteRef.current;
        pendingInviteRef.current = null;
        if (pending === null) {
          return {
            kind: "error" as const,
            message: "Unable to prepare sign-in continuation.",
          };
        }
        return submitPendingInvite(pending.rawToken, pending.mode);
      },
      onSuccess: (outcome) => {
        if (outcome.kind === "redirect") {
          window.location.assign(outcome.url);
        } else {
          setErrorMessage(outcome.message);
        }
      },
      onSettled: () => {
        pendingInviteRef.current = null;
        pendingMutation.reset();
      },
    },
    queryClient,
  );

  const redeemMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: async () => {
        const pending = pendingRedeemRef.current;
        pendingRedeemRef.current = null;
        if (pending === null) {
          return {
            kind: "error" as const,
            message: "Unable to redeem workspace invite.",
          };
        }
        return redeemWorkspaceInvite(pending);
      },
    },
    queryClient,
  );

  const submitting = pendingMutation.isPending || redeemMutation.isPending;

  function handleSignedOutContinue(mode: "signin" | "signup"): void {
    if (state.kind !== "signed_out" || submitting) return;
    setErrorMessage(null);
    pendingInviteRef.current = { rawToken: state.rawToken, mode };
    pendingMutation.mutate();
  }

  async function handleRedeem(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (state.kind !== "ready" || submitting || isAnswerFinal) return;
    setErrorMessage(null);

    pendingRedeemRef.current = {
      ...(state.rawToken !== undefined ? { rawToken: state.rawToken } : {}),
      ...(state.pendingFingerprint !== undefined
        ? { pendingFingerprint: state.pendingFingerprint }
        : {}),
      displayName,
      fallbackSlug: state.preview.workspaceSlug,
    };

    try {
      const outcome = await redeemMutation.mutateAsync();

      switch (outcome.kind) {
        case "unauthenticated":
          window.location.assign("/login?next=%2Finvite%2Fcontinue");
          return;
        case "already-member":
          setIsAnswerFinal(true);
          setAlreadyMemberSlug(state.preview.workspaceSlug);
          setErrorMessage(outcome.message);
          return;
        case "refused":
          setIsAnswerFinal(true);
          setErrorMessage(outcome.message);
          return;
        case "error":
          setErrorMessage(outcome.message);
          return;
        case "joined":
          setIsAnswerFinal(true);
          window.location.assign(`/w/${encodeURIComponent(outcome.slug)}`);
          return;
        default: {
          const unreachable: never = outcome;
          return unreachable;
        }
      }
    } finally {
      pendingRedeemRef.current = null;
      redeemMutation.reset();
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <BrandIcon size={44} />
          <div className="space-y-0.5">
            <p className="text-base font-semibold text-ink">Nech</p>
            <p className="text-xs font-semibold uppercase tracking-widest text-accent">
              Workspace Invite
            </p>
          </div>
        </div>

        {state.kind === "signed_out" ? (
          <Card>
            <CardHeader>
              <CardTitle as="h1">Sign in to review your invite</CardTitle>
              <CardDescription>
                Workspace details are hidden until you sign in or create an
                account. Opening this link does not consume the invite.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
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
                disabled={submitting}
                onClick={() => handleSignedOutContinue("signin")}
              >
                <LogIn className="h-4 w-4" aria-hidden="true" />
                <span>Sign in to continue</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="lg"
                className="w-full"
                disabled={submitting}
                onClick={() => handleSignedOutContinue("signup")}
              >
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                <span>Create account to continue</span>
              </Button>
            </CardContent>
          </Card>
        ) : state.kind === "unavailable" ? (
          <Card>
            <CardHeader>
              <CardTitle as="h1">Invite unavailable</CardTitle>
              <CardDescription>
                This workspace invite is unavailable. It may have expired, been
                revoked, or already been used.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                variant="primary"
                className="w-full"
                render={<Link href="/onboarding" />}
              >
                <span>Go to workspaces</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <CardTitle as="h1">
                    Join {state.preview.workspaceName}
                  </CardTitle>
                  <CardDescription>
                    /{state.preview.workspaceSlug} · expires{" "}
                    {formatUtcDateTime(state.preview.expiresAt)} UTC
                  </CardDescription>
                </div>
                <Badge tone="accent">{state.preview.role}</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {errorMessage !== null ? (
                <Alert tone="danger">
                  <AlertTitle>Could not join workspace</AlertTitle>
                  <AlertDescription>{errorMessage}</AlertDescription>
                  {alreadyMemberSlug !== null ? (
                    <div className="mt-3">
                      <Button
                        variant="secondary"
                        size="sm"
                        render={<Link href={`/w/${alreadyMemberSlug}`} />}
                      >
                        <span>Open workspace</span>
                      </Button>
                    </div>
                  ) : null}
                </Alert>
              ) : null}

              <form
                method="post"
                onSubmit={(e) => void handleRedeem(e)}
                className="space-y-4"
              >
                <Field name="invite-display-name">
                  <FieldLabel htmlFor="invite-display-name">
                    Display name (optional)
                  </FieldLabel>
                  <Input
                    id="invite-display-name"
                    name="displayName"
                    autoComplete="name"
                    maxLength={120}
                    placeholder="Workspace Member"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    disabled={submitting || isAnswerFinal}
                  />
                </Field>

                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  className="w-full"
                  disabled={submitting || isAnswerFinal}
                >
                  <span>{submitting ? "Joining..." : "Join workspace"}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  );
}
