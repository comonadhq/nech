"use client";

import * as React from "react";
import { mergeGuestMessages } from "../../lib/guest-history";
import type { WebListMessagesResponse } from "../../lib/m5-client-model";
import { fetchGuestMessages } from "./guest-api";

const EMPTY: WebListMessagesResponse = {
  messages: [],
  hasMore: false,
  nextBeforeSequence: null,
};

export function useGuestHistory(
  handleFailure: (status: number, code: string) => boolean,
) {
  const [page, setPage] = React.useState(EMPTY);
  const latest = React.useRef(EMPTY);
  const refreshAll = React.useRef(false);
  const older = React.useRef<AbortController | null>(null);
  const [loadingOlder, setLoadingOlder] = React.useState(false);
  const [olderError, setOlderError] = React.useState<string | null>(null);

  const commit = React.useCallback((next: WebListMessagesResponse) => {
    latest.current = next;
    setPage(next);
  }, []);

  const cancelOlder = React.useCallback(() => {
    older.current?.abort();
    older.current = null;
    setLoadingOlder(false);
    setOlderError(null);
  }, []);
  React.useEffect(() => () => older.current?.abort(), []);

  const loadOlder = async (contactId: string) => {
    const beforeSequence = latest.current.nextBeforeSequence;
    if (older.current || !latest.current.hasMore || beforeSequence === null)
      return;
    const controller = new AbortController();
    older.current = controller;
    setLoadingOlder(true);
    setOlderError(null);
    const result = await fetchGuestMessages(contactId, {
      beforeSequence,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    older.current = null;
    setLoadingOlder(false);
    if (!result.ok) {
      if (!handleFailure(result.status, result.code))
        setOlderError("Nech could not load older messages. Try again.");
      return;
    }
    const next = result.data.nextBeforeSequence;
    if (
      result.data.hasMore &&
      (next === null || BigInt(next) >= BigInt(beforeSequence))
    ) {
      setOlderError("Nech could not load older messages. Try again.");
      return;
    }
    commit({
      ...result.data,
      messages: mergeGuestMessages(
        result.data.messages,
        latest.current.messages,
      ),
    });
  };

  const reload = React.useCallback(
    async (contactId: string, signal: AbortSignal, incremental: boolean) => {
      if (!incremental) refreshAll.current = true;
      const previous = latest.current;
      const boundary = previous.messages.at(
        refreshAll.current ? 0 : -1,
      )?.sequence;
      let result = await fetchGuestMessages(contactId, { signal });
      let rows: WebListMessagesResponse["messages"] = [];
      let before: string | undefined;
      while (result.ok && !signal.aborted) {
        const page = result.data;
        rows = mergeGuestMessages(page.messages, rows);
        const next = page.nextBeforeSequence;
        if (
          boundary === undefined ||
          !page.hasMore ||
          next === null ||
          BigInt(next) <= BigInt(boundary)
        ) {
          const current = latest.current;
          const preserve =
            boundary !== undefined &&
            (!refreshAll.current || current !== previous) &&
            page.hasMore;
          commit(
            preserve
              ? {
                  ...current,
                  messages: mergeGuestMessages(current.messages, rows),
                }
              : { ...page, messages: rows },
          );
          refreshAll.current = false;
          return result;
        }
        if (before !== undefined && BigInt(next) >= BigInt(before)) {
          return { ok: false, status: 500, code: "INVALID_CURSOR" } as const;
        }
        before = next;
        result = await fetchGuestMessages(contactId, {
          signal,
          beforeSequence: next,
        });
      }
      return result;
    },
    [commit],
  );
  return { page, loadOlder, loadingOlder, olderError, cancelOlder, reload };
}
