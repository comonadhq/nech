import type { ArtefactRefBlockDto } from "@nech/contracts";
import type { SharedFileState } from "./file-words";
import {
  formatDayDividerLabel,
  formatMessageTimestamp,
  type ClientTimeContext,
} from "./message-feed-model";
import type { PictureSize } from "./picture-route";
import { formatSenderName } from "./sender-person";
import type { WebConversationMessage } from "./workspace-shell-model";

export type PictureShape = NonNullable<ArtefactRefBlockDto["picture"]>;

export type FileSurface =
  | { readonly kind: "workspace"; readonly workspaceSlug: string }
  | { readonly kind: "guest"; readonly contactId: string };

export type CardState = SharedFileState | "closed";

export type FileView =
  | { readonly kind: "picture"; readonly shape: PictureShape }
  | { readonly kind: "picture_in_check"; readonly shape: PictureShape }
  | { readonly kind: "card"; readonly state: CardState };

export function fileViewOf(
  file: Pick<ArtefactRefBlockDto, "state" | "picture">,
): FileView {
  const { state = "closed", picture } = file;
  if (picture !== undefined && state === "ready") {
    return { kind: "picture", shape: picture };
  }
  if (picture !== undefined && state === "checking") {
    return { kind: "picture_in_check", shape: picture };
  }
  return { kind: "card", state };
}

const BOX_OF_ONE: PictureShape = { width: 640, height: 400 };
const BOX_OF_MANY: PictureShape = { width: 336, height: 240 };

export interface PictureBox extends PictureShape {
  readonly sharesItsRow: boolean;
}

export function pictureBox(
  shape: PictureShape,
  picturesInMessage: number,
): PictureBox {
  const sharesItsRow = picturesInMessage > 1;
  const limit = sharesItsRow ? BOX_OF_MANY : BOX_OF_ONE;
  const scale = Math.min(
    1,
    limit.width / shape.width,
    limit.height / shape.height,
  );
  return {
    width: Math.max(1, Math.round(shape.width * scale)),
    height: Math.max(1, Math.round(shape.height * scale)),
    sharesItsRow,
  };
}

export interface FileAddresses {
  readonly chatPicture: string;
  readonly fullPicture: string;
  readonly download: string;
  readonly page: string | null;
}

export function libraryAddressOf(
  workspaceSlug: string,
  artefactId: string,
): string {
  return `/w/${encodeURIComponent(workspaceSlug)}/artefacts?artefactId=${encodeURIComponent(artefactId)}`;
}

export function chatFilesAddressOf(
  workspaceSlug: string,
  conversationId: string,
): string {
  return `/w/${encodeURIComponent(workspaceSlug)}/artefacts?conversationId=${encodeURIComponent(conversationId)}`;
}

export function fileAddressesOf(
  file: Pick<ArtefactRefBlockDto, "artefactId" | "versionNumber">,
  surface: FileSurface,
): FileAddresses {
  const id = encodeURIComponent(file.artefactId);
  const isGuest = surface.kind === "guest";
  const slug = isGuest ? "" : encodeURIComponent(surface.workspaceSlug);
  const root = isGuest ? "/api/guest" : `/api/workspaces/${slug}`;
  const guest = isGuest
    ? `&contactId=${encodeURIComponent(surface.contactId)}`
    : "";
  const picture = (size: PictureSize): string =>
    `${root}/artefacts/${id}/picture?version=${file.versionNumber}&size=${size}${guest}`;
  return {
    chatPicture: picture("chat"),
    fullPicture: picture("full"),
    download: `${root}/artefacts/${id}/download?version=${file.versionNumber}${guest}`,
    page: isGuest
      ? null
      : libraryAddressOf(surface.workspaceSlug, file.artefactId),
  };
}

export function pictureKeyOf(messageId: string, blockIndex: number): string {
  return `${messageId}:${blockIndex}`;
}

export interface SentPicture {
  readonly key: string;
  readonly file: ArtefactRefBlockDto;
  readonly shape: PictureShape;
  readonly sender: string;
  readonly postedAt: string;
}

function showsItsBlocks(message: WebConversationMessage): boolean {
  return (
    message.status !== "deleted" &&
    message.kind !== "approval_request" &&
    message.blocks.every((block) => block.type !== "redacted")
  );
}

export function listSentPictures(
  messages: readonly WebConversationMessage[],
  surface: FileSurface["kind"],
): readonly SentPicture[] {
  return messages.filter(showsItsBlocks).flatMap((message) =>
    message.blocks.flatMap((block, index) => {
      if (block.type !== "artefact_ref") return [];
      const view = fileViewOf(block);
      if (view.kind !== "picture") return [];
      return [
        {
          key: pictureKeyOf(message.id, index),
          file: block,
          shape: view.shape,
          sender:
            surface === "guest"
              ? message.senderDisplayName
              : formatSenderName(message),
          postedAt: message.postedAt,
        },
      ];
    }),
  );
}

export function sentAtWords(postedAt: string, time: ClientTimeContext): string {
  const day = formatDayDividerLabel(postedAt, time);
  const { label } = formatMessageTimestamp(postedAt, time);
  return day === "Today" || day === "Yesterday"
    ? `${day.toLowerCase()} ${label}`
    : `${day}, ${label}`;
}

export type PictureStep = -1 | 0 | 1;

export function stepOfKey(press: {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}): PictureStep {
  if (press.altKey || press.ctrlKey || press.metaKey) return 0;
  if (press.key === "ArrowLeft") return -1;
  return press.key === "ArrowRight" ? 1 : 0;
}

const SWIPE_MIN_POINTS = 48;

export function stepOfSwipe(move: {
  readonly x: number;
  readonly y: number;
}): PictureStep {
  const isSwipe =
    Math.abs(move.x) >= SWIPE_MIN_POINTS &&
    Math.abs(move.x) > 2 * Math.abs(move.y);
  if (!isSwipe) return 0;
  return move.x < 0 ? 1 : -1;
}
