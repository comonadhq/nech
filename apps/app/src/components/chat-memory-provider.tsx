"use client";

import { toast } from "@nech/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import * as React from "react";
import {
  createChatMemory,
  type ChatMemory,
  type FailedState,
} from "../lib/chat-memory";
import type { ChatScope } from "../lib/chat-scope";
import type { ChosenFile } from "../lib/chosen-files";
import type { Draft } from "../lib/drafts";
import {
  createFileSending,
  type FileProgress,
  type FileSending,
} from "../lib/file-sending";
import { browserFileEffects, sendWithFiles } from "../lib/file-upload";
import { writeTexts } from "../lib/kept-texts";
import { holdPage, isPageOpen } from "../lib/open-pages";
import type { Outbox } from "../lib/outbox";
import type { PendingSubmission } from "../lib/pending-send";
import { readKeptTexts } from "../lib/read-kept-texts";
import { sendChatMessage } from "../lib/send-message";
import {
  askForTextKey,
  browserKeptStore,
  createTextKeeper,
  type TextKeeper,
} from "../lib/text-keeper";
import { createTextLock } from "../lib/text-lock";
import { tabPerson } from "../lib/tab-person";
import type { AttachableArtefactOption } from "../lib/m4-client-model";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import { useAskBeforeLoss } from "./use-ask-before-loss";
import { useKeepTexts } from "./use-keep-texts";

interface ChatStores {
  readonly memory: ChatMemory;
  readonly files: FileSending;
  readonly keeper: TextKeeper;
  readonly pageId: string;
}

function describeRefused({ text, files = [] }: PendingSubmission): string {
  const names = files.map(({ name }) => name).join(", ");
  return [
    "You cannot write there any more.",
    ...(files.length === 0
      ? []
      : [`Your ${files.length === 1 ? "file" : "files"}: ${names}.`]),
    ...(text === "" ? [] : [`Your text: ${text}`]),
  ].join(" ");
}

const FAILED_ELSEWHERE: Readonly<
  Record<
    FailedState,
    (label: string) => { readonly title: string; readonly description: string }
  >
> = {
  "not sent": (label) => ({
    title: `A message to ${label} was not sent`,
    description: "It waits there with Retry and Delete.",
  }),
  unclear: (label) => ({
    title: `Nech does not know if your message to ${label} arrived`,
    description: "It waits there with Retry and Delete.",
  }),
  "back in the field": (label) => ({
    title: `A message to ${label} was not sent`,
    description: "Its text is in the field there. Choose its files again.",
  }),
};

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
    const pageId = crypto.randomUUID();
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
    const files = createFileSending({
      ...browserFileEffects,
      tellNotTakenBack: ({ label }, name) => {
        toast.error(`${name} can still be in ${label}`, {
          description:
            "Nech could not take it back. A member of the chat can revoke it in the Library.",
          duration: Infinity,
        });
      },
    });
    const memory: ChatMemory = createChatMemory({
      send: sendWithFiles(files, sendChatMessage),
      dropFiles: files.takeBack,
      keepFilesAfterAll: files.keepAfterAll,
      nameFiles: files.name,
      forgetFiles: files.clear,
      refreshFeed: ({ workspaceId }) => {
        void queryClient.invalidateQueries({
          queryKey: ["workspace-shell", workspaceId],
        });
      },
      tellRefused: ({ label }, submission, mayHaveArrived) => {
        const { text } = submission;
        const title = mayHaveArrived
          ? `Nech does not know if your message to ${label} arrived`
          : `Nech did not send your message to ${label}`;
        toast.error(title, {
          description: describeRefused(submission),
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
      tellFailedElsewhere: (scope, state) => {
        const { label, href } = scope;
        const { title, description } = FAILED_ELSEWHERE[state](label);
        toast.error(title, {
          id: `unsent:${href}`,
          description,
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
      progressOf: ({ id }) => files.getProgress(id),
      restoreFiles: files.restore,
      saveCopy: () => keeper.save(),
      endSession: () => keeper.endSession(),
      leave: () => {
        queryClient.clear();
        window.location.assign("/login");
      },
    });
    const keeper = createTextKeeper({
      store: browserKeptStore,
      createLock: createTextLock,
      askForKey: askForTextKey,
      takeCopy: () => writeTexts({ ...memory.listTexts(), pageId }),
      isCopied: async (copy) => {
        const kept = readKeptTexts(copy);
        return kept !== null && (await isPageOpen(kept.pageId));
      },
      restore: (copy, isCopied) => {
        const kept = readKeptTexts(copy);
        if (kept !== null) memory.restore(kept, isCopied);
      },
      mayBeSignedOut: tabPerson.mayBeSignedOut,
    });
    return { memory, files, keeper, pageId };
  });
  React.useEffect(() => holdPage(stores.pageId), [stores]);
  useKeepTexts(stores);
  useAskBeforeLoss(stores.memory.hasUnsentWork);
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
  const read = () => memory.getOlderDrafts(scope);
  return React.useSyncExternalStore(memory.subscribe, read, read);
}

export function useOutbox(scope: ChatScope): Outbox {
  const memory = useChatMemory();
  const read = () => memory.getOutbox(scope);
  return React.useSyncExternalStore(memory.subscribe, read, read);
}
