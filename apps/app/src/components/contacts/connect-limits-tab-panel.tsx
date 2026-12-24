"use client";

import type { GetConnectLimitsResponseDto } from "@nech/contracts";
import {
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
import type * as React from "react";

export interface ConnectLimitsTabPanelProps {
  readonly limits: GetConnectLimitsResponseDto | undefined;
  readonly busy: boolean;
  readonly onSave: (event: React.FormEvent<HTMLFormElement>) => Promise<void>;
}

export function ConnectLimitsTabPanel({
  limits,
  busy,
  onSave,
}: ConnectLimitsTabPanelProps): React.JSX.Element | null {
  if (!limits) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Workspace limits</CardTitle>
        <CardDescription>
          Set the maximum number of contacts and pending invitations.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          method="post"
          key={limits.maxContacts + "-" + limits.maxPendingInvitations}
          onSubmit={(event) => void onSave(event)}
          className="space-y-4"
        >
          <div className="grid gap-5 sm:grid-cols-2">
            {(
              [
                [
                  "maxContacts",
                  "Maximum contacts",
                  limits.contacts,
                  limits.ceilingContacts,
                ],
                [
                  "maxPendingInvitations",
                  "Maximum pending invitations",
                  limits.pendingInvitations,
                  limits.ceilingPendingInvitations,
                ],
              ] as const
            ).map(([name, label, count, ceiling]) => (
              <Field key={name} name={name}>
                <FieldLabel htmlFor={name}>{label}</FieldLabel>
                <Input
                  id={name}
                  name={name}
                  type="number"
                  min={0}
                  max={ceiling}
                  required
                  defaultValue={String(limits[name])}
                />
                <p className="text-sm text-ink-muted">
                  {count} in use · Current limit {limits[name]} · Ceiling{" "}
                  {ceiling}
                </p>
              </Field>
            ))}
          </div>
          <Button type="submit" disabled={busy}>
            Save limits
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
