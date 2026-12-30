"use client";

import {
  cn,
  ColorSchemeProvider,
  OverlayHost,
  TOAST_REGION_CLASS,
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastTitle,
} from "@nech/ui";
import {
  QueryClient,
  QueryClientContext,
  QueryClientProvider,
  useQuery,
  type UseQueryResult,
} from "@tanstack/react-query";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import * as React from "react";
import { createItemMemory } from "../lib/item-memory";
import { tellPageIsLive } from "../lib/lost-page";
import type { PendingSubmission } from "../lib/pending-send";
import {
  AiTopicsDraftsProvider,
  hasTypedAiTopics,
  useForgetAiTopicsDrafts,
  type AiTopicsDraft,
} from "./ai-topics/ai-topics-draft";
import {
  ChatMemoryProvider,
  UNSENT_MESSAGE_NOTE,
  useChatMemory,
} from "./chat-memory-provider";
import {
  DecisionStoresProvider,
  useDecisionStores,
} from "./home/decision-store";
import { useAskBeforeLoss } from "./use-ask-before-loss";

interface PendingSendContextValue {
  readonly getPending: (workspaceId: string) => PendingSubmission | null;
  readonly setPending: (
    workspaceId: string,
    pending: PendingSubmission | null,
  ) => void;
  readonly clearAll: () => void;
}

const PendingSendContext = React.createContext<PendingSendContextValue>({
  getPending: () => null,
  setPending: () => undefined,
  clearAll: () => undefined,
});

const WorkspaceIdentityContext = React.createContext<string | undefined>(
  undefined,
);

export const WorkspaceIdentityProvider = WorkspaceIdentityContext.Provider;

export function useOptionalWorkspaceId(): string | undefined {
  return React.useContext(WorkspaceIdentityContext);
}

export function useClearUnsent(): () => void {
  const { clearAll } = React.useContext(PendingSendContext);
  const memory = useChatMemory();
  const decisions = useDecisionStores();
  const forgetAiTopics = useForgetAiTopicsDrafts();
  return React.useCallback(() => {
    clearAll();
    memory.clear();
    decisions.clear();
    forgetAiTopics();
  }, [clearAll, memory, decisions, forgetAiTopics]);
}

export function usePendingThreadReply(
  workspaceId: string,
  conversationId: string,
  threadRootMessageId: string,
): {
  readonly pendingReply: PendingSubmission | null;
  readonly setPendingReply: (pending: PendingSubmission | null) => void;
  readonly clearAllPending: () => void;
} {
  const ctx = React.useContext(PendingSendContext);
  const key = `thread:${workspaceId}:${conversationId}:${threadRootMessageId}`;
  return {
    pendingReply: ctx.getPending(key),
    setPendingReply: React.useCallback(
      (pending: PendingSubmission | null) => {
        ctx.setPending(key, pending);
      },
      [ctx, key],
    ),
    clearAllPending: ctx.clearAll,
  };
}

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 0,
        gcTime: 60_000,
        retry: false,
        refetchOnWindowFocus: false,
      },
      mutations: {
        gcTime: 0,
        networkMode: "always",
      },
    },
  });
}

export function useOptionalQueryClient(): QueryClient {
  const existing = React.useContext(QueryClientContext);
  const [fallback] = React.useState(createAppQueryClient);
  return existing ?? fallback;
}

export function useServerSeededQuery<TData>(options: {
  readonly queryClient: QueryClient;
  readonly queryKeyPrefix: readonly [string, string];
  readonly initialData: TData | undefined;
  readonly enabled?: boolean;
  readonly networkMode?: "online" | "always";
  readonly queryFn: (context: {
    readonly signal: AbortSignal;
  }) => Promise<TData>;
}): UseQueryResult<TData, Error> {
  const {
    queryClient,
    queryKeyPrefix,
    initialData,
    enabled,
    networkMode = "online",
    queryFn,
  } = options;
  const activeWorkspaceId = useOptionalWorkspaceId();
  const [prefixKind, prefixScope] = queryKeyPrefix;
  const effectiveScope = activeWorkspaceId ?? prefixScope;
  const mountId = React.useId();
  const queryKey = React.useMemo(
    () => [prefixKind, effectiveScope, mountId] as const,
    [prefixKind, effectiveScope, mountId],
  );
  const prevInitialRef = React.useRef(initialData);
  const clientFetchedRef = React.useRef(false);

  const query = useQuery<TData, Error>(
    {
      queryKey,
      ...(enabled !== undefined ? { enabled } : {}),
      ...(initialData !== undefined ? { initialData } : {}),
      staleTime: Infinity,
      gcTime: 0,
      networkMode,
      queryFn: async ({ signal }) => {
        const result = await queryFn({ signal });
        clientFetchedRef.current = true;
        return result;
      },
    },
    queryClient,
  );

  React.useEffect(() => {
    if (prevInitialRef.current === initialData) return;
    prevInitialRef.current = initialData;
    if (clientFetchedRef.current) {
      void queryClient.invalidateQueries({ queryKey });
    } else if (initialData !== undefined) {
      queryClient.setQueryData(queryKey, initialData);
    }
  }, [initialData, queryClient, queryKey]);

  return query;
}

export function Providers({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const [queryClient] = React.useState(createAppQueryClient);
  const [aiTopicsDrafts] = React.useState(
    createItemMemory<AiTopicsDraft | null>,
  );
  useAskBeforeLoss(() => hasTypedAiTopics(aiTopicsDrafts));
  React.useEffect(tellPageIsLive, []);

  const [pendingByWorkspace, setPendingByWorkspace] = React.useState<
    Readonly<Record<string, PendingSubmission>>
  >({});

  const pendingContextValue = React.useMemo<PendingSendContextValue>(
    () => ({
      getPending: (workspaceId: string) =>
        pendingByWorkspace[workspaceId] ?? null,
      setPending: (workspaceId: string, pending: PendingSubmission | null) => {
        setPendingByWorkspace((prev) => {
          const next = { ...prev };
          if (pending === null) {
            delete next[workspaceId];
          } else {
            next[workspaceId] = pending;
          }
          return next;
        });
      },
      clearAll: () => {
        setPendingByWorkspace({});
      },
    }),
    [pendingByWorkspace],
  );

  return (
    <ColorSchemeProvider>
      <NuqsAdapter>
        <QueryClientProvider client={queryClient}>
          <PendingSendContext.Provider value={pendingContextValue}>
            <ChatMemoryProvider>
              <DecisionStoresProvider>
                <AiTopicsDraftsProvider value={aiTopicsDrafts}>
                  {children}
                </AiTopicsDraftsProvider>
              </DecisionStoresProvider>
            </ChatMemoryProvider>
            <OverlayHost
              toast={{
                className: cn(
                  TOAST_REGION_CLASS,
                  "bottom-[calc(1rem+max(var(--shell-bottom),var(--nech-safe-bottom)))] right-[calc(1rem+var(--nech-safe-right))] w-[calc(var(--nech-safe-width)-2rem)] [&>ol]:space-y-2",
                ),
                children: (toast) => (
                  <Toast
                    className={
                      toast.data === UNSENT_MESSAGE_NOTE
                        ? "max-h-[38dvh] touch-pan-y! flex-col overflow-y-auto"
                        : undefined
                    }
                  >
                    <div className="min-w-0 max-w-full flex-1 [overflow-wrap:anywhere]">
                      <ToastTitle />
                      <ToastDescription />
                    </div>
                    <div
                      className={cn(
                        "flex shrink-0 items-center gap-1",
                        toast.data === UNSENT_MESSAGE_NOTE &&
                          "sticky bottom-0 w-full justify-end bg-surface",
                      )}
                    >
                      <ToastAction />
                      {toast.cancel ? (
                        <ToastClose
                          {...(toast.cancel.onCancel !== undefined
                            ? { action: toast.cancel.onCancel }
                            : {})}
                        >
                          {toast.cancel.label}
                        </ToastClose>
                      ) : (
                        <ToastClose>Dismiss</ToastClose>
                      )}
                    </div>
                  </Toast>
                ),
              }}
            />
          </PendingSendContext.Provider>
        </QueryClientProvider>
      </NuqsAdapter>
    </ColorSchemeProvider>
  );
}
