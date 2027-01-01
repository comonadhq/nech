import * as React from "react";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useChatMemory } from "../chat-memory-provider";

export function useListedChats(
  workspaceId: string,
  { channels, directMessages }: WorkspaceShellView,
): void {
  const memory = useChatMemory();
  React.useEffect(() => {
    const chats = [...channels, ...directMessages];
    memory.setChats(
      workspaceId,
      new Set(chats.map(({ conversationId }) => conversationId)),
    );
  }, [memory, workspaceId, channels, directMessages]);
}
