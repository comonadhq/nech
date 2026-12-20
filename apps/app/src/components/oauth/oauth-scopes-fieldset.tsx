"use client";

import { Badge, Checkbox, Label } from "@nech/ui";
import type * as React from "react";
import type { ParticipantScopeDto } from "../../lib/connections-model";
import { SCOPE_DESCRIPTIONS } from "./oauth-consent-types";

export interface OAuthScopesFieldsetProps {
  readonly scopes: readonly ParticipantScopeDto[];
  readonly selectedScopes: readonly ParticipantScopeDto[];
  readonly submitting: boolean;
  readonly onToggle: (scope: ParticipantScopeDto, checked: boolean) => void;
}

export function OAuthScopesFieldset({
  scopes,
  selectedScopes,
  submitting,
  onToggle,
}: OAuthScopesFieldsetProps): React.JSX.Element {
  return (
    <fieldset className="space-y-2.5">
      <legend className="text-sm font-medium text-ink">
        Granted MCP scopes
      </legend>
      {scopes.map((scope) => {
        const id = `oauth-scope-${scope.replace(":", "-")}`;
        const isChecked = selectedScopes.includes(scope);
        const isRisky = scope === "invitations:write";
        return (
          <div
            key={scope}
            className={
              isRisky
                ? "flex items-start gap-2.5 rounded-lg border border-edge bg-surface-subtle p-2.5"
                : "flex items-start gap-2.5"
            }
          >
            <Checkbox
              id={id}
              checked={isChecked}
              disabled={submitting}
              onCheckedChange={(checked) => onToggle(scope, checked === true)}
            />
            <Label
              htmlFor={id}
              className="flex cursor-pointer flex-col gap-0.5 text-sm font-normal text-ink"
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-semibold">{scope}</span>
                {isRisky ? (
                  <Badge tone="warning" data-testid="oauth-risky-scope-badge">
                    Risky · opt-in
                  </Badge>
                ) : null}
              </span>
              <span className="text-xs text-ink-muted">
                {SCOPE_DESCRIPTIONS[scope]}
              </span>
            </Label>
          </div>
        );
      })}
    </fieldset>
  );
}
