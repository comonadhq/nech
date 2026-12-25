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
import type { ChosenFile } from "../lib/chosen-files";
import {
  createFileSending,
  type FileProgress,
  type FileSending,
} from "../lib/file-sending";
import { browserFileEffects, sendWithFiles } from "../lib/file-upload";
import type { Outbox } from "../lib/outbox";
import { sendChatMessage } from "../lib/send-message";
import { tabPerson } from "../lib/tab-person";

interface ChatStores {
  readonly memory: ChatMemory;
  readonly files: FileSending;
}

const ChatMemoryContext = React.createContext<ChatStores | null>(null);

export function ChatMemoryProvider({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const router = useRouter();
  const routerRef = React.useRef(router);
  routerRef.current = router;
  const [stores] = React.useState((): ChatStores => {
    const files = createFileSending({
      ...browserFileEffects,
      tellNotTakenBack: ({ label }, name) => {
        toast.error(`${name} can still be in ${label}`, {
          description:
            "Nech could not take it back. Look in the Library, and revoke it there.",
          duration: Infinity,
        });
      },
    });
    const memory = createChatMemory({
      send: sendWithFiles(files, sendChatMessage),
      dropFiles: files.takeBack,
      forgetFiles: files.clear,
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
    });
    return { memory, files };
  });
  React.useEffect(() => {
    const askBeforeLoss = (event: BeforeUnloadEvent): void => {
      if (stores.memory.hasUnsentWork() && !tabPerson.isLeaving())
        event.preventDefault();
    };
    window.addEventListener("beforeunload", askBeforeLoss);
    return () => window.removeEventListener("beforeunload", askBeforeLoss);
  }, [stores]);
  return (
    <ChatMemoryContext.Provider value={stores}>
      {children}
    </ChatMemoryContext.Provider>
  );
}

function useChatStores(): ChatStores {
  const stores = React.useContext(ChatMemoryContext);
  if (stores === null) throw new Error("ChatMemoryProvider is missing");
  return stores;
}

export function useChatMemory(): ChatMemory {
  return useChatStores().memory;
}

const NO_PROGRESS: readonly FileProgress[] = [];

export function useFilesProgress(
  files: readonly ChosenFile[],
): readonly FileProgress[] {
  const { files: sending } = useChatStores();
  const last = React.useRef(NO_PROGRESS);
  const read = () => {
    const next = files.map(({ id }) => sending.getProgress(id));
    const isSame =
      next.length === last.current.length &&
      next.every((item, index) => item === last.current[index]);
    if (!isSame) last.current = next;
    return last.current;
  };
  return React.useSyncExternalStore(sending.subscribe, read, read);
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
