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
import { readTexts, writeTexts } from "../lib/kept-texts";
import {
  createLibraryUploads,
  type LibraryState,
  type LibraryUploads,
} from "../lib/library-upload";
import type { Outbox } from "../lib/outbox";
import { sendChatMessage } from "../lib/send-message";
import {
  browserKeptStore,
  createTextKeeper,
  type TextKeeper,
} from "../lib/text-keeper";
import {
  addUnretakenFile,
  fileNoteId,
  type UnretakenFileNote,
} from "../lib/unretaken-file-notes";
import type { AttachableArtefactOption } from "../lib/m4-client-model";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import { useAskBeforeLoss } from "./use-ask-before-loss";

export const UNSENT_MESSAGE_NOTE = "unsent-message";

interface ChatStores {
  readonly memory: ChatMemory;
  readonly files: FileSending;
  readonly library: LibraryUploads;
  readonly keeper: TextKeeper;
}

function describeRefused({
  text,
  files,
}: Pick<Draft, "text" | "files">): string {
  const names = files.map(({ name }) => name).join(", ");
  return [
    "You cannot write there any more.",
    ...(files.length === 0
      ? []
      : [`Your ${files.length === 1 ? "file" : "files"}: ${names}.`]),
    ...(text === "" ? [] : [`Your text: ${text}`]),
  ].join(" ");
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
    const currentHref = (scope: ChatScope): string => {
      const sidebar = queryClient.getQueryData<WorkspaceShellView>([
        "workspace-shell",
        scope.workspaceId,
        "sidebar",
      ]);
      const channel = sidebar?.channels.find(
        ({ conversationId }) => conversationId === scope.conversationId,
      );
      return channel === undefined
        ? scope.href
        : scope.href.replace(
            /\/channels\/[^/?]+/,
            `/channels/${encodeURIComponent(channel.slug)}`,
          );
    };
    const fileNotes = new Map<string, UnretakenFileNote>();
    const files = createFileSending({
      ...browserFileEffects,
      tellNotTakenBack: (scope, file) => {
        const id = fileNoteId(scope);
        const open = fileNotes.get(id);
        const next = addUnretakenFile(open, scope.label, file);
        if (next === open) return;
        fileNotes.set(id, next);
        toast.error(next.title, {
          data: UNSENT_MESSAGE_NOTE,
          id,
          description: next.description,
          duration: Infinity,
          onDismiss: () => fileNotes.delete(id),
        });
      },
    });
    const leave = (): void => {
      queryClient.clear();
      window.location.assign("/login");
    };
    const library = createLibraryUploads({
      upload: browserFileEffects.upload,
      newKey: () => crypto.randomUUID(),
      tellFailure: ({ workspaceId, label, href }, words) => {
        if (window.location.pathname === href) return;
        toast.error(`Look at your upload to ${label}`, {
          id: `library:${workspaceId}`,
          description: words,
          duration: Infinity,
          action: {
            label: "Open",
            onAction: () => routerRef.current.push(href),
          },
        });
      },
      leave,
    });
    const memory: ChatMemory = createChatMemory({
      send: sendWithFiles(files, async (scope, submission) => {
        await keeper.save();
        return sendChatMessage(scope, submission);
      }),
      dropFiles: files.takeBack,
      keepFilesAfterAll: files.keepAfterAll,
      nameFiles: files.name,
      forgetFiles: () => {
        library.clear();
        files.clear();
        for (const id of fileNotes.keys()) toast.dismiss(id);
        keeper.forget();
      },
      refreshFeed: ({ workspaceId }) => {
        void queryClient.invalidateQueries({
          queryKey: ["workspace-shell", workspaceId],
        });
      },
      tellRefused: ({ label }, draft) => {
        const { text, mayHaveArrived } = draft;
        const title = mayHaveArrived
          ? `Nech does not know if your message to ${label} arrived`
          : `Nech did not send your message to ${label}`;
        toast.error(title, {
          data: UNSENT_MESSAGE_NOTE,
          description: describeRefused(draft),
          duration: Infinity,
          ...(text === ""
            ? {}
            : {
                action: {
                  label: "Copy the text",
                  onAction: () => void navigator.clipboard.writeText(text),
                },
              }),
        });
      },
      tellFailedElsewhere: (scope) => {
        const { label, href } = scope;
        toast.error(`A message to ${label} waits for you`, {
          id: `unsent:${href}`,
          description: "Open the chat to see if it went out.",
          duration: Infinity,
          action: {
            label: "Open",
            onAction: () => routerRef.current.push(currentHref(scope)),
          },
        });
      },
      forgetFailedElsewhere: ({ href }) => {
        toast.dismiss(`unsent:${href}`);
      },
      leave,
    });
    const keeper = createTextKeeper({
      store: browserKeptStore,
      takeCopy: () => writeTexts(memory.listTexts()),
      restore: (copy) => memory.restore(readTexts(copy)),
    });
    return { memory, files, library, keeper };
  });
  React.useEffect(() => {
    const { memory, keeper } = stores;
    const endChanges = memory.subscribe(keeper.change);
    const save = () => void keeper.save();
    document.addEventListener("visibilitychange", save);
    window.addEventListener("pagehide", save);
    return () => {
      endChanges();
      document.removeEventListener("visibilitychange", save);
      window.removeEventListener("pagehide", save);
    };
  }, [stores]);
  useAskBeforeLoss(
    () =>
      stores.memory.hasUnsentWork() || stores.library.listUnsent().length > 0,
  );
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

export function useLibraryUploads(): LibraryUploads {
  return useChatStores().library;
}

export function useLibraryState(workspaceId: string): LibraryState {
  const { library } = useChatStores();
  const read = () => library.getState(workspaceId);
  return React.useSyncExternalStore(library.subscribe, read, read);
}

export function useTextKeeper(): TextKeeper {
  return useChatStores().keeper;
}

export function useFreeArtefacts(
  artefacts: readonly AttachableArtefactOption[] | null,
): readonly AttachableArtefactOption[] | null {
  const { files } = useChatStores();
  const readHeld = () =>
    (artefacts ?? [])
      .filter(({ versionId }) => files.isHeld(versionId))
      .map(({ versionId }) => versionId)
      .join();
  const held = React.useSyncExternalStore(files.subscribe, readHeld, readHeld);
  return held === "" || artefacts === null
    ? artefacts
    : artefacts.filter(({ versionId }) => !held.includes(versionId));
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

export function useOlderDrafts(scope: ChatScope): readonly Draft[] {
  const memory = useChatMemory();
  const read = () => memory.getOlder(scope);
  return React.useSyncExternalStore(memory.subscribe, read, read);
}

export function useOutbox(scope: ChatScope): Outbox {
  const memory = useChatMemory();
  const read = () => memory.getOutbox(scope);
  return React.useSyncExternalStore(memory.subscribe, read, read);
}
