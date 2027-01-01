import type * as React from "react";
import type { ParticipantScopeDto } from "../../lib/connections-model";
import {
  describeAccessDestination,
  summarizeOAuthRights,
} from "../../lib/oauth-consent-model";

export function OAuthFactList({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <dl className="space-y-3 rounded-lg border border-edge bg-surface-subtle p-3 text-sm">
      {children}
    </dl>
  );
}

export function OAuthFact({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="min-w-0 break-words font-medium text-ink">{children}</dd>
    </div>
  );
}

export function OAuthClientFact({
  clientName,
}: {
  readonly clientName: string;
}): React.JSX.Element {
  return (
    <OAuthFact label="Client that asks">
      {clientName}
      <span className="block text-xs font-normal text-ink-muted">
        The client gave this name. Nech did not verify it.
      </span>
    </OAuthFact>
  );
}

export function OAuthDestinationFact({
  redirectUri,
}: {
  readonly redirectUri: string;
}): React.JSX.Element {
  return (
    <OAuthFact label="Access goes to">
      <span data-testid="oauth-access-destination" className="break-all">
        {describeAccessDestination(redirectUri)}
      </span>
    </OAuthFact>
  );
}

export function OAuthRightsFact({
  requested,
  selected,
}: {
  readonly requested: readonly ParticipantScopeDto[];
  readonly selected: readonly ParticipantScopeDto[];
}): React.JSX.Element {
  return (
    <OAuthFact label="Rights">
      <span data-testid="oauth-rights" className="font-normal">
        {summarizeOAuthRights(selected)}
      </span>
      {selected.includes("channels:write") ? (
        <span className="block text-xs font-normal text-ink-secondary">
          It can join each public channel by itself. To stop this, turn off its
          right for channels in Change details.
        </span>
      ) : null}
      {requested.includes("invitations:write") &&
      !selected.includes("invitations:write") ? (
        <span className="block text-xs font-normal text-warning">
          The client also asks to create Share Links for people outside. That
          right is off.
        </span>
      ) : null}
    </OAuthFact>
  );
}
