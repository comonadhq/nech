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

function detail(label: string, value: string): readonly [string, string] {
  if (label === "MIME type")
    return [
      "File type",
      value === "(auto-detected)" ? "Nech will check" : value,
    ];
  if (label === "Encoding")
    return ["File contents", value === "utf8" ? "Text" : "Encoded file"];
  if (label === "Outcome") return ["Answer type", value];
  return [label, value];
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
          An AI in this browser wants to act for you. Check what it will send
          before you confirm.
        </AlertDialogDescription>
        {request !== null ? (
          <div className="mt-4 space-y-2 rounded-lg border border-edge bg-surface-subtle p-3 text-xs">
            <p className="wrap-anywhere font-medium text-ink">
              {request.summary}
            </p>
            <dl className="space-y-2">
              {request.details
                .map(([name, text]) => detail(name, text))
                .map(([label, value]) => (
                  <div key={label} className="grid gap-1 sm:grid-cols-4">
                    <dt className="font-medium text-ink-muted">{label}</dt>
                    <dd className="whitespace-pre-wrap wrap-anywhere text-ink sm:col-span-3">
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
            size="lg"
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
