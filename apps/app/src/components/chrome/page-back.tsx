"use client";

import { CompactButton } from "@nech/ui";
import { ChevronLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { findPageStep } from "../../lib/step-of-chats";
import { stepsToPreviousPage } from "../../lib/step-below";
import { closeWithOnePress } from "../list-page/late-clicks";
import { useLeavePage } from "./page-leave";
import { goToStep } from "./use-chat-steps";

export function PageBack({
  workspaceSlug,
}: {
  readonly workspaceSlug: string;
}) {
  const router = useRouter();
  const leave = useLeavePage();

  function back() {
    const { navigation, location } = window;
    if (navigation) {
      const below = navigation
        .entries()
        .slice(0, navigation.currentEntry?.index ?? 0)
        .reverse();
      const key = findPageStep(below, workspaceSlug, location.pathname);
      if (key !== null) return goToStep(key);
    } else {
      const distance = stepsToPreviousPage();
      if (distance > 0) return window.history.go(-distance);
    }
    router.replace("/w/" + workspaceSlug + "/more");
  }

  return (
    <CompactButton
      variant="ghost"
      size="bar-icon"
      className="size-10"
      aria-label="Back"
      onClick={(event) => closeWithOnePress(event, () => leave(back))}
    >
      <ChevronLeft aria-hidden="true" className="h-5 w-5" />
    </CompactButton>
  );
}
