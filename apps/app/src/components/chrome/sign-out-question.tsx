"use client";

import {
  Alert,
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
import { NOT_SIGNED_OUT, type SignOutOutcome } from "../auth/auth-api";
import type { UnsentCount } from "../../lib/chat-memory";
import { useChatMemory } from "../chat-memory-provider";
import { useDecisionStores } from "../home/decision-store";
import { describeLostTexts, type LostText } from "../home/texts-to-lose";

const LONGEST_WAIT_MS = 5_000;
const MESSAGE: LostText = "a message";
const TOPICS: LostText = "the topics of an AI";

function endOfWait(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, LONGEST_WAIT_MS);
  });
}

export function lossWords({
  notOut,
  unconfirmed,
}: UnsentCount): readonly string[] {
  if (notOut + unconfirmed === 0)
    return [
      "Files that you chose for a message did not go out yet. Nech forgets them when you sign out.",
    ];
  return [
    ...(notOut === 0
      ? []
      : [
          notOut === 1
            ? "1 message did not go out yet. When you sign out, Nech deletes it and tries to take its files back."
            : `${notOut} messages did not go out yet. When you sign out, Nech deletes them and tries to take their files back.`,
        ]),
    ...(unconfirmed === 0
      ? []
      : [
          unconfirmed === 1
            ? "Nech does not know if 1 message arrived. After a sign-out, you cannot retry it."
            : `Nech does not know if ${unconfirmed} messages arrived. After a sign-out, you cannot retry them.`,
        ]),
  ];
}

type Step = "closed" | "asks" | "leaves" | Exclude<SignOutOutcome, "out">;

const readTitle = (step: Exclude<Step, "closed">): string =>
  step === "asks"
    ? "Sign out and lose unsent work?"
    : step === "leaves"
      ? "Signing out"
      : NOT_SIGNED_OUT[step].title;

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
  const againRef = React.useRef<HTMLButtonElement>(null);
  const hasFailed = step === "refused" || step === "unknown";
  React.useEffect(() => {
    if (hasFailed) againRef.current?.focus();
  }, [hasFailed]);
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
          <AlertDialogTitle>{readTitle(step)}</AlertDialogTitle>
          <AlertDialogDescription>
            {step === "asks"
              ? lost.join(" ")
              : step === "leaves"
                ? "This can take some seconds."
                : "Your texts stay here until you are signed out."}
          </AlertDialogDescription>
          {hasFailed ? (
            <Alert tone="danger" className="mt-3">
              {NOT_SIGNED_OUT[step].text}
            </Alert>
          ) : null}
          {step === "leaves" ? null : (
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <AlertDialogClose>Stay here</AlertDialogClose>
              <Button
                ref={againRef}
                type="button"
                variant="danger"
                onClick={onSignOut}
              >
                {hasFailed ? "Try again" : "Sign out"}
              </Button>
            </div>
          )}
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}

export function useSignOutQuestion(signOut: () => Promise<SignOutOutcome>): {
  readonly ask: () => Promise<void>;
  readonly question: React.JSX.Element;
} {
  const memory = useChatMemory();
  const stores = useDecisionStores();
  const hasTypedAiTopics = useHasTypedAiTopics();
  const listLost = (): readonly string[] => {
    const texts = [
      ...(memory.hasUnsentDraft() ? [MESSAGE] : []),
      ...stores.listTextsToLose(),
      ...(hasTypedAiTopics() ? [TOPICS] : []),
    ];
    return [
      ...(memory.hasUnsentWork() ? lossWords(memory.countUnsent()) : []),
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
    const outcome = await signOut();
    if (outcome === "out") return;
    memory.stayAfterAll();
    setStep(outcome);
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
