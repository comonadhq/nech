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
import { useChatMemory } from "../chat-memory-provider";

const LONGEST_WAIT_MS = 5_000;

function endOfWait(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, LONGEST_WAIT_MS);
  });
}

function lossWords(unsentCount: number): string {
  switch (unsentCount) {
    case 0:
      return "Files that you chose for a message did not go out yet. Nech forgets them when you sign out.";
    case 1:
      return "1 message did not go out yet. When you sign out, Nech deletes its text and takes its files back.";
    default:
      return `${unsentCount} messages did not go out yet. When you sign out, Nech deletes their texts and takes their files back.`;
  }
}

function SignOutQuestion({
  isOpen,
  unsentCount,
  onStay,
  onSignOut,
}: {
  readonly isOpen: boolean;
  readonly unsentCount: number;
  readonly onStay: () => void;
  readonly onSignOut: () => void;
}): React.JSX.Element {
  return (
    <AlertDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onStay();
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent data-testid="sign-out-question">
        <AlertDialogTitle>Sign out and lose unsent work?</AlertDialogTitle>
        <AlertDialogDescription>
          {lossWords(unsentCount)}
        </AlertDialogDescription>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <AlertDialogClose>Stay here</AlertDialogClose>
          <Button type="button" variant="danger" onClick={onSignOut}>
            Sign out
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function useSignOutQuestion(signOut: () => Promise<void>): {
  readonly ask: () => Promise<void>;
  readonly question: React.JSX.Element;
} {
  const memory = useChatMemory();
  const [isAsking, setIsAsking] = React.useState(false);
  const leave = (): Promise<void> =>
    Promise.race([memory.takeAllFilesBack(), endOfWait()]).finally(signOut);
  return {
    ask: async () => {
      if (memory.hasUnsentWork()) setIsAsking(true);
      else await leave();
    },
    question: (
      <SignOutQuestion
        isOpen={isAsking}
        unsentCount={memory.countUnsent()}
        onStay={() => setIsAsking(false)}
        onSignOut={() => void leave()}
      />
    ),
  };
}
