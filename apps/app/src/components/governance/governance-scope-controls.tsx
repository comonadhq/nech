"use client";

import { Button } from "@nech/ui";
import type * as React from "react";
import { UUID_PATTERN } from "../../lib/return-url";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { Choice, TextField } from "../workspace-chrome";
import {
  participantLabel,
  type GovernanceScope,
} from "./governance-view-model";

export interface GovernanceScopeControlsProps {
  readonly scope: GovernanceScope;
  readonly navigationDisabled: boolean;
  readonly conversationId: string | null;
  readonly participantId: string | undefined;
  readonly request: string;
  readonly setRequest: (value: string) => void;
  readonly channels: WorkspaceShellView["channels"];
  readonly direct: WorkspaceShellView["directMessages"];
  readonly participants: WorkspaceShellView["participants"];
  readonly onNavigate: (
    next: string,
    values?: {
      readonly conversationId?: string;
      readonly participantId?: string;
      readonly requestId?: string;
    },
  ) => void;
}

export function GovernanceScopeControls({
  scope,
  navigationDisabled,
  conversationId,
  participantId,
  request,
  setRequest,
  channels,
  direct,
  participants,
  onNavigate,
}: GovernanceScopeControlsProps): React.JSX.Element {
  return (
    <>
      {scope !== "request" ? (
        <Choice
          label="Conversation"
          disabled={navigationDisabled}
          value={conversationId ?? ""}
          options={[
            ...channels.map((c) => ({
              id: c.conversationId,
              label: c.name,
            })),
            ...direct.map((d) => d.conversationId),
          ]}
          onChange={(id) =>
            onNavigate(scope, {
              conversationId: id,
              ...(participantId && scope === "participant"
                ? { participantId }
                : {}),
            })
          }
        />
      ) : (
        <>
          <TextField
            label="Request ID"
            value={request}
            onChange={setRequest}
            disabled={navigationDisabled}
          />
          <Button
            disabled={!UUID_PATTERN.test(request) || navigationDisabled}
            onClick={() => onNavigate(scope, { requestId: request })}
          >
            Load request
          </Button>
        </>
      )}
      {scope === "participant" ? (
        <Choice
          label="Participant"
          value={participantId ?? ""}
          disabled={navigationDisabled}
          options={participants.map((p) => ({
            id: p.participantId,
            label: participantLabel(p),
          }))}
          onChange={(id) =>
            onNavigate(scope, {
              participantId: id,
              ...(conversationId ? { conversationId } : {}),
            })
          }
        />
      ) : null}
    </>
  );
}
