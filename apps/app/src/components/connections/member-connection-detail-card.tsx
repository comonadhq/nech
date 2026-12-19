"use client";

import type {
  ConnectionSummaryDto,
  CredentialSummaryDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Separator,
} from "@nech/ui";
import { KeyRound, ShieldOff, Trash2 } from "lucide-react";
import type * as React from "react";
import { formatUtcDateTime } from "../../lib/shared";
import { memberCredentialStatus } from "./connections-view-model";

export interface MemberConnectionDetailCardProps {
  readonly connections: readonly ConnectionSummaryDto[];
  readonly selectedConnection: ConnectionSummaryDto | null;
  readonly onSelect: (connectionId: string) => void;
  readonly credentials: readonly CredentialSummaryDto[];
  readonly loadingCredentials: boolean;
  readonly credentialsError: string | null;
  readonly revokingConn: boolean;
  readonly revokingCred: boolean;
  readonly onOpenRevokeConn: () => void;
  readonly onSelectRevokeCred: (cred: CredentialSummaryDto) => void;
}

export function MemberConnectionDetailCard({
  connections,
  selectedConnection,
  onSelect,
  credentials,
  loadingCredentials,
  credentialsError,
  revokingConn,
  revokingCred,
  onOpenRevokeConn,
  onSelectRevokeCred,
}: MemberConnectionDetailCardProps): React.JSX.Element {
  return (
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
                      onClick={() => onSelect(conn.connectionId)}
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
                        tone={conn.status === "active" ? "success" : "danger"}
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
                disabled={revokingConn}
                onClick={onOpenRevokeConn}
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

                {loadingCredentials ? (
                  <p className="text-sm text-ink-muted">
                    Loading OAuth credentials...
                  </p>
                ) : credentialsError !== null ? (
                  <Alert tone="danger">
                    <AlertDescription>{credentialsError}</AlertDescription>
                  </Alert>
                ) : credentials.length === 0 ? (
                  <p className="text-sm text-ink-muted">
                    No MCP OAuth tokens issued for this connection yet.
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {credentials.map((cred) => {
                      const status = memberCredentialStatus(cred, Date.now());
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
                              <Badge tone={status.tone}>{status.label}</Badge>
                            </div>
                            <p className="text-xs text-ink-muted">
                              Scopes: {cred.scopes.join(", ")}
                            </p>
                            <p className="text-xs text-ink-muted">
                              Issued {formatUtcDateTime(cred.createdAt)} UTC
                            </p>
                          </div>
                          {cred.revokedAt === null ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={revokingCred}
                              onClick={() => onSelectRevokeCred(cred)}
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
  );
}
