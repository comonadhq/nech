"use client";

import { Alert, AlertDescription, Button, Label, useSendKey } from "@nech/ui";
import { Paperclip, Send } from "lucide-react";
import * as React from "react";
import type { ChatScope } from "../../lib/chat-memory";
import type { AttachableArtefactOption } from "../../lib/m4-client-model";
import { createPendingSubmission } from "../../lib/pending-send";
import { describeSendKey } from "../../lib/send-key";
import {
  composeShellMessage,
  type WorkspaceShellView,
} from "../../lib/workspace-shell-model";
import { useChatMemory, useDraft } from "../chat-memory-provider";
import { useIsTouchScreen } from "../feed/use-touch-screen";
import {
  COMPOSER_INPUT_ID,
  MessageComposer,
  type ActiveMemberOption,
} from "../message-composer";
import { ArtefactAttachmentPicker } from "../message-feed";

interface ConversationComposerFooterProps {
  readonly scope: ChatScope;
  readonly view: WorkspaceShellView;
  readonly activeLabel: string;
  readonly activeIsArchived: boolean;
  readonly conversationReady: boolean;
  readonly activeMemberOptions: readonly ActiveMemberOption[];
  readonly attachableArtefacts: readonly AttachableArtefactOption[] | null;
}

const subscribeNever = (): (() => void) => () => undefined;

export function ConversationComposerFooter({
  scope,
  view,
  activeLabel,
  activeIsArchived,
  conversationReady,
  activeMemberOptions,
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
  const isDisabled =
    !view.viewer.canSend || activeIsArchived || !conversationReady;
  const isPickerShown = isAttaching || draft.artefactVersionIds.length > 0;

  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (isDisabled || draft.text.trim() === "") return;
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
      }),
      view.messages.at(-1)?.sequence ?? "0",
    );
    memory.setDraft(scope, { text: "", artefactVersionIds: [] });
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
        className="space-y-1"
      >
        <Label htmlFor={COMPOSER_INPUT_ID} className="sr-only">
          Message {activeLabel}
        </Label>
        {isPickerShown && attachableArtefacts !== null ? (
          <ArtefactAttachmentPicker
            artefacts={attachableArtefacts}
            selectedVersionIds={draft.artefactVersionIds}
            disabled={isDisabled}
            onChange={(artefactVersionIds) =>
              memory.setDraft(scope, { ...draft, artefactVersionIds })
            }
          />
        ) : null}
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            <MessageComposer
              members={activeMemberOptions}
              id={COMPOSER_INPUT_ID}
              placeholder={
                activeIsArchived
                  ? "This channel is archived and read-only."
                  : `Write a message in ${activeLabel}...`
              }
              value={draft.text}
              onChange={(text) => {
                memory.setDraft(scope, { ...draft, text });
                setError(null);
              }}
              disabled={isDisabled}
            />
          </div>
          {attachableArtefacts !== null && attachableArtefacts.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-10 w-10 shrink-0"
              aria-label="Attach files"
              aria-expanded={isPickerShown}
              disabled={isDisabled}
              onClick={() => setIsAttaching(!isAttaching)}
            >
              <Paperclip className="h-4 w-4" aria-hidden="true" />
            </Button>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="shrink-0 px-3"
            aria-label="Send message"
            disabled={isDisabled || draft.text.trim() === ""}
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Send</span>
          </Button>
        </div>
        {isTouch ? null : (
          <p className="text-xs text-ink-muted">
            {describeSendKey({ sendKey, isTouch, isApple })}
          </p>
        )}
      </form>
    </footer>
  );
}
