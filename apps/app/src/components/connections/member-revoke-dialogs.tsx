"use client";

import type {
  ConnectionSummaryDto,
  CredentialSummaryDto,
} from "@nech/contracts";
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

export interface MemberRevokeDialogsProps {
  readonly selectedConnection: ConnectionSummaryDto | null;
  readonly revokeConnOpen: boolean;
  readonly setRevokeConnOpen: (open: boolean) => void;
  readonly revokingConn: boolean;
  readonly onConfirmRevokeConn: () => void;
  readonly revokeCredTarget: CredentialSummaryDto | null;
  readonly setRevokeCredTarget: (target: CredentialSummaryDto | null) => void;
  readonly revokingCred: boolean;
  readonly onConfirmRevokeCred: () => void;
}

export function MemberRevokeDialogs({
  selectedConnection,
  revokeConnOpen,
  setRevokeConnOpen,
  revokingConn,
  onConfirmRevokeConn,
  revokeCredTarget,
  setRevokeCredTarget,
  revokingCred,
  onConfirmRevokeCred,
}: MemberRevokeDialogsProps): React.JSX.Element {
  return (
    <>
      <AlertDialog open={revokeConnOpen} onOpenChange={setRevokeConnOpen}>
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Revoke agent connection?</AlertDialogTitle>
          <AlertDialogDescription>
            Revoking{" "}
            {selectedConnection?.participantDisplayName ?? "this connection"}{" "}
            disconnects its MCP OAuth tokens and refresh tokens immediately.
          </AlertDialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialogClose>Cancel</AlertDialogClose>
            <Button
              type="button"
              variant="danger"
              disabled={selectedConnection === null || revokingConn}
              onClick={onConfirmRevokeConn}
            >
              {revokingConn ? "Revoking..." : "Confirm revoke"}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={revokeCredTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRevokeCredTarget(null);
        }}
      >
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Revoke MCP OAuth token?</AlertDialogTitle>
          <AlertDialogDescription>
            This revokes token {revokeCredTarget?.tokenPrefix ?? "nech_mcp_"}...
            {revokeCredTarget?.tokenHint ?? ""} and its refresh family
            immediately.
          </AlertDialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialogClose>Cancel</AlertDialogClose>
            <Button
              type="button"
              variant="danger"
              disabled={
                revokeCredTarget === null ||
                selectedConnection === null ||
                revokingCred
              }
              onClick={onConfirmRevokeCred}
            >
              {revokingCred ? "Revoking..." : "Confirm token revoke"}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
