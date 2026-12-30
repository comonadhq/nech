"use client";

import type * as React from "react";
import { COMPOSER_INPUT_ID } from "../message-composer";
import { ChatField, type ChatFieldProps } from "./chat-field";

interface ConversationComposerFooterProps extends Omit<
  ChatFieldProps,
  "inputId" | "label" | "sendLabel" | "placeholder" | "afterSequence"
> {
  readonly activeLabel: string;
  readonly activeIsArchived: boolean;
}

export function ConversationComposerFooter({
  activeLabel,
  activeIsArchived,
  ...field
}: ConversationComposerFooterProps): React.JSX.Element {
  return (
    <footer
      data-slot="chat-composer"
      data-testid="composer-area"
      className="flex min-h-0 shrink flex-col border-t border-edge bg-surface px-4 pt-2 pb-[calc(0.5rem+var(--nech-safe-bottom))] sm:px-6"
    >
      <ChatField
        {...field}
        inputId={COMPOSER_INPUT_ID}
        label={`Message ${activeLabel}`}
        sendLabel="Send message"
        placeholder={
          activeIsArchived
            ? "This channel is archived and read-only."
            : field.readers.channelLabel === null
              ? `Write to ${activeLabel}`
              : `Write in ${activeLabel}`
        }
        afterSequence={field.view.messages.at(-1)?.sequence ?? "0"}
      />
    </footer>
  );
}
