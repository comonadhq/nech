"use client";

import {
  Alert,
  AlertDescription,
  CompactButton,
  Label,
  MessageField,
  useSendKey,
  type createFileInputController,
} from "@nech/ui";
import { ArrowUp } from "lucide-react";
import * as React from "react";
import { EMPTY_DRAFT, type ChatScope } from "../../lib/chat-memory";
import { filesToSend, leftOutWords } from "../../lib/chosen-files";
import type { AttachableArtefactOption } from "../../lib/m4-client-model";
import { createPendingSubmission } from "../../lib/pending-send";
import { whoGetsFiles, type Readers } from "../../lib/readers";
import { describeSendKey } from "../../lib/send-key";
import {
  composeShellMessage,
  type WorkspaceShellView,
} from "../../lib/workspace-shell-model";
import { useChatMemory, useDraft } from "../chat-memory-provider";
import { useIsTouchScreen } from "../feed/use-touch-screen";
import { FileTile } from "../files/file-tile";
import { COMPOSER_INPUT_ID, MessageComposer } from "../message-composer";
import { ArtefactAttachmentPicker } from "../message-feed";
import { AddFilesButton, TakePhotoButton } from "./composer-file-buttons";

interface ConversationComposerFooterProps {
  readonly scope: ChatScope;
  readonly view: WorkspaceShellView;
  readonly activeLabel: string;
  readonly activeIsArchived: boolean;
  readonly isDisabled: boolean;
  readonly readers: Readers;
  readonly fileController: ReturnType<typeof createFileInputController>;
  readonly attachableArtefacts: readonly AttachableArtefactOption[] | null;
}

const subscribeNever = (): (() => void) => () => undefined;

export function ConversationComposerFooter({
  scope,
  view,
  activeLabel,
  activeIsArchived,
  isDisabled,
  readers,
  fileController,
  attachableArtefacts,
}: ConversationComposerFooterProps): React.JSX.Element {
  const memory = useChatMemory();
  const draft = useDraft(scope);
  const [sendKey] = useSendKey();
  const isTouch = useIsTouchScreen();
  const isApple = React.useSyncExternalStore(
    subscribeNever,
    () => /Mac|iPhone|iPad/.test(navigator.userAgent),
    () => false,
  );
  const [error, setError] = React.useState<string | null>(null);
  const [isAttaching, setIsAttaching] = React.useState(false);
  const formRef = React.useRef<HTMLFormElement | null>(null);
  const isPickerShown = isAttaching || draft.artefactVersionIds.length > 0;
  const outgoing = filesToSend(draft.files);
  const fileCount = outgoing.length + draft.artefactVersionIds.length;
  const canSend = !isDisabled && draft.text.trim() !== "";

  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!canSend) return;
    const composed = composeShellMessage(
      view,
      draft.text,
      crypto.randomUUID(),
      draft.artefactVersionIds.length > 0
        ? { artefactVersionIds: draft.artefactVersionIds }
        : {},
    );
    if (!composed.ok) {
      setError(composed.reason);
      return;
    }
    memory.write(
      scope,
      createPendingSubmission({
        ...composed.input,
        channelSlug: view.activeChannel?.slug ?? activeLabel,
        channelName: view.activeChannel?.name ?? activeLabel,
        text: draft.text,
        files: outgoing,
      }),
      view.messages.at(-1)?.sequence ?? "0",
    );
    memory.setDraft(scope, EMPTY_DRAFT);
    setIsAttaching(false);
    formRef.current?.querySelector("textarea")?.focus();
  }

  return (
    <footer
      data-testid="composer-area"
      className="shrink-0 border-t border-edge bg-surface px-4 py-2 sm:px-6"
    >
      {error !== null ? (
        <div className="mb-2">
          <Alert tone="warning">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        </div>
      ) : null}
      <form
        method="post"
        ref={formRef}
        onSubmit={handleSubmit}
        className="max-w-4xl"
      >
        <Label htmlFor={COMPOSER_INPUT_ID} className="sr-only">
          Message {activeLabel}
        </Label>
        <MessageField
          tray={
            <>
              {isPickerShown && attachableArtefacts !== null ? (
                <div className="px-2 pt-2">
                  <ArtefactAttachmentPicker
                    artefacts={attachableArtefacts}
                    selectedVersionIds={draft.artefactVersionIds}
                    disabled={isDisabled}
                    onChange={(artefactVersionIds) =>
                      memory.setDraft(scope, { artefactVersionIds })
                    }
                  />
                </div>
              ) : null}
              {draft.files.length > 0 ? (
                <ul
                  aria-label="Files for this message"
                  className="grid max-h-[min(12rem,30dvh)] gap-1 overflow-y-auto p-2 pb-0 sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] sm:gap-2"
                >
                  {draft.files.map((file) => (
                    <FileTile
                      key={file.id}
                      file={file}
                      state={
                        file.refusal === null
                          ? { kind: "chosen" }
                          : { kind: "refused", reason: file.refusal }
                      }
                      onRemove={() => {
                        memory.setDraft(scope, {
                          files: draft.files.filter(({ id }) => id !== file.id),
                          leftOutCount: 0,
                        });
                        formRef.current?.querySelector("textarea")?.focus();
                      }}
                    />
                  ))}
                </ul>
              ) : null}
              {draft.leftOutCount > 0 ? (
                <p className="px-3 pt-2 text-xs/4 text-danger">
                  {leftOutWords(draft.leftOutCount)}
                </p>
              ) : null}
            </>
          }
          start={
            <>
              <AddFilesButton
                controller={fileController}
                hasStoredFiles={(attachableArtefacts?.length ?? 0) > 0}
                disabled={isDisabled}
                onShowStoredFiles={() => setIsAttaching(!isAttaching)}
              />
              <TakePhotoButton scope={scope} disabled={isDisabled} />
            </>
          }
          end={
            <CompactButton
              type="submit"
              size="bar-icon"
              variant={canSend ? "primary" : "ghost"}
              aria-label="Send message"
              disabled={!canSend}
            >
              <ArrowUp className="size-4.5" aria-hidden="true" />
            </CompactButton>
          }
          note={
            fileCount > 0
              ? whoGetsFiles(readers, fileCount)
              : draft.text === "" || isTouch
                ? null
                : describeSendKey({ sendKey, isTouch, isApple })
          }
        >
          <MessageComposer
            isFramed
            members={readers.members}
            id={COMPOSER_INPUT_ID}
            placeholder={
              activeIsArchived
                ? "This channel is archived and read-only."
                : fileCount > 0
                  ? "Write something about it"
                  : `Write in ${activeLabel}`
            }
            value={draft.text}
            onChange={(text) => {
              memory.setDraft(scope, { text });
              setError(null);
            }}
            disabled={isDisabled}
          />
        </MessageField>
      </form>
    </footer>
  );
}
