"use client";

import { Dialog, DialogBackdrop, DialogContent } from "@nech/ui";
import type * as React from "react";
import type { AiSetupLinks } from "../../lib/env";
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

  const handleOpenChange = (nextOpen: boolean): void => {
    onOpenChange(nextOpen);
    if (nextOpen) return;
    setup.restart();
    onClosed(setup.snapshot?.approval?.participantId ?? null);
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
      </DialogContent>
    </Dialog>
  );
}
