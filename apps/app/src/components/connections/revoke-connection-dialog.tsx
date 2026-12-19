"use client";

import {
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@nech/ui";
import type * as React from "react";

export interface RevokeConnectionDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly displayName: string;
  readonly revoking: boolean;
  readonly onConfirm: () => Promise<void>;
}

export function RevokeConnectionDialog({
  open,
  onOpenChange,
  displayName,
  revoking,
  onConfirm,
}: RevokeConnectionDialogProps): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop />
      <DialogContent>
        <DialogTitle>Revoke connection?</DialogTitle>
        <DialogDescription>
          Revoking {displayName} immediately blocks all bearer tokens, MCP OAuth
          sessions, SSE streams, and webhook deliveries for this connection.
        </DialogDescription>
        <div className="mt-5 flex justify-end gap-2">
          <DialogClose>Cancel</DialogClose>
          <Button
            type="button"
            variant="danger"
            disabled={revoking}
            onClick={() => void onConfirm()}
          >
            <span>{revoking ? "Revoking..." : "Confirm revoke"}</span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
