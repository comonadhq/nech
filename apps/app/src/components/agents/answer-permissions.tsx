"use client";

import { Alert, Button } from "@nech/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as React from "react";
import { permissionText } from "../knowledge/pending-answer-text";
import {
  fetchAnswerPermissions,
  submitPermissionEnd,
} from "../knowledge/pending-answers-api";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";

export function AnswerPermissions({
  workspace,
  agentParticipantId,
  agentName,
}: {
  readonly workspace: { readonly slug: string; readonly name: string };
  readonly agentParticipantId: string;
  readonly agentName: string;
}): React.JSX.Element | null {
  const client = useOptionalQueryClient();
  const queryKey = [
    "answer-permissions",
    useOptionalWorkspaceId() ?? workspace.slug,
    agentParticipantId,
  ];
  const query = useQuery(
    {
      queryKey,
      retry: false,
      queryFn: ({ signal }) =>
        fetchAnswerPermissions(workspace.slug, agentParticipantId, signal),
    },
    client,
  );
  const ending = useMutation(
    {
      mutationFn: async (permissionId: string) => {
        const result = await submitPermissionEnd(workspace.slug, permissionId);
        if (!result.ok) throw new Error(result.message);
      },
      onSuccess: () => client.invalidateQueries({ queryKey }),
    },
    client,
  );
  const items = query.data?.items ?? [];
  if (query.isError && items.length === 0)
    return (
      <Alert tone="danger">
        Nech could not load whom {agentName} answers by itself.{" "}
        <Button variant="secondary" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </Alert>
    );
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
              {ending.isError && ending.variables === item.id ? (
                <Alert tone="danger" className="basis-full">
                  Nech did not end this. {agentName} still answers here. Try
                  again.
                </Alert>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
