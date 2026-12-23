"use client";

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
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
  Separator,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { ShieldCheck, ShieldX } from "lucide-react";
import * as React from "react";
import { inferOAuthProviderSlug } from "../../lib/agent-onboarding-model";
import type { ParticipantScopeDto } from "../../lib/connections-model";
import { useOptionalQueryClient } from "../providers";
import { submitOAuthDecision } from "./oauth-api";
import { OAuthClientMetadata } from "./oauth-client-metadata";
import {
  buildOAuthDecisionPayload,
  resolveInitialOAuthSelectedScopes,
  type OAuthConsentState,
  type OAuthDecisionPayload,
} from "./oauth-consent-types";
import { OAuthScopesFieldset } from "./oauth-scopes-fieldset";
import { OAuthTargetSelector } from "./oauth-target-selector";

type ReadyState = Extract<OAuthConsentState, { readonly kind: "ready" }>;

export function OAuthReadyCard({
  state,
}: {
  readonly state: ReadyState;
}): React.JSX.Element {
  const queryClient = useOptionalQueryClient();
  const initialWorkspace = state.workspaces[0] ?? null;
  const [selectedWorkspaceId, setSelectedWorkspaceId] = React.useState(
    initialWorkspace?.workspaceId ?? "",
  );
  const [targetMode, setTargetMode] = React.useState<"create" | "existing">(
    "create",
  );
  const [selectedConnectionId, setSelectedConnectionId] = React.useState(
    initialWorkspace?.mcpConnections[0]?.connectionId ?? "",
  );
  const [displayName, setDisplayName] = React.useState(
    state.summary.clientName,
  );
  const [participantKind, setParticipantKind] = React.useState<
    "agent" | "service"
  >("agent");
  const [provider, setProvider] = React.useState<string>(() =>
    inferOAuthProviderSlug(state.summary.clientName, state.summary.redirectUri),
  );
  const [selectedScopes, setSelectedScopes] = React.useState<
    readonly ParticipantScopeDto[]
  >(() => resolveInitialOAuthSelectedScopes(state.summary.scopes));
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const activeWorkspace =
    state.workspaces.find((item) => item.workspaceId === selectedWorkspaceId) ??
    null;
  const activeCanCreateService =
    activeWorkspace !== null &&
    (activeWorkspace.role === "owner" || activeWorkspace.role === "admin");

  const decisionMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: (payload: OAuthDecisionPayload) =>
        submitOAuthDecision(payload),
      onSuccess: (outcome) => {
        if (outcome.kind === "redirect") {
          window.location.assign(outcome.redirectTo);
        } else {
          setErrorMessage(outcome.message);
        }
      },
      onSettled: () => {
        decisionMutation.reset();
      },
    },
    queryClient,
  );

  function handleWorkspaceChange(nextWorkspaceId: string): void {
    setSelectedWorkspaceId(nextWorkspaceId);
    const nextWs = state.workspaces.find(
      (item) => item.workspaceId === nextWorkspaceId,
    );
    if (nextWs !== undefined && nextWs.role === "member") {
      setParticipantKind("agent");
    }
    if (nextWs !== undefined && nextWs.mcpConnections.length > 0) {
      setTargetMode("create");
      setSelectedConnectionId(nextWs.mcpConnections[0]?.connectionId ?? "");
    } else {
      setTargetMode("create");
      setSelectedConnectionId("");
    }
  }

  function toggleScope(scope: ParticipantScopeDto, checked: boolean): void {
    setSelectedScopes((current) => {
      if (checked) {
        return current.includes(scope) ? current : [...current, scope];
      }
      return current.filter((item) => item !== scope);
    });
  }

  function handleSubmit(decision: "approve" | "deny"): void {
    if (decisionMutation.isPending) return;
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
            selectedWorkspaceId,
            activeRole: activeWorkspace?.role ?? null,
            selectedScopes,
            targetMode,
            selectedConnectionId,
            displayName,
            participantKind,
            provider,
          },
    );
    if (!built.ok) {
      setErrorMessage(built.error);
      return;
    }
    setErrorMessage(null);
    decisionMutation.mutate(built.payload);
  }

  const submitting = decisionMutation.isPending;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle as="h1">Authorize {state.summary.clientName}</CardTitle>
            <CardDescription>
              Review the workspace, connection identity, and MCP scopes before
              granting access.
            </CardDescription>
          </div>
          <Badge tone="accent">PKCE S256</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <dl className="space-y-2 rounded-lg border border-edge bg-surface-subtle p-3 text-xs">
          <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5">
            <dt className="shrink-0 text-ink-muted">MCP resource</dt>
            <dd className="min-w-0 break-all font-mono text-ink">
              {state.summary.resource}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5">
            <dt className="shrink-0 text-ink-muted">Redirect URI</dt>
            <dd className="min-w-0 break-all font-mono text-ink">
              {state.summary.redirectUri}
            </dd>
          </div>
        </dl>

        <OAuthClientMetadata summary={state.summary} />

        {errorMessage !== null ? (
          <Alert tone="danger">
            <AlertTitle>Authorization error</AlertTitle>
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        ) : null}

        {state.workspaces.length === 0 ? (
          <div className="space-y-4">
            <Alert tone="warning">
              <AlertTitle>Workspace membership required</AlertTitle>
              <AlertDescription>
                Your account does not belong to an active workspace yet. Join or
                create a workspace before authorizing MCP connections.
              </AlertDescription>
            </Alert>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              className="w-full"
              disabled={submitting}
              onClick={() => handleSubmit("deny")}
            >
              <ShieldX className="h-4 w-4" aria-hidden="true" />
              <span>{submitting ? "Denying..." : "Deny request"}</span>
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <Select
              value={selectedWorkspaceId}
              onValueChange={(value) => {
                if (typeof value === "string") handleWorkspaceChange(value);
              }}
            >
              <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                Workspace
              </SelectLabel>
              <SelectTrigger disabled={submitting}>
                <SelectValue placeholder="Choose workspace" />
              </SelectTrigger>
              <SelectContent>
                <SelectList>
                  {state.workspaces.map((ws) => {
                    const optionLabel = `${ws.workspaceName} (/${ws.workspaceSlug} · ${ws.role})`;
                    return (
                      <SelectItem
                        key={ws.workspaceId}
                        value={ws.workspaceId}
                        label={optionLabel}
                      >
                        {optionLabel}
                      </SelectItem>
                    );
                  })}
                </SelectList>
              </SelectContent>
            </Select>
            {activeWorkspace !== null && activeWorkspace.role === "member" ? (
              <Alert tone="info">
                <AlertDescription>
                  Active members authorize MCP access for their own agent
                  connections. You can inspect its conversations and revoke
                  tokens at any time.
                </AlertDescription>
              </Alert>
            ) : null}

            <Separator />

            <OAuthTargetSelector
              activeWorkspace={activeWorkspace}
              activeCanCreateService={activeCanCreateService}
              targetMode={targetMode}
              setTargetMode={setTargetMode}
              selectedConnectionId={selectedConnectionId}
              setSelectedConnectionId={setSelectedConnectionId}
              displayName={displayName}
              setDisplayName={setDisplayName}
              participantKind={participantKind}
              setParticipantKind={setParticipantKind}
              provider={provider}
              setProvider={setProvider}
              submitting={submitting}
            />

            <Separator />

            <OAuthScopesFieldset
              scopes={state.summary.scopes}
              selectedScopes={selectedScopes}
              submitting={submitting}
              onToggle={toggleScope}
            />

            <div className="flex flex-col gap-2 pt-2 sm:flex-row">
              <Button
                type="button"
                variant="primary"
                size="lg"
                className="flex-1"
                disabled={submitting}
                onClick={() => handleSubmit("approve")}
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>{submitting ? "Approving..." : "Approve"}</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="lg"
                className="flex-1"
                disabled={submitting}
                onClick={() => handleSubmit("deny")}
              >
                <ShieldX className="h-4 w-4" aria-hidden="true" />
                <span>Deny</span>
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
