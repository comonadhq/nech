"use client";

import { Button } from "@nech/ui";
import * as React from "react";
import { describeButtons } from "../../lib/decision-guard";
import type {
  DeletionPress,
  DeletionQuestion,
} from "../../lib/message-deletion";
import { usePressCheck } from "../use-press-check";

const WAITING_BUTTON_CLASS =
  "aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:opacity-50";

export function DeleteFilesButtons({
  question: { first, second },
  running,
  isReady,
  firstButtonRef,
  onPress,
  onCancel,
}: {
  readonly question: DeletionQuestion;
  readonly running: DeletionPress | null;
  readonly isReady: boolean;
  readonly firstButtonRef?: React.Ref<HTMLButtonElement> | undefined;
  readonly onPress: (press: DeletionPress) => void;
  readonly onCancel: () => void;
}): React.JSX.Element {
  const readinessId = React.useId();
  const isEnd = first.press === "close";
  const isRunning = running !== null;
  const canDelete = isReady && !isRunning;
  const check = usePressCheck(!isEnd);
  const wordsWhile = (label: string, press: DeletionPress | null) =>
    isRunning && running === press ? "Deleting..." : label;

  function choose(event: { readonly detail: number }, press: DeletionPress) {
    if (press === "close" || check.isMeant(event)) onPress(press);
  }

  return (
    <>
      {isEnd ? null : (
        <p
          ref={check.readinessRef}
          id={readinessId}
          tabIndex={-1}
          aria-live="polite"
          data-testid="deletion-readiness"
          className="mt-1 min-h-4 text-xs text-ink-secondary"
        >
          {check.hint ??
            (isRunning ? null : (
              <span className="sr-only">
                {describeButtons(isReady && first.press !== null)}
              </span>
            ))}
        </p>
      )}
      <div
        ref={check.placeRef}
        className={`${isEnd ? "mt-5" : "mt-1"} flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end`}
      >
        <Button
          ref={firstButtonRef}
          type="button"
          size="lg"
          variant={isEnd ? "primary" : "danger"}
          className={WAITING_BUTTON_CLASS}
          aria-describedby={isEnd ? undefined : readinessId}
          disabled={first.press === null || !(isEnd || canDelete)}
          focusableWhenDisabled
          onClick={(event) => {
            if (first.press !== null) choose(event, first.press);
          }}
        >
          {wordsWhile(first.label, first.press)}
        </Button>
        {second !== null ? (
          <Button
            type="button"
            size="lg"
            variant="secondary"
            className={WAITING_BUTTON_CLASS}
            aria-describedby={readinessId}
            disabled={!canDelete}
            focusableWhenDisabled
            onClick={(event) => choose(event, second.press)}
          >
            {wordsWhile(second.label, second.press)}
          </Button>
        ) : null}
        {isEnd ? null : (
          <Button
            type="button"
            size="lg"
            variant="ghost"
            className={WAITING_BUTTON_CLASS}
            disabled={isRunning}
            focusableWhenDisabled
            onClick={onCancel}
          >
            Cancel
          </Button>
        )}
      </div>
    </>
  );
}
