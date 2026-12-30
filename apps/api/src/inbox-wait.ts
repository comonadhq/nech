import type { ParticipantPrincipal } from "@nech/auth";
import {
  inboxWaitPage,
  inboxWaitSignal,
  type InboxWaitInput,
  type InboxWaitResult,
} from "@nech/domain";
import type { NechProcessRuntime } from "@nech/runtime";
import { mapDomainFailureToApiError, toTrpcError } from "./errors";
import { matchesAuthNotification, type RealtimeBroker } from "./realtime";

export function createInboxWait() {
  const counts = new Map<string, number>();
  let active = 0;
  return async function wait(
    principal: ParticipantPrincipal,
    input: InboxWaitInput,
    runtime: NechProcessRuntime,
    broker: RealtimeBroker | undefined,
    signal: AbortSignal | undefined,
  ): Promise<InboxWaitResult> {
    const key = principal.workspaceId + "/" + principal.participantId;
    const count = counts.get(key) ?? 0;
    if (count >= 5 || active >= 500)
      throw toTrpcError({
        code: "RATE_LIMITED",
        httpStatus: 429,
        trpcCode: "TOO_MANY_REQUESTS",
        message: "Too many open waits. Finish a wait before starting another.",
      });
    active++;
    counts.set(key, count + 1);
    const timeout = input.timeoutSeconds ?? 25;
    const deadline = performance.now() + timeout * 1000;
    const shutdown = new AbortController();
    const cancellation = signal
      ? AbortSignal.any([signal, shutdown.signal])
      : shutdown.signal;
    function checkCancellation() {
      if (cancellation.aborted)
        throw toTrpcError({
          code: "STORAGE_UNAVAILABLE",
          httpStatus: 503,
          trpcCode: "INTERNAL_SERVER_ERROR",
          message: "The wait ended early. Try again with the same cursor.",
        });
    }
    let dirty = false;
    let verify = false;
    let wake: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: (() => void) | undefined;
    const notify = () => {
      dirty = true;
      wake?.();
    };
    try {
      cancellation.addEventListener("abort", notify, { once: true });
      unsubscribe = broker?.observe({
        onNotification(event) {
          const action = inboxWaitSignal(
            principal,
            input,
            event,
            matchesAuthNotification(principal, event),
          );
          if (action === "ignore") return;
          if (action === "verify") verify = true;
          notify();
        },
        onListen() {
          verify = true;
          notify();
        },
        onClose() {
          if (broker.getStats().shuttingDown) shutdown.abort();
          else notify();
        },
      });
      if (broker?.getStats().shuttingDown) shutdown.abort();
      let cursor = input.afterCursor;
      for (;;) {
        checkCancellation();
        dirty = false;
        verify = false;
        const result = await runtime.runCheckInboxWait(
          principal,
          cursor === undefined ? input : { ...input, afterCursor: cursor },
          { signal: cancellation },
        );
        checkCancellation();
        if (!result.ok)
          throw toTrpcError(mapDomainFailureToApiError(result.error));
        const { items, hasMore, nextCursor } = result.value;
        cursor ??= nextCursor;
        const page = inboxWaitPage(principal, input, cursor, items, hasMore);
        const remaining = deadline - performance.now();
        if (verify && remaining > 0) continue;
        if (verify)
          throw toTrpcError({
            code: "FORBIDDEN",
            httpStatus: 403,
            trpcCode: "FORBIDDEN",
            message: "Access changed. Check your access before waiting again.",
          });
        if (page.changed || remaining <= 0) return page;
        if (dirty) continue;
        await new Promise<void>((resolve) => {
          wake = resolve;
          timer = setTimeout(
            resolve,
            broker?.isListenerReady() ? remaining : Math.min(2000, remaining),
          );
        });
        clearTimeout(timer);
        wake = undefined;
      }
    } finally {
      clearTimeout(timer);
      cancellation.removeEventListener("abort", notify);
      unsubscribe?.();
      active--;
      const left = (counts.get(key) ?? 1) - 1;
      if (left === 0) counts.delete(key);
      else counts.set(key, left);
    }
  };
}
