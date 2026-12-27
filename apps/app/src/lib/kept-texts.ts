import type { ChatScope } from "./chat-scope";
import { placeOf } from "./chat-scope";
import type { ChosenFile } from "./chosen-files";
import {
  EMPTY_DRAFT,
  isEmptyDraft,
  type Draft,
  type DraftPlace,
} from "./drafts";
import type { OutboxEntry } from "./outbox";
import type { PendingSubmission } from "./pending-send";
import { isRecord } from "./shared";

const VERSION = 1;

type Decision = "kept" | "other form" | "dropped";
type KeptPart<Shape, Decisions extends Record<keyof Shape, Decision>> = {
  readonly [
    Field in keyof Shape as Decisions[Field] extends "kept" ? Field : never
  ]: Shape[Field];
};

type KeptDraft = KeptPart<
  Draft,
  {
    text: "kept";
    artefactVersionIds: "kept";
    missingFiles: "kept";
    isAlsoForChannel: "kept";
    messageKey: "kept";
    files: "other form";
    leftOutCount: "dropped";
  }
>;

type KeptScope = KeptPart<
  ChatScope,
  {
    workspaceId: "kept";
    workspaceSlug: "kept";
    participantId: "kept";
    conversationId: "kept";
    threadRootMessageId: "kept";
    label: "kept";
    href: "kept";
  }
>;

type KeptSubmission = KeptPart<
  PendingSubmission,
  {
    idempotencyKey: "kept";
    conversationId: "kept";
    channelSlug: "kept";
    channelName: "kept";
    text: "kept";
    threadRootMessageId: "kept";
    broadcastToChannel: "kept";
    mentionParticipantIds: "kept";
    artefactVersionIds: "kept";
    files: "other form";
    errorMessage: "dropped";
  }
>;

type KeptUnsent = KeptPart<
  OutboxEntry,
  {
    afterSequence: "kept";
    mayHaveArrived: "kept";
    submission: "other form";
    status: "other form";
  }
> & {
  readonly submission: KeptSubmission;
  readonly reason: string;
  readonly isStopped: boolean;
  readonly isFileGone: boolean;
  readonly isRefused: boolean;
};

export interface UnsentNow {
  readonly entry: OutboxEntry;
  readonly isMessageOut: boolean;
  readonly isRefused: boolean;
}

export interface TextsNow {
  readonly places: readonly (readonly [string, DraftPlace])[];
  readonly chats: readonly {
    readonly scope: ChatScope;
    readonly unsent: readonly UnsentNow[];
  }[];
  readonly readyVersionOf: (file: ChosenFile) => string | null;
}

interface KeptPlace {
  readonly place: string;
  readonly drafts: readonly KeptDraft[];
}

interface KeptChat {
  readonly scope: KeptScope;
  readonly unsent: readonly KeptUnsent[];
}

export interface TextsBack {
  readonly places: readonly {
    readonly place: string;
    readonly drafts: readonly Draft[];
  }[];
  readonly chats: readonly {
    readonly scope: ChatScope;
    readonly unsent: readonly {
      readonly entry: OutboxEntry;
      readonly isRefused: boolean;
    }[];
  }[];
}

export const NOT_SENT_REASON = "The page closed before Nech sent it.";
export const NO_ANSWER_REASON =
  "The page closed before the answer came. Retry is safe, because one message arrives only once.";

const namesOf = (files: readonly ChosenFile[]): readonly string[] =>
  files.flatMap(({ name, refusal }) => (refusal === null ? [name] : []));

const keepDraft = (draft: Draft): KeptDraft => ({
  text: draft.text,
  artefactVersionIds: draft.artefactVersionIds,
  missingFiles: [...draft.missingFiles, ...namesOf(draft.files)],
  isAlsoForChannel: draft.isAlsoForChannel,
  messageKey: draft.messageKey,
});

const keepScope = (scope: ChatScope): KeptScope => ({
  workspaceId: scope.workspaceId,
  workspaceSlug: scope.workspaceSlug,
  participantId: scope.participantId,
  conversationId: scope.conversationId,
  threadRootMessageId: scope.threadRootMessageId,
  label: scope.label,
  href: scope.href,
});

function keepSubmission(
  submission: PendingSubmission,
  newVersionIds: readonly string[],
): KeptSubmission {
  return {
    idempotencyKey: submission.idempotencyKey,
    conversationId: submission.conversationId,
    channelSlug: submission.channelSlug,
    channelName: submission.channelName,
    text: submission.text,
    threadRootMessageId: submission.threadRootMessageId,
    broadcastToChannel: submission.broadcastToChannel,
    mentionParticipantIds: submission.mentionParticipantIds,
    artefactVersionIds: [
      ...(submission.artefactVersionIds ?? []),
      ...newVersionIds,
    ],
  };
}

const keepAsDraft = (submission: PendingSubmission): KeptDraft => ({
  text: submission.text,
  artefactVersionIds: submission.artefactVersionIds ?? [],
  missingFiles: namesOf(submission.files ?? []),
  isAlsoForChannel: submission.broadcastToChannel === true,
  messageKey: submission.idempotencyKey,
});

function keepUnsent(
  { entry, isMessageOut, isRefused }: UnsentNow,
  newVersionIds: readonly string[],
): KeptUnsent {
  const { status } = entry;
  const mayHaveArrived = entry.mayHaveArrived || isMessageOut;
  return {
    submission: keepSubmission(entry.submission, newVersionIds),
    afterSequence: entry.afterSequence,
    mayHaveArrived,
    reason:
      status.kind === "failed"
        ? status.reason
        : mayHaveArrived
          ? NO_ANSWER_REASON
          : NOT_SENT_REASON,
    isStopped: status.kind === "failed" && status.isStopped === true,
    isFileGone: status.kind === "failed" && status.isFileGone === true,
    isRefused,
  };
}

export function writeTexts({
  places,
  chats,
  readyVersionOf,
}: TextsNow): string | null {
  const drafts = new Map<string, readonly KeptDraft[]>();
  const add = (place: string, more: readonly KeptDraft[]): void => {
    if (more.length > 0)
      drafts.set(place, [...(drafts.get(place) ?? []), ...more]);
  };
  for (const [place, { field, older }] of places)
    add(
      place,
      [field, ...older].flatMap((draft) => {
        const kept = keepDraft(draft);
        return isEmptyDraft({ ...EMPTY_DRAFT, ...kept }) ? [] : [kept];
      }),
    );
  const keptChats = chats.flatMap(({ scope, unsent }): readonly KeptChat[] => {
    const kept = unsent.flatMap((now): readonly KeptUnsent[] => {
      if (now.entry.status.kind === "sent") return [];
      const files = now.entry.submission.files ?? [];
      const versionIds = files.flatMap((file) => readyVersionOf(file) ?? []);
      if (versionIds.length === files.length)
        return [keepUnsent(now, versionIds)];
      add(placeOf(scope), [keepAsDraft(now.entry.submission)]);
      return [];
    });
    return kept.length === 0 ? [] : [{ scope: keepScope(scope), unsent: kept }];
  });
  if (drafts.size === 0 && keptChats.length === 0) return null;
  const keptPlaces: readonly KeptPlace[] = [...drafts].map(([place, kept]) => ({
    place,
    drafts: kept,
  }));
  return JSON.stringify({
    version: VERSION,
    places: keptPlaces,
    chats: keptChats,
  });
}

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
    files: [],
    missingFiles: readTexts(draft.missingFiles),
    leftOutCount: 0,
    isAlsoForChannel: readFlag(draft.isAlsoForChannel),
    messageKey: readText(draft.messageKey),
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

function readSubmission(value: unknown): PendingSubmission {
  const submission = readFields(value);
  const versionIds = readTexts(submission.artefactVersionIds);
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
    artefactVersionIds: versionIds.length === 0 ? undefined : versionIds,
    errorMessage: null,
  };
}

function readUnsent(value: unknown) {
  const unsent = readFields(value);
  const reason = readText(unsent.reason);
  return {
    entry: {
      submission: readSubmission(unsent.submission),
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
    if (kept.version !== VERSION) return null;
    return {
      places: readList(kept.places, (item) => {
        const { place, drafts } = readFields(item);
        return { place: readText(place), drafts: readList(drafts, readDraft) };
      }),
      chats: readList(kept.chats, (item) => {
        const { scope, unsent } = readFields(item);
        return {
          scope: readScope(scope),
          unsent: readList(unsent, readUnsent),
        };
      }),
    };
  } catch {
    return null;
  }
}
