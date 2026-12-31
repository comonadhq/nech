"use client";

import {
  Alert,
  AlertDescription,
  announce,
  Checkbox,
  CompactButton,
  Label,
  MessageField,
  useSendKey,
  type createFileInputController,
} from "@nech/ui";
import { ArrowUp } from "lucide-react";
import * as React from "react";
import { EMPTY_DRAFT, type ChatScope, type Draft } from "../../lib/chat-memory";
import { filesToSend, tooManyFilesWords } from "../../lib/chosen-files";
import type { AttachableArtefactOption } from "../../lib/m4-client-model";
import { createPendingSubmission } from "../../lib/pending-send";
import { whoGetsFiles, type Readers } from "../../lib/readers";
import { describeSendKey } from "../../lib/send-key";
import {
  composeShellMessage,
  type WorkspaceShellView,
} from "../../lib/workspace-shell-model";
import {
  useChatMemory,
  useDraft,
  useFreeArtefacts,
} from "../chat-memory-provider";
import { useIsTouchScreen } from "../feed/use-touch-screen";
import { MessageComposer } from "../message-composer";
import { ArtefactAttachmentPicker } from "../message-feed";
import { AddFilesButton, TakePhotoButton } from "./composer-file-buttons";
import { usePhotoChecks } from "../files/use-photo-check";
import { FieldFiles } from "./field-files";
import {
  ScheduleAction,
  ScheduledMessages,
  ScheduleNotice,
  useSchedulePost,
} from "./scheduled-messages";
import { hasOutbound } from "../../lib/channel-sync";
import { Deliveries } from "../channel-sync/deliveries";
import { useSync, ReadError } from "../channel-sync/sync-context";
import { FieldNotes } from "./field-notes";

const subscribeNever = (): (() => void) => () => undefined;

export interface ChatFieldProps {
  readonly scope: ChatScope;
  readonly view: WorkspaceShellView;
  readonly inputId: string;
  readonly label: string;
  readonly sendLabel: string;
  readonly placeholder: string;
  readonly isDisabled: boolean;
  readonly afterSequence: string;
  readonly readers: Readers;
  readonly fileController: ReturnType<typeof createFileInputController>;
  readonly attachableArtefacts: readonly AttachableArtefactOption[] | null;
  readonly choice?: React.ReactNode;
}

export function ChatField({
  scope,
  view,
  inputId,
  label,
  sendLabel,
  placeholder,
  isDisabled,
  afterSequence,
  readers,
  fileController,
  attachableArtefacts: allArtefacts,
  choice,
}: ChatFieldProps): React.JSX.Element {
  const attachableArtefacts = useFreeArtefacts(allArtefacts);
  const memory = useChatMemory();
  const draft = useDraft(scope);
  const sync = useSync();
  const showChoice = sync && hasOutbound(sync.destinations);
  const schedule = useSchedulePost(scope, draft);
  const locked = draft.scheduleAt !== undefined;
  const [sendKey] = useSendKey();
  const isTouch = useIsTouchScreen();
  const isApple = React.useSyncExternalStore(
    subscribeNever,
    () => /Mac|iPhone|iPad/.test(navigator.userAgent),
    () => false,
  );
  const [hint, setHint] = React.useState<{
    readonly words: string;
    readonly files: Draft["files"];
  } | null>(null);
  const error = hint?.files === draft.files ? hint.words : null;
  const errorId = React.useId();
  const noteId = React.useId();
  const perhapsId = React.useId();
  const [isAttaching, setIsAttaching] = React.useState(false);
  const formRef = React.useRef<HTMLFormElement | null>(null);
  const isPickerShown = isAttaching || draft.artefactVersionIds.length > 0;
  const outgoing = React.useMemo(() => filesToSend(draft.files), [draft.files]);
  const selected = React.useMemo(
    () => outgoing.map((item) => item.file),
    [outgoing],
  );
  const check = usePhotoChecks(selected);
  const cannotSend =
    locked ||
    isDisabled ||
    selected.some((file) => check(file).kind !== "chosen");
  const fileCount = outgoing.length + draft.artefactVersionIds.length;
  const hasContent = draft.text.trim() !== "" || fileCount > 0;

  function focusField(): void {
    formRef.current?.querySelector("textarea")?.focus();
  }

  function focusAfterFiles(): void {
    if (isTouch)
      formRef.current
        ?.querySelector<HTMLElement>('[aria-label="Attach files"]')
        ?.focus();
    else focusField();
  }

  function setError(words: string | null): void {
    if (words !== null && words === error) announce(words);
    setHint(words === null ? null : { words, files: draft.files });
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (cannotSend || memory.getDraft(scope) !== draft) return;

    if (!hasContent) {
      setError("Write a text or add a file first.");
      focusField();
      return;
    }
    const tooMany = tooManyFilesWords(fileCount);
    if (tooMany !== null) {
      setError(tooMany);
      return;
    }
    const composed = composeShellMessage(view, draft.text, draft.messageKey, {
      conversationId: scope.conversationId,
      artefactVersionIds: draft.artefactVersionIds,
      hasNewFiles: outgoing.length > 0,
      threadRootMessageId: scope.threadRootMessageId,
      ...(draft.syncExternal === false ? { syncExternal: false } : {}),
      broadcastToChannel: draft.isAlsoForChannel,
    });
    if (!composed.ok) {
      setError(composed.reason);
      return;
    }
    memory.write(
      scope,
      createPendingSubmission({
        ...composed.input,
        channelSlug: view.activeChannel?.slug ?? scope.label,
        channelName: view.activeChannel?.name ?? scope.label,
        text: draft.text,
        files: outgoing,
      }),
      afterSequence,
      draft.mayHaveArrived,
    );
    memory.setDraft(scope, {
      ...EMPTY_DRAFT,
      files: draft.files.filter(({ refusal }) => refusal !== null),
      leftOutCount: draft.leftOutCount,
    });
    setError(null);
    setIsAttaching(false);
    focusField();
  }

  const isEmpty = draft.text === "" && fileCount === 0;
  const note =
    fileCount > 0
      ? whoGetsFiles(readers, fileCount)
      : isEmpty || isTouch
        ? null
        : describeSendKey({ sendKey, isTouch, isApple });

  return (
    <form
      method="post"
      ref={formRef}
      onSubmit={handleSubmit}
      className="flex min-h-0 max-w-4xl flex-col"
    >
      {error !== null ? (
        <Alert id={errorId} tone="warning" className="mb-2 shrink-0">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {scope.threadRootMessageId === undefined &&
      view.viewer.kind === "human" ? (
        <ScheduledMessages key={scope.conversationId} scope={scope} />
      ) : null}
      {sync && scope.threadRootMessageId === undefined ? (
        <Deliveries sync={sync} />
      ) : null}
      {sync?.query.isError ? (
        <ReadError retry={() => void sync.refresh()} />
      ) : null}
      {draft.scheduleAt !== undefined ? (
        <ScheduleNotice
          save={schedule}
          sendAt={draft.scheduleAt}
          clear={() => memory.setDraft(scope, EMPTY_DRAFT)}
        />
      ) : null}
      <FieldNotes
        scope={scope}
        perhapsId={perhapsId}
        focusAfter={focusAfterFiles}
      />
      <Label htmlFor={inputId} className="sr-only">
        {label}
      </Label>
      <MessageField
        tray={
          <>
            {isPickerShown && attachableArtefacts !== null ? (
              <div className="px-2 pt-2">
                <ArtefactAttachmentPicker
                  artefacts={attachableArtefacts}
                  selectedVersionIds={draft.artefactVersionIds}
                  disabled={isDisabled || locked}
                  onChange={(artefactVersionIds) => {
                    const tooMany =
                      artefactVersionIds.length >
                      draft.artefactVersionIds.length
                        ? tooManyFilesWords(
                            artefactVersionIds.length + outgoing.length,
                          )
                        : null;
                    if (tooMany === null)
                      memory.setDraft(scope, { artefactVersionIds });
                    setError(tooMany);
                  }}
                />
              </div>
            ) : null}
            <FieldFiles
              check={check}
              draft={draft}
              onChange={(change) => memory.setDraft(scope, change)}
              onEmptied={focusAfterFiles}
            />
          </>
        }
        start={
          <>
            <AddFilesButton
              controller={fileController}
              hasStoredFiles={(attachableArtefacts?.length ?? 0) > 0}
              disabled={isDisabled || locked}
              onShowStoredFiles={() => setIsAttaching(!isAttaching)}
            />
            <TakePhotoButton
              scope={scope}
              inputId={inputId}
              disabled={isDisabled || locked}
            />
          </>
        }
        end={
          <>
            {view.viewer.kind === "human" &&
            !isDisabled &&
            hasContent &&
            fileCount === 0 &&
            draft.syncExternal !== false &&
            !draft.mayHaveArrived ? (
              <ScheduleAction
                key={draft.messageKey}
                save={schedule}
                draft={draft}
              />
            ) : null}
            <CompactButton
              type="submit"
              size="bar-icon"
              variant={hasContent && !cannotSend ? "primary" : "ghost"}
              aria-label={sendLabel}
              disabled={cannotSend}
            >
              <ArrowUp className="size-4.5" aria-hidden="true" />
            </CompactButton>
          </>
        }
        note={
          locked ||
          (!showChoice &&
            (isEmpty || (choice === undefined && note === null))) ? null : (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              {showChoice ? (
                <span className="flex items-center gap-2">
                  <Checkbox
                    id={inputId + "-keep"}
                    checked={draft.syncExternal === false}
                    disabled={isDisabled || draft.mayHaveArrived}
                    onCheckedChange={(checked) =>
                      memory.setDraft(scope, {
                        syncExternal: checked ? false : undefined,
                      })
                    }
                  />
                  <Label
                    htmlFor={inputId + "-keep"}
                    className="cursor-pointer text-xs font-normal text-ink-secondary touch:py-3"
                  >
                    Keep in Nech only
                  </Label>
                </span>
              ) : null}
              {isEmpty ? null : choice}
              {note === null ? null : <p id={noteId}>{note}</p>}
            </div>
          )
        }
      >
        <MessageComposer
          isFramed
          isInvalid={error !== null}
          describedBy={
            [
              error === null ? "" : errorId,
              draft.mayHaveArrived ? perhapsId : "",
              note === null ? "" : noteId,
            ]
              .join(" ")
              .trim() || undefined
          }
          members={readers.members}
          id={inputId}
          placeholder={fileCount > 0 ? "Write something about it" : placeholder}
          value={draft.text}
          onChange={(text) => {
            memory.setDraft(scope, { text });
            setError(null);
          }}
          disabled={isDisabled || locked}
        />
      </MessageField>
    </form>
  );
}
