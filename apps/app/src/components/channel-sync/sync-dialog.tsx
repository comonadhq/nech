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
import { useState } from "react";
import { Destinations } from "./destinations";
import { Deliveries } from "./deliveries";
import { ReadError, type Sync } from "./sync-context";

export function SyncDialog({
  sync,
  close,
  findFocus,
}: {
  sync: Sync;
  close: () => void;
  findFocus: () => HTMLButtonElement | null;
}) {
  const [history, setHistory] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogBackdrop />
      <DialogContent finalFocus={findFocus} className="space-y-4">
        <div className="flex items-start justify-between gap-2">
          <DialogTitle>Channel sync</DialogTitle>
          <DialogClose>Close</DialogClose>
        </div>
        <DialogDescription className="[overflow-wrap:anywhere]">
          Share text between #{sync.channel.slug} and Slack, GitHub or Linear.
        </DialogDescription>
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            variant={history ? "ghost" : "secondary"}
            aria-pressed={!history}
            onClick={() => setHistory(false)}
          >
            Destinations
          </Button>
          <Button
            type="button"
            size="sm"
            variant={history ? "secondary" : "ghost"}
            aria-pressed={history}
            onClick={() => setHistory(true)}
          >
            Deliveries
          </Button>
        </div>
        {sync.query.isError ? (
          <ReadError retry={() => void sync.refresh()} />
        ) : null}
        {sync.query.isPending ? (
          <p>Checking destinations…</p>
        ) : sync.query.data ? (
          history ? (
            <Deliveries sync={sync} history />
          ) : (
            <Destinations sync={sync} />
          )
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
