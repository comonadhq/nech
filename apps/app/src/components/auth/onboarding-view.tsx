"use client";

import {
  formatWorkspaceUrl,
  type HumanWorkspaceMembershipDto,
} from "@nech/contracts";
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
  Separator,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Building2, LogOut, RefreshCw } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { BrandIcon } from "../brand-mark";
import { useOptionalQueryClient } from "../providers";
import { NOT_SIGNED_OUT, submitSignOut } from "./auth-api";
import { CreateWorkspaceForm } from "./create-workspace-form";

export interface OnboardingViewProps {
  readonly email: string | null;
  readonly workspaces: readonly HumanWorkspaceMembershipDto[];
  readonly discoveryError: string | null;
}

export function OnboardingView({
  email,
  workspaces,
  discoveryError,
}: OnboardingViewProps): React.JSX.Element {
  const queryClient = useOptionalQueryClient();
  const [failure, setFailure] = React.useState<
    keyof typeof NOT_SIGNED_OUT | null
  >(null);
  const logoutMutation = useMutation(
    {
      networkMode: "always",
      mutationFn: submitSignOut,
      onSuccess: (outcome) => {
        if (outcome !== "out") {
          setFailure(outcome);
          return;
        }
        queryClient.clear();
        window.location.assign("/login");
      },
    },
    queryClient,
  );

  const signOut = () => {
    if (!logoutMutation.isPending) logoutMutation.mutate();
  };

  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-edge bg-surface">
        <div className="mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-2 px-4 py-2 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <BrandIcon size={32} />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">Nech</p>
              {email !== null ? (
                <p className="truncate text-xs text-ink-muted">{email}</p>
              ) : null}
            </div>
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="shrink-0"
            onClick={signOut}
            disabled={logoutMutation.isPending}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>
              {logoutMutation.isPending ? "Signing out..." : "Sign out"}
            </span>
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
        {failure !== null ? (
          <Alert tone="danger" className="mb-6">
            <AlertTitle>{NOT_SIGNED_OUT[failure].title}</AlertTitle>
            <AlertDescription>{NOT_SIGNED_OUT[failure].text}</AlertDescription>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="mt-3"
              onClick={signOut}
            >
              Try again
            </Button>
          </Alert>
        ) : null}
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
          <section className="space-y-6">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-ink">
                Your Workspaces
              </h1>
              <p className="mt-1 text-sm text-ink-muted">
                Open an existing workspace or create a new workspace with a
                default #general channel.
              </p>
            </div>

            {discoveryError !== null ? (
              <Alert tone="danger">
                <AlertTitle>Unable to load workspaces</AlertTitle>
                <AlertDescription>{discoveryError}</AlertDescription>
                <div className="mt-3">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => window.location.reload()}
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    <span>Retry</span>
                  </Button>
                </div>
              </Alert>
            ) : workspaces.length === 0 ? (
              <Card>
                <CardHeader>
                  <CardTitle>No active workspaces yet</CardTitle>
                  <CardDescription>
                    Create your first workspace on the right or open an invite
                    link from a workspace administrator.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => window.location.reload()}
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    <span>Refresh workspaces</span>
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                {workspaces.map((ws) => (
                  <Card
                    key={ws.workspaceId}
                    className="flex min-w-0 flex-col justify-between overflow-hidden"
                  >
                    <CardHeader>
                      <div className="flex min-w-0 items-start justify-between gap-3">
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent-subtle text-accent">
                            <Building2 className="h-5 w-5" aria-hidden="true" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <h2 className="truncate text-base font-semibold text-ink">
                              {ws.workspaceName}
                            </h2>
                            <p className="truncate font-mono text-xs text-ink-muted">
                              {formatWorkspaceUrl(ws.workspaceSlug)}
                            </p>
                          </div>
                        </div>
                        <Badge tone="accent" className="shrink-0">
                          {ws.role}
                        </Badge>
                      </div>
                    </CardHeader>
                    <Separator />
                    <CardContent className="pt-4">
                      <Button
                        variant="primary"
                        size="md"
                        className="w-full justify-between"
                        render={<Link href={`/w/${ws.workspaceSlug}`} />}
                      >
                        <span>Open workspace</span>
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </section>

          <aside>
            <Card>
              <CardHeader>
                <CardTitle>Create a workspace</CardTitle>
                <CardDescription>
                  Start a new isolated workspace. You become its owner with a
                  default #general channel.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <CreateWorkspaceForm idPrefix="onboarding-ws" />
              </CardContent>
            </Card>
          </aside>
        </div>
      </main>
    </div>
  );
}
