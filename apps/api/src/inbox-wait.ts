import type { ConversationId, ParticipantPrincipal } from "@nech/auth";
import { EMPTY_REALTIME_OBJECT_IDS } from "@nech/db";
import {
  inboxWaitPage,
  inboxWaitSignal,
  type InboxWaitInput,
  type InboxWaitResult,
} from "@nech/domain";
import type { NechProcessRuntime } from "@nech/runtime";
import { mapDomainFailureToApiError, toTrpcError } from "./errors";
import { matchesAuthNotification, type RealtimeBroker } from "./realtime";

function accessChanged() {
  return toTrpcError({
    code: "FORBIDDEN",
    httpStatus: 403,
    trpcCode: "FORBIDDEN",
    message: "Access changed. Check your access before waiting again.",
  });
}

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
    const memberships = new Set<ConversationId>();
    let dirty = false;
    let verify = false;
    let wake: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: (() => void) | undefined;
    const notify = () => {
      dirty = true;
      wake?.();
    };
    const candidates = new Set<ConversationId>();
    let checking = false;
    let closed = false;
    async function checkGroup(groupPrefix: string) {
      if (checking || !broker) return;
      checking = true;
      try {
        while (candidates.size && !closed) {
          const batch = [...candidates];
          candidates.clear();
          const access = await broker.verifyAccess(
            principal,
            batch,
            EMPTY_REALTIME_OBJECT_IDS,
            { groupPrefix },
          );
          if (
            !closed &&
            (!access.ok ||
              !access.value.active ||
              access.value.allowed.size > 0)
          )
            notify();
        }
      } catch {
        if (!closed) notify();
      } finally {
        checking = false;
      }
    }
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
          if (
            input.groupPrefix !== undefined &&
            (event.t === "message.created" ||
              (event.t === "membership.changed" &&
                input.conversationId === undefined))
          ) {
            candidates.add(event.c);
            void checkGroup(input.groupPrefix);
            return;
          }
          if (
            event.t === "membership.changed" &&
            input.groupPrefix !== undefined &&
            event.c !== input.conversationId?.toLowerCase()
          )
            return;
          if (action === "verify") verify = true;
          if (
            event.t === "membership.changed" &&
            input.conversationId === undefined
          )
            memberships.add(event.c);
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
        if (broker && memberships.size > 0) {
          const changed = [...memberships];
          memberships.clear();
          const access = await broker.verifyAccess(
            principal,
            changed,
            EMPTY_REALTIME_OBJECT_IDS,
          );
          checkCancellation();
          if (!access.ok)
            throw toTrpcError({
              code: "STORAGE_UNAVAILABLE",
              httpStatus: 503,
              trpcCode: "INTERNAL_SERVER_ERROR",
              message: "Nech could not check your access. Try again.",
            });
          if (
            !access.value.active ||
            changed.some((id) => !access.value.allowed.has(id))
          )
            throw accessChanged();
        }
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
        if (verify) throw accessChanged();
        if (page.changed || remaining <= 0) return page;
        if (dirty) continue;
        await new Promise<void>((resolve) => {
          wake = resolve;
          timer = setTimeout(
            resolve,
            Math.min(
              result.value.recheckAfterMs ?? remaining,
              broker?.isListenerReady() ? remaining : Math.min(2000, remaining),
            ),
          );
        });
        clearTimeout(timer);
        wake = undefined;
      }
    } finally {
      clearTimeout(timer);
      closed = true;
      cancellation.removeEventListener("abort", notify);
      unsubscribe?.();
      active--;
      const left = (counts.get(key) ?? 1) - 1;
      if (left === 0) counts.delete(key);
      else counts.set(key, left);
    }
  };
}
