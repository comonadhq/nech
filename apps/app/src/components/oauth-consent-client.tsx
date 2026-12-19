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
  Checkbox,
  Field,
  FieldLabel,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
  Separator,
} from "@nech/ui";
import {
  ArrowRight,
  KeyRound,
  LogIn,
  ShieldCheck,
  ShieldX,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";
import type { ParticipantScopeDto } from "../lib/connections-model";
import type { PendingOAuthRequestParams } from "../lib/oauth-cookie";
import type { OAuthWorkspaceOption } from "../lib/oauth-workspaces";
import { isRecord, readApiError } from "../lib/shared";

export type { OAuthWorkspaceOption };
export type OAuthAdminWorkspaceOption = OAuthWorkspaceOption;

export interface VerifiedOAuthSummary {
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUri: string;
  readonly resource: string;
  readonly codeChallenge: string;
  readonly scopes: readonly ParticipantScopeDto[];
  readonly state?: string | undefined;
}

export type OAuthConsentState =
  | {
      readonly kind: "invalid";
      readonly title: string;
      readonly message: string;
    }
  | {
      readonly kind: "signed_out";
      readonly summary: VerifiedOAuthSummary;
      readonly rawParams: PendingOAuthRequestParams;
    }
  | {
      readonly kind: "ready";
      readonly source: "inline";
      readonly summary: VerifiedOAuthSummary;
      readonly rawParams: PendingOAuthRequestParams;
      readonly workspaces: readonly OAuthWorkspaceOption[];
    }
  | {
      readonly kind: "ready";
      readonly source: "cookie";
      readonly requestFingerprint: string;
      readonly summary: VerifiedOAuthSummary;
      readonly workspaces: readonly OAuthWorkspaceOption[];
    };

const SCOPE_DESCRIPTIONS: Readonly<Record<ParticipantScopeDto, string>> = {
  "messages:read": "Read accessible channels, threads, and inbox items",
  "messages:send": "Send, edit, and delete messages in joined conversations",
  "channels:write": "Create, update, join, and manage channels",
  "conversations:write": "Open and manage direct messages",
  "requests:read": "List requests and inspect request status and history",
  "requests:write": "Create, accept, respond to, complete, and cancel requests",
  "artefacts:read": "Read workspace artefacts and versions",
  "artefacts:write": "Create and update workspace artefacts",
  "handoffs:read": "Read workspace handoffs",
  "handoffs:write": "Create and manage workspace handoffs",
  "knowledge:read":
    "Discover workspace participant profiles and read knowledge requests",
  "knowledge:write":
    "Update your participant profile and ask, answer, or cancel knowledge requests",
  "memory:read": "Read scoped workspace memories",
  "approvals:read": "Read approval requests and human decisions",
  "approvals:write":
    "Request, cancel, and consume approvals for specific actions",
  "memory:write": "Create and update scoped workspace memories",
};

interface OAuthConsentClientProps {
  readonly state: OAuthConsentState;
}

export function OAuthConsentClient({
  state,
}: OAuthConsentClientProps): React.JSX.Element {
  const initialWorkspace =
    state.kind === "ready" ? (state.workspaces[0] ?? null) : null;
  const [selectedWorkspaceId, setSelectedWorkspaceId] = React.useState(
    initialWorkspace?.workspaceId ?? "",
  );
  const [targetMode, setTargetMode] = React.useState<"create" | "existing">(
    initialWorkspace !== null && initialWorkspace.mcpConnections.length > 0
      ? "existing"
      : "create",
  );
  const [selectedConnectionId, setSelectedConnectionId] = React.useState(
    initialWorkspace?.mcpConnections[0]?.connectionId ?? "",
  );
  const [displayName, setDisplayName] = React.useState(
    state.kind === "ready" ? state.summary.clientName : "",
  );
  const [participantKind, setParticipantKind] = React.useState<
    "agent" | "service"
  >("agent");
  const [provider, setProvider] = React.useState("chatgpt");
  const [selectedScopes, setSelectedScopes] = React.useState<
    readonly ParticipantScopeDto[]
  >(state.kind === "ready" ? [...state.summary.scopes] : []);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const activeWorkspace =
    state.kind === "ready"
      ? (state.workspaces.find(
          (item) => item.workspaceId === selectedWorkspaceId,
        ) ?? null)
      : null;
  const activeCanCreateService =
    activeWorkspace !== null &&
    (activeWorkspace.role === "owner" || activeWorkspace.role === "admin");

  function handleWorkspaceChange(nextWorkspaceId: string): void {
    setSelectedWorkspaceId(nextWorkspaceId);
    if (state.kind !== "ready") return;
    const nextWs = state.workspaces.find(
      (item) => item.workspaceId === nextWorkspaceId,
    );
    if (nextWs !== undefined && nextWs.role === "member") {
      setParticipantKind("agent");
    }
    if (nextWs !== undefined && nextWs.mcpConnections.length > 0) {
      setTargetMode("existing");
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

  async function handleSignedOutContinue(): Promise<void> {
    if (state.kind !== "signed_out" || submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const response = await fetch("/api/oauth/pending", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(state.rawParams),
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
      const redirectTo =
        isRecord(payload) && typeof payload.redirectTo === "string"
          ? payload.redirectTo
          : "/login?next=%2Foauth%2Fcontinue";
      window.location.assign(redirectTo);
    } catch {
      setErrorMessage("Network error while preparing sign-in.");
    } finally {
      setSubmitting(false);
    }
  }

  async function submitDecision(decision: "approve" | "deny"): Promise<void> {
    if (state.kind !== "ready" || submitting) return;
    if (decision === "approve") {
      if (selectedWorkspaceId === "") {
        setErrorMessage("Select an active workspace.");
        return;
      }
      if (selectedScopes.length === 0) {
        setErrorMessage("Select at least one permission scope.");
        return;
      }
      if (targetMode === "existing" && selectedConnectionId === "") {
        setErrorMessage("Select an existing MCP connection.");
        return;
      }
      if (targetMode === "create" && displayName.trim() === "") {
        setErrorMessage("Enter a display name for the new MCP connection.");
        return;
      }
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const effectiveKind = activeCanCreateService ? participantKind : "agent";
      const target =
        targetMode === "existing"
          ? { mode: "existing" as const, connectionId: selectedConnectionId }
          : {
              mode: "create" as const,
              displayName: displayName.trim(),
              participantKind: effectiveKind,
              provider,
            };
      const response = await fetch("/api/oauth/decision", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          decision,
          source: state.source,
          ...(state.source === "inline"
            ? { request: state.rawParams }
            : { requestFingerprint: state.requestFingerprint }),
          ...(decision === "approve"
            ? {
                workspaceId: selectedWorkspaceId,
                scopes: selectedScopes,
                target,
              }
            : {}),
        }),
      });
      if (response.status === 401) {
        if (state.source === "inline") {
          try {
            await fetch("/api/oauth/pending", {
              method: "POST",
              headers: {
                "content-type": "application/json",
                accept: "application/json",
              },
              body: JSON.stringify(state.rawParams),
            });
          } catch {
            void 0;
          }
        }
        window.location.assign("/login?next=%2Foauth%2Fcontinue");
        return;
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(
          readApiError(payload, "Unable to complete OAuth authorization."),
        );
        return;
      }
      if (isRecord(payload) && typeof payload.redirectTo === "string") {
        window.location.assign(payload.redirectTo);
        return;
      }
      setErrorMessage("Missing redirect target from authorization server.");
    } catch {
      setErrorMessage("Network error while submitting authorization decision.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-lg space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent text-accent-ink shadow-card">
            <KeyRound className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="text-sm font-semibold uppercase tracking-widest text-accent">
            Nech MCP OAuth 2.1
          </p>
        </div>

        {state.kind === "invalid" ? (
          <Card>
            <CardHeader>
              <CardTitle as="h1">{state.title}</CardTitle>
              <CardDescription>{state.message}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Alert tone="danger">
                <AlertTitle>Authorization blocked</AlertTitle>
                <AlertDescription>
                  Nech did not redirect because the client request or session
                  could not be verified.
                </AlertDescription>
              </Alert>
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
        ) : state.kind === "signed_out" ? (
          <Card>
            <CardHeader>
              <CardTitle as="h1">
                Sign in to authorize {state.summary.clientName}
              </CardTitle>
              <CardDescription>
                Sign in to an active Nech workspace before granting MCP access.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <dl className="space-y-2 rounded-lg border border-edge bg-surface-subtle p-3 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-muted">Client</dt>
                  <dd className="font-medium text-ink">
                    {state.summary.clientName}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-muted">Target MCP resource</dt>
                  <dd className="truncate font-mono text-ink">
                    {state.summary.resource}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-muted">Requested scopes</dt>
                  <dd className="font-mono text-ink">
                    {state.summary.scopes.join(" ")}
                  </dd>
                </div>
              </dl>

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
                onClick={() => void handleSignedOutContinue()}
              >
                <LogIn className="h-4 w-4" aria-hidden="true" />
                <span>
                  {submitting ? "Preparing sign-in..." : "Sign in to continue"}
                </span>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle as="h1">
                    Authorize {state.summary.clientName}
                  </CardTitle>
                  <CardDescription>
                    Review the workspace, connection identity, and MCP scopes
                    before granting access.
                  </CardDescription>
                </div>
                <Badge tone="accent">PKCE S256</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              <dl className="space-y-2 rounded-lg border border-edge bg-surface-subtle p-3 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-muted">MCP resource</dt>
                  <dd className="truncate font-mono text-ink">
                    {state.summary.resource}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-muted">Redirect URI</dt>
                  <dd className="truncate font-mono text-ink">
                    {state.summary.redirectUri}
                  </dd>
                </div>
              </dl>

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
                      Your account does not belong to an active workspace yet.
                      Join or create a workspace before authorizing MCP
                      connections.
                    </AlertDescription>
                  </Alert>
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => void submitDecision("deny")}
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
                      if (typeof value === "string") {
                        handleWorkspaceChange(value);
                      }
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
                  {activeWorkspace !== null &&
                  activeWorkspace.role === "member" ? (
                    <Alert tone="info">
                      <AlertDescription>
                        Active members authorize MCP access for their own agent
                        connections. You can inspect its conversations and
                        revoke tokens at any time.
                      </AlertDescription>
                    </Alert>
                  ) : null}

                  <Separator />

                  <div className="space-y-3">
                    <Select
                      value={targetMode}
                      onValueChange={(value) => {
                        if (value === "create" || value === "existing") {
                          setTargetMode(value);
                        }
                      }}
                    >
                      <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                        MCP connection target
                      </SelectLabel>
                      <SelectTrigger disabled={submitting}>
                        <SelectValue placeholder="Choose connection target" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectList>
                          <SelectItem value="create">
                            Create a new MCP connection
                          </SelectItem>
                          {activeWorkspace !== null &&
                          activeWorkspace.mcpConnections.length > 0 ? (
                            <SelectItem value="existing">
                              Bind an existing MCP connection
                            </SelectItem>
                          ) : null}
                        </SelectList>
                      </SelectContent>
                    </Select>

                    {targetMode === "existing" &&
                    activeWorkspace !== null &&
                    activeWorkspace.mcpConnections.length > 0 ? (
                      <Select
                        value={selectedConnectionId}
                        onValueChange={(value) => {
                          if (typeof value === "string") {
                            setSelectedConnectionId(value);
                          }
                        }}
                      >
                        <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                          Existing MCP connection
                        </SelectLabel>
                        <SelectTrigger disabled={submitting}>
                          <SelectValue placeholder="Select MCP connection" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectList>
                            {activeWorkspace.mcpConnections.map((conn) => {
                              const optionLabel = `${conn.participantDisplayName} (${conn.provider})`;
                              return (
                                <SelectItem
                                  key={conn.connectionId}
                                  value={conn.connectionId}
                                  label={optionLabel}
                                >
                                  {optionLabel}
                                </SelectItem>
                              );
                            })}
                          </SelectList>
                        </SelectContent>
                      </Select>
                    ) : (
                      <div className="space-y-3 rounded-lg border border-edge bg-surface-subtle p-3">
                        <Field name="oauth-connection-name">
                          <FieldLabel htmlFor="oauth-connection-name">
                            Participant display name
                          </FieldLabel>
                          <Input
                            id="oauth-connection-name"
                            value={displayName}
                            maxLength={120}
                            onChange={(e) => setDisplayName(e.target.value)}
                            disabled={submitting}
                            placeholder="Claude Desktop MCP"
                          />
                        </Field>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Select
                            value={
                              activeCanCreateService ? participantKind : "agent"
                            }
                            onValueChange={(value) => {
                              if (
                                value === "agent" ||
                                (activeCanCreateService && value === "service")
                              ) {
                                setParticipantKind(value);
                              }
                            }}
                          >
                            <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                              Participant kind
                            </SelectLabel>
                            <SelectTrigger
                              disabled={submitting || !activeCanCreateService}
                            >
                              <SelectValue placeholder="Kind" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectList>
                                <SelectItem value="agent">Agent</SelectItem>
                                {activeCanCreateService ? (
                                  <SelectItem value="service">
                                    Service
                                  </SelectItem>
                                ) : null}
                              </SelectList>
                            </SelectContent>
                          </Select>

                          <Select
                            value={provider}
                            onValueChange={(value) => {
                              if (typeof value === "string") {
                                setProvider(value);
                              }
                            }}
                          >
                            <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                              Provider label
                            </SelectLabel>
                            <SelectTrigger disabled={submitting}>
                              <SelectValue placeholder="Provider" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectList>
                                <SelectItem value="chatgpt">chatgpt</SelectItem>
                                <SelectItem value="grok">grok</SelectItem>
                                <SelectItem value="custom">custom</SelectItem>
                              </SelectList>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    )}
                  </div>

                  <Separator />

                  <fieldset className="space-y-2.5">
                    <legend className="text-sm font-medium text-ink">
                      Granted MCP scopes
                    </legend>
                    {state.summary.scopes.map((scope) => {
                      const id = `oauth-scope-${scope.replace(":", "-")}`;
                      const isChecked = selectedScopes.includes(scope);
                      return (
                        <div key={scope} className="flex items-start gap-2.5">
                          <Checkbox
                            id={id}
                            checked={isChecked}
                            disabled={submitting}
                            onCheckedChange={(checked) =>
                              toggleScope(scope, checked === true)
                            }
                          />
                          <Label
                            htmlFor={id}
                            className="flex flex-col gap-0.5 text-sm font-normal text-ink cursor-pointer"
                          >
                            <span className="font-mono text-xs font-semibold">
                              {scope}
                            </span>
                            <span className="text-xs text-ink-muted">
                              {SCOPE_DESCRIPTIONS[scope]}
                            </span>
                          </Label>
                        </div>
                      );
                    })}
                  </fieldset>

                  <div className="flex flex-col gap-2 pt-2 sm:flex-row">
                    <Button
                      type="button"
                      variant="primary"
                      size="lg"
                      className="flex-1"
                      disabled={submitting}
                      onClick={() => void submitDecision("approve")}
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
                      onClick={() => void submitDecision("deny")}
                    >
                      <ShieldX className="h-4 w-4" aria-hidden="true" />
                      <span>Deny</span>
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  );
}
