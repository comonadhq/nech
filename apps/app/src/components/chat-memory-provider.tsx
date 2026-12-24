"use client";

import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import {
  createChatMemory,
  type ChatMemory,
  type ChatScope,
  type Draft,
} from "../lib/chat-memory";
import type { Outbox } from "../lib/outbox";
import { sendChatMessage } from "../lib/send-message";

const ChatMemoryContext = React.createContext<ChatMemory | null>(null);

export function ChatMemoryProvider({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const [memory] = React.useState(() =>
    createChatMemory({
      send: sendChatMessage,
      showSent: ({ workspaceId }) =>
        queryClient.invalidateQueries({
          queryKey: ["workspace-shell", workspaceId],
        }),
      leave: () => {
        queryClient.clear();
        window.location.assign("/login");
      },
    }),
  );
  return (
    <ChatMemoryContext.Provider value={memory}>
      {children}
    </ChatMemoryContext.Provider>
  );
}

export function useChatMemory(): ChatMemory {
  const memory = React.useContext(ChatMemoryContext);
  if (memory === null) throw new Error("ChatMemoryProvider is missing");
  return memory;
}

export function useDraft(scope: ChatScope): Draft {
  const memory = useChatMemory();
  const read = () => memory.getDraft(scope);
  return React.useSyncExternalStore(memory.subscribe, read, read);
}

export function useOutbox(scope: ChatScope): Outbox {
  const memory = useChatMemory();
  const read = () => memory.getOutbox(scope);
  return React.useSyncExternalStore(memory.subscribe, read, read);
}
