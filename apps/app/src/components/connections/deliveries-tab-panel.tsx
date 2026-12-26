"use client";

import type {
  AccessCaller,
  ConnectionSummaryDto,
  DeliverySummaryDto,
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
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
  Separator,
} from "@nech/ui";
import { RefreshCw, RotateCw, ShieldAlert } from "lucide-react";
import type * as React from "react";
import {
  resolveConnectionAccess,
  resolveRedriveAccess,
  type ConnectionPerson,
} from "../../lib/connection-access-model";
import type { DeliveryStatusFilter } from "../../lib/connections-model";
import { formatUtcDateTime } from "../../lib/shared";
import { deliveryBadgeTone } from "./connections-view-model";

export interface DeliveriesTabPanelProps {
  readonly viewer: AccessCaller;
  readonly people: readonly ConnectionPerson[];
  readonly connections: readonly ConnectionSummaryDto[];
  readonly connectionById: ReadonlyMap<string, ConnectionSummaryDto>;
  readonly filteredBatchConnection: ConnectionSummaryDto | null;
  readonly deliveryStatusFilter: DeliveryStatusFilter;
  readonly deliveryConnectionFilter: string;
  readonly onStatusFilterChange: (next: string) => void;
  readonly onConnectionFilterChange: (next: string) => void;
  readonly deliveries: readonly DeliverySummaryDto[];
  readonly loadingDeliveries: boolean;
  readonly deliveriesHasMore: boolean;
  readonly deliveriesError: string | null;
  readonly redriveSummary: string | null;
  readonly redrivingKey: string | null;
  readonly onReload: () => void;
  readonly onLoadMore: () => void;
  readonly onRedriveSingle: (deliveryId: string) => Promise<void>;
  readonly onRedriveBatch: (connectionId: string) => Promise<void>;
}

export function DeliveriesTabPanel(
  props: DeliveriesTabPanelProps,
): React.JSX.Element {
  const filtered = props.filteredBatchConnection;
  const filteredAccess =
    filtered === null
      ? null
      : resolveConnectionAccess(props.viewer, filtered, props.people);
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Wake-ups that Nech sent to a webhook</CardTitle>
        <CardDescription>
          Nech wakes an AI with a webhook for a new message. This list says
          which wake-ups failed and why, and you can send them again.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <Select
              value={props.deliveryStatusFilter}
              onValueChange={(value) => {
                if (typeof value === "string")
                  props.onStatusFilterChange(value);
              }}
            >
              <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                Delivery status
              </SelectLabel>
              <SelectTrigger>
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectList>
                  <SelectItem value="dead_letter">Dead letter</SelectItem>
                  <SelectItem value="all">All statuses</SelectItem>
                  <SelectItem value="pending">Pending</SelectItem>
                  <SelectItem value="leased">Leased</SelectItem>
                  <SelectItem value="sent">Sent</SelectItem>
                </SelectList>
              </SelectContent>
            </Select>
          </div>

          <div>
            <Select
              value={props.deliveryConnectionFilter}
              onValueChange={(value) => {
                if (typeof value === "string")
                  props.onConnectionFilterChange(value);
              }}
            >
              <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                Connection filter
              </SelectLabel>
              <SelectTrigger>
                <SelectValue placeholder="All connections" />
              </SelectTrigger>
              <SelectContent>
                <SelectList>
                  <SelectItem value="all">All connections</SelectItem>
                  {props.connections.map((conn) => {
                    const optionLabel = `${conn.participantDisplayName} (${conn.status})`;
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
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <Button type="button" variant="secondary" onClick={props.onReload}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Reload</span>
            </Button>
            {filtered !== null && filteredAccess?.kind === "permitted" ? (
              <Button
                type="button"
                variant="primary"
                disabled={
                  props.redrivingKey !== null || filtered.status !== "active"
                }
                onClick={() => void props.onRedriveBatch(filtered.connectionId)}
              >
                <RotateCw className="h-4 w-4" aria-hidden="true" />
                <span>Batch redrive</span>
              </Button>
            ) : null}
          </div>
        </div>

        {filteredAccess?.kind === "refused" && filtered?.status === "active" ? (
          <Alert tone="info">
            <AlertDescription>{filteredAccess.explanation}</AlertDescription>
          </Alert>
        ) : null}

        {filtered !== null &&
        (filtered.status !== "active" ||
          filtered.activeOutboundSecretCount === 0) ? (
          <Alert tone="warning" data-testid="redrive-connection-warning">
            <AlertTitle>Connection delivery warning</AlertTitle>
            <AlertDescription>
              {filtered.status !== "active"
                ? "This connection is revoked. Dead-letter deliveries cannot be redriven until an active connection is used."
                : "This connection has zero active outbound signing secrets."}
              {filtered.status === "active" &&
              filteredAccess?.kind === "permitted"
                ? " Generate an outbound signing secret before redriving so deliveries do not dead-letter again."
                : null}
            </AlertDescription>
          </Alert>
        ) : null}

        {props.deliveriesError !== null ? (
          <Alert tone="danger">
            <AlertDescription>{props.deliveriesError}</AlertDescription>
          </Alert>
        ) : null}
        {props.redriveSummary !== null ? (
          <Alert tone="success" data-testid="redrive-summary">
            <AlertDescription>{props.redriveSummary}</AlertDescription>
          </Alert>
        ) : null}

        <Separator />

        {props.loadingDeliveries ? (
          <p className="text-sm text-ink-muted">Loading deliveries...</p>
        ) : props.deliveries.length === 0 ? (
          <p className="text-sm text-ink-muted">
            No deliveries match the selected filter.
          </p>
        ) : (
          <ul className="space-y-2">
            {props.deliveries.map((delivery) => {
              const targetConn = props.connectionById.get(
                delivery.connectionId,
              );
              const warnNoSecret =
                targetConn !== undefined &&
                targetConn.activeOutboundSecretCount === 0;
              const redrive = resolveRedriveAccess(props.viewer, targetConn);
              const connRevoked =
                targetConn !== undefined && targetConn.status !== "active";
              return (
                <li
                  key={delivery.id}
                  data-testid={`delivery-row-${delivery.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-edge p-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={deliveryBadgeTone(delivery.status)}>
                        {delivery.status}
                      </Badge>
                      <span className="break-words text-sm font-medium text-ink">
                        {targetConn?.participantDisplayName ??
                          delivery.connectionId}
                      </span>
                      <span className="font-mono text-xs text-ink-muted">
                        attempts: {delivery.attempts} · gen:{" "}
                        {delivery.redriveGeneration}
                      </span>
                    </div>
                    <p className="break-words font-mono text-xs text-ink-muted">
                      Reason:{" "}
                      {delivery.deadLetterReason ??
                        delivery.lastFailureCode ??
                        "none"}{" "}
                      · Created {formatUtcDateTime(delivery.createdAt)}
                    </p>
                    {delivery.status === "dead_letter" &&
                    (connRevoked || warnNoSecret) ? (
                      <p className="flex items-center gap-1 text-xs text-warning">
                        <ShieldAlert
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        <span>
                          {connRevoked
                            ? "Connection is revoked."
                            : "No active outbound signing secret configured."}
                        </span>
                      </p>
                    ) : null}
                  </div>
                  {delivery.status !== "dead_letter" ? null : redrive.kind ===
                    "permitted" ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={props.redrivingKey !== null || connRevoked}
                      onClick={() => void props.onRedriveSingle(delivery.id)}
                    >
                      <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Redrive</span>
                    </Button>
                  ) : redrive.explanation === null ? null : (
                    <p className="text-xs text-ink-muted">
                      {redrive.explanation}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {props.deliveriesHasMore ? (
          <div className="flex justify-center pt-2">
            <Button
              type="button"
              variant="secondary"
              disabled={props.loadingDeliveries}
              onClick={props.onLoadMore}
            >
              <span>Load older deliveries</span>
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
