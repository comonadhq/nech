"use client";

import { Button, Label } from "@nech/ui";
import type * as React from "react";
import { MessageComposer, type ActiveMemberOption } from "../message-composer";

export interface MessageEditFormProps {
  readonly messageId: string;
  readonly members: readonly ActiveMemberOption[];
  readonly editText: string;
  readonly busy: boolean;
  readonly onChangeText: (value: string) => void;
  readonly onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  readonly onCancel: () => void;
}

export function MessageEditForm({
  messageId,
  members,
  editText,
  busy,
  onChangeText,
  onSubmit,
  onCancel,
}: MessageEditFormProps): React.JSX.Element {
  return (
    <form method="post" onSubmit={onSubmit} className="mt-2 space-y-2.5">
      <Label htmlFor={`edit-message-${messageId}`}>Edit message</Label>
      <MessageComposer
        id={"edit-message-" + messageId}
        members={members}
        value={editText}
        onChange={onChangeText}
        disabled={busy}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          size="sm"
          variant="primary"
          disabled={busy || editText.trim() === ""}
        >
          {busy ? "Saving..." : "Save changes"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
