"use client";

import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogBackdrop,
  DialogContent,
} from "@nech/ui";
import * as React from "react";
import type { AiSetupLinks } from "../../lib/env";
import { isTyped, useAiTopicsDraft } from "../ai-topics/ai-topics-draft";
import { AiSetupView } from "./ai-setup-view";
import { useAiSetup } from "./use-ai-setup";

export interface AiSetupDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onClosed: (participantId: string | null) => void;
  readonly workspaceSlug: string;
  readonly links: AiSetupLinks;
}

export function AiSetupDialog({
  open,
  onOpenChange,
  onClosed,
  workspaceSlug,
  links,
}: AiSetupDialogProps): React.JSX.Element {
  const setup = useAiSetup({ workspaceSlug, open });
  const participantId = setup.snapshot?.approval?.participantId ?? null;
  const { draft } = useAiTopicsDraft(participantId ?? "");
  const [asking, setAsking] = React.useState(false);

  const close = (): void => {
    setAsking(false);
    onOpenChange(false);
    setup.restart();
    onClosed(participantId);
  };

  const handleOpenChange = (nextOpen: boolean): void => {
    if (nextOpen) onOpenChange(true);
    else if (draft !== null && isTyped(draft)) setAsking(true);
    else close();
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogBackdrop />
      <DialogContent data-testid="ai-setup-dialog" className="max-w-xl">
        <AiSetupView
          workspaceSlug={workspaceSlug}
          links={links}
          snapshot={setup.snapshot}
          pollFailed={setup.pollFailed}
          onSendAgain={setup.sendAgain}
        />
        <AlertDialog open={asking} onOpenChange={setAsking}>
          <AlertDialogBackdrop />
          <AlertDialogContent>
            <AlertDialogTitle>Close without saving?</AlertDialogTitle>
            <AlertDialogDescription>
              Nobody else sees your text yet. It waits on the profile of{" "}
              {draft?.seen.displayName} until you reload this page.
            </AlertDialogDescription>
            <div className="mt-4 flex flex-wrap gap-2">
              <AlertDialogClose>Keep writing</AlertDialogClose>
              <Button type="button" variant="secondary" onClick={close}>
                Close
              </Button>
            </div>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
