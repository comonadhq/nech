"use client";

import * as React from "react";
import { countFilesOf } from "../../lib/message-deletion";
import type {
  WebConversationMessage,
  WorkspaceShellView,
} from "../../lib/workspace-shell-model";
import { DeleteFilesDialog } from "./delete-files-dialog";
import { submitMessageDelete } from "./message-card-api";

export function useMessageDeletion({
  workspaceSlug,
  view,
  message,
  busy,
  setBusy,
  setActionError,
  onMutated,
}: {
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly message: WebConversationMessage;
  readonly busy: boolean;
  readonly setBusy: (busy: boolean) => void;
  readonly setActionError: (error: string | null) => void;
  readonly onMutated: () => Promise<void>;
}): {
  readonly isConfirming: boolean;
  readonly start: () => void;
  readonly confirm: () => Promise<void>;
  readonly cancel: () => void;
  readonly dialog: React.JSX.Element | null;
} {
  const [asked, setAsked] = React.useState<{
    readonly messageId: string;
    readonly about: "message" | "files";
  } | null>(null);
  const about = asked?.messageId === message.id ? asked.about : null;
  const cancel = (): void => setAsked(null);

  async function confirm(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const result = await submitMessageDelete({
        workspaceSlug,
        expectedWorkspaceId: view.workspace.id,
        conversationId: message.conversationId,
        messageId: message.id,
      });
      if (!result.ok) {
        if (result.unauthorized) {
          window.location.assign("/login");
        } else {
          setActionError(result.message);
        }
        return;
      }
      try {
        await onMutated();
      } finally {
        cancel();
      }
    } finally {
      setBusy(false);
    }
  }

  return {
    isConfirming: about === "message",
    start: () => {
      setActionError(null);
      setAsked({
        messageId: message.id,
        about: countFilesOf(message.blocks) > 0 ? "files" : "message",
      });
    },
    confirm,
    cancel,
    dialog:
      about === "files" ? (
        <DeleteFilesDialog
          workspaceSlug={workspaceSlug}
          view={view}
          message={message}
          onClose={cancel}
          onMutated={onMutated}
        />
      ) : null,
  };
}
