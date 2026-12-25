"use client";

import { Alert, Button } from "@nech/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { permissionText } from "../knowledge/pending-answer-text";
import {
  fetchAnswerPermissions,
  submitPermissionEnd,
} from "../knowledge/pending-answers-api";
import { useOptionalWorkspaceId } from "../providers";

export function AnswerPermissions({
  workspace,
  agentParticipantId,
  agentName,
}: {
  readonly workspace: { readonly slug: string; readonly name: string };
  readonly agentParticipantId: string;
  readonly agentName: string;
}): React.JSX.Element | null {
  const client = useQueryClient();
  const queryKey = [
    "answer-permissions",
    useOptionalWorkspaceId() ?? workspace.slug,
    agentParticipantId,
  ];
  const query = useQuery({
    queryKey,
    retry: false,
    queryFn: ({ signal }) =>
      fetchAnswerPermissions(workspace.slug, agentParticipantId, signal),
  });
  const ending = useMutation({
    mutationFn: async (permissionId: string) => {
      const result = await submitPermissionEnd(workspace.slug, permissionId);
      if (!result.ok) throw new Error(result.message);
    },
    onSuccess: () => client.invalidateQueries({ queryKey }),
  });
  const failure = query.error ?? ending.error;
  if (failure) return <Alert tone="danger">{failure.message}</Alert>;
  const items = query.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <section
      aria-label={`${agentName} answers by itself`}
      className="space-y-2 border-t border-edge pt-3"
    >
      <h3 className="font-medium">{agentName} answers by itself</h3>
      <ul className="space-y-2">
        {items.map((item) => {
          const text = permissionText(item, workspace.name);
          return (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-2 text-sm"
            >
              <span className="break-words">{text}</span>
              <Button
                variant="secondary"
                aria-label={`End: ${text}`}
                disabled={ending.isPending}
                onClick={() => ending.mutate(item.id)}
              >
                End
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
