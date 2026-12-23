"use client";

import {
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
} from "@nech/ui";
import { Link2, ShieldOff } from "lucide-react";
import type * as React from "react";

export interface ConnectionDestinationCardProps {
  readonly connection: ConnectionSummaryDto;
  readonly editDestinationUrl: string;
  readonly setEditDestinationUrl: (value: string) => void;
  readonly updatingDestination: boolean;
  readonly destinationError: string | null;
  readonly onUpdateDestination: (
    event: React.FormEvent<HTMLFormElement>,
  ) => Promise<void>;
  readonly onOpenRevoke: () => void;
}

export function ConnectionDestinationCard({
  connection,
  editDestinationUrl,
  setEditDestinationUrl,
  updatingDestination,
  destinationError,
  onUpdateDestination,
  onOpenRevoke,
}: ConnectionDestinationCardProps): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle as="h2">{connection.participantDisplayName}</CardTitle>
            <CardDescription className="inline-flex flex-wrap items-center gap-1.5">
              <span>{connection.participantKind}</span>
              <span>·</span>
              <span>{connection.transport}</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <HarnessIcon
                  harness={connection.provider}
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
        <form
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
                disabled={connection.status !== "active" || updatingDestination}
              />
              <Button
                type="submit"
                variant="secondary"
                disabled={connection.status !== "active" || updatingDestination}
              >
                <Link2 className="h-4 w-4" aria-hidden="true" />
                <span>{updatingDestination ? "Saving..." : "Save"}</span>
              </Button>
            </div>
          </Field>
        </form>
      </CardContent>
    </Card>
  );
}
