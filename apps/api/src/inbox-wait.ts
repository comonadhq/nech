import type { ConversationId, ParticipantPrincipal } from "@nech/auth";
import {
  EMPTY_REALTIME_OBJECT_IDS,
  type VerifyRealtimeAccessOptions,
} from "@nech/db";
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
    const matching = new Set<ConversationId>();
    const candidates = new Map<
      ConversationId,
      "membership" | "message" | "refresh"
    >();
    const group =
      input.conversationId === undefined ? input.groupPrefix : undefined;
    async function allowed(
      source: RealtimeBroker,
      ids: readonly ConversationId[],
      options?: VerifyRealtimeAccessOptions,
    ) {
      const access = await source.verifyAccess(
        principal,
        ids,
        EMPTY_REALTIME_OBJECT_IDS,
        options,
      );
      checkCancellation();
      if (!access.ok)
        throw toTrpcError({
          code: "STORAGE_UNAVAILABLE",
          httpStatus: 503,
          trpcCode: "INTERNAL_SERVER_ERROR",
          message: "Nech could not check your access. Try again.",
        });
      if (!access.value.active) throw accessChanged();
      return access.value.allowed;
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
          if (
            group !== undefined &&
            (event.t === "channel.updated" ||
              event.t === "conversation.updated") &&
            event.w === principal.workspaceId
          ) {
            if (!candidates.has(event.c)) candidates.set(event.c, "refresh");
            wake?.();
            return;
          }
          if (action === "ignore") return;
          if (
            input.groupPrefix !== undefined &&
            (event.t === "message.created" ||
              (event.t === "membership.changed" &&
                input.conversationId === undefined &&
                !matching.has(event.c)))
          ) {
            if (event.t === "membership.changed")
              candidates.set(event.c, "membership");
            else if (candidates.get(event.c) !== "membership")
              candidates.set(event.c, "message");
            wake?.();
            return;
          }
          if (
            event.t === "membership.changed" &&
            input.groupPrefix !== undefined &&
            input.conversationId !== undefined &&
            event.c !== input.conversationId.toLowerCase()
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
      checkCancellation();
      if (broker && group !== undefined && timeout > 0) {
        const initial = await allowed(broker, [], {
          groupPrefix: group,
          listGroupMemberships: true,
        });
        for (const id of initial) matching.add(id);
      }
      let cursor = input.afterCursor;
      for (;;) {
        checkCancellation();
        dirty = false;
        verify = false;
        if (broker && memberships.size > 0) {
          const changed = [...memberships];
          memberships.clear();
          const current = await allowed(broker, changed);
          if (changed.some((id) => !current.has(id))) throw accessChanged();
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
        const nextRead =
          performance.now() +
          Math.min(
            result.value.recheckAfterMs ?? remaining,
            broker?.isListenerReady() ? remaining : Math.min(2000, remaining),
          );
        while (!dirty && performance.now() < nextRead) {
          if (broker && input.groupPrefix !== undefined && candidates.size) {
            const batch = new Map(candidates);
            candidates.clear();
            const current = await allowed(broker, [...batch.keys()], {
              groupPrefix: input.groupPrefix,
            });
            for (const [id, kind] of batch) {
              if (current.has(id)) {
                matching.add(id);
                if (kind !== "refresh") dirty = true;
              } else if (kind === "refresh") {
                matching.delete(id);
              } else if (kind === "membership" && matching.delete(id)) {
                memberships.add(id);
                dirty = true;
              }
            }
            continue;
          }
          await new Promise<void>((resolve) => {
            wake = resolve;
            timer = setTimeout(resolve, nextRead - performance.now());
          });
          clearTimeout(timer);
          wake = undefined;
        }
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
