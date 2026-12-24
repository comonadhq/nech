"use client";

import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
} from "@nech/ui";
import type * as React from "react";
import type { WebMcpConfirmationRequest } from "../../lib/webmcp-guest";

export interface GuestConfirmDialogProps {
  readonly request: WebMcpConfirmationRequest | null;
  readonly onDecision: (requestId: string, confirmed: boolean) => void;
}

export function GuestConfirmDialog({
  request,
  onDecision,
}: GuestConfirmDialogProps): React.JSX.Element {
  const decide = (confirmed: boolean): void => {
    if (request !== null) onDecision(request.id, confirmed);
  };
  return (
    <AlertDialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) decide(false);
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent
        data-testid="webmcp-confirm-dialog"
        className="max-h-[85vh] overflow-y-auto"
      >
        <AlertDialogTitle>Confirm this action</AlertDialogTitle>
        <AlertDialogDescription>
          An AI in this browser wants to use{" "}
          <span className="font-mono font-semibold text-ink">
            {request?.toolName ?? "tool"}
          </span>
          . Read the data below. Nech writes it only after you confirm.
        </AlertDialogDescription>
        {request !== null ? (
          <div className="mt-4 space-y-2 rounded-lg border border-edge bg-surface-subtle p-3 text-xs">
            <p className="font-medium text-ink">{request.summary}</p>
            <dl className="space-y-2">
              {request.details.map(([label, value]) => (
                <div key={label} className="grid gap-1 sm:grid-cols-4">
                  <dt className="font-medium text-ink-muted">{label}</dt>
                  <dd className="whitespace-pre-wrap break-all font-mono text-ink sm:col-span-3">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <AlertDialogClose
            data-testid="webmcp-confirm-cancel"
            onClick={() => decide(false)}
          >
            Cancel
          </AlertDialogClose>
          <Button
            type="button"
            variant="primary"
            data-testid="webmcp-confirm-approve"
            onClick={() => decide(true)}
          >
            Confirm
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
