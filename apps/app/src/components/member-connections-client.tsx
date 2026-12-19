"use client";

import type {
  ConnectionSummaryDto,
  CredentialSummaryDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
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
  ScrollArea,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
  Separator,
  ShellHeader,
  ShellMain,
  toast,
} from "@nech/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Plus, RefreshCw, ShieldOff, Trash2 } from "lucide-react";
import * as React from "react";
import {
  parseListConnectionsResponse,
  parseListCredentialsResponse,
} from "../lib/connections-model";
import { formatUtcDateTime, readApiError, readJsonSafe } from "../lib/shared";

interface MemberConnectionsClientProps {
  readonly workspaceSlug: string;
  readonly initialConnections: readonly ConnectionSummaryDto[];
}

function credentialStatus(cred: CredentialSummaryDto): {
  readonly label: string;
  readonly tone: "success" | "danger" | "neutral";
} {
  if (cred.revokedAt !== null) {
    return { label: "Revoked", tone: "danger" };
  }
  if (
    cred.expiresAt !== null &&
    new Date(cred.expiresAt).getTime() <= Date.now()
  ) {
    return { label: "Expired", tone: "neutral" };
  }
  return { label: "Active", tone: "success" };
}

export function MemberConnectionsClient({
  workspaceSlug,
  initialConnections,
}: MemberConnectionsClientProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const encodedSlug = encodeURIComponent(workspaceSlug);

  const [selectedConnectionId, setSelectedConnectionId] = React.useState<
    string | null
  >(initialConnections[0]?.connectionId ?? null);
  const [displayName, setDisplayName] = React.useState("");
  const [provider, setProvider] = React.useState("chatgpt");
  const [formError, setFormError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [revokeConnOpen, setRevokeConnOpen] = React.useState(false);
  const [revokeCredTarget, setRevokeCredTarget] =
    React.useState<CredentialSummaryDto | null>(null);

  const connectionsQuery = useQuery<readonly ConnectionSummaryDto[]>({
    queryKey: ["member-connections", workspaceSlug],
    initialData: initialConnections,
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/workspaces/${encodedSlug}/connections`, {
        cache: "no-store",
        headers: { accept: "application/json" },
        signal,
      });
      if (res.status === 401) {
        window.location.assign("/login");
        throw new Error("Session expired.");
      }
      const raw = await readJsonSafe(res);
      if (!res.ok) {
        throw new Error(readApiError(raw, "Unable to load agent connections."));
      }
      const parsed = parseListConnectionsResponse(raw);
      if (parsed === undefined) {
        throw new Error("Invalid connections response.");
      }
      return parsed.connections;
    },
  });

  const connections = connectionsQuery.data ?? [];
  const selectedConnection =
    connections.find((item) => item.connectionId === selectedConnectionId) ??
    connections[0] ??
    null;
  const activeConnectionId = selectedConnection?.connectionId ?? null;

  const credentialsQuery = useQuery<readonly CredentialSummaryDto[]>({
    queryKey: [
      "member-connection-credentials",
      workspaceSlug,
      activeConnectionId,
    ],
    enabled: activeConnectionId !== null,
    queryFn: async ({ signal }) => {
      if (activeConnectionId === null) return [];
      const res = await fetch(
        `/api/workspaces/${encodedSlug}/connections/${encodeURIComponent(activeConnectionId)}/credentials`,
        {
          cache: "no-store",
          headers: { accept: "application/json" },
          signal,
        },
      );
      if (res.status === 401) {
        window.location.assign("/login");
        throw new Error("Session expired.");
      }
      const raw = await readJsonSafe(res);
      if (!res.ok) {
        throw new Error(readApiError(raw, "Unable to load OAuth credentials."));
      }
      const parsed = parseListCredentialsResponse(raw);
      if (parsed === undefined) {
        throw new Error("Invalid credentials response.");
      }
      return parsed.credentials;
    },
  });

  const createMutation = useMutation({
    mutationFn: async (input: {
      readonly displayName: string;
      readonly provider: string;
    }) => {
      const res = await fetch(`/api/workspaces/${encodedSlug}/connections`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          transport: "mcp",
          participantKind: "agent",
          displayName: input.displayName,
          provider: input.provider,
        }),
      });
      if (res.status === 401) {
        window.location.assign("/login");
        throw new Error("Session expired.");
      }
      const raw = await readJsonSafe(res);
      if (!res.ok) {
        throw new Error(
          readApiError(raw, "Unable to create agent connection."),
        );
      }
      return raw;
    },
    onSuccess: async (raw) => {
      setDisplayName("");
      setFormError(null);
      await queryClient.invalidateQueries({
        queryKey: ["member-connections", workspaceSlug],
      });
      await queryClient.invalidateQueries({
        queryKey: ["oversight", workspaceSlug],
      });
      if (
        typeof raw === "object" &&
        raw !== null &&
        "connectionId" in raw &&
        typeof raw.connectionId === "string"
      ) {
        setSelectedConnectionId(raw.connectionId);
      }
      toast.success("MCP agent connection created.");
    },
    onError: (err) => {
      setFormError(
        err instanceof Error
          ? err.message
          : "Unable to create agent connection.",
      );
    },
  });

  const revokeConnectionMutation = useMutation({
    mutationFn: async (connectionId: string) => {
      const res = await fetch(
        `/api/workspaces/${encodedSlug}/connections/${encodeURIComponent(connectionId)}`,
        {
          method: "DELETE",
          headers: { accept: "application/json" },
        },
      );
      if (res.status === 401) {
        window.location.assign("/login");
        throw new Error("Session expired.");
      }
      const raw = await readJsonSafe(res);
      if (!res.ok) {
        throw new Error(
          readApiError(raw, "Unable to revoke agent connection."),
        );
      }
    },
    onSuccess: async () => {
      setRevokeConnOpen(false);
      setActionError(null);
      await queryClient.invalidateQueries({
        queryKey: ["member-connections", workspaceSlug],
      });
      await queryClient.invalidateQueries({
        queryKey: ["member-connection-credentials", workspaceSlug],
      });
      await queryClient.invalidateQueries({
        queryKey: ["oversight", workspaceSlug],
      });
      toast.success("Agent connection revoked.");
    },
    onError: (err) => {
      setRevokeConnOpen(false);
      setActionError(
        err instanceof Error
          ? err.message
          : "Unable to revoke agent connection.",
      );
    },
  });

  const revokeCredentialMutation = useMutation({
    mutationFn: async (input: {
      readonly connectionId: string;
      readonly credentialId: string;
    }) => {
      const res = await fetch(
        `/api/workspaces/${encodedSlug}/connections/${encodeURIComponent(input.connectionId)}/credentials/${encodeURIComponent(input.credentialId)}/revoke`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({}),
        },
      );
      if (res.status === 401) {
        window.location.assign("/login");
        throw new Error("Session expired.");
      }
      const raw = await readJsonSafe(res);
      if (!res.ok) {
        throw new Error(readApiError(raw, "Unable to revoke OAuth token."));
      }
    },
    onSuccess: async () => {
      setRevokeCredTarget(null);
      setActionError(null);
      await queryClient.invalidateQueries({
        queryKey: ["member-connection-credentials", workspaceSlug],
      });
      toast.success("MCP OAuth token revoked.");
    },
    onError: (err) => {
      setRevokeCredTarget(null);
      setActionError(
        err instanceof Error ? err.message : "Unable to revoke OAuth token.",
      );
    },
  });

  function handleCreateSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const trimmed = displayName.trim();
    if (trimmed === "") {
      setFormError("Enter a display name for your agent.");
      return;
    }
    setFormError(null);
    createMutation.mutate({ displayName: trimmed, provider });
  }

  return (
    <ShellMain className="min-h-screen bg-canvas">
      <ShellHeader>
        <div>
          <h1 className="text-lg font-semibold text-ink">
            My Agent Connections
          </h1>
          <p className="text-xs text-ink-muted">
            Create and revoke your own MCP agent connections and OAuth tokens.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            void connectionsQuery.refetch();
            void credentialsQuery.refetch();
          }}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </ShellHeader>

      <ScrollArea className="flex-1 p-6">
        <div className="mx-auto max-w-5xl space-y-6">
          {connectionsQuery.isError ? (
            <Alert tone="danger">
              <AlertTitle>Unable to load connections</AlertTitle>
              <AlertDescription>
                {connectionsQuery.error instanceof Error
                  ? connectionsQuery.error.message
                  : "Connection list request failed."}
              </AlertDescription>
            </Alert>
          ) : null}

          {actionError !== null ? (
            <Alert tone="danger">
              <AlertDescription>{actionError}</AlertDescription>
            </Alert>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle as="h2">Create MCP agent connection</CardTitle>
              <CardDescription>
                Register a personal MCP agent so you can bind it during OAuth
                sign-in and inspect its conversations.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={handleCreateSubmit}
                className="grid gap-4 sm:grid-cols-[1fr_180px_auto] sm:items-end"
              >
                <Field name="member-agent-name">
                  <FieldLabel htmlFor="member-agent-name">
                    Agent display name
                  </FieldLabel>
                  <Input
                    id="member-agent-name"
                    value={displayName}
                    maxLength={120}
                    disabled={createMutation.isPending}
                    placeholder="My Research Agent"
                    onChange={(event) => setDisplayName(event.target.value)}
                  />
                </Field>
                <Select
                  value={provider}
                  onValueChange={(value) => {
                    if (typeof value === "string") setProvider(value);
                  }}
                >
                  <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                    Provider
                  </SelectLabel>
                  <SelectTrigger disabled={createMutation.isPending}>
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
                <Button
                  type="submit"
                  variant="primary"
                  disabled={createMutation.isPending}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {createMutation.isPending
                      ? "Creating..."
                      : "Create agent connection"}
                  </span>
                </Button>
              </form>
              {formError !== null ? (
                <div className="mt-3">
                  <Alert tone="danger">
                    <AlertDescription>{formError}</AlertDescription>
                  </Alert>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
            <Card>
              <CardHeader>
                <CardTitle as="h2">Owned MCP agents</CardTitle>
                <CardDescription>
                  Only MCP agent connections owned by you appear here.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {connections.length === 0 ? (
                  <p className="text-sm text-ink-muted">
                    You have no owned MCP agent connections yet.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {connections.map((conn) => {
                      const selected =
                        conn.connectionId === selectedConnection?.connectionId;
                      return (
                        <li key={conn.connectionId}>
                          <Button
                            type="button"
                            variant={selected ? "secondary" : "ghost"}
                            className="h-auto w-full justify-between px-3 py-2.5 text-left"
                            onClick={() => {
                              setSelectedConnectionId(conn.connectionId);
                              setActionError(null);
                            }}
                          >
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-medium text-ink">
                                {conn.participantDisplayName}
                              </span>
                              <span className="block text-xs text-ink-muted">
                                {conn.transport} · {conn.provider}
                              </span>
                            </span>
                            <Badge
                              tone={
                                conn.status === "active" ? "success" : "danger"
                              }
                            >
                              {conn.status}
                            </Badge>
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <CardTitle as="h2">
                      {selectedConnection !== null
                        ? selectedConnection.participantDisplayName
                        : "Select an agent connection"}
                    </CardTitle>
                    <CardDescription>
                      {selectedConnection !== null
                        ? `MCP agent (${selectedConnection.provider}) created ${formatUtcDateTime(selectedConnection.createdAt)} UTC`
                        : "Choose one of your MCP agent connections to inspect or revoke its tokens."}
                    </CardDescription>
                  </div>
                  {selectedConnection !== null &&
                  selectedConnection.status === "active" ? (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={revokeConnectionMutation.isPending}
                      onClick={() => setRevokeConnOpen(true)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Revoke connection</span>
                    </Button>
                  ) : null}
                </div>
              </CardHeader>

              <CardContent className="space-y-4">
                {selectedConnection === null ? (
                  <p className="text-sm text-ink-muted">
                    Authorize an MCP client or create an agent connection to get
                    started.
                  </p>
                ) : (
                  <>
                    <Separator />
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <KeyRound
                          className="h-4 w-4 text-ink-muted"
                          aria-hidden="true"
                        />
                        <h3 className="text-sm font-semibold text-ink">
                          MCP OAuth tokens
                        </h3>
                      </div>

                      {credentialsQuery.isLoading ? (
                        <p className="text-sm text-ink-muted">
                          Loading OAuth credentials...
                        </p>
                      ) : credentialsQuery.isError ? (
                        <Alert tone="danger">
                          <AlertDescription>
                            {credentialsQuery.error instanceof Error
                              ? credentialsQuery.error.message
                              : "Unable to load credentials."}
                          </AlertDescription>
                        </Alert>
                      ) : (credentialsQuery.data ?? []).length === 0 ? (
                        <p className="text-sm text-ink-muted">
                          No MCP OAuth tokens issued for this connection yet.
                        </p>
                      ) : (
                        <ul className="space-y-2.5">
                          {(credentialsQuery.data ?? []).map((cred) => {
                            const status = credentialStatus(cred);
                            return (
                              <li
                                key={cred.credentialId}
                                data-testid={`member-credential-${cred.credentialId}`}
                                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-edge bg-surface-subtle p-3"
                              >
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-xs font-semibold text-ink">
                                      {cred.tokenPrefix ?? "nech_mcp_"}...
                                      {cred.tokenHint ?? "token"}
                                    </span>
                                    <Badge tone={status.tone}>
                                      {status.label}
                                    </Badge>
                                  </div>
                                  <p className="text-xs text-ink-muted">
                                    Scopes: {cred.scopes.join(", ")}
                                  </p>
                                  <p className="text-xs text-ink-muted">
                                    Issued {formatUtcDateTime(cred.createdAt)}{" "}
                                    UTC
                                  </p>
                                </div>
                                {cred.revokedAt === null ? (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    disabled={
                                      revokeCredentialMutation.isPending
                                    }
                                    onClick={() => setRevokeCredTarget(cred)}
                                  >
                                    <ShieldOff
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    <span>Revoke token</span>
                                  </Button>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </ScrollArea>

      <AlertDialog open={revokeConnOpen} onOpenChange={setRevokeConnOpen}>
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Revoke agent connection?</AlertDialogTitle>
          <AlertDialogDescription>
            Revoking{" "}
            {selectedConnection?.participantDisplayName ?? "this connection"}{" "}
            disconnects its MCP OAuth tokens and refresh tokens immediately.
          </AlertDialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialogClose>Cancel</AlertDialogClose>
            <Button
              type="button"
              variant="danger"
              disabled={
                selectedConnection === null ||
                revokeConnectionMutation.isPending
              }
              onClick={() => {
                if (selectedConnection !== null) {
                  revokeConnectionMutation.mutate(
                    selectedConnection.connectionId,
                  );
                }
              }}
            >
              {revokeConnectionMutation.isPending
                ? "Revoking..."
                : "Confirm revoke"}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={revokeCredTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRevokeCredTarget(null);
        }}
      >
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Revoke MCP OAuth token?</AlertDialogTitle>
          <AlertDialogDescription>
            This revokes token {revokeCredTarget?.tokenPrefix ?? "nech_mcp_"}...
            {revokeCredTarget?.tokenHint ?? ""} and its refresh family
            immediately.
          </AlertDialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialogClose>Cancel</AlertDialogClose>
            <Button
              type="button"
              variant="danger"
              disabled={
                revokeCredTarget === null ||
                selectedConnection === null ||
                revokeCredentialMutation.isPending
              }
              onClick={() => {
                if (revokeCredTarget !== null && selectedConnection !== null) {
                  revokeCredentialMutation.mutate({
                    connectionId: selectedConnection.connectionId,
                    credentialId: revokeCredTarget.credentialId,
                  });
                }
              }}
            >
              {revokeCredentialMutation.isPending
                ? "Revoking..."
                : "Confirm token revoke"}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </ShellMain>
  );
}
