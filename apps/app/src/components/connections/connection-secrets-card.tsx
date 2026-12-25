"use client";

import type {
  ConnectionSummaryDto,
  SigningSecretMetadataDto,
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
  Field,
  FieldLabel,
  Input,
} from "@nech/ui";
import { KeyRound, Trash2 } from "lucide-react";
import type * as React from "react";
import type { OutboundSecretMode } from "../../lib/connections-model";
import { formatUtcDateTime } from "../../lib/shared";
import { signingSecretBadgeTone } from "./connections-view-model";

export interface ConnectionSecretsCardProps {
  readonly connection: ConnectionSummaryDto;
  readonly canGiveAccess: boolean;
  readonly secrets: readonly SigningSecretMetadataDto[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly setError: (message: string | null) => void;
  readonly outboundMode: OutboundSecretMode;
  readonly setOutboundMode: (mode: OutboundSecretMode) => void;
  readonly outboundInput: string;
  readonly setOutboundInput: (value: string) => void;
  readonly outboundStatus: string | null;
  readonly setOutboundStatus: (message: string | null) => void;
  readonly inboundInput: string;
  readonly setInboundInput: (value: string) => void;
  readonly submittingTarget: {
    readonly connectionId: string;
    readonly action: "outbound" | "inbound";
  } | null;
  readonly busySecretId: string | null;
  readonly isSecretMintBusy: boolean;
  readonly onSubmitOutbound: (mode: OutboundSecretMode) => Promise<void>;
  readonly onSetInbound: (
    event: React.FormEvent<HTMLFormElement>,
  ) => Promise<void>;
  readonly onRevokeSecret: (secretId: string) => Promise<void>;
}

export function ConnectionSecretsCard({
  connection,
  canGiveAccess,
  secrets,
  loading,
  error,
  setError,
  outboundMode,
  setOutboundMode,
  outboundInput,
  setOutboundInput,
  outboundStatus,
  setOutboundStatus,
  inboundInput,
  setInboundInput,
  submittingTarget,
  busySecretId,
  isSecretMintBusy,
  onSubmitOutbound,
  onSetInbound,
  onRevokeSecret,
}: ConnectionSecretsCardProps): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h3">Signing secrets</CardTitle>
        <CardDescription>
          Metadata only. Ciphertext and plaintext bytes are never exposed after
          creation.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error !== null ? (
          <Alert tone="danger">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {canGiveAccess && connection.status === "active" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-3 rounded-lg border border-edge bg-surface-subtle p-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Outbound webhook signing
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant={
                    outboundMode === "generate" ? "primary" : "secondary"
                  }
                  size="sm"
                  disabled={isSecretMintBusy}
                  onClick={() => {
                    setOutboundMode("generate");
                    setError(null);
                    setOutboundStatus(null);
                  }}
                >
                  <span>Generate secret</span>
                </Button>
                <Button
                  type="button"
                  variant={outboundMode === "import" ? "primary" : "secondary"}
                  size="sm"
                  disabled={isSecretMintBusy}
                  onClick={() => {
                    setOutboundMode("import");
                    setError(null);
                    setOutboundStatus(null);
                  }}
                >
                  <span>Import receiver secret</span>
                </Button>
              </div>
              {outboundStatus !== null ? (
                <p className="text-xs text-ink-secondary">{outboundStatus}</p>
              ) : null}
              {outboundMode === "generate" ? (
                <>
                  <p className="text-xs text-ink-muted">
                    Generate a server-minted{" "}
                    <span className="font-mono">whsec_</span> key for Standard
                    Webhooks signatures.
                  </p>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={isSecretMintBusy}
                    onClick={() => void onSubmitOutbound("generate")}
                  >
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {submittingTarget?.connectionId ===
                        connection.connectionId &&
                      submittingTarget.action === "outbound"
                        ? "Generating..."
                        : "Generate outbound secret"}
                    </span>
                  </Button>
                </>
              ) : (
                <form
                  method="post"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void onSubmitOutbound("import");
                  }}
                  className="space-y-2"
                >
                  <Field name="outbound-import-secret">
                    <FieldLabel htmlFor="outbound-import-secret">
                      Receiver signing secret
                    </FieldLabel>
                    <Input
                      id="outbound-import-secret"
                      type="password"
                      autoComplete="off"
                      value={outboundInput}
                      onChange={(e) => setOutboundInput(e.target.value)}
                      placeholder="whsec_..."
                      disabled={isSecretMintBusy}
                    />
                  </Field>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={isSecretMintBusy}
                  >
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {submittingTarget?.connectionId ===
                        connection.connectionId &&
                      submittingTarget.action === "outbound"
                        ? "Saving..."
                        : "Import outbound secret"}
                    </span>
                  </Button>
                </form>
              )}
            </div>

            <form
              method="post"
              onSubmit={(e) => void onSetInbound(e)}
              className="space-y-2 rounded-lg border border-edge bg-surface-subtle p-3"
            >
              <Field name="inbound-verify-secret">
                <FieldLabel htmlFor="inbound-verify-secret">
                  Inbound verification secret
                </FieldLabel>
                <Input
                  id="inbound-verify-secret"
                  type="password"
                  autoComplete="off"
                  value={inboundInput}
                  onChange={(e) => setInboundInput(e.target.value)}
                  placeholder="whsec_..."
                  disabled={submittingTarget !== null}
                />
              </Field>
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                disabled={submittingTarget !== null}
              >
                <span>Save inbound secret</span>
              </Button>
            </form>
          </div>
        ) : null}

        {loading ? (
          <p className="text-sm text-ink-muted">Loading signing secrets...</p>
        ) : secrets.length === 0 ? (
          <p className="text-sm text-ink-muted">
            No signing secrets configured for this connection.
          </p>
        ) : (
          <ul className="space-y-2">
            {secrets.map((secret) => (
              <li
                key={secret.secretId}
                data-testid={`secret-row-${secret.secretId}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-edge p-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="neutral">{secret.purpose}</Badge>
                    <Badge tone={signingSecretBadgeTone(secret.status)}>
                      {secret.status}
                    </Badge>
                    <span className="font-mono text-xs text-ink-secondary">
                      v{secret.version}
                    </span>
                  </div>
                  <p className="text-xs text-ink-muted">
                    Created {formatUtcDateTime(secret.createdAt)} · Expires{" "}
                    {secret.expiresAt === null
                      ? "Never"
                      : formatUtcDateTime(secret.expiresAt)}
                  </p>
                </div>
                {secret.revokedAt === null ? (
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    disabled={busySecretId !== null}
                    onClick={() => void onRevokeSecret(secret.secretId)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Revoke secret</span>
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
