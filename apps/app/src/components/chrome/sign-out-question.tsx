"use client";

import type { HumanWorkspaceMembershipDto } from "@nech/contracts";
import {
  Alert,
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  buttonVariants,
} from "@nech/ui";
import * as React from "react";
import {
  hasTypedAiTopics,
  useAiTopicsDrafts,
} from "../ai-topics/ai-topics-draft";
import { NOT_SIGNED_OUT, type SignOutOutcome } from "../auth/auth-api";
import type { UnsentCount } from "../../lib/chat-memory";
import { fileNameWords } from "../../lib/file-words";
import type { UnsentLibraryWork } from "../../lib/library-upload";
import { useChatMemory, useLibraryUploads } from "../chat-memory-provider";
import { useDecisionStores } from "../home/decision-store";
import { describeLostTexts, type LostText } from "../home/texts-to-lose";

const LONGEST_WAIT_MS = 5_000;
const MESSAGE: LostText = "a message";
const TOPICS: LostText = "the topics of an AI";
const CHOSEN_FILES =
  "Files that you chose for a message did not go out yet. Nech forgets them when you sign out.";
const NOTHING_LEFT = "Nothing waits to go out any more. You can sign out now.";

function libraryWords(item: UnsentLibraryWork): string {
  if (item.kind === "text") return "You will lose the text you wrote.";
  const name = fileNameWords(item.name);
  switch (item.kind) {
    case "file":
      return `You will lose your draft for “${name}”.`;
    case "running":
      return `“${name}” is still on its way. Nech will try to stop the upload.`;
    case "uncertain":
      return `“${name}” may already be in the chat. Signing out deletes this draft.`;
    default: {
      const unhandled: never = item;
      return unhandled;
    }
  }
}

function endOfWait(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, LONGEST_WAIT_MS);
  });
}

export function lossWords({
  notOut,
  unconfirmed,
  hasChosenFiles,
}: UnsentCount): readonly string[] {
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
    ...(hasChosenFiles ? [CHOSEN_FILES] : []),
  ];
}

type Step = "closed" | "asks" | "leaves" | Exclude<SignOutOutcome, "out">;

const readTitle = (step: Exclude<Step, "closed">, hasLoss: boolean): string =>
  step === "asks"
    ? hasLoss
      ? "Sign out and lose unsent work?"
      : "Sign out?"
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
  readonly lost: React.ReactNode;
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
          <AlertDialogTitle>{readTitle(step, Boolean(lost))}</AlertDialogTitle>
          <AlertDialogDescription className="[overflow-wrap:anywhere]">
            {step === "asks"
              ? lost || NOTHING_LEFT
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
              <AlertDialogClose
                className={buttonVariants({ variant: "secondary", size: "lg" })}
              >
                Stay here
              </AlertDialogClose>
              <Button
                ref={againRef}
                type="button"
                size="lg"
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

export function useSignOutQuestion(
  signOut: () => Promise<SignOutOutcome>,
  workspaces: readonly HumanWorkspaceMembershipDto[],
): {
  readonly ask: () => Promise<void>;
  readonly question: React.JSX.Element;
} {
  const memory = useChatMemory();
  const library = useLibraryUploads();
  const stores = useDecisionStores();
  const topics = useAiTopicsDrafts();
  const [step, setStep] = React.useState<Step>("closed");
  const isAsking = step === "asks";
  const subscribe = React.useCallback(
    (listener: () => void) => {
      if (!isAsking) return () => undefined;
      const ends = [memory, stores, topics].map((one) =>
        one?.subscribe(listener),
      );
      return () => {
        for (const end of ends) end?.();
      };
    },
    [isAsking, memory, stores, topics],
  );
  const readLost = (): string => {
    const texts = [
      ...(memory.hasUnsentDraft() ? [MESSAGE] : []),
      ...stores.listTextsToLose(),
      ...(topics !== undefined && hasTypedAiTopics(topics) ? [TOPICS] : []),
    ];
    return [
      ...lossWords(memory.countUnsent()),
      ...(texts.length > 0 ? [describeLostTexts(texts)] : []),
    ].join(" ");
  };
  const readWhileAsking = () => (isAsking ? readLost() : "");
  const messages = React.useSyncExternalStore(
    subscribe,
    readWhileAsking,
    readWhileAsking,
  );
  const readLibrary = () => (isAsking ? library.listUnsent() : null);
  const drafts = React.useSyncExternalStore(
    library.subscribe,
    readLibrary,
    readLibrary,
  );
  const lost = !drafts?.length ? (
    messages
  ) : (
    <>
      {messages}
      {drafts.map((item) => {
        const workspace = workspaces.find(
          (w) => w.workspaceId === item.workspaceId,
        );
        const name = workspace?.workspaceName ?? "another workspace";
        const sameName =
          workspace &&
          workspaces.some(
            (w) =>
              w.workspaceId !== item.workspaceId && w.workspaceName === name,
          );
        return (
          <span key={item.workspaceId} className="mt-3 block">
            <strong className="block font-medium text-ink">
              Library in <bdi>{name}</bdi>
              {sameName ? ` /w/${workspace.workspaceSlug}` : null}
            </strong>{" "}
            {libraryWords(item)}
          </span>
        );
      })}
    </>
  );

  async function leave(): Promise<void> {
    setStep("leaves");
    await Promise.race([
      Promise.allSettled([memory.takeAllFilesBack(), library.stopAll()]),
      endOfWait(),
    ]);
    const outcome = await signOut();
    if (outcome === "out") return;
    memory.stayAfterAll();
    setStep(outcome);
  }

  return {
    ask: async () => {
      if (readLost() !== "" || library.listUnsent().length > 0) setStep("asks");
      else await leave();
    },
    question: (
      <SignOutQuestion
        step={step}
        lost={lost}
        onStay={() => setStep("closed")}
        onSignOut={() => void leave()}
      />
    ),
  };
}
