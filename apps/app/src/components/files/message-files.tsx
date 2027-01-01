"use client";

import type { ArtefactRefBlockDto } from "@nech/contracts";
import { Button, cn } from "@nech/ui";
import { ImageOff, ShieldCheck } from "lucide-react";
import * as React from "react";
import {
  fileNameWords,
  PICTURE_CHECK_WORDS,
  PICTURE_FAILURE_WORDS,
} from "../../lib/file-words";
import type { FileEntry } from "../../lib/rich-message";
import {
  fileAddressesOf,
  fileViewOf,
  pictureBox,
  pictureKeyOf,
  type FileAddresses,
  type FileSurface,
  type PictureBox,
  type PictureShape,
  type SentPicture,
} from "../../lib/shared-files";
import { FileCard } from "./file-card";
import { PICTURE_EDGE_CLASS } from "./picture-edge";
import { useOpenPicture } from "./picture-gallery";

const BOX_CLASS =
  "relative block min-h-12 min-w-12 max-w-full flex-none overflow-hidden rounded-lg bg-surface-subtle p-0";

function shapeOf({ width, height }: PictureShape) {
  return {
    aspectRatio: `${width} / ${height}`,
    maxHeight: `max(3rem, ${height}px)`,
  };
}

function widthOf({ width, sharesItsRow }: PictureBox): string {
  return `min(${sharesItsRow ? "50% - 4px" : "100%"}, ${width}px)`;
}

function hasRoomForWords({ width, height }: PictureShape): boolean {
  return width >= 200 || (width >= 96 && height >= 128);
}

function PicturePlace({
  file,
  box,
  icon,
  words,
  bar,
  children,
}: {
  readonly file: ArtefactRefBlockDto;
  readonly box: PictureBox;
  readonly icon: React.ReactNode;
  readonly words: string;
  readonly bar?: React.ReactNode;
  readonly children?: React.ReactNode;
}): React.JSX.Element {
  const isInside = hasRoomForWords(box);
  const isLow = isInside && box.height < 128;
  const hasAction = children !== undefined;
  const content = (
    <>
      <span
        className={cn(
          "text-[13px]/[18px] text-ink-muted",
          hasAction && (isLow ? "@max-[13rem]:sr-only" : "@max-[8rem]:sr-only"),
        )}
      >
        {words}
      </span>
      {children}
    </>
  );
  return (
    <div
      data-testid="artefact-card"
      data-artefact-id={file.artefactId}
      data-version-id={file.versionId}
      className="flex max-w-full items-center gap-2"
      style={isInside ? { width: widthOf(box) } : undefined}
    >
      <div
        className={cn(
          "@container",
          BOX_CLASS,
          PICTURE_EDGE_CLASS,
          isInside && "w-full",
        )}
        style={isInside ? shapeOf(box) : { width: box.width, ...shapeOf(box) }}
      >
        <div
          className={cn(
            "absolute inset-0 flex items-center justify-center gap-2 px-2 text-center",
            isLow ? "flex-row" : "flex-col",
          )}
        >
          <span
            className={cn(
              isInside && !isLow && "@max-[8rem]:hidden",
              isInside && !isLow && hasAction && "@max-[13rem]:hidden",
            )}
          >
            {icon}
          </span>
          {isInside ? content : null}
        </div>
        {bar}
      </div>
      {isInside ? null : content}
    </div>
  );
}

function PictureInCheck({
  file,
  box,
}: {
  readonly file: ArtefactRefBlockDto;
  readonly box: PictureBox;
}): React.JSX.Element {
  return (
    <PicturePlace
      file={file}
      box={box}
      words={PICTURE_CHECK_WORDS}
      icon={
        <ShieldCheck
          className="size-4 shrink-0 text-accent"
          aria-hidden="true"
        />
      }
      bar={
        <span
          aria-hidden="true"
          className="absolute bottom-0 left-0 h-[3px] w-[38%] animate-[file-check_1.8s_ease-in-out_infinite] bg-accent motion-reduce:hidden"
        />
      }
    />
  );
}

function MessagePicture({
  pictureKey,
  file,
  shape,
  box,
  addresses,
  onSettled,
}: {
  readonly pictureKey: string;
  readonly file: ArtefactRefBlockDto;
  readonly shape: PictureShape;
  readonly box: PictureBox;
  readonly addresses: FileAddresses;
  readonly onSettled: ((pictureKey: string) => void) | undefined;
}): React.JSX.Element {
  const openPicture = useOpenPicture();
  const [isBroken, setIsBroken] = React.useState(false);
  const [isSecondTry, setIsSecondTry] = React.useState(false);
  const [hadFocus, setHadFocus] = React.useState(false);
  const name = fileNameWords(file.filename);
  const findEarlyResult = React.useCallback(
    (image: HTMLImageElement | null): void => {
      if (image === null || !image.complete) return;
      if (image.naturalWidth === 0) setIsBroken(true);
      onSettled?.(pictureKey);
    },
    [onSettled, pictureKey],
  );
  if (isBroken && isSecondTry) {
    return (
      <FileCard
        file={file}
        state="ready"
        addresses={addresses}
        takesFocus={hadFocus}
      />
    );
  }
  if (isBroken) {
    return (
      <PicturePlace
        file={file}
        box={box}
        words={PICTURE_FAILURE_WORDS}
        icon={
          <ImageOff
            className="size-4 shrink-0 text-ink-muted"
            aria-hidden="true"
          />
        }
      >
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="shrink-0"
          onClick={() => {
            setIsSecondTry(true);
            setIsBroken(false);
          }}
        >
          Try again
          <span className="sr-only"> to load {name}</span>
        </Button>
      </PicturePlace>
    );
  }
  return (
    <Button
      type="button"
      variant="ghost"
      data-testid="artefact-card"
      data-artefact-id={file.artefactId}
      data-version-id={file.versionId}
      aria-label={`Open ${name}`}
      aria-haspopup="dialog"
      autoFocus={isSecondTry}
      className={cn("h-auto cursor-zoom-in", BOX_CLASS, PICTURE_EDGE_CLASS)}
      style={{ width: widthOf(box), ...shapeOf(box) }}
      onClick={(event) => openPicture(pictureKey, event.currentTarget)}
    >
      <img
        ref={findEarlyResult}
        src={addresses.chatPicture}
        alt={name}
        width={shape.width}
        height={shape.height}
        loading={onSettled === undefined ? "lazy" : "eager"}
        decoding="async"
        className="absolute inset-0 size-full object-scale-down"
        onLoad={() => onSettled?.(pictureKey)}
        onError={({ currentTarget }) => {
          setHadFocus(
            currentTarget.closest("button") === document.activeElement,
          );
          setIsBroken(true);
          onSettled?.(pictureKey);
        }}
      />
    </Button>
  );
}

export function SinglePicture({
  picture,
  surface,
}: {
  readonly picture: SentPicture;
  readonly surface: FileSurface;
}): React.JSX.Element | null {
  const { file, shape, key } = picture;
  if (file.state !== "ready" && file.state !== "checking") return null;
  const box = pictureBox(shape, 1);
  return (
    <div className="flex min-w-0 justify-center">
      {file.state === "checking" ? (
        <PictureInCheck file={file} box={box} />
      ) : (
        <MessagePicture
          key={key}
          pictureKey={key}
          file={file}
          shape={shape}
          box={box}
          addresses={fileAddressesOf(file, surface)}
          onSettled={undefined}
        />
      )}
    </div>
  );
}

export function MessageFiles({
  messageId,
  files,
  surface,
  onPictureSettled,
}: {
  readonly messageId: string;
  readonly files: readonly FileEntry[];
  readonly surface: FileSurface;
  readonly onPictureSettled?: (pictureKey: string) => void;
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
                onSettled={onPictureSettled}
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
