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
import { ArrowRight, KeyRound, LogIn, UserPlus } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { isRecord, readApiError } from "../lib/shared";

export type InviteAcceptViewState =
  | {
      readonly kind: "signed_out";
      readonly rawToken: string;
    }
  | {
      readonly kind: "unavailable";
    }
  | {
      readonly kind: "ready";
      readonly preview: PreviewWorkspaceInviteResponseDto;
      readonly rawToken?: string | undefined;
    };

interface InviteAcceptViewProps {
  readonly state: InviteAcceptViewState;
}

function formatUtcExpiry(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    hour12: false,
  }).format(date);
}

export function InviteAcceptView({
  state,
}: InviteAcceptViewProps): React.JSX.Element {
  const [displayName, setDisplayName] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [alreadyMemberSlug, setAlreadyMemberSlug] = React.useState<
    string | null
  >(null);

  async function handleSignedOutContinue(
    mode: "signin" | "signup",
  ): Promise<void> {
    if (state.kind !== "signed_out" || submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const response = await fetch("/api/invites/pending", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ token: state.rawToken, mode }),
      });
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(
          readApiError(payload, "Unable to prepare sign-in continuation."),
        );
        return;
      }
      const target =
        isRecord(payload) && typeof payload.redirectTo === "string"
          ? payload.redirectTo
          : "/login?next=%2Finvite%2Fcontinue";
      window.location.assign(target);
    } catch {
      setErrorMessage("Network error while preparing sign-in.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRedeem(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (state.kind !== "ready" || submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    setAlreadyMemberSlug(null);

    try {
      const trimmedName = displayName.trim();
      const response = await fetch("/api/invites/redeem", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          ...(state.rawToken !== undefined ? { token: state.rawToken } : {}),
          ...(trimmedName !== "" ? { displayName: trimmedName } : {}),
        }),
      });
      if (response.status === 401) {
        window.location.assign("/login?next=%2Finvite%2Fcontinue");
        return;
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        if (response.status === 409) {
          setAlreadyMemberSlug(state.preview.workspaceSlug);
        }
        setErrorMessage(
          readApiError(payload, "Unable to redeem this workspace invite."),
        );
        return;
      }
      const slug =
        isRecord(payload) && typeof payload.workspaceSlug === "string"
          ? payload.workspaceSlug
          : state.preview.workspaceSlug;
      window.location.assign(`/w/${encodeURIComponent(slug)}`);
    } catch {
      setErrorMessage("Network error while joining workspace.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent text-accent-ink shadow-card">
            <KeyRound className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="text-sm font-semibold uppercase tracking-widest text-accent">
            Nech Workspace Invite
          </p>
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
                onClick={() => void handleSignedOutContinue("signin")}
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
                onClick={() => void handleSignedOutContinue("signup")}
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
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle as="h1">
                    Join {state.preview.workspaceName}
                  </CardTitle>
                  <CardDescription>
                    /{state.preview.workspaceSlug} · expires{" "}
                    {formatUtcExpiry(state.preview.expiresAt)} UTC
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
                    maxLength={160}
                    placeholder="Workspace Member"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    disabled={submitting}
                  />
                </Field>

                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  className="w-full"
                  disabled={submitting}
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
