import type { ChosenFile } from "./chosen-files";
import type { PendingSubmission } from "./pending-send";

export type OutboxStatus =
  | { readonly kind: "waiting" }
  | { readonly kind: "sending" }
  | {
      readonly kind: "failed";
      readonly reason: string;
      readonly isStopped?: true;
      readonly nextKey?: string | undefined;
      readonly isFileGone?: true | undefined;
    }
  | {
      readonly kind: "sent";
      readonly messageId: string;
      readonly sequence: string;
    };

export interface OutboxEntry {
  readonly submission: PendingSubmission;
  readonly afterSequence: string;
  readonly status: OutboxStatus;
  readonly mayHaveArrived: boolean;
  readonly mayFilesHaveArrived: boolean;
}

export type Outbox = readonly OutboxEntry[];

export type OutboxEvent =
  | {
      readonly kind: "write";
      readonly submission: PendingSubmission;
      readonly afterSequence: string;
      readonly mayHaveArrived?: boolean | undefined;
    }
  | { readonly kind: "send"; readonly key: string }
  | {
      readonly kind: "confirm";
      readonly key: string;
      readonly messageId: string;
      readonly sequence: string;
    }
  | {
      readonly kind: "fail";
      readonly key: string;
      readonly reason: string;
      readonly mayHaveArrived: boolean;
      readonly isFileGone?: true | undefined;
      readonly nextKey?: string | undefined;
    }
  | { readonly kind: "stop"; readonly key: string }
  | { readonly kind: "retry"; readonly key: string }
  | {
      readonly kind: "send-without";
      readonly key: string;
      readonly fileIds: readonly string[];
    }
  | { readonly kind: "delete"; readonly key: string }
  | { readonly kind: "show"; readonly upTo: string };

export const EMPTY_OUTBOX: Outbox = [];

export const STOPPED_REASON = "You stopped it.";
export const STOPPED_BEHIND_REASON =
  "It waits, because the Message before it was not sent.";

export function hasUsedKey({ status }: OutboxEntry): boolean {
  return status.kind === "failed" && status.nextKey !== undefined;
}

export function needsOwnRetry(entry: OutboxEntry): boolean {
  const { status } = entry;
  return (
    hasUsedKey(entry) || (status.kind === "failed" && status.isStopped === true)
  );
}

function isRetriedWith(
  entry: OutboxEntry,
  index: number,
  selected: number,
): boolean {
  return (
    entry.status.kind === "failed" &&
    (index === selected || (index < selected && !needsOwnRetry(entry)))
  );
}

function keyOf(entry: OutboxEntry): string {
  return entry.submission.idempotencyKey;
}

function tryAgain(entry: OutboxEntry): OutboxEntry {
  const { status, submission } = entry;
  const nextKey = status.kind === "failed" ? status.nextKey : undefined;
  return {
    ...entry,
    status: { kind: "waiting" },
    submission: { ...submission, idempotencyKey: nextKey ?? keyOf(entry) },
  };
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
          afterSequence: outbox
            .flatMap(({ status }) =>
              status.kind === "sent" ? [status.sequence] : [],
            )
            .reduce(
              (last, sequence) =>
                BigInt(sequence) > BigInt(last) ? sequence : last,
              event.afterSequence,
            ),
          status: { kind: "waiting" },
          mayHaveArrived: event.mayHaveArrived === true,
          mayFilesHaveArrived: false,
        },
      ];
    case "send":
      return withStatus(outbox, event.key, { kind: "sending" });
    case "confirm": {
      const confirmed = outbox.findIndex((entry) => keyOf(entry) === event.key);
      return withStatus(outbox, event.key, {
        kind: "sent",
        messageId: event.messageId,
        sequence: event.sequence,
      }).map((entry, index) =>
        index > confirmed &&
        BigInt(entry.afterSequence) < BigInt(event.sequence)
          ? { ...entry, afterSequence: event.sequence }
          : entry,
      );
    }
    case "fail": {
      const failed = outbox.findIndex((entry) => keyOf(entry) === event.key);
      return outbox.map((entry, index) => {
        if (index === failed)
          return {
            ...entry,
            status: {
              kind: "failed",
              reason: event.reason,
              isFileGone: event.isFileGone,
              nextKey: event.nextKey,
            },
            mayHaveArrived:
              event.nextKey === undefined &&
              (entry.mayHaveArrived || event.mayHaveArrived),
            mayFilesHaveArrived:
              event.nextKey === undefined &&
              (entry.mayFilesHaveArrived || event.mayHaveArrived),
          };
        return index > failed && entry.status.kind === "waiting"
          ? {
              ...entry,
              status: { kind: "failed", reason: STOPPED_BEHIND_REASON },
            }
          : entry;
      });
    }
    case "stop":
      return withStatus(
        reduceOutbox(outbox, {
          kind: "fail",
          key: event.key,
          reason: STOPPED_REASON,
          mayHaveArrived: false,
        }),
        event.key,
        { kind: "failed", reason: STOPPED_REASON, isStopped: true },
      );
    case "retry": {
      const selected = outbox.findIndex((entry) => keyOf(entry) === event.key);
      return outbox.map((entry, index) =>
        isRetriedWith(entry, index, selected) ? tryAgain(entry) : entry,
      );
    }
    case "send-without":
      return outbox.map((entry) =>
        keyOf(entry) === event.key && entry.status.kind === "failed"
          ? {
              ...entry,
              status: { kind: "waiting" },
              submission: {
                ...(entry.status.isFileGone === true
                  ? withoutStoredFiles(entry.submission)
                  : entry.submission),
                files: entry.submission.files?.filter(
                  ({ id }) => !event.fileIds.includes(id),
                ),
              },
            }
          : entry,
      );
    case "delete":
      return outbox.filter(
        (entry) => keyOf(entry) !== event.key || entry.status.kind !== "failed",
      );
    case "show":
      return outbox.filter(
        (entry) =>
          entry.status.kind !== "sent" ||
          BigInt(entry.status.sequence) > BigInt(event.upTo),
      );
    default: {
      const unhandled: never = event;
      return unhandled;
    }
  }
}

export function isBehindFiles(outbox: Outbox, entry: OutboxEntry): boolean {
  return (
    entry.status.kind === "waiting" &&
    outbox.some(
      ({ status, submission }) =>
        status.kind === "sending" && (submission.files?.length ?? 0) > 0,
    )
  );
}

export function hasContentWithout(
  { text, artefactVersionIds = [], files = [] }: PendingSubmission,
  left: readonly ChosenFile[],
): boolean {
  return (
    text !== "" ||
    artefactVersionIds.length > 0 ||
    files.some((file) => !left.includes(file))
  );
}

export function withoutStoredFiles(
  submission: PendingSubmission,
): PendingSubmission {
  return { ...submission, artefactVersionIds: undefined };
}

export function countRetried(outbox: Outbox, key: string): number {
  const selected = outbox.findIndex((entry) => keyOf(entry) === key);
  return outbox.filter((entry, index) => isRetriedWith(entry, index, selected))
    .length;
}

export function nextFailedKey(outbox: Outbox, key: string): string | null {
  const place = outbox.findIndex((entry) => keyOf(entry) === key);
  const isOtherFailed = (entry: OutboxEntry): boolean =>
    entry.status.kind === "failed" && keyOf(entry) !== key;
  const next =
    outbox.slice(place + 1).find(isOtherFailed) ??
    outbox.slice(0, Math.max(place, 0)).findLast(isOtherFailed);
  return next === undefined ? null : keyOf(next);
}
