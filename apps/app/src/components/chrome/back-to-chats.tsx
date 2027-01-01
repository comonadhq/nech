"use client";

import { CompactButton } from "@nech/ui";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { closeWithOnePress } from "../list-page/late-clicks";
import type { ChatSteps } from "./use-chat-steps";

export function BackToChats({
  steps,
}: {
  readonly steps: ChatSteps;
}): React.JSX.Element {
  return (
    <CompactButton
      variant="ghost"
      size="bar-icon"
      aria-label="Back to Chats"
      onClick={(event) => closeWithOnePress(event, () => undefined)}
      render={<Link href={steps.chatsHref} replace onNavigate={steps.goBack} />}
    >
      <ChevronLeft aria-hidden="true" className="h-5 w-5" />
    </CompactButton>
  );
}
