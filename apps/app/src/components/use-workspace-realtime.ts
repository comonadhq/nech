"use client";

import * as React from "react";
import {
  shouldRefreshOnRealtimeResync,
  startRealtimeStreamLoop,
  type RealtimeConnectionStatus,
  type RealtimeEvent,
  type RealtimeStreamLoopHandle,
} from "../lib/realtime-client";

const REFRESH_DEBOUNCE_MS = 250;

export interface UseWorkspaceRealtimeOptions {
  readonly workspaceSlug: string;
  readonly enabled: boolean;
  readonly activeConversationId: string | null;
  readonly activeThreadRootId: string | null;
  readonly revisionsMessageId: string | null;
  readonly onRefreshShell: () => void;
  readonly onRefreshRouter: () => void;
  readonly onRefreshThread: () => void;
  readonly onRefreshRevisions: () => void;
  readonly onRevoked: () => void;
  readonly onUnauthorized: () => void;
}

export interface UseWorkspaceRealtimeResult {
  readonly status: RealtimeConnectionStatus;
  readonly abortNow: () => void;
}

export function useWorkspaceRealtime(
  options: UseWorkspaceRealtimeOptions,
): UseWorkspaceRealtimeResult {
  const [status, setStatus] = React.useState<RealtimeConnectionStatus>(
    options.enabled ? "connecting" : "disconnected",
  );
  const loopRef = React.useRef<RealtimeStreamLoopHandle | null>(null);
  const debounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const pendingFlagsRef = React.useRef({
    shell: false,
    router: false,
    thread: false,
    revisions: false,
  });

  const latestRef = React.useRef(options);
  latestRef.current = options;

  const clearPendingDebounce = React.useCallback((): void => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    pendingFlagsRef.current = {
      shell: false,
      router: false,
      thread: false,
      revisions: false,
    };
  }, []);

  const abortNow = React.useCallback((): void => {
    clearPendingDebounce();
    loopRef.current?.stop();
    loopRef.current = null;
    setStatus("disconnected");
  }, [clearPendingDebounce]);

  React.useEffect(() => {
    if (!options.enabled) {
      clearPendingDebounce();
      loopRef.current?.stop();
      loopRef.current = null;
      setStatus("disconnected");
      return;
    }

    let effectActive = true;
    let hasConnectedOnce = false;
    setStatus("connecting");

    const scheduleFlush = (): void => {
      if (!effectActive || debounceTimerRef.current !== null) return;
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        if (!effectActive) return;
        const flags = pendingFlagsRef.current;
        pendingFlagsRef.current = {
          shell: false,
          router: false,
          thread: false,
          revisions: false,
        };
        const current = latestRef.current;
        if (flags.shell) {
          current.onRefreshShell();
        }
        if (flags.router) {
          current.onRefreshRouter();
        }
        if (flags.thread) {
          current.onRefreshThread();
        }
        if (flags.revisions) {
          current.onRefreshRevisions();
        }
      }, REFRESH_DEBOUNCE_MS);
    };

    const handleEvent = (event: RealtimeEvent): void => {
      if (!effectActive) return;
      const current = latestRef.current;
      const flags = pendingFlagsRef.current;

      switch (event.type) {
        case "ready":
        case "shutdown":
          return;
        case "revoked":
          clearPendingDebounce();
          return;
        case "resync": {
          const shouldRefresh = shouldRefreshOnRealtimeResync(
            event.reason,
            hasConnectedOnce,
          );
          if (event.reason === "connected") {
            hasConnectedOnce = true;
          }
          if (!shouldRefresh) {
            return;
          }
          flags.shell = true;
          if (event.reason === "membership_changed") {
            flags.router = true;
          }
          if (current.activeThreadRootId !== null) {
            flags.thread = true;
          }
          if (current.revisionsMessageId !== null) {
            flags.revisions = true;
          }
          scheduleFlush();
          return;
        }
        case "message.created":
        case "message.updated":
        case "message.deleted": {
          flags.shell = true;
          const matchesConv =
            current.activeConversationId === event.conversationId;
          if (
            matchesConv &&
            current.activeThreadRootId !== null &&
            (event.messageId === current.activeThreadRootId ||
              event.threadRootMessageId === current.activeThreadRootId)
          ) {
            flags.thread = true;
          }
          if (
            matchesConv &&
            current.revisionsMessageId !== null &&
            event.messageId === current.revisionsMessageId
          ) {
            flags.revisions = true;
          }
          scheduleFlush();
          return;
        }
        case "read_cursor.updated":
        case "channel.updated":
          flags.shell = true;
          scheduleFlush();
          return;
        case "membership.changed":
        case "conversation.updated":
          flags.shell = true;
          flags.router = true;
          scheduleFlush();
          return;
        default: {
          const unhandled: never = event;
          return unhandled;
        }
      }
    };

    const loop = startRealtimeStreamLoop({
      ticketUrl: `/api/workspaces/${encodeURIComponent(options.workspaceSlug)}/realtime/ticket`,
      onEvent: handleEvent,
      onStatusChange: (nextStatus) => {
        if (effectActive) {
          setStatus(nextStatus);
        }
      },
      onRevoked: () => {
        if (effectActive) {
          clearPendingDebounce();
          latestRef.current.onRevoked();
        }
      },
      onUnauthorized: () => {
        if (effectActive) {
          clearPendingDebounce();
          latestRef.current.onUnauthorized();
        }
      },
    });
    loopRef.current = loop;

    return () => {
      effectActive = false;
      clearPendingDebounce();
      loop.stop();
      if (loopRef.current === loop) {
        loopRef.current = null;
      }
    };
  }, [options.workspaceSlug, options.enabled, clearPendingDebounce]);

  return { status, abortNow };
}
