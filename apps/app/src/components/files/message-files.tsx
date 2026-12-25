"use client";

import type { ArtefactRefBlockDto } from "@nech/contracts";
import { Button, cn } from "@nech/ui";
import { ShieldCheck } from "lucide-react";
import * as React from "react";
import { PICTURE_CHECK_WORDS } from "../../lib/file-words";
import type { FileEntry } from "../../lib/rich-message";
import {
  fileAddressesOf,
  fileViewOf,
  pictureBox,
  pictureKeyOf,
  type FileAddresses,
  type FileSurface,
  type PictureShape,
} from "../../lib/shared-files";
import { FileCard } from "./file-card";
import { PICTURE_EDGE_CLASS } from "./picture-edge";
import { useOpenPicture } from "./picture-gallery";

const BOX_CLASS =
  "relative block min-h-12 min-w-12 max-w-full flex-none overflow-hidden rounded-lg bg-surface-subtle p-0";

function sizeOf(box: PictureShape) {
  return {
    width: `min(100%, ${box.width}px)`,
    aspectRatio: `${box.width} / ${box.height}`,
  };
}

function hasRoomForWords({ width, height }: PictureShape): boolean {
  return (width >= 200 && height >= 72) || (width >= 96 && height >= 128);
}

function PictureInCheck({
  file,
  box,
}: {
  readonly file: ArtefactRefBlockDto;
  readonly box: PictureShape;
}): React.JSX.Element {
  const isInside = hasRoomForWords(box);
  const words = (
    <span className="text-[13px]/[18px] text-ink-muted">
      {PICTURE_CHECK_WORDS}
    </span>
  );
  return (
    <div
      data-testid="artefact-card"
      data-artefact-id={file.artefactId}
      data-version-id={file.versionId}
      className="flex max-w-full items-center gap-2"
      style={isInside ? { width: sizeOf(box).width } : undefined}
    >
      <div
        className={cn(BOX_CLASS, PICTURE_EDGE_CLASS, isInside && "w-full")}
        style={
          isInside
            ? { aspectRatio: sizeOf(box).aspectRatio }
            : { width: box.width, height: box.height }
        }
      >
        <div className="absolute inset-0 flex flex-wrap place-content-center items-center gap-x-2 px-2 text-center">
          <ShieldCheck
            className="size-4 shrink-0 text-accent"
            aria-hidden="true"
          />
          {isInside ? words : null}
        </div>
        <span
          aria-hidden="true"
          className="absolute bottom-0 left-0 h-[3px] w-[38%] bg-accent motion-safe:animate-[file-check_1.8s_ease-in-out_infinite]"
        />
      </div>
      {isInside ? null : words}
    </div>
  );
}

function MessagePicture({
  pictureKey,
  file,
  shape,
  box,
  addresses,
}: {
  readonly pictureKey: string;
  readonly file: ArtefactRefBlockDto;
  readonly shape: PictureShape;
  readonly box: PictureShape;
  readonly addresses: FileAddresses;
}): React.JSX.Element {
  const openPicture = useOpenPicture();
  const [isBroken, setIsBroken] = React.useState(false);
  const findEarlyFailure = React.useCallback(
    (image: HTMLImageElement | null): void => {
      if (image !== null && image.complete && image.naturalWidth === 0) {
        setIsBroken(true);
      }
    },
    [],
  );
  if (isBroken) {
    return <FileCard file={file} state="ready" addresses={addresses} />;
  }
  return (
    <Button
      type="button"
      variant="ghost"
      data-testid="artefact-card"
      data-artefact-id={file.artefactId}
      data-version-id={file.versionId}
      aria-label={`Open ${file.filename}`}
      aria-haspopup="dialog"
      className={cn("h-auto cursor-zoom-in", BOX_CLASS, PICTURE_EDGE_CLASS)}
      style={sizeOf(box)}
      onClick={(event) => openPicture(pictureKey, event.currentTarget)}
    >
      <img
        ref={findEarlyFailure}
        src={addresses.chatPicture}
        alt={file.filename}
        width={shape.width}
        height={shape.height}
        loading="lazy"
        decoding="async"
        className="absolute inset-0 size-full object-scale-down"
        onError={() => setIsBroken(true)}
      />
    </Button>
  );
}

export function MessageFiles({
  messageId,
  files,
  surface,
}: {
  readonly messageId: string;
  readonly files: readonly FileEntry[];
  readonly surface: FileSurface;
}): React.JSX.Element {
  const shown = files.map((entry) => ({
    ...entry,
    view: fileViewOf(entry.block),
  }));
  const pictureCount = shown.filter(({ view }) => view.kind !== "card").length;
  return (
    <div className="mt-1.5 flex flex-wrap items-start gap-2">
      {shown.map(({ block: file, index, view }) => {
        const key = `${file.versionId}-${index}`;
        const addresses = fileAddressesOf(file, surface);
        switch (view.kind) {
          case "card":
            return (
              <FileCard
                key={key}
                file={file}
                state={view.state}
                addresses={addresses}
              />
            );
          case "picture_in_check":
            return (
              <PictureInCheck
                key={key}
                file={file}
                box={pictureBox(view.shape, pictureCount)}
              />
            );
          case "picture":
            return (
              <MessagePicture
                key={key}
                pictureKey={pictureKeyOf(messageId, index)}
                file={file}
                shape={view.shape}
                box={pictureBox(view.shape, pictureCount)}
                addresses={addresses}
              />
            );
          default: {
            const unhandled: never = view;
            return unhandled;
          }
        }
      })}
    </div>
  );
}
