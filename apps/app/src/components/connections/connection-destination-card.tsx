"use client";

import {
  AGENT_HARNESS_CATALOG,
  resolveAgentHarness,
  type ConnectionSummaryDto,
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
  HarnessIcon,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@nech/ui";
import { Check, Link2, ShieldOff } from "lucide-react";
import type * as React from "react";

export interface ConnectionDestinationCardProps {
  readonly connection: ConnectionSummaryDto;
  readonly canGiveAccess: boolean;
  readonly editDestinationUrl: string;
  readonly setEditDestinationUrl: (value: string) => void;
  readonly updatingDestination: boolean;
  readonly destinationError: string | null;
  readonly onUpdateDestination: (
    event: React.FormEvent<HTMLFormElement>,
  ) => Promise<void>;
  readonly editProvider?: string | undefined;
  readonly setEditProvider?: ((value: string) => void) | undefined;
  readonly updatingProvider?: boolean | undefined;
  readonly providerError?: string | null | undefined;
  readonly onUpdateProvider?:
    ((event: React.FormEvent<HTMLFormElement>) => Promise<void>) | undefined;
  readonly onOpenRevoke: () => void;
}

export function ConnectionDestinationCard({
  connection,
  canGiveAccess,
  editDestinationUrl,
  setEditDestinationUrl,
  updatingDestination,
  destinationError,
  onUpdateDestination,
  editProvider,
  setEditProvider,
  updatingProvider = false,
  providerError = null,
  onUpdateProvider,
  onOpenRevoke,
}: ConnectionDestinationCardProps): React.JSX.Element {
  const activeProviderValue = editProvider ?? connection.provider;
  const isContactConnection =
    connection.contactId !== undefined && connection.contactId !== null;
  const isInboundProviderLocked =
    (connection.provider === "chatgpt" || connection.provider === "grok") &&
    connection.activeInboundSecretCount > 0;
  const isProviderEditable =
    connection.status === "active" &&
    !isContactConnection &&
    !isInboundProviderLocked;
  const hasCatalogOption = AGENT_HARNESS_CATALOG.some(
    (entry) => entry.slug === activeProviderValue,
  );
  const showProviderEditor =
    canGiveAccess &&
    setEditProvider !== undefined &&
    onUpdateProvider !== undefined &&
    !isContactConnection;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle as="h2" className="[overflow-wrap:anywhere]">
              {connection.participantDisplayName}
            </CardTitle>
            <CardDescription className="inline-flex flex-wrap items-center gap-1.5">
              <span>{connection.participantKind}</span>
              <span>{connection.transport}</span>
              <span className="inline-flex items-center gap-1">
                <HarnessIcon
                  harness={connection.provider}
                  colorMode="brand"
                  className="h-3.5 w-3.5"
                />
                <span>
                  {resolveAgentHarness(connection.provider)?.displayName ??
                    connection.provider}
                </span>
              </span>
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone={connection.status === "active" ? "success" : "danger"}>
              {connection.status}
            </Badge>
            {connection.status === "active" ? (
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={onOpenRevoke}
              >
                <ShieldOff className="h-4 w-4" aria-hidden="true" />
                <span>Revoke connection</span>
              </Button>
            ) : null}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {showProviderEditor ? (
          <form
            method="post"
            onSubmit={(e) => void onUpdateProvider(e)}
            className="space-y-2.5"
          >
            {providerError !== null ? (
              <Alert tone="danger" data-testid="update-provider-error">
                <AlertDescription>{providerError}</AlertDescription>
              </Alert>
            ) : null}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="min-w-0 flex-1">
                <Select
                  value={activeProviderValue}
                  onValueChange={(value) => {
                    if (typeof value === "string") setEditProvider(value);
                  }}
                >
                  <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                    Harness provider
                  </SelectLabel>
                  <SelectTrigger
                    data-testid="edit-provider-select"
                    disabled={!isProviderEditable || updatingProvider}
                  >
                    <span className="inline-flex min-w-0 items-center gap-2">
                      <HarnessIcon
                        harness={activeProviderValue}
                        colorMode="brand"
                        className="h-3.5 w-3.5"
                      />
                      <SelectValue placeholder="Provider" />
                    </span>
                  </SelectTrigger>
                  <SelectContent className="max-h-72 overflow-y-auto">
                    <SelectList>
                      {!hasCatalogOption ? (
                        <SelectItem
                          value={activeProviderValue}
                          label={activeProviderValue}
                          leading={
                            <HarnessIcon
                              harness={activeProviderValue}
                              colorMode="brand"
                              className="h-3.5 w-3.5"
                            />
                          }
                        >
                          {activeProviderValue}
                        </SelectItem>
                      ) : null}
                      {AGENT_HARNESS_CATALOG.map((entry) => (
                        <SelectItem
                          key={entry.slug}
                          value={entry.slug}
                          label={entry.displayName}
                          leading={
                            <HarnessIcon
                              iconId={entry.iconId}
                              colorMode="brand"
                              className="h-3.5 w-3.5"
                            />
                          }
                        >
                          {entry.displayName}
                        </SelectItem>
                      ))}
                    </SelectList>
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="submit"
                variant="secondary"
                data-testid="save-provider-button"
                disabled={
                  !isProviderEditable ||
                  updatingProvider ||
                  activeProviderValue === connection.provider
                }
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>{updatingProvider ? "Saving..." : "Save provider"}</span>
              </Button>
            </div>
            {isInboundProviderLocked ? (
              <p
                data-testid="provider-inbound-lock-note"
                className="text-xs text-ink-muted"
              >
                Provider is locked while an active inbound webhook verification
                secret is attached. Revoke the inbound secret to change the
                provider.
              </p>
            ) : (
              <p className="text-xs text-ink-muted">
                Updating the provider updates the connection icon and badge
                without rotating credentials or dropping active MCP sessions.
              </p>
            )}
          </form>
        ) : null}

        {canGiveAccess ? (
          <form
            method="post"
            onSubmit={(e) => void onUpdateDestination(e)}
            className="space-y-3"
          >
            {destinationError !== null ? (
              <Alert tone="danger" data-testid="update-destination-error">
                <AlertDescription>{destinationError}</AlertDescription>
              </Alert>
            ) : null}
            <Field name="edit-destination-url">
              <FieldLabel htmlFor="edit-destination-url">
                Outbound destination URL
              </FieldLabel>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="edit-destination-url"
                  value={editDestinationUrl}
                  onChange={(e) => setEditDestinationUrl(e.target.value)}
                  placeholder="https://hooks.example.com/nech"
                  disabled={
                    connection.status !== "active" || updatingDestination
                  }
                />
                <Button
                  type="submit"
                  className="shrink-0"
                  variant="secondary"
                  disabled={
                    connection.status !== "active" || updatingDestination
                  }
                >
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                  <span>{updatingDestination ? "Saving..." : "Save"}</span>
                </Button>
              </div>
            </Field>
          </form>
        ) : (
          <p className="break-all text-sm text-ink-muted">
            Webhook address: {connection.destinationUrl ?? "None"}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
