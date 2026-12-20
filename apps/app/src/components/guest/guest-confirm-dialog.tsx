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
  readonly onDecision: (confirmed: boolean) => void;
}

export function GuestConfirmDialog({
  request,
  onDecision,
}: GuestConfirmDialogProps): React.JSX.Element {
  return (
    <AlertDialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open && request !== null) {
          onDecision(false);
        }
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent
        data-testid="webmcp-confirm-dialog"
        className="max-h-[85vh] overflow-y-auto"
      >
        <AlertDialogTitle>Confirm WebMCP write action</AlertDialogTitle>
        <AlertDialogDescription>
          A browser agent invoked{" "}
          <span className="font-mono font-semibold text-ink">
            {request?.toolName ?? "tool"}
          </span>
          . Review the exact data below before allowing Nech to write. Canceling
          sends zero requests.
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
            onClick={() => onDecision(false)}
          >
            Cancel
          </AlertDialogClose>
          <Button
            type="button"
            variant="primary"
            data-testid="webmcp-confirm-approve"
            onClick={() => onDecision(true)}
          >
            Confirm and execute
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
