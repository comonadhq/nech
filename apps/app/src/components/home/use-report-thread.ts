"use client";

import type { AgentReportDto } from "@nech/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import type { ReportMessage } from "../../lib/agent-reports-model";
import { buildRichMessageView } from "../../lib/rich-message";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceOrigins } from "../rich-message/use-workspace-origins";
import { fetchThreadPage } from "../thread-page";
import { useWorkspaceEvent } from "../workspace-chrome";

const MAX_THREAD_PAGES = 10;

interface ReportThread {
  readonly messages: readonly WebConversationMessage[];
  readonly isComplete: boolean;
}

async function fetchReportThread(
  workspaceSlug: string,
  conversationId: string,
  threadRootMessageId: string,
  signal: AbortSignal,
): Promise<ReportThread> {
  const messages: WebConversationMessage[] = [];
  let afterSequence: string | undefined;
  for (let page = 0; page < MAX_THREAD_PAGES; page += 1) {
    const result = await fetchThreadPage({
      workspaceSlug,
      conversationId,
      threadRootMessageId,
      afterSequence,
      signal,
    });
    if (!result.ok) throw new Error(result.error);
    if (page === 0) messages.push(result.data.root);
    messages.push(...result.data.replies);
    if (!result.data.hasMore || result.data.nextAfterSequence === null)
      return { messages, isComplete: true };
    afterSequence = result.data.nextAfterSequence;
  }
  return { messages, isComplete: false };
}

export function useReportThread(options: {
  readonly workspaceSlug: string;
  readonly channelSlugs: readonly string[];
  readonly report: AgentReportDto;
}) {
  const { workspaceSlug, channelSlugs, report } = options;
  const { conversationId } = report.conversation;
  const threadRootMessageId = report.rootMessageId;
  const queryClient = useQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const { origins: workspaceOrigins } = useWorkspaceOrigins();
  const thread = useQuery({
    queryKey: ["report-thread", workspaceScope, threadRootMessageId],
    retry: false,
    queryFn: ({ signal }) =>
      fetchReportThread(
        workspaceSlug,
        conversationId,
        threadRootMessageId,
        signal,
      ),
  });
  const refresh = React.useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: ["report-thread", workspaceScope, threadRootMessageId],
      }),
    [queryClient, workspaceScope, threadRootMessageId],
  );
  useWorkspaceEvent(["thread"], () => void refresh(), {
    conversationId,
    threadRootMessageId,
  });

  const messages = thread.data?.messages.map((message): ReportMessage => ({
    message,
    documents: buildRichMessageView({
      cacheId: `${message.id}:${message.revisionCount}`,
      blocks: message.blocks,
      mentions: message.mentions,
      surface: {
        kind: "workspace",
        workspaceSlug,
        workspaceOrigins,
        accessibleChannelSlugs: channelSlugs,
        linkMentions: true,
      },
    }).documents.filter((document) => document !== null),
  }));
  return {
    messages,
    isComplete: thread.data?.isComplete ?? true,
    error: thread.isError ? thread.error.message : "",
    refresh,
  };
}
