"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";

export interface JoinChannel {
  readonly join: (channel: {
    readonly conversationId: string;
    readonly slug: string;
  }) => void;
  readonly joiningId: string | null;
  readonly error: string | null;
}

export function useJoinChannel(view: WorkspaceShellView): JoinChannel {
  const router = useRouter();
  const queryClient = useQueryClient();
  const encodedSlug = encodeURIComponent(view.workspace.slug);
  const [joinError, setJoinError] = React.useState<string | null>(null);
  const joinChannelMutation = useMutation({
    mutationFn: async (input: {
      readonly conversationId: string;
      readonly slug: string;
    }) => {
      setJoinError(null);
      let response: Response;
      try {
        response = await fetchWorkspaceApi(
          `/api/workspaces/${encodedSlug}/channels/join`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              [EXPECTED_WORKSPACE_ID_HEADER]: view.workspace.id,
            },
            body: JSON.stringify({ conversationId: input.conversationId }),
          },
        );
      } catch {
        throw new Error("Network error while joining channel.");
      }
      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(readApiError(payload, "Unable to join channel."));
      }
      return input.slug;
    },
    onSuccess: async (slug) => {
      setJoinError(null);
      await queryClient.invalidateQueries({
        queryKey: ["workspace-shell", view.workspace.id],
      });
      router.push(`/w/${encodedSlug}/channels/${encodeURIComponent(slug)}`);
    },
    onError: (err) => {
      setJoinError(
        err instanceof Error
          ? err.message
          : "Network error while joining channel.",
      );
    },
  });

  return {
    join: joinChannelMutation.mutate,
    joiningId: joinChannelMutation.isPending
      ? joinChannelMutation.variables.conversationId
      : null,
    error: joinError,
  };
}
