"use client";

import { useQuery } from "@tanstack/react-query";
import { personOfAi, type PersonOfAi } from "../../lib/conversation-head";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { peopleDirectoryQuery } from "../agents/use-people-directory";
import { useOptionalWorkspaceId } from "../providers";

export function usePersonOfAi({
  workspaceSlug,
  aiId,
  messages,
}: {
  readonly workspaceSlug: string;
  readonly aiId: string | null;
  readonly messages: readonly WebConversationMessage[];
}): PersonOfAi | null {
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const inMessages =
    aiId === null ? null : personOfAi({ aiId, messages, directory: undefined });
  const directory = useQuery({
    ...peopleDirectoryQuery(workspaceSlug, workspaceScope),
    enabled: inMessages?.kind === "not_known",
  });
  return aiId === null
    ? null
    : personOfAi({ aiId, messages, directory: directory.data });
}
