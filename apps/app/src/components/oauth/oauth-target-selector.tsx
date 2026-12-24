"use client";

import { AGENT_HARNESS_CATALOG, resolveAgentHarness } from "@nech/contracts";
import {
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
import type * as React from "react";
import type { ExistingAi } from "../../lib/oauth-consent-model";

const NEW_AI_VALUE = "new";

export interface OAuthTargetSelectorProps {
  readonly existingAis: readonly ExistingAi[];
  readonly canCreateService: boolean;
  readonly selectedConnectionId: string | null;
  readonly onSelectConnection: (connectionId: string | null) => void;
  readonly displayName: string;
  readonly onDisplayNameChange: (value: string) => void;
  readonly participantKind: "agent" | "service";
  readonly onParticipantKindChange: (kind: "agent" | "service") => void;
  readonly provider: string;
  readonly onProviderChange: (value: string) => void;
  readonly submitting: boolean;
}

export function OAuthTargetSelector({
  existingAis,
  canCreateService,
  selectedConnectionId,
  onSelectConnection,
  displayName,
  onDisplayNameChange,
  participantKind,
  onParticipantKindChange,
  provider,
  onProviderChange,
  submitting,
}: OAuthTargetSelectorProps): React.JSX.Element {
  return (
    <div className="space-y-3">
      {existingAis.length > 0 ? (
        <Select
          value={selectedConnectionId ?? NEW_AI_VALUE}
          onValueChange={(value) => {
            if (typeof value === "string") {
              onSelectConnection(value === NEW_AI_VALUE ? null : value);
            }
          }}
        >
          <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
            Use this AI
          </SelectLabel>
          <SelectTrigger disabled={submitting}>
            <SelectValue placeholder="Select an AI" />
          </SelectTrigger>
          <SelectContent className="max-h-72 overflow-y-auto">
            <SelectList>
              <SelectItem value={NEW_AI_VALUE}>A new AI</SelectItem>
              {existingAis.map((ai) => {
                const label = `${ai.name} (${resolveAgentHarness(ai.provider)?.displayName ?? ai.provider})`;
                return (
                  <SelectItem
                    key={ai.connectionId}
                    value={ai.connectionId}
                    label={label}
                    leading={
                      <HarnessIcon
                        harness={ai.provider}
                        className="h-3.5 w-3.5"
                      />
                    }
                  >
                    {label}
                  </SelectItem>
                );
              })}
            </SelectList>
          </SelectContent>
        </Select>
      ) : null}

      {selectedConnectionId === null ? (
        <>
          <Field name="oauth-connection-name">
            <FieldLabel htmlFor="oauth-connection-name">
              Name of the new AI
            </FieldLabel>
            <Input
              id="oauth-connection-name"
              value={displayName}
              maxLength={120}
              onChange={(event) => onDisplayNameChange(event.target.value)}
              disabled={submitting}
              placeholder="Claude Code"
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            {canCreateService ? (
              <Select
                value={participantKind}
                onValueChange={(value) => {
                  if (value === "agent" || value === "service") {
                    onParticipantKindChange(value);
                  }
                }}
              >
                <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                  Kind
                </SelectLabel>
                <SelectTrigger disabled={submitting}>
                  <SelectValue placeholder="Kind" />
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    <SelectItem value="agent">AI</SelectItem>
                    <SelectItem value="service">Service</SelectItem>
                  </SelectList>
                </SelectContent>
              </Select>
            ) : null}

            <Select
              value={provider}
              onValueChange={(value) => {
                if (typeof value === "string") onProviderChange(value);
              }}
            >
              <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                Label
              </SelectLabel>
              <SelectTrigger disabled={submitting}>
                <span className="inline-flex min-w-0 items-center gap-2">
                  <HarnessIcon harness={provider} className="h-3.5 w-3.5" />
                  <SelectValue placeholder="Label" />
                </span>
              </SelectTrigger>
              <SelectContent className="max-h-72 overflow-y-auto">
                <SelectList>
                  {AGENT_HARNESS_CATALOG.map((entry) => (
                    <SelectItem
                      key={entry.slug}
                      value={entry.slug}
                      label={entry.displayName}
                      leading={
                        <HarnessIcon
                          iconId={entry.iconId}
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
        </>
      ) : null}
    </div>
  );
}
