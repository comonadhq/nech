"use client";

import {
  Badge,
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Separator,
} from "@nech/ui";
import { ArrowLeftRight } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { CreateWorkspaceForm } from "../create-workspace-form";

export function WorkspaceSwitcherDialog({
  view,
}: {
  readonly view: WorkspaceShellView;
}): React.JSX.Element {
  const [open, setOpen] = React.useState(false);

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => setOpen(nextOpen)}>
      <DialogTrigger
        aria-label="Switch or create workspace"
        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink cursor-pointer"
      >
        <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
      </DialogTrigger>
      <DialogBackdrop />
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogTitle>Switch or create workspace</DialogTitle>
        <DialogDescription>
          Jump to another workspace or create a new isolated workspace.
        </DialogDescription>

        <div className="mt-4 space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Your workspaces
          </p>
          <ul className="space-y-1.5">
            {view.memberships.map((ws) => {
              const isCurrent = ws.workspaceId === view.workspace.id;
              return (
                <li key={ws.workspaceId}>
                  <Button
                    variant={isCurrent ? "secondary" : "ghost"}
                    size="sm"
                    className="w-full justify-between"
                    render={<Link href={`/w/${ws.workspaceSlug}`} />}
                    onClick={() => setOpen(false)}
                  >
                    <span className="truncate font-medium">
                      {ws.workspaceName}{" "}
                      <span className="font-mono text-xs text-ink-muted">
                        /{ws.workspaceSlug}
                      </span>
                    </span>
                    <Badge tone={isCurrent ? "accent" : "neutral"}>
                      {ws.role}
                    </Badge>
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>

        <Separator className="my-5" />

        <div className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Create a new workspace
          </p>
          <CreateWorkspaceForm
            idPrefix="switcher-ws"
            onCreated={(createdSlug) => {
              setOpen(false);
              window.location.assign(
                `/w/${encodeURIComponent(createdSlug)}/channels/general`,
              );
            }}
          />
        </div>

        <div className="mt-4 flex justify-end">
          <DialogClose>Close</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
