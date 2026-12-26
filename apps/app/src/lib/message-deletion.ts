import type {
  DeleteMessageResponseDto,
  PreviewMessageDeletionResponseDto,
} from "@nech/contracts";
import { fileNameWords } from "./file-words";
import {
  formatSenderName,
  namePartyFor,
  type SenderIdentity,
} from "./sender-person";
import { isRecord } from "./shared";
import type {
  WebConversationMessage,
  WorkspaceShellView,
} from "./workspace-shell-model";

type DeletedFileDto = NonNullable<DeleteMessageResponseDto["files"]>[number];
type FileToDeleteDto = PreviewMessageDeletionResponseDto["files"][number];

export type StayReason = Exclude<DeletedFileDto["result"], "gone"> | "unknown";

export interface DeletedFile extends Omit<DeletedFileDto, "result"> {
  readonly result: "gone" | StayReason;
}

export interface FileToDelete extends Omit<FileToDeleteDto, "staysBecause"> {
  readonly staysBecause: StayReason | null;
}

export interface MessageDeletionPreview {
  readonly files: readonly FileToDelete[];
}

export interface DeletedMessage extends Omit<
  DeleteMessageResponseDto,
  "files"
> {
  readonly files?: readonly DeletedFile[];
}

const KNOWN_REASONS = [
  "kept",
  "closed",
  "other_person",
  "task",
  "message",
  "approval",
  "elsewhere",
  "newer_version",
  "no_right",
] as const satisfies readonly StayReason[];

function readReason(raw: string): StayReason {
  return KNOWN_REASONS.find((reason) => reason === raw) ?? "unknown";
}

function parseEach<T>(
  raw: unknown,
  parse: (item: unknown) => T | undefined,
): readonly T[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items: T[] = [];
  for (const item of raw) {
    const parsed = parse(item);
    if (parsed === undefined) return undefined;
    items.push(parsed);
  }
  return items;
}

function parseDeletedFile(raw: unknown): DeletedFile | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.artefactId !== "string" ||
    typeof raw.filename !== "string" ||
    typeof raw.result !== "string"
  ) {
    return undefined;
  }
  return {
    artefactId: raw.artefactId,
    filename: raw.filename,
    result: raw.result === "gone" ? "gone" : readReason(raw.result),
  };
}

export function parseDeletedFiles(
  raw: unknown,
): readonly DeletedFile[] | undefined {
  return parseEach(raw, parseDeletedFile);
}

function parseFileToDelete(raw: unknown): FileToDelete | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.artefactId !== "string" ||
    typeof raw.filename !== "string" ||
    (raw.staysBecause !== null && typeof raw.staysBecause !== "string") ||
    (raw.uploadedByParticipantId !== null &&
      typeof raw.uploadedByParticipantId !== "string")
  ) {
    return undefined;
  }
  return {
    artefactId: raw.artefactId,
    filename: raw.filename,
    staysBecause:
      raw.staysBecause === null ? null : readReason(raw.staysBecause),
    uploadedByParticipantId: raw.uploadedByParticipantId,
  };
}

export function parseMessageDeletionPreview(
  raw: unknown,
): MessageDeletionPreview | undefined {
  if (!isRecord(raw)) return undefined;
  const files = parseEach(raw.files, parseFileToDelete);
  return files === undefined ? undefined : { files };
}

export function countFilesOf(blocks: WebConversationMessage["blocks"]): number {
  return new Set(
    blocks.flatMap((block) =>
      block.type === "artefact_ref" ? [block.artefactId] : [],
    ),
  ).size;
}

export interface PeopleOnPage {
  readonly viewerParticipantId: string;
  readonly participants: WorkspaceShellView["participants"];
  readonly sender: SenderIdentity & { readonly senderParticipantId: string };
}

function nameUploader(
  uploaderId: string | null,
  { viewerParticipantId, participants, sender }: PeopleOnPage,
): string | null {
  const found = participants.find(
    ({ participantId }) => participantId === uploaderId,
  );
  if (found !== undefined) {
    return namePartyFor(viewerParticipantId, {
      displayName: found.displayName,
      kind: found.kind,
      ownerParticipantId: found.directory?.ownerParticipantId ?? null,
      ownerDisplayName: found.directory?.ownerDisplayName,
    });
  }
  return sender.senderParticipantId === uploaderId
    ? formatSenderName(sender)
    : null;
}

export interface FileSentence {
  readonly name: string;
  readonly fate: string;
}

function fateWords(
  result: "gone" | StayReason,
  uploader: string | null,
): string {
  switch (result) {
    case "gone":
      return "goes away too, for everybody.";
    case "closed":
      return "is not here any more, because somebody took it back already.";
    case "other_person":
      return `stays, because ${uploader ?? "somebody else"} uploaded it.`;
    case "task":
      return "stays, because a task uses it.";
    case "message":
      return "stays, because a different message has it too.";
    case "approval":
      return "stays, because an open approval uses it.";
    case "elsewhere":
      return "stays, because something else in Nech uses it.";
    case "newer_version":
      return "stays, because it has a newer version.";
    case "no_right":
      return "stays, because you cannot take files back.";
    case "kept":
      return "stays, because you kept it.";
    case "unknown":
      return "stays.";
    default: {
      const unhandled: never = result;
      return unhandled;
    }
  }
}

export function describeFileToDelete(
  file: FileToDelete,
  page: PeopleOnPage,
): FileSentence {
  return {
    name: fileNameWords(file.filename),
    fate: fateWords(
      file.staysBecause ?? "gone",
      nameUploader(file.uploadedByParticipantId, page),
    ),
  };
}

export function describeDeletedFile(file: DeletedFile): FileSentence {
  return {
    name: fileNameWords(file.filename),
    fate: fateWords(file.result, null),
  };
}

export type DeletionEnd =
  | { readonly kind: "some_stayed"; readonly files: readonly DeletedFile[] }
  | { readonly kind: "deleted_before" };

export type DeletionStep =
  | { readonly kind: "looking" }
  | { readonly kind: "lookup_failed" }
  | { readonly kind: "answered"; readonly files: readonly FileToDelete[] }
  | DeletionEnd;

export type DeletionPress = "with_files" | "message_only" | "close";

export interface DeletionQuestion {
  readonly title: string;
  readonly text: string;
  readonly first: {
    readonly label: string;
    readonly press: DeletionPress | null;
  };
  readonly second: {
    readonly label: string;
    readonly press: DeletionPress;
  } | null;
}

export const LOOKUP_FAILED_WORDS = "Nech could not look up the files.";
export const LOOKING_WORDS = "Nech looks up what happens to the files.";
export const SOMEBODY_TAKES_BACK_WORDS =
  "A workspace owner or an admin can take it back in the Library.";

const TITLE = "Delete this message?";
const MESSAGE_ONLY: DeletionQuestion = {
  title: TITLE,
  text: "The message goes away for everybody. You cannot undo it.",
  first: { label: "Delete the message", press: "message_only" },
  second: null,
};

export function findFilesThatGo(
  files: readonly FileToDelete[],
): readonly FileToDelete[] {
  return files.filter(({ staysBecause }) => staysBecause === null);
}

function askAboutFiles(count: number, isAnswered: boolean): DeletionQuestion {
  const files = count === 1 ? "the file" : "the files";
  return {
    title: TITLE,
    text: `The message goes away for everybody, also when you keep ${files}. You cannot undo it.`,
    first: {
      label: `Delete ${files} too`,
      press: isAnswered ? "with_files" : null,
    },
    second: { label: `Keep ${files}`, press: "message_only" },
  };
}

export function askAboutDeletion(
  step: DeletionStep,
  {
    fileCount,
    isOwnMessage,
  }: { readonly fileCount: number; readonly isOwnMessage: boolean },
): DeletionQuestion {
  switch (step.kind) {
    case "looking":
      return isOwnMessage
        ? askAboutFiles(fileCount, false)
        : { ...MESSAGE_ONLY, first: { ...MESSAGE_ONLY.first, press: null } };
    case "lookup_failed":
      return {
        ...MESSAGE_ONLY,
        first: {
          label: `Delete the message and keep the ${fileCount === 1 ? "file" : "files"}`,
          press: "message_only",
        },
      };
    case "answered": {
      const goes = findFilesThatGo(step.files);
      return goes.length === 0
        ? MESSAGE_ONLY
        : askAboutFiles(goes.length, true);
    }
    case "some_stayed":
      return {
        title: "The message is deleted",
        text: `Something changed while this question was open, so ${step.files.length === 1 ? "1 file stays" : `${step.files.length} files stay`}.`,
        first: { label: "Close", press: "close" },
        second: null,
      };
    case "deleted_before":
      return {
        title: "This message is deleted already",
        text:
          fileCount === 1
            ? "Nech does not know what happened to its file. The Library shows it if it stays."
            : "Nech does not know what happened to its files. The Library shows each file that stays.",
        first: { label: "Close", press: "close" },
        second: null,
      };
    default: {
      const unhandled: never = step;
      return unhandled;
    }
  }
}

export function endOfDeletion(
  answer: Pick<DeletedMessage, "alreadyDeleted" | "files">,
  filesCalledGone: readonly Pick<FileToDelete, "artefactId" | "filename">[],
): DeletionEnd | null {
  if (answer.alreadyDeleted) return { kind: "deleted_before" };
  const answered =
    answer.files ??
    filesCalledGone.map(({ artefactId, filename }) => ({
      artefactId,
      filename,
      result: "unknown" as const,
    }));
  const files = answered.filter(
    ({ artefactId, result }) =>
      filesCalledGone.some((file) => file.artefactId === artefactId) &&
      result !== "gone" &&
      result !== "closed",
  );
  return files.length === 0 ? null : { kind: "some_stayed", files };
}

export function whoTakesFilesBack(
  files: readonly FileToDelete[],
  {
    isOwnMessage,
    canManageWorkspace,
  }: { readonly isOwnMessage: boolean; readonly canManageWorkspace: boolean },
): "you" | "somebody_else" | null {
  if (
    isOwnMessage ||
    files.every(({ staysBecause }) => staysBecause !== "other_person")
  ) {
    return null;
  }
  return canManageWorkspace ? "you" : "somebody_else";
}
