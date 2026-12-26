"use client";

import {
  Alert,
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  CompactButton,
  ScrollArea,
} from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import { File, Trash2 } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { mayDecide } from "../../lib/decision-guard";
import {
  askAboutDeletion,
  countFilesOf,
  describeDeletedFile,
  describeFileToDelete,
  endOfDeletion,
  findFilesThatGo,
  LOOKING_WORDS,
  LOOKUP_FAILED_WORDS,
  SOMEBODY_TAKES_BACK_WORDS,
  whoTakesFilesBack,
  type DeletionEnd,
  type DeletionPress,
  type DeletionStep,
  type FileSentence,
} from "../../lib/message-deletion";
import { libraryAddressOf } from "../../lib/shared-files";
import type {
  WebConversationMessage,
  WorkspaceShellView,
} from "../../lib/workspace-shell-model";
import { useDecisionGuard } from "../use-decision-guard";
import { DeleteFilesButtons } from "./delete-files-buttons";
import { lookUpMessageDeletion, submitMessageDelete } from "./message-card-api";

const ROW_CLASS = "flex min-h-12 items-center gap-2.5 py-1";

function FileRow({
  sentence,
  goes,
  libraryAddress = null,
}: {
  readonly sentence: FileSentence;
  readonly goes: boolean;
  readonly libraryAddress?: string | null;
}): React.JSX.Element {
  const Icon = goes ? Trash2 : File;
  return (
    <li className={ROW_CLASS}>
      <Icon className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
      <p className="min-w-0 [overflow-wrap:anywhere]">
        <span className="font-medium text-ink">{sentence.name}</span>{" "}
        {sentence.fate}
        {libraryAddress !== null ? (
          <>
            {" "}
            <Link
              href={libraryAddress}
              className="text-accent underline underline-offset-2 hover:text-accent-hover"
            >
              Take it back in the Library
              <span className="sr-only"> {sentence.name}</span>
            </Link>
          </>
        ) : null}
      </p>
    </li>
  );
}

export interface DeleteFilesQuestionProps {
  readonly workspaceSlug: string;
  readonly view: Pick<WorkspaceShellView, "viewer" | "participants">;
  readonly message: WebConversationMessage;
  readonly fileCount: number;
  readonly step: DeletionStep;
  readonly running: DeletionPress | null;
  readonly error: string | null;
  readonly isReady: boolean;
  readonly firstButtonRef?: React.Ref<HTMLButtonElement> | undefined;
  readonly onPress: (press: DeletionPress) => void;
  readonly onLookAgain: () => void;
  readonly onCancel: () => void;
}

export function DeleteFilesQuestion({
  workspaceSlug,
  view,
  message,
  fileCount,
  step,
  running,
  error,
  isReady,
  firstButtonRef,
  onPress,
  onLookAgain,
  onCancel,
}: DeleteFilesQuestionProps): React.JSX.Element {
  const isOwnMessage =
    message.senderParticipantId === view.viewer.participantId;
  const question = askAboutDeletion(step, { fileCount, isOwnMessage });
  const takesBack =
    step.kind === "answered"
      ? whoTakesFilesBack(step.files, {
          isOwnMessage,
          canManageWorkspace: view.viewer.canManageWorkspace,
        })
      : null;
  const page = {
    viewerParticipantId: view.viewer.participantId,
    participants: view.participants,
    sender: message,
  };

  return (
    <>
      <div aria-live="polite" aria-busy={step.kind === "looking"}>
        <AlertDialogTitle>{question.title}</AlertDialogTitle>
        <AlertDialogDescription>{question.text}</AlertDialogDescription>
        {step.kind === "lookup_failed" ? (
          <Alert tone="danger" className="mt-4 grid justify-items-start gap-3">
            <span>{LOOKUP_FAILED_WORDS}</span>
            <CompactButton
              variant="secondary"
              size="form"
              disabled={running !== null}
              onClick={onLookAgain}
            >
              Try again
            </CompactButton>
          </Alert>
        ) : null}
        {step.kind === "looking" ? (
          <div
            data-testid="files-in-look"
            className="mt-3 max-h-[45dvh] overflow-hidden"
          >
            <p className="sr-only">{LOOKING_WORDS}</p>
            {Array.from({ length: fileCount }, (_, row) => (
              <div key={row} aria-hidden="true" className={ROW_CLASS}>
                <span className="size-4 rounded-sm bg-surface-hover" />
                <span className="h-3 w-56 rounded-sm bg-surface-hover" />
              </div>
            ))}
          </div>
        ) : null}
        {(step.kind === "answered" || step.kind === "some_stayed") &&
        step.files.length > 0 ? (
          <ScrollArea className="mt-3 max-h-[45dvh]">
            <ul
              aria-label="Files of this message"
              className="text-sm text-ink-secondary"
            >
              {step.kind === "answered"
                ? step.files.map((file) => (
                    <FileRow
                      key={file.artefactId}
                      sentence={describeFileToDelete(file, page)}
                      goes={file.staysBecause === null}
                      libraryAddress={
                        takesBack === "you" &&
                        file.staysBecause === "other_person"
                          ? libraryAddressOf(workspaceSlug, file.artefactId)
                          : null
                      }
                    />
                  ))
                : step.files.map((file) => (
                    <FileRow
                      key={file.artefactId}
                      sentence={describeDeletedFile(file)}
                      goes={false}
                    />
                  ))}
            </ul>
          </ScrollArea>
        ) : null}
        {takesBack === "somebody_else" ? (
          <p className="mt-2 text-sm text-ink-muted">
            {SOMEBODY_TAKES_BACK_WORDS}
          </p>
        ) : null}
      </div>
      {error !== null && question.first.press !== "close" ? (
        <Alert tone="danger" className="mt-4">
          {error}
        </Alert>
      ) : null}
      <DeleteFilesButtons
        question={question}
        running={running}
        isReady={isReady}
        firstButtonRef={firstButtonRef}
        onPress={onPress}
        onCancel={onCancel}
      />
    </>
  );
}

export function DeleteFilesDialog({
  workspaceSlug,
  view,
  message,
  onClose,
  onMutated,
}: {
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly message: WebConversationMessage;
  readonly onClose: () => void;
  readonly onMutated: () => Promise<void>;
}): React.JSX.Element {
  const firstButton = React.useRef<HTMLButtonElement>(null);
  const isRunning = React.useRef(false);
  const [fileCount] = React.useState(() => countFilesOf(message.blocks));
  const [running, setRunning] = React.useState<DeletionPress | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [end, setEnd] = React.useState<DeletionEnd | null>(null);
  const [hasDeleted, setHasDeleted] = React.useState(false);
  const lookup = useQuery({
    queryKey: [
      "message-deletion",
      view.workspace.id,
      message.conversationId,
      message.id,
    ],
    queryFn: ({ signal }) =>
      lookUpMessageDeletion({
        workspaceSlug,
        expectedWorkspaceId: view.workspace.id,
        conversationId: message.conversationId,
        messageId: message.id,
        signal,
      }),
    gcTime: 0,
    networkMode: "always",
    refetchOnReconnect: false,
  });

  function findStep(): DeletionStep {
    if (end !== null) return end;
    if (message.status === "deleted" && running === null) {
      return { kind: "deleted_before" };
    }
    if (lookup.isFetching) return { kind: "looking" };
    return lookup.data === undefined
      ? { kind: "lookup_failed" }
      : { kind: "answered", files: lookup.data.files };
  }

  const step = findStep();
  const { guard } = useDecisionGuard(step.kind);

  async function press(kind: DeletionPress): Promise<void> {
    if (kind === "close") {
      onClose();
      return;
    }
    if (isRunning.current) return;
    isRunning.current = true;
    setRunning(kind);
    setError(null);
    const goes =
      kind === "with_files" ? findFilesThatGo(lookup.data?.files ?? []) : [];
    const result = await submitMessageDelete({
      workspaceSlug,
      expectedWorkspaceId: view.workspace.id,
      conversationId: message.conversationId,
      messageId: message.id,
      filesToDelete: goes.map(({ artefactId }) => artefactId),
    });
    if (result.ok) {
      setHasDeleted(true);
      const ending = endOfDeletion(result.answer, goes);
      if (ending === null) {
        try {
          await onMutated();
        } finally {
          onClose();
        }
        return;
      }
      setEnd(ending);
      void onMutated();
    } else if (result.unauthorized) {
      window.location.assign("/login");
    } else {
      setError(result.message);
    }
    isRunning.current = false;
    setRunning(null);
  }

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !isRunning.current) onClose();
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent
        data-testid="delete-files-dialog"
        className="max-w-lg"
        initialFocus={() => firstButton.current}
        finalFocus={
          hasDeleted || message.status === "deleted" ? "none" : "trigger"
        }
        onKeyDown={(event) => {
          if (event.repeat && event.key === "Enter") event.preventDefault();
        }}
      >
        <DeleteFilesQuestion
          workspaceSlug={workspaceSlug}
          view={view}
          message={message}
          fileCount={fileCount}
          step={step}
          running={running}
          error={error}
          isReady={mayDecide(guard, step.kind)}
          firstButtonRef={firstButton}
          onPress={(kind) => void press(kind)}
          onLookAgain={() => {
            firstButton.current?.focus();
            void lookup.refetch();
          }}
          onCancel={onClose}
        />
      </AlertDialogContent>
    </AlertDialog>
  );
}
