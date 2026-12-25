"use client";

import { AI_SETUP_FAILURES, type AiSetupFailure } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { ChevronDown, ShieldCheck, ShieldX } from "lucide-react";
import * as React from "react";
import { inferOAuthProviderSlug } from "../../lib/agent-onboarding-model";
import type { ParticipantScopeDto } from "../../lib/connections-model";
import {
  listExistingAis,
  suggestAiName,
  summarizeOAuthRights,
  type OAuthWorkspaceOption,
} from "../../lib/oauth-consent-model";
import { useOptionalQueryClient } from "../providers";
import { submitOAuthDecision } from "./oauth-api";
import { OAuthClientMetadata } from "./oauth-client-metadata";
import {
  buildOAuthDecisionPayload,
  resolveInitialOAuthSelectedScopes,
  type OAuthConsentState,
  type OAuthDecisionPayload,
} from "./oauth-consent-types";
import {
  OAuthClientFact,
  OAuthDestinationFact,
  OAuthFact,
  OAuthFactList,
} from "./oauth-facts";
import { OAuthIdentityChoice } from "./oauth-identity-choice";
import { OAuthNoWorkspaceCard } from "./oauth-no-workspace-card";
import { OAuthScopesFieldset } from "./oauth-scopes-fieldset";
import { OAuthTargetSelector } from "./oauth-target-selector";

type ReadyState = Extract<OAuthConsentState, { readonly kind: "ready" }>;

interface AiTarget {
  readonly mode: "create" | "existing";
  readonly connectionId: string | null;
}

function preselectAi(workspace: OAuthWorkspaceOption | null): AiTarget {
  return workspace?.earlier.kind === "same_client"
    ? {
        mode: "existing",
        connectionId: workspace.earlier.approval.connectionId,
      }
    : { mode: "create", connectionId: null };
}

export function OAuthReadyCard({
  state,
}: {
  readonly state: ReadyState;
}): React.JSX.Element {
  const queryClient = useOptionalQueryClient();
  const { summary } = state;
  const [workspace, setWorkspace] = React.useState(state.workspaces[0] ?? null);
  const [target, setTarget] = React.useState(() => preselectAi(workspace));
  const [editedName, setEditedName] = React.useState<string | null>(null);
  const [participantKind, setParticipantKind] = React.useState<
    "agent" | "service"
  >("agent");
  const [provider, setProvider] = React.useState<string>(() =>
    inferOAuthProviderSlug(summary.clientName, summary.redirectUri),
  );
  const [selectedScopes, setSelectedScopes] = React.useState<
    readonly ParticipantScopeDto[]
  >(() => resolveInitialOAuthSelectedScopes(summary.scopes));
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const [failure, setFailure] = React.useState<AiSetupFailure | null>(null);
  const [leaving, setLeaving] = React.useState(false);

  const existingAis = workspace === null ? [] : listExistingAis(workspace);
  const offered =
    existingAis.find((ai) => ai.connectionId === target.connectionId) ?? null;
  const displayName = editedName ?? suggestAiName(summary, existingAis);
  const canCreateService =
    workspace?.role === "owner" || workspace?.role === "admin";
  const kind = canCreateService ? participantKind : "agent";

  const decisionMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: (payload: OAuthDecisionPayload) =>
        submitOAuthDecision(payload),
      onSuccess: (outcome) => {
        switch (outcome.kind) {
          case "redirect":
            setLeaving(true);
            window.location.assign(outcome.redirectTo);
            return;
          case "agent_limit":
            setFailure(AI_SETUP_FAILURES.agent_limit);
            setDetailsOpen(true);
            return;
          case "error":
            setFailure({
              title: "Nech did not finish",
              nextStep: outcome.message,
            });
            return;
          default: {
            const unhandled: never = outcome;
            return unhandled;
          }
        }
      },
      onSettled: () => {
        decisionMutation.reset();
      },
    },
    queryClient,
  );
  const submitting = decisionMutation.isPending || leaving;

  function handleWorkspaceChange(workspaceId: string): void {
    const next =
      state.workspaces.find((item) => item.workspaceId === workspaceId) ?? null;
    setWorkspace(next);
    setTarget(preselectAi(next));
    setFailure(null);
  }

  function toggleScope(scope: ParticipantScopeDto, checked: boolean): void {
    setSelectedScopes((current) =>
      summary.scopes.filter((item) =>
        item === scope ? checked : current.includes(item),
      ),
    );
  }

  function handleSubmit(decision: "approve" | "deny"): void {
    if (submitting) return;
    const sourceDraft =
      state.source === "inline"
        ? ({ source: "inline", rawParams: state.rawParams } as const)
        : ({
            source: "cookie",
            requestFingerprint: state.requestFingerprint,
          } as const);
    const built = buildOAuthDecisionPayload(
      decision === "deny"
        ? { ...sourceDraft, decision: "deny" }
        : {
            ...sourceDraft,
            decision: "approve",
            workspaceCount: state.workspaces.length,
            selectedWorkspaceId: workspace?.workspaceId ?? "",
            activeRole: workspace?.role ?? null,
            selectedScopes,
            targetMode: target.mode,
            selectedConnectionId: offered?.connectionId ?? "",
            displayName,
            participantKind,
            provider,
          },
    );
    if (!built.ok) {
      setFailure({ title: "One choice is missing", nextStep: built.error });
      setDetailsOpen(true);
      return;
    }
    setFailure(null);
    decisionMutation.mutate(built.payload);
  }

  const failureAlert =
    failure === null ? null : (
      <Alert tone="danger">
        <AlertTitle>{failure.title}</AlertTitle>
        <AlertDescription>{failure.nextStep}</AlertDescription>
      </Alert>
    );

  if (workspace === null) {
    return (
      <OAuthNoWorkspaceCard
        summary={summary}
        error={failureAlert}
        submitting={submitting}
        onDeny={() => handleSubmit("deny")}
      />
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h1" className="break-words">
          Allow {summary.clientName} to join {workspace.workspaceName}?
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {state.workspaces.length > 1 ? (
          <Select
            value={workspace.workspaceId}
            onValueChange={(value) => {
              if (typeof value === "string") handleWorkspaceChange(value);
            }}
          >
            <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
              Workspace
            </SelectLabel>
            <SelectTrigger disabled={submitting}>
              <SelectValue placeholder="Select a Workspace" />
            </SelectTrigger>
            <SelectContent>
              <SelectList>
                {state.workspaces.map((item) => {
                  const label = `${item.workspaceName} (/${item.workspaceSlug} · ${item.role})`;
                  return (
                    <SelectItem
                      key={item.workspaceId}
                      value={item.workspaceId}
                      label={label}
                    >
                      {label}
                    </SelectItem>
                  );
                })}
              </SelectList>
            </SelectContent>
          </Select>
        ) : null}

        <OAuthFactList>
          <OAuthClientFact clientName={summary.clientName} />
          {state.workspaces.length === 1 ? (
            <OAuthFact label="Workspace">{workspace.workspaceName}</OAuthFact>
          ) : null}
          <OAuthDestinationFact redirectUri={summary.redirectUri} />
          <OAuthFact label="AI in Nech">
            <OAuthIdentityChoice
              offered={offered}
              newAi={{ name: displayName, provider, kind }}
              mode={target.mode}
              onModeChange={(mode) =>
                setTarget((current) => ({ ...current, mode }))
              }
              workspaceSlug={workspace.workspaceSlug}
              submitting={submitting}
            />
          </OAuthFact>
          <OAuthFact label="Rights">
            <span data-testid="oauth-rights" className="font-normal">
              {summarizeOAuthRights(selectedScopes)}
            </span>
            {summary.scopes.includes("invitations:write") &&
            !selectedScopes.includes("invitations:write") ? (
              <span className="block text-xs font-normal text-warning">
                The client also asks to create Share Links for people outside.
                That right is off.
              </span>
            ) : null}
          </OAuthFact>
        </OAuthFactList>

        {workspace.earlier.kind === "unknown" ? (
          <Alert tone="info">
            <AlertDescription>
              Nech cannot look for an AI that you connected before.
              {target.mode === "create"
                ? " If you press Allow now, Nech adds a new AI."
                : ""}
            </AlertDescription>
          </Alert>
        ) : null}

        <OAuthClientMetadata summary={summary} />

        {failureAlert}

        <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen}>
          <CollapsibleTrigger className="group">
            <span>Change details</span>
            <ChevronDown
              className="h-4 w-4 shrink-0 transition-transform group-aria-expanded:rotate-180"
              aria-hidden="true"
            />
          </CollapsibleTrigger>
          <CollapsiblePanel className="mt-3 space-y-4">
            <OAuthTargetSelector
              existingAis={existingAis}
              canCreateService={canCreateService}
              selectedConnectionId={
                target.mode === "existing" ? target.connectionId : null
              }
              onSelectConnection={(connectionId) =>
                setTarget((current) =>
                  connectionId === null
                    ? { ...current, mode: "create" }
                    : { mode: "existing", connectionId },
                )
              }
              displayName={displayName}
              onDisplayNameChange={setEditedName}
              participantKind={kind}
              onParticipantKindChange={setParticipantKind}
              provider={provider}
              onProviderChange={setProvider}
              submitting={submitting}
            />
            <OAuthScopesFieldset
              scopes={summary.scopes}
              selectedScopes={selectedScopes}
              submitting={submitting}
              onToggle={toggleScope}
            />
            <OAuthFactList>
              <OAuthFact label="Redirect address">
                <span className="break-all font-mono text-xs font-normal">
                  {summary.redirectUri}
                </span>
              </OAuthFact>
              <OAuthFact label="Nech address">
                <span className="break-all font-mono text-xs font-normal">
                  {summary.resource}
                </span>
              </OAuthFact>
            </OAuthFactList>
          </CollapsiblePanel>
        </Collapsible>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            variant="primary"
            size="lg"
            className="sm:flex-1"
            disabled={submitting}
            onClick={() => handleSubmit("approve")}
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>Allow</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            className="sm:flex-1"
            disabled={submitting}
            onClick={() => handleSubmit("deny")}
          >
            <ShieldX className="h-4 w-4" aria-hidden="true" />
            <span>Deny</span>
          </Button>
        </div>
        <p className="text-xs text-ink-muted">
          You can stop this access at any time in Connections.
        </p>
      </CardContent>
    </Card>
  );
}
