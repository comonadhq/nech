"use client";

import {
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
} from "@tanstack/react-query";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import * as React from "react";
import type { PendingSubmission } from "../lib/pending-send";

interface PendingSendContextValue {
  readonly getPending: (workspaceSlug: string) => PendingSubmission | null;
  readonly setPending: (
    workspaceSlug: string,
    pending: PendingSubmission | null,
  ) => void;
  readonly clearAll: () => void;
}

const PendingSendContext = React.createContext<PendingSendContextValue>({
  getPending: () => null,
  setPending: () => undefined,
  clearAll: () => undefined,
});

export function usePendingSend(workspaceSlug: string): {
  readonly pendingSend: PendingSubmission | null;
  readonly setPendingSend: (pending: PendingSubmission | null) => void;
  readonly clearAllPending: () => void;
} {
  const ctx = React.useContext(PendingSendContext);
  return {
    pendingSend: ctx.getPending(workspaceSlug),
    setPendingSend: React.useCallback(
      (pending: PendingSubmission | null) => {
        ctx.setPending(workspaceSlug, pending);
      },
      [ctx, workspaceSlug],
    ),
    clearAllPending: ctx.clearAll,
  };
}

export function usePendingThreadReply(
  workspaceSlug: string,
  conversationId: string,
  threadRootMessageId: string,
): {
  readonly pendingReply: PendingSubmission | null;
  readonly setPendingReply: (pending: PendingSubmission | null) => void;
  readonly clearAllPending: () => void;
} {
  const ctx = React.useContext(PendingSendContext);
  const key = `thread:${workspaceSlug}:${conversationId}:${threadRootMessageId}`;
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

export function useOptionalQueryClient(): QueryClient {
  const existing = React.useContext(QueryClientContext);
  const [fallback] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 0,
            gcTime: 60_000,
            retry: false,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );
  return existing ?? fallback;
}

export function Providers({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const [queryClient] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 0,
            gcTime: 60_000,
            retry: false,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  const [pendingByWorkspace, setPendingByWorkspace] = React.useState<
    Readonly<Record<string, PendingSubmission>>
  >({});

  const pendingContextValue = React.useMemo<PendingSendContextValue>(
    () => ({
      getPending: (slug: string) => pendingByWorkspace[slug] ?? null,
      setPending: (slug: string, pending: PendingSubmission | null) => {
        setPendingByWorkspace((prev) => {
          const next = { ...prev };
          if (pending === null) {
            delete next[slug];
          } else {
            next[slug] = pending;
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
    <NuqsAdapter>
      <QueryClientProvider client={queryClient}>
        <PendingSendContext.Provider value={pendingContextValue}>
          {children}
          <OverlayHost
            toast={{
              className: TOAST_REGION_CLASS,
              children: (toast) => (
                <Toast>
                  <div className="min-w-0 flex-1">
                    <ToastTitle />
                    <ToastDescription />
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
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
  );
}
