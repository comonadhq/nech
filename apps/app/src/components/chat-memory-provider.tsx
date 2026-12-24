"use client";

import { toast } from "@nech/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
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
  const router = useRouter();
  const routerRef = React.useRef(router);
  routerRef.current = router;
  const [memory] = React.useState(() =>
    createChatMemory({
      send: sendChatMessage,
      refreshFeed: ({ workspaceId }) => {
        void queryClient.invalidateQueries({
          queryKey: ["workspace-shell", workspaceId],
        });
      },
      tellFailedElsewhere: ({ label, href }) => {
        toast.error(`A Message to ${label} was not sent`, {
          id: `unsent:${href}`,
          description: "The text waits there with Retry and Delete.",
          duration: Infinity,
          action: {
            label: "Open",
            onAction: () => routerRef.current.push(href),
          },
        });
      },
      forgetFailedElsewhere: ({ href }) => {
        toast.dismiss(`unsent:${href}`);
      },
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
