"use client";

import { Checkbox, Label } from "@nech/ui";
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
        return (
          <div key={scope} className="flex items-start gap-2.5">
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
              <span className="font-mono text-xs font-semibold">{scope}</span>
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
