"use client";

import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { Check, MessageSquarePlus } from "lucide-react";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { isRecord, readApiError, readJsonSafe } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";

export interface NewDirectMessageDialogProps {
  readonly view: WorkspaceShellView;
  readonly onOpened: (conversationId: string) => void;
}

export function NewDirectMessageDialog(
  props: NewDirectMessageDialogProps,
): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  return (
    <OpenNewDirectMessageDialog
      {...props}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <DialogTrigger
          aria-label="New direct message"
          className="inline-flex h-6 w-6 items-center justify-center rounded text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink cursor-pointer"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
        </DialogTrigger>
      }
    />
  );
}

export function OpenNewDirectMessageDialog({
  view,
  onOpened,
  open,
  onOpenChange,
  trigger,
  findFocus,
}: NewDirectMessageDialogProps & {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly trigger?: React.ReactNode;
  readonly findFocus?: () => HTMLElement | null;
}): React.JSX.Element {
  const [selectedIds, setSelectedIds] = React.useState<readonly string[]>([]);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const eligibleParticipants = React.useMemo(
    () =>
      view.participants.filter(
        (participant) =>
          participant.participantId !== view.viewer.participantId &&
          participant.kind !== "external_contact",
      ),
    [view.participants, view.viewer.participantId],
  );

  function toggleParticipant(participantId: string): void {
    setSelectedIds((prev) =>
      prev.includes(participantId)
        ? prev.filter((id) => id !== participantId)
        : [...prev, participantId],
    );
  }

  const openDmMutation = useMutation<string | null, Error, readonly string[]>({
    mutationFn: async (participantIds) => {
      let response: Response;
      try {
        response = await fetchWorkspaceApi(
          `/api/workspaces/${encodeURIComponent(view.workspace.slug)}/direct-messages`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              [EXPECTED_WORKSPACE_ID_HEADER]: view.workspace.id,
            },
            body: JSON.stringify({ participantIds }),
          },
        );
      } catch {
        throw new Error("Network error while opening direct message.");
      }
      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(
          readApiError(payload, "Unable to open direct message."),
        );
      }
      return isRecord(payload) && typeof payload.conversationId === "string"
        ? payload.conversationId
        : null;
    },
    onMutate: () => {
      setErrorMessage(null);
    },
    onSuccess: (conversationId) => {
      if (conversationId !== null) {
        onOpenChange(false);
        setSelectedIds([]);
        onOpened(conversationId);
      }
    },
    onError: (err) => {
      setErrorMessage(err.message);
    },
  });

  function handleStart(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (openDmMutation.isPending || selectedIds.length === 0) return;
    openDmMutation.mutate(selectedIds);
  }

  const submitting = openDmMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger}
      <DialogBackdrop />
      <DialogContent
        {...(findFocus === undefined ? {} : { finalFocus: findFocus })}
        className="max-h-[85vh] max-w-md overflow-y-auto"
      >
        <DialogTitle>New direct message</DialogTitle>
        <DialogDescription>
          Pick one participant for a deduplicated 1-to-1 DM, or two or more for
          a group DM.
        </DialogDescription>

        {errorMessage !== null ? (
          <div className="mt-4">
            <Alert tone="danger">
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          </div>
        ) : null}

        <form method="post" onSubmit={handleStart} className="mt-4 space-y-4">
          {eligibleParticipants.length === 0 ? (
            <p className="text-sm text-ink-muted">
              No other active internal participants are in this workspace yet.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {eligibleParticipants.map((participant) => {
                const selected = selectedIds.includes(
                  participant.participantId,
                );
                return (
                  <li key={participant.participantId}>
                    <Button
                      type="button"
                      variant={selected ? "primary" : "secondary"}
                      size="sm"
                      aria-pressed={selected}
                      onClick={() =>
                        toggleParticipant(participant.participantId)
                      }
                      className="w-full justify-between"
                    >
                      <span className="truncate">
                        {participant.displayName}
                      </span>
                      <span className="flex items-center gap-1.5 text-xs">
                        <span>{participant.kind}</span>
                        {selected ? (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : null}
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex justify-end gap-2">
            <DialogClose>Cancel</DialogClose>
            <Button
              type="submit"
              variant="primary"
              disabled={submitting || selectedIds.length === 0}
            >
              {submitting
                ? "Opening..."
                : selectedIds.length > 1
                  ? `Start group DM (${selectedIds.length})`
                  : "Start DM"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
