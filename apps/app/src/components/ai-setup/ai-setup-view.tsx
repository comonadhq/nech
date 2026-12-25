"use client";

import { AI_SETUP_HARNESSES, buildAiSetupPrompt } from "@nech/contracts";
import {
  Button,
  buttonVariants,
  DialogClose,
  DialogDescription,
  DialogTitle,
} from "@nech/ui";
import Link from "next/link";
import * as React from "react";
import type { AiSetupLinks } from "../../lib/env";
import {
  useAiTopicsDraft,
  type AiTopicsProfile,
} from "../ai-topics/ai-topics-draft";
import { AiTopicsStep } from "../ai-topics/ai-topics-step";
import { AiSetupAppSteps, AiSetupOwnClient } from "./ai-setup-choices";
import {
  resolveAiSetupFailure,
  resolveSnapshotProgress,
  type AiSetupSnapshot,
} from "./ai-setup-model";
import { AiSetupProgressList } from "./ai-setup-progress";
import { AiSetupPrompt } from "./ai-setup-prompt";

const HARNESS_NAMES = new Intl.ListFormat("en").format(
  AI_SETUP_HARNESSES.map((harness) => harness.name),
);

export type AiSetupChoice = "harness" | "app" | "own";

export interface AiSetupViewProps {
  readonly workspaceSlug: string;
  readonly links: AiSetupLinks;
  readonly snapshot: AiSetupSnapshot | null;
  readonly pollFailed: boolean;
  readonly onSendAgain: () => void;
  readonly initialChoice?: AiSetupChoice | undefined;
}

export function AiSetupView({
  workspaceSlug,
  links,
  snapshot,
  pollFailed,
  onSendAgain,
  initialChoice = "harness",
}: AiSetupViewProps): React.JSX.Element {
  const [choice, setChoice] = React.useState<AiSetupChoice>(initialChoice);
  const [lastSaved, setLastSaved] = React.useState<AiTopicsProfile | null>(
    null,
  );
  const closeRef = React.useRef<HTMLButtonElement | null>(null);
  const question = snapshot?.question ?? null;
  const progress = resolveSnapshotProgress(snapshot);
  const failure = resolveAiSetupFailure(progress, question?.kind ?? "unsent");
  const answered = progress.kind === "answered";
  const participantId =
    progress.kind === "waiting" ? "" : progress.approval.participantId;
  const { draft } = useAiTopicsDraft(participantId);
  const savedProfile =
    lastSaved?.participantId === participantId ? lastSaved : null;
  const canDescribe =
    answered || progress.kind === "cannot_answer" || draft !== null;
  const screen = `${progress.kind}:${question?.kind ?? "unsent"}`;
  const shownScreenRef = React.useRef(screen);

  React.useEffect(() => {
    if (shownScreenRef.current === screen) return;
    shownScreenRef.current = screen;
    if (!canDescribe && document.activeElement === document.body) {
      closeRef.current?.focus();
    }
  }, [screen, canDescribe]);

  const toggleChoice = (next: AiSetupChoice): void =>
    setChoice((current) => (current === next ? "harness" : next));

  return (
    <div className="space-y-4">
      <div>
        <DialogTitle className="wrap-anywhere">
          {answered
            ? `${progress.approval.participantDisplayName} is ready`
            : "Add your AI"}
        </DialogTitle>
        <DialogDescription>
          {answered
            ? savedProfile === null
              ? "One last step: say what others here can ask it about."
              : "Everything is done."
            : progress.kind === "waiting"
              ? "Paste this into the AI that you use. It connects itself, and you press Allow one time."
              : "Keep this window open until the last step is done."}
        </DialogDescription>
      </div>
      {!answered && choice === "app" ? (
        <AiSetupAppSteps mcpUrl={links.mcpUrl} />
      ) : null}
      {!answered && choice === "own" ? (
        <AiSetupOwnClient
          workspaceSlug={workspaceSlug}
          docsUrl={links.docsUrl}
        />
      ) : null}
      {answered ? null : (
        <div className="space-y-2">
          <AiSetupPrompt prompt={buildAiSetupPrompt(links)} />
          {choice === "harness" ? (
            <p className="text-xs text-ink-muted">
              Works in {HARNESS_NAMES}. Keep this window open.
            </p>
          ) : null}
        </div>
      )}
      <AiSetupProgressList
        progress={progress}
        failure={failure}
        sendError={question?.kind === "failed" ? question.message : null}
        pollFailed={pollFailed}
      />
      {question?.kind === "failed" ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={onSendAgain}
        >
          Send again
        </Button>
      ) : null}
      {canDescribe ? (
        <AiTopicsStep
          key={participantId}
          workspaceSlug={workspaceSlug}
          participantId={participantId}
          answer={
            answered && progress.answer !== null
              ? { kind: "text", text: progress.answer }
              : { kind: "none" }
          }
          saved={savedProfile}
          onSaved={setLastSaved}
        />
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-edge pt-4">
        {answered ? null : (
          <div className="mr-auto flex flex-wrap gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={choice === "app"}
              onClick={() => toggleChoice("app")}
            >
              I use an app
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={choice === "own"}
              onClick={() => toggleChoice("own")}
            >
              I build my own
            </Button>
          </div>
        )}
        {answered && question?.kind === "sent" ? (
          <Button
            variant="secondary"
            render={
              <Link
                href={`/w/${encodeURIComponent(workspaceSlug)}/dm/${question.conversationId}`}
              />
            }
          >
            Open chat
          </Button>
        ) : null}
        <DialogClose
          ref={closeRef}
          className={buttonVariants({ variant: "secondary" })}
        >
          {savedProfile !== null ? "Done" : answered ? "Not now" : "Close"}
        </DialogClose>
      </div>
    </div>
  );
}
