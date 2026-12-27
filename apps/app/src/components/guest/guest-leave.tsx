"use client";

import { Button } from "@nech/ui";
import { LogOut } from "lucide-react";
import * as React from "react";
import type { GuestSessionPublicView } from "../../lib/guest-session-model";
import { GuestQuestion } from "../people/guest-question";
import type { QuestionWords } from "../people/guest-words";

export interface UnsentParts {
  readonly hasText: boolean;
  readonly hasFile: boolean;
}

export function describeLeaving(
  {
    conversationName,
    workspaceName,
    state,
  }: Pick<
    GuestSessionPublicView,
    "conversationName" | "workspaceName" | "state"
  >,
  { hasText, hasFile }: UnsentParts,
): QuestionWords {
  return {
    title: `Leave #${conversationName} of ${workspaceName}?`,
    text: [
      state === "active"
        ? "You can no longer read or write here. The messages that you sent stay in the chat. Your open questions are cancelled."
        : "After this, nobody can let you in with this link.",
      "To come back, you need a new link from the person who sent you this one.",
      ...(hasText ? ["The text in the message field goes away."] : []),
      ...(hasFile ? ["What you put into the file form goes away."] : []),
    ].join(" "),
    button: "Leave the chat",
    look: "danger",
  };
}

export function GuestLeave({
  session,
  unsent,
  onLeave,
}: {
  readonly session: GuestSessionPublicView;
  readonly unsent: UnsentParts;
  readonly onLeave: () => Promise<void>;
}): React.JSX.Element {
  const [isAsking, setIsAsking] = React.useState(false);
  const [isLeaving, setIsLeaving] = React.useState(false);
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        data-testid="guest-logout-button"
        disabled={isLeaving}
        onClick={() => setIsAsking(true)}
      >
        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{isLeaving ? "Leaving..." : "Leave the chat"}</span>
      </Button>
      <GuestQuestion
        question={isAsking ? describeLeaving(session, unsent) : null}
        isBusy={isLeaving}
        onClose={() => setIsAsking(false)}
        onConfirm={() => {
          setIsLeaving(true);
          void onLeave().finally(() => setIsLeaving(false));
        }}
      />
    </>
  );
}
