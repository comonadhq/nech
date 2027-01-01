"use client";

import {
  AI_SETUP_FAILURES,
  AI_SETUP_HARNESSES,
  AI_SETUP_QUIET_AFTER_MS,
  buildAiSetupPrompt,
  describeAppSetupFailure,
  listAiApps,
} from "@nech/contracts";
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
import { buildPeopleHref } from "../../lib/people-address";
import {
  useAiTopicsDraft,
  type AiTopicsProfile,
} from "../ai-topics/ai-topics-draft";
import { AiTopicsStep } from "../ai-topics/ai-topics-step";
import { AiSetupByItself } from "./ai-setup-by-itself";
import {
  AiSetupApp,
  AiSetupOwnClient,
  AiSetupPicker,
  parseAiSetupChoice,
  type AiSetupChoice,
} from "./ai-setup-choices";
import { readSetupChoice, rememberSetupChoice } from "./ai-setup-memory";
import {
  resolveAiSetupFailure,
  resolveSendAgain,
  resolveSnapshotProgress,
  type AiSetupSnapshot,
} from "./ai-setup-model";
import { AiSetupProgressList } from "./ai-setup-progress";
import { AiSetupPrompt } from "./ai-setup-prompt";

const HARNESS_NAMES = new Intl.ListFormat("en").format(
  AI_SETUP_HARNESSES.map((harness) => harness.name),
);

export interface AiSetupViewProps {
  readonly workspaceSlug: string;
  readonly links: AiSetupLinks;
  readonly snapshot: AiSetupSnapshot | null;
  readonly pollFailed: boolean;
  readonly onSendAgain: () => void;
  readonly onProjectNavigation?: (
    event: { preventDefault(): void },
    href: string,
  ) => void;
  readonly initialChoice?: AiSetupChoice | undefined;
}

export function AiSetupView({
  workspaceSlug,
  links,
  snapshot,
  pollFailed,
  onSendAgain,
  onProjectNavigation,
  initialChoice,
}: AiSetupViewProps): React.JSX.Element {
  const [choice, setChoice] = React.useState<AiSetupChoice | null>(
    () => initialChoice ?? parseAiSetupChoice(readSetupChoice(workspaceSlug)),
  );
  const [isPickerOpen, setIsPickerOpen] = React.useState(false);
  const [chosenAt, setChosenAt] = React.useState<string | null>(null);
  const [leftApproval, setLeftApproval] = React.useState<string | null>(null);
  const [lastSaved, setLastSaved] = React.useState<AiTopicsProfile | null>(
    null,
  );
  const closeRef = React.useRef<HTMLButtonElement | null>(null);
  const question = snapshot?.question ?? null;
  const progress = resolveSnapshotProgress(snapshot);
  const answered = progress.kind === "answered";
  const participantId =
    progress.kind === "waiting" ? "" : progress.approval.participantId;
  const projectsHref =
    answered && participantId !== ""
      ? buildPeopleHref(workspaceSlug, {
          open: { kind: "participant", participantId },
        })
      : null;
  const { draft } = useAiTopicsDraft(participantId);
  const savedProfile =
    lastSaved?.participantId === participantId ? lastSaved : null;
  const unanswerable =
    progress.kind === "cannot_answer" ? progress.approval.approvedAt : null;
  const hasProfileStep =
    answered || (unanswerable !== null && unanswerable !== leftApproval);
  const picking =
    !answered && (isPickerOpen || (choice === null && !hasProfileStep));
  const describing = !picking && (hasProfileStep || draft !== null);
  const screen = `${progress.kind}:${question?.kind ?? "unsent"}`;
  const shownScreenRef = React.useRef(screen);

  React.useEffect(() => {
    if (shownScreenRef.current === screen) return;
    shownScreenRef.current = screen;
    if (!describing && document.activeElement === document.body) {
      closeRef.current?.focus();
    }
  }, [screen, describing]);

  const app = listAiApps(links.mcpUrl).find(({ slug }) => slug === choice);
  const showsSteps = !picking && !hasProfileStep;
  const showsProgress =
    choice !== "automation" &&
    (progress.kind !== "waiting" || (!picking && app?.connects !== false));
  const failureId = resolveAiSetupFailure(progress);
  const sendAgain = resolveSendAgain(progress.kind, question);
  const choseJustNow =
    chosenAt !== null &&
    snapshot !== null &&
    Date.parse(snapshot.observedAt) - Date.parse(chosenAt) <
      AI_SETUP_QUIET_AFTER_MS;
  const failure =
    failureId === null || (failureId === "nothing_yet" && choseJustNow)
      ? null
      : {
          id: failureId,
          ...(app === undefined
            ? AI_SETUP_FAILURES[failureId]
            : describeAppSetupFailure(failureId, app.name)),
        };

  const choose = (next: AiSetupChoice): void => {
    setChoice(next);
    setIsPickerOpen(false);
    setChosenAt(snapshot?.observedAt ?? null);
    setLeftApproval(unanswerable);
    rememberSetupChoice(workspaceSlug, next);
  };

  return (
    <div className="space-y-4 wrap-anywhere">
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
              : "It is connected, and others can ask it."
            : picking
              ? "Which AI do you use?"
              : progress.kind === "waiting" && choice === "coding"
                ? "Paste this into your coding tool. It connects itself, and you press Allow one time."
                : app?.connects === false
                  ? "This one works in a different way."
                  : "Keep this window open until the last step is done."}
        </DialogDescription>
      </div>
      {picking ? (
        <AiSetupPicker mcpUrl={links.mcpUrl} onChoose={choose} />
      ) : null}
      {app !== undefined && showsSteps ? (
        <AiSetupApp key={app.slug} app={app} mcpUrl={links.mcpUrl} />
      ) : null}
      {choice === "own" && showsSteps ? (
        <AiSetupOwnClient
          workspaceSlug={workspaceSlug}
          docsUrl={links.docsUrl}
        />
      ) : null}
      {choice === "coding" && showsSteps ? (
        <div className="space-y-2">
          <AiSetupPrompt prompt={buildAiSetupPrompt(links)} />
          <p className="text-xs text-ink-muted">
            Works in {HARNESS_NAMES}. Keep this window open.
          </p>
        </div>
      ) : null}
      {showsProgress ? (
        <AiSetupProgressList
          progress={progress}
          failure={failure}
          sendError={question?.kind === "failed" ? question.message : null}
          isSendingAgain={sendAgain === "sending"}
          pollFailed={pollFailed}
        />
      ) : null}
      {showsProgress && sendAgain !== "hidden" ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          disabled={sendAgain === "sending"}
          focusableWhenDisabled
          onClick={onSendAgain}
        >
          {sendAgain === "sending" ? "Sending" : "Send again"}
        </Button>
      ) : null}
      {describing ? (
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
          next={
            app?.connects && answered ? (
              <AiSetupByItself
                app={app.name}
                byItself={app.byItself}
                mcpUrl={links.mcpUrl}
              />
            ) : null
          }
        />
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-edge pt-4">
        {picking || answered ? null : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mr-auto"
            onClick={() => setIsPickerOpen(true)}
          >
            Choose a different AI
          </Button>
        )}
        {projectsHref !== null ? (
          <Button
            variant="secondary"
            size="lg"
            className="w-full sm:w-auto"
            render={
              <Link
                href={projectsHref}
                onNavigate={(event) =>
                  onProjectNavigation?.(event, projectsHref)
                }
              />
            }
          >
            Set up projects
          </Button>
        ) : null}
        {answered && question?.kind === "sent" ? (
          <Button
            variant="secondary"
            size="lg"
            className="flex-1 sm:flex-none"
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
          className={buttonVariants({
            variant: "secondary",
            size: answered ? "lg" : "md",
            className: answered ? "flex-1 sm:flex-none" : undefined,
          })}
        >
          {savedProfile !== null ? "Done" : answered ? "Not now" : "Close"}
        </DialogClose>
      </div>
    </div>
  );
}
