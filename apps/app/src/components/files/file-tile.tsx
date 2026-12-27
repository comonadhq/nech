"use client";

import { cn, CompactButton } from "@nech/ui";
import { X } from "lucide-react";
import * as React from "react";
import type { ChosenFile } from "../../lib/chosen-files";
import type { FileProgress } from "../../lib/file-sending";
import { fileKindOf } from "../../lib/file-kinds";
import { fileSizeWords } from "../../lib/file-words";
import { jpegReasonOf, type NamedFile } from "../../lib/shown-picture";
import { pressOnce } from "../list-page/late-clicks";
import { READING_WORDS } from "./use-photo-check";
import { ICON_OF_SIGN } from "./file-card";

export type FileTileState =
  | { readonly kind: "chosen"; readonly original?: boolean }
  | { readonly kind: "reading" }
  | { readonly kind: "refused"; readonly reason: string }
  | FileProgress;

const MAY_SHOW = /^image\/(?!svg)/;

function wordsOf(state: FileTileState, size: string): string {
  switch (state.kind) {
    case "reading":
      return READING_WORDS;
    case "chosen":
      return size;
    case "refused":
    case "failed":
      return state.reason;
    case "waiting":
      return `${size}, waits`;
    case "no-connection":
      return "Waits for your connection";
    case "uploading":
      if (state.percent === null) return `${size}, goes to Nech`;
      return state.isAgain
        ? `Starts again, ${state.percent} %`
        : `${size}, ${state.percent} %`;
    case "saving":
      return "Nech saves it";
    case "checking":
      return "Nech checks it for viruses";
    case "ready":
      return `${size}, ready`;
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}

function jpegWords(chosen: NamedFile): string {
  const reason = jpegReasonOf(chosen);
  switch (reason) {
    case null:
      return "";
    case "format":
      return ", goes out as JPEG";
    case "size":
      return ", goes out smaller, as JPEG";
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

function SmallPicture({
  file,
  onFailure,
}: {
  readonly file: File;
  readonly onFailure: () => void;
}): React.JSX.Element {
  const imageRef = React.useRef<HTMLImageElement>(null);
  React.useEffect(() => {
    const image = imageRef.current;
    if (image === null) return;
    const address = URL.createObjectURL(file);
    image.src = address;
    return () => URL.revokeObjectURL(address);
  }, [file]);
  return (
    <img
      ref={imageRef}
      alt=""
      onError={onFailure}
      className="size-10 shrink-0 rounded-md bg-surface-hover object-cover"
    />
  );
}

export function FileTile({
  file: { file, name, library },
  state,
  onRemove,
  onCannotShow,
}: {
  readonly file: ChosenFile;
  readonly state: FileTileState;
  readonly onRemove?: (() => void) | undefined;
  readonly onCannotShow?: (() => void) | undefined;
}): React.JSX.Element {
  const [canShow, setCanShow] = React.useState(MAY_SHOW.test(file.type));
  const isBad = state.kind === "refused" || state.kind === "failed";
  const percent = state.kind === "uploading" ? state.percent : null;
  const isMoving =
    state.kind === "reading" ||
    state.kind === "saving" ||
    state.kind === "checking" ||
    (state.kind === "uploading" && percent === null);
  const sizeWords = `${fileSizeWords(file.size)}${
    canShow &&
    library === undefined &&
    state.kind === "chosen" &&
    !state.original
      ? jpegWords({ file, name })
      : ""
  }`;
  const Sign =
    ICON_OF_SIGN[
      fileKindOf({ filename: name, detectedMimeType: file.type }).sign
    ];
  return (
    <li
      data-testid="file-tile"
      data-state={state.kind}
      className={cn(
        "relative flex min-h-13 min-w-0 items-center gap-2 overflow-hidden rounded-lg p-1.5",
        isBad ? "bg-danger-subtle" : "bg-surface-subtle",
      )}
    >
      {canShow && state.kind !== "refused" && state.kind !== "reading" ? (
        <SmallPicture
          file={file}
          onFailure={() => {
            setCanShow(false);
            onCannotShow?.();
          }}
        />
      ) : (
        <span
          className={cn(
            "grid size-10 shrink-0 place-items-center",
            isBad ? "text-danger" : "text-ink-muted",
          )}
        >
          <Sign className="size-5" aria-hidden="true" />
        </span>
      )}
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-[13px]/[18px] font-medium text-ink touch:text-[15px]/5">
          {name}
        </span>
        <span
          className={cn(
            "text-xs/4 [overflow-wrap:anywhere] touch:text-[13px]/[18px]",
            isBad ? "text-danger" : "text-ink-muted",
          )}
        >
          {wordsOf(state, sizeWords)}
        </span>
      </span>
      {onRemove === undefined ? null : (
        <CompactButton
          type="button"
          size="bar-icon"
          variant="ghost"
          aria-label={`Remove ${name}`}
          onClick={(press) => pressOnce(press, onRemove)}
        >
          <X className="size-4" aria-hidden="true" />
        </CompactButton>
      )}
      {percent === null ? null : (
        <span
          role="progressbar"
          aria-label={name}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          data-testid="file-tile-percent"
          className="absolute bottom-0 left-0 h-0.75 rounded-full bg-state-moving"
          style={{ width: `${percent}%` }}
        />
      )}
      {isMoving ? (
        <span
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-0.75 overflow-hidden motion-reduce:hidden"
        >
          <span className="block h-full w-2/5 animate-[file-check_1.8s_ease-in-out_infinite] rounded-full bg-state-moving" />
        </span>
      ) : null}
    </li>
  );
}
