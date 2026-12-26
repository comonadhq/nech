"use client";

import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
} from "@nech/ui";
import type * as React from "react";
import { mayDecide } from "../../lib/decision-guard";
import { useDecisionGuard } from "../use-decision-guard";

const ANSWER = "answer";
const WAITING_BUTTON_CLASS =
  "aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:opacity-50";

export function ignoreHeldEnter(event: React.KeyboardEvent): void {
  if (event.repeat && event.key === "Enter") event.preventDefault();
}

function DangerButton({
  label,
  isRunning,
  onConfirm,
}: {
  readonly label: string;
  readonly isRunning: boolean;
  readonly onConfirm: () => void;
}): React.JSX.Element {
  const { guard } = useDecisionGuard(ANSWER);
  return (
    <Button
      type="button"
      variant="danger"
      focusableWhenDisabled
      className={WAITING_BUTTON_CLASS}
      disabled={isRunning || !mayDecide(guard, ANSWER)}
      onClick={onConfirm}
    >
      {label}
    </Button>
  );
}

export function DangerQuestion({
  isOpen,
  title,
  text,
  children,
  keepLabel,
  dangerLabel,
  isRunning,
  finalFocus,
  onKeep,
  onConfirm,
}: {
  readonly isOpen: boolean;
  readonly title: string;
  readonly text: string;
  readonly children: React.ReactNode;
  readonly keepLabel: string;
  readonly dangerLabel: string;
  readonly isRunning: boolean;
  readonly finalFocus?: (() => HTMLElement | null) | undefined;
  readonly onKeep: () => void;
  readonly onConfirm: () => void;
}): React.JSX.Element {
  return (
    <AlertDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !isRunning) onKeep();
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent
        className="max-w-lg"
        data-testid="danger-question"
        {...(finalFocus === undefined ? {} : { finalFocus })}
        onKeyDown={ignoreHeldEnter}
      >
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{text}</AlertDialogDescription>
        <div className="mt-3 grid gap-3 text-sm text-ink">{children}</div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <AlertDialogClose disabled={isRunning}>{keepLabel}</AlertDialogClose>
          {isOpen ? (
            <DangerButton
              label={dangerLabel}
              isRunning={isRunning}
              onConfirm={onConfirm}
            />
          ) : null}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
