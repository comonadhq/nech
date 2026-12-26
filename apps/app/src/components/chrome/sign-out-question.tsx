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
import { useHasTypedAiTopics } from "../ai-topics/ai-topics-draft";
import { useChatMemory } from "../chat-memory-provider";
import { useDecisionStores } from "../home/decision-store";
import { describeLostTexts, type LostText } from "../home/texts-to-lose";

const LONGEST_WAIT_MS = 5_000;
const TOPICS: LostText = "the topics of an AI";

function endOfWait(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, LONGEST_WAIT_MS);
  });
}

function describeLostMessages(unsentCount: number): string {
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
  lost,
  onStay,
  onSignOut,
}: {
  readonly isOpen: boolean;
  readonly lost: readonly string[];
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
        <AlertDialogDescription>{lost.join(" ")}</AlertDialogDescription>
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
  const stores = useDecisionStores();
  const hasTypedAiTopics = useHasTypedAiTopics();
  const listLost = (): readonly string[] => {
    const texts = [
      ...stores.listTextsToLose(),
      ...(hasTypedAiTopics() ? [TOPICS] : []),
    ];
    return [
      ...(memory.hasUnsentWork()
        ? [describeLostMessages(memory.countUnsent())]
        : []),
      ...(texts.length > 0 ? [describeLostTexts(texts)] : []),
    ];
  };
  const [isAsking, setIsAsking] = React.useState(false);
  const leave = (): Promise<void> =>
    Promise.race([memory.takeAllFilesBack(), endOfWait()]).finally(signOut);
  return {
    ask: async () => {
      if (listLost().length > 0) setIsAsking(true);
      else await leave();
    },
    question: (
      <SignOutQuestion
        isOpen={isAsking}
        lost={listLost()}
        onStay={() => setIsAsking(false)}
        onSignOut={() => void leave()}
      />
    ),
  };
}
