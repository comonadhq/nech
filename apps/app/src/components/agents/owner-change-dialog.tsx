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
import type { OwnerChangePreview } from "./agents-model";

export function OwnerChangeDialog({
  preview,
  busy,
  onConfirm,
  onCancel,
}: {
  readonly preview: OwnerChangePreview | null;
  readonly busy: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}): React.JSX.Element {
  return (
    <AlertDialog
      open={preview !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent
        data-testid="owner-change-dialog"
        className="max-h-[85vh] overflow-y-auto"
      >
        <AlertDialogTitle>
          Change the owner of {preview?.agentName}?
        </AlertDialogTitle>
        <AlertDialogDescription>
          This ends all present access of {preview?.agentName}: its sign-ins,
          tokens, signing secrets and webhook address.{" "}
          {preview?.nextOwnerName === null
            ? "Nobody can connect it until it has an owner again."
            : `Then ${preview?.nextOwnerName} must connect it again.`}
        </AlertDialogDescription>
        {preview !== null && preview.messages.length > 0 ? (
          <div className="mt-4 space-y-3 text-sm">
            <p className="font-medium text-ink">
              Nech sends{" "}
              {preview.messages.length === 1
                ? "this message"
                : "these messages"}{" "}
              in your name:
            </p>
            {preview.messages.map(({ recipientName, text }) => (
              <figure
                key={text}
                className="rounded-lg border border-edge bg-surface-subtle p-3"
              >
                <figcaption className="font-medium text-ink">
                  To {recipientName}
                </figcaption>
                <blockquote className="mt-1 whitespace-pre-wrap break-words text-ink-secondary">
                  {text}
                </blockquote>
              </figure>
            ))}
          </div>
        ) : null}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <AlertDialogClose onClick={onCancel}>Cancel</AlertDialogClose>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={onConfirm}
          >
            Change owner
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
