"use client";

import { AGENT_HARNESS_CATALOG, resolveAgentHarness } from "@nech/contracts";
import {
  Button,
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
import {
  AgentIdentityPreview,
  ExistingAgentPreview,
} from "../agents/agent-identity-preview";
import type * as React from "react";
import type { OAuthWorkspaceOption } from "../../lib/oauth-workspaces";

export interface OAuthTargetSelectorProps {
  readonly activeWorkspace: OAuthWorkspaceOption | null;
  readonly activeCanCreateService: boolean;
  readonly targetMode: "create" | "existing";
  readonly setTargetMode: (mode: "create" | "existing") => void;
  readonly selectedConnectionId: string;
  readonly setSelectedConnectionId: (id: string) => void;
  readonly displayName: string;
  readonly setDisplayName: (value: string) => void;
  readonly participantKind: "agent" | "service";
  readonly setParticipantKind: (kind: "agent" | "service") => void;
  readonly provider: string;
  readonly setProvider: (value: string) => void;
  readonly submitting: boolean;
}

export function OAuthTargetSelector({
  activeWorkspace,
  activeCanCreateService,
  targetMode,
  setTargetMode,
  selectedConnectionId,
  setSelectedConnectionId,
  displayName,
  setDisplayName,
  participantKind,
  setParticipantKind,
  provider,
  setProvider,
  submitting,
}: OAuthTargetSelectorProps): React.JSX.Element {
  const existing = activeWorkspace?.mcpConnections.find(
    (item) => item.connectionId === selectedConnectionId,
  );
  return (
    <div className="space-y-3">
      {existing && activeWorkspace ? (
        <div className="space-y-2">
          <ExistingAgentPreview
            connection={existing}
            workspaceSlug={activeWorkspace.workspaceSlug}
          />
          <p className="text-sm text-ink-muted">
            Reuse connects this client to the same identity and keeps its
            nickname. Manage names in{" "}
            <a
              className="underline"
              href={`/w/${encodeURIComponent(activeWorkspace.workspaceSlug)}/connections`}
              target="_blank"
              rel="noreferrer"
            >
              Connections
            </a>
            .
          </p>
          <Button
            type="button"
            variant="secondary"
            disabled={submitting}
            onClick={() =>
              setTargetMode(targetMode === "existing" ? "create" : "existing")
            }
          >
            {targetMode === "existing"
              ? "Create another agent"
              : "Reuse this identity"}
          </Button>
        </div>
      ) : null}
      <Select
        value={targetMode}
        onValueChange={(value) => {
          if (value === "create" || value === "existing") {
            setTargetMode(value);
          }
        }}
      >
        <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
          MCP connection target
        </SelectLabel>
        <SelectTrigger disabled={submitting}>
          <SelectValue placeholder="Choose connection target" />
        </SelectTrigger>
        <SelectContent>
          <SelectList>
            <SelectItem value="create">Create another agent</SelectItem>
            {activeWorkspace !== null &&
            activeWorkspace.mcpConnections.length > 0 ? (
              <SelectItem value="existing">
                Bind an existing MCP connection
              </SelectItem>
            ) : null}
          </SelectList>
        </SelectContent>
      </Select>

      {targetMode === "existing" &&
      activeWorkspace !== null &&
      activeWorkspace.mcpConnections.length > 0 ? (
        <Select
          value={selectedConnectionId}
          onValueChange={(value) => {
            if (typeof value === "string") setSelectedConnectionId(value);
          }}
        >
          <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
            Existing MCP connection
          </SelectLabel>
          <SelectTrigger disabled={submitting}>
            <SelectValue placeholder="Select MCP connection" />
          </SelectTrigger>
          <SelectContent>
            <SelectList>
              {activeWorkspace.mcpConnections.map((conn) => {
                const providerLabel =
                  resolveAgentHarness(conn.provider)?.displayName ??
                  conn.provider;
                const optionLabel = `${conn.participantDisplayName} (${providerLabel})`;
                return (
                  <SelectItem
                    key={conn.connectionId}
                    value={conn.connectionId}
                    label={optionLabel}
                    leading={
                      <HarnessIcon
                        harness={conn.provider}
                        className="h-3.5 w-3.5"
                      />
                    }
                  >
                    {optionLabel}
                  </SelectItem>
                );
              })}
            </SelectList>
          </SelectContent>
        </Select>
      ) : (
        <div className="space-y-3 rounded-lg border border-edge bg-surface-subtle p-3">
          <Field name="oauth-connection-name">
            <FieldLabel htmlFor="oauth-connection-name">
              Agent nickname
            </FieldLabel>
            <Input
              id="oauth-connection-name"
              value={displayName}
              maxLength={120}
              onChange={(e) => setDisplayName(e.target.value)}
              disabled={submitting}
              placeholder="Claude Code macbook"
            />
          </Field>
          <AgentIdentityPreview
            name={displayName}
            provider={provider}
            kind={activeCanCreateService ? participantKind : "agent"}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              value={activeCanCreateService ? participantKind : "agent"}
              onValueChange={(value) => {
                if (
                  value === "agent" ||
                  (activeCanCreateService && value === "service")
                ) {
                  setParticipantKind(value);
                }
              }}
            >
              <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                Participant kind
              </SelectLabel>
              <SelectTrigger disabled={submitting || !activeCanCreateService}>
                <SelectValue placeholder="Kind" />
              </SelectTrigger>
              <SelectContent>
                <SelectList>
                  <SelectItem value="agent">Agent</SelectItem>
                  {activeCanCreateService ? (
                    <SelectItem value="service">Service</SelectItem>
                  ) : null}
                </SelectList>
              </SelectContent>
            </Select>

            <Select
              value={provider}
              onValueChange={(value) => {
                if (typeof value === "string") setProvider(value);
              }}
            >
              <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                Provider label
              </SelectLabel>
              <SelectTrigger disabled={submitting}>
                <span className="inline-flex min-w-0 items-center gap-2">
                  <HarnessIcon harness={provider} className="h-3.5 w-3.5" />
                  <SelectValue placeholder="Provider" />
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
        </div>
      )}
    </div>
  );
}
