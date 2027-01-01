"use client";

import { useQuery } from "@tanstack/react-query";
import * as React from "react";
import type { LinkedWork } from "../../lib/new-handoff";
import { isInHandsOf } from "../../lib/work-actions";
import { buildWorkQuery, NO_WORK_FILTERS } from "../../lib/work-address";
import { parseReadWorkResponse } from "../../lib/work-doors";
import type { WorkRowDto } from "../../lib/work-words";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { formatConversationName } from "../list-page/conversation-name";
import { readWorkspace } from "../list-page/read-workspace";
import { useOptionalWorkspaceId } from "../providers";

const MANY_ROWS = 200;

export function toLinkedWork(
  {
    itemId,
    title,
    conversation,
  }: Pick<WorkRowDto, "itemId" | "title" | "conversation">,
  view: WorkspaceShellView,
): LinkedWork {
  return {
    id: itemId,
    title,
    goal: null,
    chat: {
      id: conversation.conversationId,
      label: formatConversationName(conversation, view),
      kind: conversation.kind,
    },
  };
}

export function useOwnTasks(view: WorkspaceShellView): readonly LinkedWork[] {
  const workspaceSlug = view.workspace.slug;
  const scope = useOptionalWorkspaceId() ?? workspaceSlug;
  const viewerId = view.viewer.participantId;
  const { data } = useQuery({
    queryKey: ["own-tasks", scope, viewerId],
    retry: false,
    queryFn: ({ signal }) =>
      readWorkspace({
        workspaceSlug,
        path: `work?${buildWorkQuery(
          { ...NO_WORK_FILTERS, holder: viewerId, kind: "request" },
          { needs_you: MANY_ROWS, in_progress: MANY_ROWS, silent: MANY_ROWS },
        )}`,
        parse: parseReadWorkResponse,
        failure: "Unable to read your tasks.",
        signal,
      }),
  });
  return React.useMemo(
    () =>
      (data?.groups ?? [])
        .flatMap(({ rows }) => rows)
        .filter(
          (row) => isInHandsOf(row, viewerId) && !row.conversation.archived,
        )
        .map((row) => toLinkedWork(row, view)),
    [data, view, viewerId],
  );
}
