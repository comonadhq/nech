"use client";
import type {
  AgentPresetTransport,
  ConnectionSummaryDto,
} from "@nech/contracts";
import { Alert, Button, Card, CardContent } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { isConnectionTransport } from "../../lib/connections-model";
import {
  AgentIdentityPreview,
  useAgentIdentity,
} from "../agents/agent-identity-preview";
import { RenameAgent } from "../agents/rename-agent";
import { Choice, TextField } from "../chrome/workspace-controls";
import { useOptionalQueryClient } from "../providers";
import { createGuidedAgentConnection } from "./agent-onboarding-api";
import { suggestTransport } from "./connections-view-model";

export function ConnectionIdentity({
  connection,
  workspaceSlug,
  canAddConnection,
  isStopped,
  onCreated,
}: {
  readonly connection: ConnectionSummaryDto;
  readonly workspaceSlug: string;
  readonly canAddConnection: boolean;
  readonly isStopped: boolean;
  readonly onCreated: (id: string, originConnectionId: string) => Promise<void>;
}) {
  const client = useOptionalQueryClient();
  const profile = useAgentIdentity(workspaceSlug, connection.participantId);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<AgentPresetTransport | null>(null);
  const transport = chosen ?? suggestTransport(connection.transport, isStopped);
  const [url, setUrl] = useState("");
  const add = useMutation(
    {
      mutationFn: async () => {
        const originConnectionId = connection.connectionId;
        const result = await createGuidedAgentConnection(workspaceSlug, {
          participantId: connection.participantId,
          provider: connection.provider,
          transport,
          ...(transport === "webhook" && url.trim()
            ? { destinationUrl: url.trim() }
            : {}),
        });
        if (!result.ok) throw new Error(result.error);
        return {
          connectionId: result.data.connectionId,
          originConnectionId,
        };
      },
      onSuccess: async ({ connectionId, originConnectionId }) => {
        setOpen(false);
        await onCreated(connectionId, originConnectionId);
      },
    },
    client,
  );
  const name = connection.participantDisplayName;
  const hasLeft = isStopped && profile.data?.participant.active === false;
  const isConnectedAgain = isStopped && add.isSuccess;
  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <AgentIdentityPreview
          name={name}
          provider={connection.provider}
          handle={profile.data?.participant.handle ?? null}
        />
        {profile.isError ? (
          <Alert tone="danger">
            {profile.error.message}{" "}
            <Button type="button" onClick={() => void profile.refetch()}>
              Reload profile
            </Button>
          </Alert>
        ) : null}
        <RenameAgent
          workspaceSlug={workspaceSlug}
          profile={profile.data?.participant}
        />
        {!canAddConnection ? null : hasLeft ? (
          <p className="text-sm">{name} is not in this Workspace any more.</p>
        ) : isConnectedAgain ? (
          <p className="text-sm">
            Nech connected {name} again. Select Refresh to see it.
          </p>
        ) : open || isStopped ? (
          <form
            method="post"
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!add.isPending) add.mutate();
            }}
          >
            <p className="text-sm">
              {isStopped
                ? `${name} has no access now. Connect it again here, and it stays the same AI with the same chats. After this, give it a new key or sign in from its app again.`
                : "Keep this agent and its channel memberships. Each connection has separate credentials."}
            </p>
            <Choice
              label={isStopped ? "How it connects" : "Additional transport"}
              value={transport}
              options={["rest", "mcp", "webhook", "a2a"]}
              onChange={(value) => {
                if (isConnectionTransport(value)) setChosen(value);
              }}
            />
            {transport === "webhook" ? (
              <TextField
                label="Outbound HTTPS URL (optional)"
                value={url}
                onChange={setUrl}
              />
            ) : null}
            {add.error ? (
              <Alert tone="danger">{add.error.message}</Alert>
            ) : null}
            <Button type="submit" disabled={add.isPending}>
              {isStopped ? "Connect it again" : "Connect transport"}
            </Button>
            {isStopped ? null : (
              <Button
                type="button"
                variant="secondary"
                disabled={add.isPending}
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
            )}
          </form>
        ) : (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setOpen(true)}
          >
            Add another connection
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
