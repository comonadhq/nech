"use client";

import {
  Alert,
  AlertDescription,
  Button,
  cn,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@nech/ui";
import { ArrowLeft, ArrowRight, Download, Info, X } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { fileNameWords } from "../../lib/file-words";
import type { ClientTimeContext } from "../../lib/message-feed-model";
import {
  sentAtWords,
  stepOfKey,
  stepOfSwipe,
  type FileAddresses,
  type PictureShape,
  type SentPicture,
} from "../../lib/shared-files";
import { PICTURE_EDGE_CLASS } from "./picture-edge";

const LAYER_CLASS =
  "inset-0 m-0 flex h-dvh max-h-none w-screen max-w-none translate-x-0 translate-y-0 flex-col overflow-hidden overscroll-none rounded-none border-0 bg-canvas p-0 sm:p-0";
const BAR_ACTION_CLASS = "shrink-0 max-md:size-10 max-md:p-0";
const CLOSE_CLASS =
  "shrink-0 border-0 bg-transparent p-0 text-ink-secondary hover:bg-surface-hover hover:text-ink";

function figureStyle(shape: PictureShape): React.CSSProperties {
  const heightShare = (100 * shape.width) / shape.height;
  return {
    width: `min(100cqw, ${heightShare}cqh, ${shape.width}px)`,
    aspectRatio: `${shape.width} / ${shape.height}`,
  };
}

function LargePicture({
  picture,
  addresses,
}: {
  readonly picture: SentPicture;
  readonly addresses: FileAddresses;
}): React.JSX.Element {
  const [isLargeThere, setIsLargeThere] = React.useState(false);
  const [failures, setFailures] = React.useState<ReadonlySet<string>>(
    new Set(),
  );
  const { chatPicture, fullPicture } = addresses;
  const reportFailure = (address: string): void =>
    setFailures((before) => new Set([...before, address]));
  if (failures.has(chatPicture) && failures.has(fullPicture)) {
    return (
      <Alert tone="danger" className="max-w-sm">
        <AlertDescription>
          Nech could not show this picture. Check your connection and open it
          again.
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <div
      className={cn(
        "relative min-h-px min-w-px overflow-hidden md:rounded-md",
        PICTURE_EDGE_CLASS,
      )}
      style={figureStyle(picture.shape)}
    >
      {failures.has(chatPicture) ? null : (
        <img
          src={chatPicture}
          alt=""
          className="absolute inset-0 size-full object-contain"
          onError={() => reportFailure(chatPicture)}
        />
      )}
      <img
        src={fullPicture}
        alt={fileNameWords(picture.file.filename)}
        decoding="async"
        data-testid="large-picture"
        className={cn(
          "absolute inset-0 size-full object-contain",
          isLargeThere ? "opacity-100" : "opacity-0",
        )}
        onLoad={() => setIsLargeThere(true)}
        onError={() => reportFailure(fullPicture)}
      />
    </div>
  );
}

function StepButton({
  step,
  isPossible,
  className,
  onStep,
}: {
  readonly step: -1 | 1;
  readonly isPossible: boolean;
  readonly className: string;
  readonly onStep: (step: -1 | 1) => void;
}): React.JSX.Element {
  const Icon = step === -1 ? ArrowLeft : ArrowRight;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      disabled={!isPossible}
      focusableWhenDisabled
      aria-label={step === -1 ? "Previous picture" : "Next picture"}
      className={cn("rounded-full aria-disabled:opacity-30", className)}
      onClick={() => onStep(step)}
    >
      <Icon className="size-4" aria-hidden="true" />
    </Button>
  );
}

export function PictureDialog({
  isOpen,
  picture,
  addresses,
  place,
  total,
  hasMore,
  goneWords,
  timeContext,
  findFocus,
  onStep,
  onClose,
  onClosed,
}: {
  readonly isOpen: boolean;
  readonly picture: SentPicture;
  readonly addresses: FileAddresses;
  readonly place: number;
  readonly total: number;
  readonly hasMore: boolean;
  readonly goneWords: string;
  readonly timeContext: ClientTimeContext;
  readonly findFocus: () => HTMLElement | null;
  readonly onStep: (step: -1 | 1) => void;
  readonly onClose: () => void;
  readonly onClosed: () => void;
}): React.JSX.Element {
  const swipeStart = React.useRef<{ x: number; y: number } | null>(null);
  const isGone = place < 0;
  const filename = isGone ? "Picture" : fileNameWords(picture.file.filename);
  const sent = isGone
    ? null
    : `${picture.sender}, ${sentAtWords(picture.postedAt, timeContext)}`;
  const hasSteps = !isGone && total > 1;
  const count = hasSteps && !hasMore ? `${place + 1} of ${total}` : null;
  const steps = {
    before: { step: -1, isPossible: place > 0, onStep },
    after: { step: 1, isPossible: place < total - 1, onStep },
  } as const;

  return (
    <Dialog
      open={isOpen}
      container={document.body}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) onClosed();
      }}
    >
      <DialogContent
        style={{
          paddingTop: "var(--nech-safe-top)",
          paddingLeft: "var(--nech-safe-left)",
          paddingRight: "var(--nech-safe-right)",
        }}
        data-testid="picture-dialog"
        initialFocus="content"
        finalFocus={findFocus}
        className={LAYER_CLASS}
        onKeyDown={(event) => {
          const step = stepOfKey(event);
          if (step === 0) return;
          event.preventDefault();
          onStep(step);
        }}
        onTouchStart={({ touches }) => {
          const touch = touches[0];
          const isZoomed = (window.visualViewport?.scale ?? 1) > 1;
          swipeStart.current =
            touch === undefined || touches.length > 1 || isZoomed
              ? null
              : { x: touch.clientX, y: touch.clientY };
        }}
        onTouchEnd={({ changedTouches }) => {
          const start = swipeStart.current;
          const touch = changedTouches[0];
          swipeStart.current = null;
          if (start === null || touch === undefined) return;
          const step = stepOfSwipe({
            x: touch.clientX - start.x,
            y: touch.clientY - start.y,
          });
          if (step !== 0) onStep(step);
        }}
      >
        <div className="flex h-12 shrink-0 items-center gap-1 border-b border-edge bg-surface px-1 md:h-11 md:gap-2 md:px-4">
          <DialogClose
            aria-label="Close"
            className={cn(CLOSE_CLASS, "size-10 md:hidden")}
          >
            <ArrowLeft className="size-5" aria-hidden="true" />
          </DialogClose>
          <DialogTitle className="min-w-0 truncate text-base/6 font-semibold tracking-normal md:text-sm/5">
            {filename}
          </DialogTitle>
          <DialogDescription className="mt-0 min-w-0 truncate text-[13px]/[18px] max-md:hidden">
            {sent}
          </DialogDescription>
          {count !== null ? (
            <span className="shrink-0 px-1 text-[13px]/[18px] tabular-nums text-ink-muted">
              {count}
            </span>
          ) : null}
          <span className="flex-1" />
          {addresses.page !== null && !isGone ? (
            <Button
              variant="ghost"
              size="sm"
              className={BAR_ACTION_CLASS}
              render={<Link href={addresses.page} />}
            >
              <Info className="size-4" aria-hidden="true" />
              <span className="max-md:sr-only">Inspect</span>
            </Button>
          ) : null}
          {isGone ? null : (
            <Button
              variant="ghost"
              size="sm"
              className={BAR_ACTION_CLASS}
              render={
                <a href={addresses.download} download={picture.file.filename} />
              }
            >
              <Download className="size-4" aria-hidden="true" />
              <span className="max-md:sr-only">Download</span>
            </Button>
          )}
          <DialogClose
            aria-label="Close"
            className={cn(CLOSE_CLASS, "size-8 max-md:hidden")}
          >
            <X className="size-4" aria-hidden="true" />
          </DialogClose>
        </div>

        <div className="relative min-h-0 flex-1 md:px-16 md:py-6">
          <div className="grid size-full place-items-center [container-type:size]">
            {isGone ? (
              <Alert className="max-w-sm">
                <AlertDescription>{goneWords}</AlertDescription>
              </Alert>
            ) : (
              <LargePicture
                key={picture.key}
                picture={picture}
                addresses={addresses}
              />
            )}
          </div>
          {hasSteps ? (
            <>
              <StepButton
                {...steps.before}
                className="absolute left-3 top-1/2 -translate-y-1/2 max-md:hidden"
              />
              <StepButton
                {...steps.after}
                className="absolute right-3 top-1/2 -translate-y-1/2 max-md:hidden"
              />
            </>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2 border-t border-edge bg-surface px-2 pb-(--nech-safe-bottom) md:hidden">
          {hasSteps ? (
            <StepButton {...steps.before} className="size-11 shrink-0" />
          ) : null}
          <p className="flex min-h-14 min-w-0 flex-1 items-center justify-center text-center text-[13px]/[18px] text-ink-muted [overflow-wrap:anywhere]">
            {sent}
          </p>
          {hasSteps ? (
            <StepButton {...steps.after} className="size-11 shrink-0" />
          ) : null}
        </div>
        <p aria-live="polite" className="sr-only">
          {isGone ? goneWords : `${filename}, ${sent}`}
        </p>
      </DialogContent>
    </Dialog>
  );
}
