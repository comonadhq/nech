"use client";

import {
  Alert,
  AlertDescription,
  Badge,
  buttonVariants,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Separator,
} from "@nech/ui";
import { Link2 } from "lucide-react";
import * as React from "react";
import { ShareDialogAccessList } from "./share-dialog-access-list";
import { ShareDialogForm, type ShareChannelOption } from "./share-dialog-form";
import { ShareDialogReady } from "./share-dialog-ready";
import type { ShareThreadFacts, ShareThreadRoot } from "./share-model";
import { useShareDialog } from "./use-share-dialog";

interface ShareSubject {
  readonly workspaceSlug: string;
  readonly channels: readonly ShareChannelOption[];
  readonly thread?: ShareThreadFacts | undefined;
  readonly threadRoots?: readonly ShareThreadRoot[] | undefined;
  readonly onChanged?: (() => void) | undefined;
}

export interface ShareDialogProps extends ShareSubject {
  readonly activeExternalCount?: number | undefined;
  readonly triggerLabel: string;
  readonly triggerTestId?: string | undefined;
}

export function ShareDialog({
  activeExternalCount = 0,
  triggerLabel,
  triggerTestId = "share-trigger",
  ...subject
}: ShareDialogProps): React.JSX.Element | null {
  const [open, setOpen] = React.useState(false);

  return (
    <OpenShareDialog
      {...subject}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <DialogTrigger
          data-testid={triggerTestId}
          className={buttonVariants({ variant: "secondary", size: "sm" })}
        >
          <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{triggerLabel}</span>
          {activeExternalCount > 0 ? (
            <Badge tone="warning" data-testid="share-external-count">
              {activeExternalCount === 1
                ? "1 guest"
                : `${activeExternalCount} guests`}
            </Badge>
          ) : null}
        </DialogTrigger>
      }
    />
  );
}

export function OpenShareDialog({
  open,
  onOpenChange,
  trigger,
  findFocus,
  workspaceSlug,
  channels,
  thread,
  threadRoots = [],
  onChanged,
}: ShareSubject & {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly trigger?: React.ReactNode;
  readonly findFocus?: (() => HTMLElement | null) | undefined;
}): React.JSX.Element | null {
  const [busy, setBusy] = React.useState(false);
  const first = channels[0];
  if (first === undefined) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      {trigger}
      <DialogBackdrop />
      <DialogContent
        {...(findFocus === undefined ? {} : { finalFocus: findFocus })}
        className="max-h-[88vh] max-w-xl overflow-y-auto"
        data-testid="share-dialog"
      >
        {open ? (
          <ShareDialogBody
            workspaceSlug={workspaceSlug}
            channels={channels}
            title={
              thread !== undefined
                ? "Share this thread"
                : channels.length === 1
                  ? `Share #${first.name}`
                  : "Invite somebody and their AI"
            }
            conversationId={first.conversationId}
            thread={thread}
            threadRoots={threadRoots}
            busy={busy}
            onBusyChange={setBusy}
            onChanged={onChanged}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ShareDialogBody({
  workspaceSlug,
  channels,
  title,
  conversationId,
  thread,
  threadRoots,
  busy,
  onBusyChange,
  onChanged,
}: {
  readonly workspaceSlug: string;
  readonly channels: readonly ShareChannelOption[];
  readonly title: string;
  readonly conversationId: string;
  readonly thread: ShareThreadFacts | undefined;
  readonly threadRoots: readonly ShareThreadRoot[];
  readonly busy: boolean;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onChanged: (() => void) | undefined;
}): React.JSX.Element {
  const state = useShareDialog({
    workspaceSlug,
    conversationId,
    threadRootId: thread?.id,
    threadRoots,
    busy,
    onBusyChange,
    onChanged,
  });
  const { created } = state;

  return (
    <>
      <DialogTitle className="break-words">
        {created === null ? title : "The link is ready"}
      </DialogTitle>
      <DialogDescription>
        {created === null
          ? "Send one link. The guest opens it in a browser or gives it to an AI."
          : "The link works for one guest. Nech shows it one time."}
      </DialogDescription>
      {created === null ? (
        <ShareDialogForm
          form={state.form}
          channels={channels}
          thread={thread}
          threadRoots={threadRoots}
          busy={busy}
          canCreate={state.canCreate}
          onChange={state.setForm}
          onSubmit={state.create}
        />
      ) : (
        <ShareDialogReady
          url={created.url}
          inviter={state.inviter}
          endsAt={created.endsAt}
          busy={busy}
          onAnother={state.makeAnother}
        />
      )}
      {state.error !== null ? (
        <Alert tone="danger" className="mt-4">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      ) : null}
      <Separator className="my-5" />
      <ShareDialogAccessList
        links={state.links}
        guests={state.guests}
        busy={busy}
        onStopLink={state.stopLink}
        onStopGuest={state.stopGuest}
        onLetIn={state.letIn}
      />
      {created === null ? null : (
        <div className="mt-4 flex justify-end">
          <DialogClose disabled={busy}>Close</DialogClose>
        </div>
      )}
    </>
  );
}
