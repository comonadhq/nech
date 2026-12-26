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

export function lossWords(unsentCount: number): string {
  switch (unsentCount) {
    case 0:
      return "Files that you chose for a message did not go out yet. Nech forgets them when you sign out.";
    case 1:
      return "1 message did not go out yet. When you sign out, Nech deletes it and takes its files back.";
    default:
      return `${unsentCount} messages did not go out yet. When you sign out, Nech deletes them and takes their files back.`;
  }
}

type Step = "closed" | "asks" | "leaves" | "stays";

const WORDS = {
  asks: { title: "Sign out and lose unsent work?", action: "Sign out" },
  leaves: { title: "Signing out", action: null },
  stays: { title: "You are still signed in", action: "Try again" },
} as const;

function describeStep(
  step: Exclude<Step, "closed">,
  lost: readonly string[],
): string {
  switch (step) {
    case "asks":
      return lost.join(" ");
    case "leaves":
      return "This can take some seconds.";
    case "stays":
      return "Nech got no answer to the sign-out. Your texts are still here. Check your connection, and try again.";
    default: {
      const unhandled: never = step;
      return unhandled;
    }
  }
}

function SignOutQuestion({
  step,
  lost,
  onStay,
  onSignOut,
}: {
  readonly step: Step;
  readonly lost: readonly string[];
  readonly onStay: () => void;
  readonly onSignOut: () => void;
}): React.JSX.Element {
  return (
    <AlertDialog
      open={step !== "closed"}
      onOpenChange={(open) => {
        if (!open && step !== "leaves") onStay();
      }}
    >
      <AlertDialogBackdrop />
      {step === "closed" ? null : (
        <AlertDialogContent
          data-testid={step === "asks" ? "sign-out-question" : "sign-out-state"}
        >
          <AlertDialogTitle>{WORDS[step].title}</AlertDialogTitle>
          <AlertDialogDescription>
            {describeStep(step, lost)}
          </AlertDialogDescription>
          {WORDS[step].action === null ? null : (
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <AlertDialogClose>Stay here</AlertDialogClose>
              <Button type="button" variant="danger" onClick={onSignOut}>
                {WORDS[step].action}
              </Button>
            </div>
          )}
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}

export function useSignOutQuestion(signOut: () => Promise<boolean>): {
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
      ...(memory.hasUnsentWork() ? [lossWords(memory.countUnsent())] : []),
      ...(texts.length > 0 ? [describeLostTexts(texts)] : []),
    ];
  };
  const [step, setStep] = React.useState<Step>("closed");

  async function leave(): Promise<void> {
    setStep("leaves");
    await Promise.race([
      Promise.allSettled([memory.takeAllFilesBack()]),
      endOfWait(),
    ]);
    if (await signOut()) return;
    memory.stayAfterAll();
    setStep("stays");
  }

  return {
    ask: async () => {
      if (listLost().length > 0) setStep("asks");
      else await leave();
    },
    question: (
      <SignOutQuestion
        step={step}
        lost={listLost()}
        onStay={() => setStep("closed")}
        onSignOut={() => void leave()}
      />
    ),
  };
}
