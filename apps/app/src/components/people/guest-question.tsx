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
import * as React from "react";
import { READY_AFTER_MS } from "../../lib/decision-guard";
import type { QuestionWords } from "./guest-words";

function AnswerButton({
  words,
  isBusy,
  onPress,
}: {
  readonly words: QuestionWords | null;
  readonly isBusy: boolean;
  readonly onPress: () => void;
}): React.JSX.Element {
  const [isReady, setIsReady] = React.useState(false);
  React.useEffect(() => {
    const timer = setTimeout(() => setIsReady(true), READY_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Button
      variant={words?.look ?? "danger"}
      disabled={isBusy || !isReady}
      onClick={onPress}
    >
      {words?.button}
    </Button>
  );
}

export function GuestQuestion({
  question,
  isBusy,
  onClose,
  onConfirm,
}: {
  readonly question: QuestionWords | null;
  readonly isBusy: boolean;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}): React.JSX.Element {
  return (
    <AlertDialog
      open={question !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent>
        <AlertDialogTitle className="[overflow-wrap:anywhere]">
          {question?.title}
        </AlertDialogTitle>
        <AlertDialogDescription>{question?.text}</AlertDialogDescription>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <AlertDialogClose>Go back</AlertDialogClose>
          <AnswerButton
            words={question}
            isBusy={isBusy}
            onPress={() => {
              onClose();
              onConfirm();
            }}
          />
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
