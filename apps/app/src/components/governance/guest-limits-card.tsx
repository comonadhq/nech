"use client";

import type { GetConnectLimitsResponseDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Card,
  CompactButton,
  CompactInput,
  Label,
} from "@nech/ui";
import * as React from "react";
import {
  showLimits,
  useGuestLimits,
  type GuestLimitName,
} from "./use-guest-limits";

function LimitField({
  name,
  label,
  use,
  value,
  highest,
  isSaving,
  onChange,
}: {
  readonly name: GuestLimitName;
  readonly label: string;
  readonly use: string;
  readonly value: string;
  readonly highest: number;
  readonly isSaving: boolean;
  readonly onChange: (name: GuestLimitName, value: string) => void;
}): React.JSX.Element {
  const id = React.useId();
  return (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <CompactInput
        id={id}
        name={name}
        density="form"
        type="number"
        inputMode="numeric"
        min={0}
        max={highest}
        step={1}
        required
        readOnly={isSaving}
        value={value}
        aria-describedby={`${id}-note`}
        onChange={({ currentTarget }) => onChange(name, currentTarget.value)}
      />
      <p id={`${id}-note`} className="text-xs text-ink-muted">
        {use} You can set 0 to {highest}.
      </p>
    </div>
  );
}

export function GuestLimitsCard({
  workspaceSlug,
  initialLimits,
}: {
  readonly workspaceSlug: string;
  readonly initialLimits: GetConnectLimitsResponseDto | null;
}): React.JSX.Element {
  const { limits, draft, news, isSaving, ...page } = useGuestLimits(
    workspaceSlug,
    initialLimits,
  );
  const shown = limits === undefined ? null : showLimits(limits, draft);
  return (
    <Card className="space-y-4 p-5" data-testid="guest-limits">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">Guests and invite links</h2>
        <p className="text-sm text-ink-secondary">
          A lower limit stops only new guests and new links. What is there now
          stays.
        </p>
      </div>
      {page.hasReadFailed ? (
        <Alert tone="danger" className="grid justify-items-start gap-3">
          <span>
            {limits === undefined
              ? "Nech could not read the limits for guests."
              : "Nech could not read the limits again. The numbers can be old."}
          </span>
          <CompactButton
            variant="secondary"
            size="form"
            onClick={page.readAgain}
          >
            Try again
          </CompactButton>
        </Alert>
      ) : null}
      {limits === undefined || shown === null ? (
        page.hasReadFailed ? null : (
          <p className="text-sm text-ink-secondary">Loading the limits</p>
        )
      ) : (
        <form
          method="post"
          className="space-y-4"
          data-testid="guest-limits-form"
          onSubmit={(event) => {
            event.preventDefault();
            void page.save();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <LimitField
              name="maxContacts"
              label="Most guests"
              use={`${limits.contacts} count now. A guest counts until it leaves or somebody stops its access.`}
              value={shown.maxContacts}
              highest={limits.ceilingContacts}
              isSaving={isSaving}
              onChange={page.change}
            />
            <LimitField
              name="maxPendingInvitations"
              label="Most open links"
              use={`${limits.pendingInvitations} open now in all channels.`}
              value={shown.maxPendingInvitations}
              highest={limits.ceilingPendingInvitations}
              isSaving={isSaving}
              onChange={page.change}
            />
          </div>
          {news === null ? null : (
            <Alert tone={news.isSaved ? "success" : "danger"}>
              <AlertDescription>{news.text}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap gap-2">
            <CompactButton
              type="submit"
              size="form"
              disabled={isSaving || draft === null}
            >
              Save limits
            </CompactButton>
            {draft === null ? null : (
              <CompactButton
                type="button"
                size="form"
                variant="ghost"
                disabled={isSaving}
                onClick={page.discard}
              >
                Discard changes
              </CompactButton>
            )}
          </div>
        </form>
      )}
    </Card>
  );
}
