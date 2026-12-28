import { isActiveMemberChannel } from "../../lib/ai-pane-integrations-model";
import { parseOversightListConversationsResponse } from "../../lib/oversight-model";
import { readWorkspace } from "../list-page/read-workspace";

export function readAiChats(
  workspaceSlug: string,
  participantId: string,
  signal: AbortSignal,
  cursor?: string,
) {
  const query = new URLSearchParams({
    agentParticipantId: participantId,
    includeMemberConversations: "true",
    limit: "50",
  });
  if (cursor) query.set("cursor", cursor);
  return readWorkspace({
    workspaceSlug,
    path: "oversight/conversations?" + query,
    parse: parseOversightListConversationsResponse,
    failure: "Unable to read the chats of this AI.",
    signal,
  });
}

export async function readRemainingProjects(
  workspaceSlug: string,
  participantId: string,
  signal: AbortSignal,
  cursor: string,
) {
  const seen = new Set<string>();
  const projects = new Set<string>();
  for (;;) {
    if (seen.has(cursor)) throw new Error("The list of chats did not advance.");
    seen.add(cursor);
    const page = await readAiChats(
      workspaceSlug,
      participantId,
      signal,
      cursor,
    );
    for (const chat of page.conversations)
      if (isActiveMemberChannel(chat)) projects.add(chat.conversationId);
    if (!page.hasMore) return [...projects];
    if (!page.nextCursor) throw new Error("The list of chats is incomplete.");
    cursor = page.nextCursor;
  }
}
