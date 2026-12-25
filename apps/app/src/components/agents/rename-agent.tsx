"use client";
import type { ParticipantProfileDto } from "@nech/contracts";
import { Alert, Button } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { parseGetParticipantResponse } from "../../lib/m5-client-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { TextField } from "../chrome/workspace-controls";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";

export function RenameAgent({
  workspaceSlug,
  profile,
}: {
  readonly workspaceSlug: string;
  readonly profile: ParticipantProfileDto | undefined;
}) {
  const client = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const [draft, setDraft] = useState<{ name: string; revision: number } | null>(
    null,
  );
  const mutation = useMutation(
    {
      mutationFn: async (input: {
        participantId: string;
        displayName: string;
        expectedRevision: number;
      }) => {
        const { participantId, ...body } = input;
        const response = await fetchWorkspaceApi(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/participants/${encodeURIComponent(participantId)}/rename`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
        );
        const data = await readJsonSafe(response);
        if (response.status === 409) {
          await client.invalidateQueries({
            queryKey: ["agent-detail", workspaceScope, participantId],
          });
          throw new Error(
            "This profile changed. Cancel and reopen to review the current name.",
          );
        }
        if (!response.ok || !parseGetParticipantResponse(data))
          throw new Error(readApiError(data, "Unable to rename this agent."));
      },
      onSuccess: async () => {
        setDraft(null);
        await client.invalidateQueries({
          predicate: (query) => query.queryKey[1] === workspaceScope,
        });
      },
    },
    client,
  );
  if (!draft || !profile)
    return (
      <Button
        type="button"
        disabled={!profile || !profile.active}
        variant="secondary"
        onClick={() => {
          if (profile) {
            mutation.reset();
            setDraft({
              name: profile.displayName,
              revision: profile.profileRevision,
            });
          }
        }}
      >
        Rename agent
      </Button>
    );
  return (
    <form
      method="post"
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!mutation.isPending)
          mutation.mutate({
            participantId: profile.participantId,
            displayName: draft.name.trim(),
            expectedRevision: draft.revision,
          });
      }}
    >
      <TextField
        label="Agent nickname"
        value={draft.name}
        onChange={(name) => setDraft({ ...draft, name })}
        disabled={mutation.isPending}
      />
      <p className="text-xs text-ink-muted">
        All connections keep @{profile.handle}, their provider badges and
        credentials.
      </p>
      {mutation.error ? (
        <Alert tone="danger">{mutation.error.message}</Alert>
      ) : null}
      <div className="flex gap-2">
        <Button
          type="submit"
          disabled={
            !draft.name.trim() ||
            Array.from(draft.name.trim()).length > 120 ||
            mutation.isPending
          }
        >
          Save nickname
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={mutation.isPending}
          onClick={() => setDraft(null)}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
