import type { ListHeldFilesResponseDto } from "@nech/contracts";
import type { FileEntry } from "./rich-message";
import { isRecord } from "./shared";
import { fileViewOf, pictureKeyOf, type SentPicture } from "./shared-files";
import { parseFileBlock } from "./workspace-shell-model";

export const HELD_PICTURE_NAME = "heldPicture";

export type HeldFile = ListHeldFilesResponseDto["files"][number];
export type ClosedFile = Extract<HeldFile, { readonly type: "closed_file" }>;

export type HeldFilesState =
  | { readonly kind: "none" | "loading" | "failed" }
  | { readonly kind: "there"; readonly files: readonly HeldFile[] };

function parseHeldFile(raw: unknown): HeldFile | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw.type === "artefact_ref") return parseFileBlock(raw);
  const { type, versionId, filename, reason } = raw;
  if (type !== "closed_file" || typeof versionId !== "string") return undefined;
  if (reason === "gone") return { type, versionId, reason };
  return typeof filename === "string" &&
    (reason === "other_chat" || reason === "one_person")
    ? { type, versionId, filename, reason }
    : undefined;
}

export function parseListHeldFilesResponse(
  raw: unknown,
): ListHeldFilesResponseDto | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.files)) return undefined;
  const files = raw.files.map(parseHeldFile);
  return files.every((file) => file !== undefined) ? { files } : undefined;
}

export const namesInOrder = (
  state: HeldFilesState,
  known: readonly string[],
): readonly string[] =>
  state.kind === "there"
    ? state.files.flatMap((file) =>
        file.type === "closed_file" && file.reason === "gone"
          ? []
          : [file.filename],
      )
    : known;

export function openFilesOf(files: readonly HeldFile[]): readonly FileEntry[] {
  return files.flatMap((block, index) =>
    block.type === "artefact_ref" ? [{ block, index }] : [],
  );
}

export function closedFilesOf(
  files: readonly HeldFile[],
): readonly ClosedFile[] {
  return files.filter((file) => file.type === "closed_file");
}

export function closedFileWords(
  { reason }: Pick<ClosedFile, "reason">,
  agentName: string,
): string {
  switch (reason) {
    case "other_chat":
      return `This file is from a different chat, so it does not open here. Ask ${agentName} what is in it.`;
    case "one_person":
      return `Only ${agentName} can open this file. Ask ${agentName} what is in it.`;
    case "gone":
      return "This file is no longer here.";
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

export function listHeldPictures({
  heldTextId,
  files,
  sender,
  postedAt,
}: {
  readonly heldTextId: string;
  readonly files: readonly HeldFile[];
  readonly sender: string;
  readonly postedAt: string;
}): readonly SentPicture[] {
  return openFilesOf(files).flatMap(({ block, index }) => {
    const view = fileViewOf(block);
    return view.kind === "picture"
      ? [
          {
            key: pictureKeyOf(heldTextId, index),
            file: block,
            shape: view.shape,
            sender,
            postedAt,
          },
        ]
      : [];
  });
}

export type FilesLook =
  | { readonly kind: "free" }
  | { readonly kind: "list" | "pictures" | "blind"; readonly words: string };

const FREE: FilesLook = { kind: "free" };

export const maySendAfter = ({ kind }: FilesLook): boolean =>
  kind === "free" || kind === "blind";

const theFiles = (count: number): string =>
  count === 1 ? "the file" : "the files";

export const failureWords = (fileCount: number): string =>
  `Nech could not show ${theFiles(fileCount)}.`;

const loadingWords = (count: number, name: string): string =>
  count === 1
    ? `The ${name} is loading. You can send when it is here.`
    : `The ${name}s are loading. You can send when they are here.`;

export function lookAtFiles({
  state,
  form,
  fileCount,
  pictureKeys,
  settledKeys,
}: {
  readonly state: HeldFilesState;
  readonly form: "answer" | "message";
  readonly fileCount: number;
  readonly pictureKeys: readonly string[];
  readonly settledKeys: ReadonlySet<string>;
}): FilesLook {
  const files = theFiles(fileCount);
  const them = fileCount === 1 ? "it" : "them";
  switch (state.kind) {
    case "none":
      return FREE;
    case "loading":
      return { kind: "list", words: loadingWords(fileCount, "file") };
    case "failed":
      return {
        kind: "blind",
        words:
          form === "message"
            ? `Nech could not show ${files}. You send ${them} without a look.`
            : `Nech could not show ${files} of this answer. You send it without a look at ${them}.`,
      };
    case "there":
      return pictureKeys.every((key) => settledKeys.has(key))
        ? FREE
        : {
            kind: "pictures",
            words: loadingWords(pictureKeys.length, "picture"),
          };
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}
