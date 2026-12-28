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
import Link from "next/link";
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
  const [pending, setPending] = React.useState<
    { kind: "close" } | { kind: "projects"; href: string } | null
  >(null);
  const unsaved = draft !== null && isTyped(draft);

  const close = (participantToOpen: string | null): void => {
    setPending(null);
    onOpenChange(false);
    setup.restart();
    onClosed(participantToOpen);
  };

  const handleOpenChange = (nextOpen: boolean): void => {
    if (nextOpen) onOpenChange(true);
    else if (unsaved) setPending({ kind: "close" });
    else close(participantId);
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
          onProjectNavigation={(event, href) => {
            if (unsaved) {
              event.preventDefault();
              setPending({ kind: "projects", href });
            } else close(null);
          }}
        />
        <AlertDialog
          open={pending !== null}
          onOpenChange={(open) => {
            if (!open) setPending(null);
          }}
        >
          <AlertDialogBackdrop />
          <AlertDialogContent>
            <AlertDialogTitle>Close without saving?</AlertDialogTitle>
            <AlertDialogDescription>
              Nobody else sees your text yet. It waits on the profile of{" "}
              {draft?.seen.displayName} until you reload this page.
            </AlertDialogDescription>
            <div className="mt-4 flex flex-wrap gap-2">
              <AlertDialogClose>Keep writing</AlertDialogClose>
              {pending?.kind === "projects" ? (
                <Button
                  variant="secondary"
                  render={
                    <Link href={pending.href} onNavigate={() => close(null)} />
                  }
                >
                  Set up projects
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => close(participantId)}
                >
                  Close
                </Button>
              )}
            </div>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
