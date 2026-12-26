"use client";

import { Alert, Button } from "@nech/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as React from "react";
import { isAmbiguousSubmissionStatus } from "../../lib/m4-client-model";
import {
  endedText,
  permissionText,
  type AnswerPermission,
} from "../knowledge/pending-answer-text";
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
  const [ended, setEnded] = React.useState<AnswerPermission | null>(null);
  const endedRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (ended !== null) endedRef.current?.focus();
  }, [ended]);
  const ending = useMutation(
    {
      mutationFn: ({ id }: AnswerPermission) =>
        submitPermissionEnd(workspace.slug, id),
      onMutate: () => setEnded(null),
      onSuccess: async (result, item) => {
        await client.invalidateQueries({ queryKey });
        if (result.ok) setEnded(item);
      },
    },
    client,
  );
  const failure =
    ending.data === undefined || ending.data.ok
      ? null
      : isAmbiguousSubmissionStatus(ending.data.status)
        ? "The result is unknown. Press End again."
        : `Nech did not end this. ${agentName} still answers here.`;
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
  if (items.length === 0 && ended === null) return null;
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
                onClick={() => ending.mutate(item)}
              >
                End
              </Button>
              {failure !== null && ending.variables?.id === item.id ? (
                <Alert tone="danger" className="basis-full">
                  {failure}
                </Alert>
              ) : null}
            </li>
          );
        })}
      </ul>
      {ended === null ? null : (
        <div ref={endedRef} tabIndex={-1}>
          <Alert tone="info">
            {endedText({
              agentName,
              ended,
              left: items,
              workspaceName: workspace.name,
            })}
          </Alert>
        </div>
      )}
      {query.isError ? (
        <Alert tone="danger">
          Nech could not load this list again. It can be old.{" "}
          <Button variant="secondary" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </Alert>
      ) : null}
    </section>
  );
}
