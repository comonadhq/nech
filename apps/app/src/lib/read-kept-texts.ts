import type { ChatScope } from "./chat-scope";
import type { Draft } from "./drafts";
import type { LastingProgress, StoredFile } from "./file-sending";
import { KEPT_VERSION, type KeptFile, type TextsBack } from "./kept-texts";
import type { PendingSubmission } from "./pending-send";
import { isRecord } from "./shared";

class NotAKeptText extends Error {}

function readText(value: unknown): string {
  if (typeof value !== "string") throw new NotAKeptText();
  return value;
}

function readFlag(value: unknown): boolean {
  if (typeof value !== "boolean") throw new NotAKeptText();
  return value;
}

function readList<Item>(
  value: unknown,
  readItem: (item: unknown) => Item,
): readonly Item[] {
  if (!Array.isArray(value)) throw new NotAKeptText();
  return value.map(readItem);
}

function readFields(value: unknown): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new NotAKeptText();
  return value;
}

const readOptional = <Value>(
  value: unknown,
  read: (given: unknown) => Value,
): Value | undefined => (value === undefined ? undefined : read(value));

function readSequence(value: unknown): string {
  const sequence = readText(value);
  if (!/^\d+$/u.test(sequence)) throw new NotAKeptText();
  return sequence;
}

const readTexts = (value: unknown): readonly string[] =>
  readList(value, readText);

function readDraft(value: unknown): Draft {
  const draft = readFields(value);
  return {
    text: readText(draft.text),
    artefactVersionIds: readTexts(draft.artefactVersionIds),
    files: readList(draft.refusedFiles, (item) => {
      const { id, name, refusal } = readFields(item);
      return {
        id: readText(id),
        file: null,
        name: readText(name),
        refusal: readText(refusal),
      };
    }),
    missingFiles: readTexts(draft.missingFiles),
    leftOutCount: 0,
    isAlsoForChannel: readFlag(draft.isAlsoForChannel),
    messageKey: draft.messageKey === null ? null : readText(draft.messageKey),
  };
}

function readScope(value: unknown): ChatScope {
  const scope = readFields(value);
  return {
    workspaceId: readText(scope.workspaceId),
    workspaceSlug: readText(scope.workspaceSlug),
    participantId: readText(scope.participantId),
    conversationId: readText(scope.conversationId),
    threadRootMessageId: readOptional(scope.threadRootMessageId, readText),
    label: readText(scope.label),
    href: readText(scope.href),
  };
}

function readStored(value: unknown): StoredFile {
  const { artefactId, versionId } = readFields(value);
  return { artefactId: readText(artefactId), versionId: readText(versionId) };
}

function readProgress(value: unknown): LastingProgress {
  const progress = readFields(value);
  switch (progress.kind) {
    case "checking":
    case "ready":
      return { kind: progress.kind, stored: readStored(progress.stored) };
    case "failed":
      return {
        kind: "failed",
        reason: readText(progress.reason),
        stored: progress.stored === null ? null : readStored(progress.stored),
      };
    default:
      throw new NotAKeptText();
  }
}

function readFile(value: unknown): KeptFile {
  const { id, name, progress } = readFields(value);
  return {
    id: readText(id),
    name: readText(name),
    progress: readProgress(progress),
  };
}

function readSubmission(
  value: unknown,
  files: readonly KeptFile[],
): PendingSubmission {
  const submission = readFields(value);
  return {
    idempotencyKey: readText(submission.idempotencyKey),
    conversationId: readText(submission.conversationId),
    channelSlug: readText(submission.channelSlug),
    channelName: readText(submission.channelName),
    text: readText(submission.text),
    threadRootMessageId: readOptional(submission.threadRootMessageId, readText),
    broadcastToChannel: readOptional(submission.broadcastToChannel, readFlag),
    mentionParticipantIds: readOptional(
      submission.mentionParticipantIds,
      readTexts,
    ),
    artefactVersionIds: readOptional(submission.artefactVersionIds, readTexts),
    ...(files.length === 0
      ? {}
      : {
          files: files.map(({ id, name }) => ({
            id,
            file: null,
            name,
            refusal: null,
          })),
        }),
    errorMessage: null,
  };
}

function readUnsent(value: unknown) {
  const unsent = readFields(value);
  const reason = readText(unsent.reason);
  const files = readList(unsent.files, readFile);
  return {
    files,
    entry: {
      submission: readSubmission(unsent.submission, files),
      afterSequence: readSequence(unsent.afterSequence),
      mayHaveArrived: readFlag(unsent.mayHaveArrived),
      status: {
        kind: "failed" as const,
        reason,
        ...(readFlag(unsent.isStopped) ? { isStopped: true as const } : {}),
        ...(readFlag(unsent.isFileGone) ? { isFileGone: true as const } : {}),
      },
    },
    isRefused: readFlag(unsent.isRefused),
  };
}

export function readKeptTexts(json: string): TextsBack | null {
  try {
    const kept = readFields(JSON.parse(json));
    if (kept.version !== KEPT_VERSION) return null;
    return {
      pageId: readText(kept.pageId),
      places: readList(kept.places, (item) => {
        const { place, drafts } = readFields(item);
        return { place: readText(place), drafts: readList(drafts, readDraft) };
      }),
      chats: readList(kept.chats, (item) => {
        const { scope, unsent, backInField } = readFields(item);
        return {
          scope: readScope(scope),
          unsent: readList(unsent, readUnsent),
          backInField: readList(backInField, readDraft),
        };
      }),
    };
  } catch {
    return null;
  }
}
