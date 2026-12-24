import type { PendingSubmission } from "./pending-send";

export type OutboxStatus =
  | { readonly kind: "waiting" }
  | { readonly kind: "sending" }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "sent"; readonly messageId: string };

export interface OutboxEntry {
  readonly submission: PendingSubmission;
  readonly afterSequence: string;
  readonly status: OutboxStatus;
}

export type Outbox = readonly OutboxEntry[];

export type OutboxEvent =
  | {
      readonly kind: "write";
      readonly submission: PendingSubmission;
      readonly afterSequence: string;
    }
  | { readonly kind: "send"; readonly key: string }
  | {
      readonly kind: "confirm";
      readonly key: string;
      readonly messageId: string;
      readonly sequence: string;
    }
  | { readonly kind: "fail"; readonly key: string; readonly reason: string }
  | { readonly kind: "retry"; readonly key: string }
  | { readonly kind: "delete"; readonly key: string }
  | { readonly kind: "show"; readonly key: string };

export const EMPTY_OUTBOX: Outbox = [];

export const STOPPED_BEHIND_REASON =
  "It waits, because the Message before it was not sent.";

function keyOf(entry: OutboxEntry): string {
  return entry.submission.idempotencyKey;
}

function withStatus(
  outbox: Outbox,
  key: string,
  status: OutboxStatus,
): readonly OutboxEntry[] {
  return outbox.map((entry) =>
    keyOf(entry) === key ? { ...entry, status } : entry,
  );
}

export function nextToSend(outbox: Outbox): OutboxEntry | null {
  if (outbox.some((entry) => entry.status.kind === "sending")) return null;
  return outbox.find((entry) => entry.status.kind === "waiting") ?? null;
}

export function reduceOutbox(outbox: Outbox, event: OutboxEvent): Outbox {
  switch (event.kind) {
    case "write":
      return [
        ...outbox,
        {
          submission: event.submission,
          afterSequence: event.afterSequence,
          status: { kind: "waiting" },
        },
      ];
    case "send":
      return withStatus(outbox, event.key, { kind: "sending" });
    case "confirm": {
      const confirmed = outbox.findIndex((entry) => keyOf(entry) === event.key);
      return withStatus(outbox, event.key, {
        kind: "sent",
        messageId: event.messageId,
      }).map((entry, index) =>
        index > confirmed &&
        BigInt(entry.afterSequence) < BigInt(event.sequence)
          ? { ...entry, afterSequence: event.sequence }
          : entry,
      );
    }
    case "fail": {
      const failed = withStatus(outbox, event.key, {
        kind: "failed",
        reason: event.reason,
      });
      return failed.map((entry) =>
        entry.status.kind === "waiting"
          ? {
              ...entry,
              status: { kind: "failed", reason: STOPPED_BEHIND_REASON },
            }
          : entry,
      );
    }
    case "retry": {
      const selected = outbox.findIndex((entry) => keyOf(entry) === event.key);
      return outbox.map((entry, index) =>
        index <= selected && entry.status.kind === "failed"
          ? { ...entry, status: { kind: "waiting" } }
          : entry,
      );
    }
    case "delete":
      return outbox.filter(
        (entry) => keyOf(entry) !== event.key || entry.status.kind !== "failed",
      );
    case "show":
      return outbox.filter((entry) => keyOf(entry) !== event.key);
    default: {
      const unhandled: never = event;
      return unhandled;
    }
  }
}

export function countRetried(outbox: Outbox, key: string): number {
  const selected = outbox.findIndex((entry) => keyOf(entry) === key);
  return outbox.filter(
    (entry, index) => index <= selected && entry.status.kind === "failed",
  ).length;
}
