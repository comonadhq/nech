import type { ChatScope } from "./chat-scope";
import type { ChosenFile } from "./chosen-files";
import { hasContent, type Draft, type DraftPlace } from "./drafts";
import {
  lastingOf,
  refusalOfProgress,
  type FileProgress,
  type LastingProgress,
} from "./file-sending";
import type { OutboxEntry } from "./outbox";
import type { PendingSubmission } from "./pending-send";

export const KEPT_VERSION = 1;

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
> & {
  readonly refusedFiles: readonly {
    readonly id: string;
    readonly name: string;
    readonly refusal: string;
  }[];
};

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

export interface KeptFile {
  readonly id: string;
  readonly name: string;
  readonly progress: LastingProgress;
}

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
  readonly files: readonly KeptFile[];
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
  readonly progressOf: (file: ChosenFile) => FileProgress;
  readonly pageId: string;
}

interface LastFile {
  readonly id: string;
  readonly name: string;
  readonly progress: LastingProgress | null;
  readonly refusal: string | null;
}

interface KeptPlace {
  readonly place: string;
  readonly drafts: readonly KeptDraft[];
}

interface KeptChat {
  readonly scope: KeptScope;
  readonly unsent: readonly KeptUnsent[];
  readonly backInField: readonly KeptDraft[];
}

export interface TextsBack {
  readonly pageId: string;
  readonly places: readonly {
    readonly place: string;
    readonly drafts: readonly Draft[];
  }[];
  readonly chats: readonly {
    readonly scope: ChatScope;
    readonly unsent: readonly {
      readonly entry: OutboxEntry;
      readonly files: readonly KeptFile[];
      readonly isRefused: boolean;
    }[];
    readonly backInField: readonly Draft[];
  }[];
}

export const NOT_SENT_REASON = "The page closed before Nech sent it.";
export const NO_ANSWER_REASON =
  "The page closed before the answer came. Retry is safe, because one message arrives only once.";
export const COPIED_REASON =
  "This message also stands in a different tab. Retry is safe, because one message arrives only once.";
const CONTENT_GONE = "The page was closed before Nech had this file";

const keepDraft = (draft: Draft): KeptDraft => ({
  text: draft.text,
  artefactVersionIds: draft.artefactVersionIds,
  missingFiles: [
    ...draft.missingFiles,
    ...draft.files.flatMap(({ name, refusal }) =>
      refusal === null ? [name] : [],
    ),
  ],
  refusedFiles: draft.files.flatMap(({ id, name, refusal }) =>
    refusal === null ? [] : [{ id, name, refusal }],
  ),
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

const keepSubmission = (submission: PendingSubmission): KeptSubmission => ({
  idempotencyKey: submission.idempotencyKey,
  conversationId: submission.conversationId,
  channelSlug: submission.channelSlug,
  channelName: submission.channelName,
  text: submission.text,
  threadRootMessageId: submission.threadRootMessageId,
  broadcastToChannel: submission.broadcastToChannel,
  mentionParticipantIds: submission.mentionParticipantIds,
  artefactVersionIds: submission.artefactVersionIds,
});

function keepAsDraft(
  submission: PendingSubmission,
  files: readonly LastFile[],
): KeptDraft {
  return {
    text: submission.text,
    artefactVersionIds: submission.artefactVersionIds ?? [],
    missingFiles: files.flatMap(({ name, refusal }) =>
      refusal === null ? [name] : [],
    ),
    refusedFiles: files.flatMap(({ id, name, refusal }) =>
      refusal === null ? [] : [{ id, name, refusal }],
    ),
    isAlsoForChannel: submission.broadcastToChannel === true,
    messageKey: submission.idempotencyKey,
  };
}

function keepUnsent(
  { entry, isMessageOut, isRefused }: UnsentNow,
  files: readonly KeptFile[],
): KeptUnsent {
  const { status } = entry;
  const mayHaveArrived = entry.mayHaveArrived || isMessageOut;
  return {
    submission: keepSubmission(entry.submission),
    files,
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

function canStayUnsent(files: readonly LastFile[]): boolean {
  return (
    (files.length === 0 || files.some(({ progress }) => progress !== null)) &&
    files.every(
      ({ progress, refusal }) => progress !== null || refusal !== null,
    )
  );
}

export function writeTexts({
  places,
  chats,
  progressOf,
  pageId,
}: TextsNow): string | null {
  const keptPlaces = places.flatMap(
    ([place, { field, older }]): readonly KeptPlace[] => {
      const drafts = [field, ...older].filter(hasContent).map(keepDraft);
      return drafts.length === 0 ? [] : [{ place, drafts }];
    },
  );
  const keptChats = chats.flatMap(({ scope, unsent }): readonly KeptChat[] => {
    const backInField: KeptDraft[] = [];
    const kept = unsent.flatMap((now): readonly KeptUnsent[] => {
      if (now.entry.status.kind === "sent") return [];
      const files = (now.entry.submission.files ?? []).map((file) => ({
        id: file.id,
        name: file.name,
        progress: lastingOf(progressOf(file)),
        refusal: refusalOfProgress(progressOf(file)),
      }));
      if (now.isRefused || canStayUnsent(files))
        return [
          keepUnsent(
            now,
            files.map(({ id, name, progress, refusal }) => ({
              id,
              name,
              progress: progress ?? {
                kind: "failed",
                reason: refusal ?? CONTENT_GONE,
                stored: null,
              },
            })),
          ),
        ];
      backInField.push(keepAsDraft(now.entry.submission, files));
      return [];
    });
    return kept.length + backInField.length === 0
      ? []
      : [{ scope: keepScope(scope), unsent: kept, backInField }];
  });
  if (keptPlaces.length + keptChats.length === 0) return null;
  return JSON.stringify({
    version: KEPT_VERSION,
    pageId,
    places: keptPlaces,
    chats: keptChats,
  });
}
