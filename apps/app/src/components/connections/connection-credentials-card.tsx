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
  Checkbox,
  Label,
} from "@nech/ui";
import { KeyRound, RotateCw, Trash2 } from "lucide-react";
import type * as React from "react";
import {
  ALL_PARTICIPANT_SCOPES,
  type ParticipantScopeDto,
} from "../../lib/connections-model";
import { formatUtcDateTime } from "../../lib/shared";
import {
  canRotateCredential,
  credentialStatusLabel,
} from "./connections-view-model";

export interface ConnectionCredentialsCardProps {
  readonly connection: ConnectionSummaryDto;
  readonly canGiveAccess: boolean;
  readonly credentials: readonly CredentialSummaryDto[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly issueScopes: readonly ParticipantScopeDto[];
  readonly setIssueScopes: React.Dispatch<
    React.SetStateAction<readonly ParticipantScopeDto[]>
  >;
  readonly issuingConnectionId: string | null;
  readonly busyCredentialId: string | null;
  readonly isSecretMintBusy: boolean;
  readonly onIssue: (event: React.FormEvent<HTMLFormElement>) => Promise<void>;
  readonly onRotate: (credentialId: string) => Promise<void>;
  readonly onRevoke: (credentialId: string) => Promise<void>;
}

export function ConnectionCredentialsCard({
  connection,
  canGiveAccess,
  credentials,
  loading,
  error,
  issueScopes,
  setIssueScopes,
  issuingConnectionId,
  busyCredentialId,
  isSecretMintBusy,
  onIssue,
  onRotate,
  onRevoke,
}: ConnectionCredentialsCardProps): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h3">Bearer credentials</CardTitle>
        <CardDescription>
          PAT credentials support overlap rotation. MCP OAuth credentials rotate
          only through OAuth refresh tokens and revoke their entire family
          immediately.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error !== null ? (
          <Alert tone="danger">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {canGiveAccess && connection.status === "active" ? (
          <form
            method="post"
            onSubmit={(e) => void onIssue(e)}
            className="space-y-3 rounded-lg border border-edge bg-surface-subtle p-3"
          >
            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Issue new PAT scopes
              </legend>
              <div className="flex flex-wrap gap-4">
                {ALL_PARTICIPANT_SCOPES.map((scope) => {
                  const id = `pat-scope-${scope.replace(":", "-")}`;
                  const isRisky = scope === "invitations:write";
                  return (
                    <div key={scope} className="flex items-center gap-2">
                      <Checkbox
                        id={id}
                        checked={issueScopes.includes(scope)}
                        disabled={isSecretMintBusy}
                        onCheckedChange={(checked) => {
                          setIssueScopes((current) =>
                            checked === true
                              ? current.includes(scope)
                                ? current
                                : [...current, scope]
                              : current.filter((item) => item !== scope),
                          );
                        }}
                      />
                      <Label
                        htmlFor={id}
                        className="flex cursor-pointer items-center gap-1.5 font-mono text-xs"
                      >
                        <span>{scope}</span>
                        {isRisky ? (
                          <Badge tone="warning">Risky · opt-in</Badge>
                        ) : null}
                      </Label>
                    </div>
                  );
                })}
              </div>
              {issueScopes.includes("invitations:write") ? (
                <Alert
                  tone="warning"
                  data-testid="pat-invitations-write-warning"
                >
                  <AlertDescription className="text-xs">
                    invitations:write allows this internal agent to mint
                    time-limited Share Links on channels you manage. Human
                    approval is always required before guests can read or send.
                  </AlertDescription>
                </Alert>
              ) : null}
            </fieldset>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={isSecretMintBusy}
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>
                {issuingConnectionId === connection.connectionId
                  ? "Issuing..."
                  : "Issue PAT credential"}
              </span>
            </Button>
          </form>
        ) : null}

        {loading ? (
          <p className="text-sm text-ink-muted">Loading credentials...</p>
        ) : credentials.length === 0 ? (
          <p className="text-sm text-ink-muted">
            No bearer credentials recorded for this connection.
          </p>
        ) : (
          <ul className="space-y-2">
            {credentials.map((cred) => {
              const nowMs = Date.now();
              const isMcp = cred.tokenPrefix === "nech_mcp_";
              const status = credentialStatusLabel(cred, nowMs);
              const rotatable =
                canGiveAccess && canRotateCredential(connection, cred, nowMs);
              return (
                <li
                  key={cred.credentialId}
                  data-testid={`credential-row-${cred.credentialId}`}
                  data-token-prefix={cred.tokenPrefix ?? "legacy"}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-edge p-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={isMcp ? "accent" : "neutral"}>
                        {isMcp ? "MCP OAuth" : "PAT"}
                      </Badge>
                      <Badge tone={status.tone}>{status.label}</Badge>
                      <span className="break-all font-mono text-xs text-ink-secondary">
                        {cred.tokenPrefix ?? "nech_"}...
                        {cred.tokenHint ?? "****"}
                      </span>
                    </div>
                    <p className="break-words font-mono text-xs text-ink-muted">
                      Scopes: {cred.scopes.join(" ")}
                    </p>
                    <p className="text-xs text-ink-muted">
                      Created {formatUtcDateTime(cred.createdAt)} · Expires{" "}
                      {cred.expiresAt === null
                        ? "Never"
                        : formatUtcDateTime(cred.expiresAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {rotatable ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={isSecretMintBusy}
                        onClick={() => void onRotate(cred.credentialId)}
                      >
                        <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Rotate</span>
                      </Button>
                    ) : null}
                    {cred.revokedAt === null ? (
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        disabled={busyCredentialId !== null}
                        onClick={() => void onRevoke(cred.credentialId)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isMcp ? "Revoke family" : "Revoke"}</span>
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
