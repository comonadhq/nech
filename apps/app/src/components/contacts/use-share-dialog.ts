"use client";

import { useQuery } from "@tanstack/react-query";
import * as React from "react";
import { useOptionalQueryClient } from "../providers";
import { useWorkspaceChrome, useWorkspaceEvent } from "../workspace-chrome";
import {
  createWorkspaceInvitation,
  deleteWorkspaceContact,
  deleteWorkspaceInvitation,
  fetchWorkspaceContacts,
  fetchWorkspaceInvitations,
  submitContactTransition,
  type ContactWriteOutcome,
} from "./contacts-api";
import {
  isExternalContactActiveAt,
  isShareLinkLiveAt,
} from "./external-access";
import { settlePress } from "./late-press";
import {
  buildShareInput,
  createShareForm,
  type ShareForm,
  type ShareThreadRoot,
} from "./share-model";
import { useExternalExpiryClock } from "./use-external-expiry-clock";

const ACCESS_POLL_MS = 5_000;
const DONE = { kind: "done" } as const;

interface CreatedLink {
  readonly invitationId: string;
  readonly url: string;
  readonly endsAt: string;
}

export function useShareDialog(options: {
  readonly workspaceSlug: string;
  readonly conversationId: string;
  readonly threadRootId: string | undefined;
  readonly threadRoots: readonly ShareThreadRoot[];
  readonly busy: boolean;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onChanged: (() => void) | undefined;
}) {
  const { workspaceSlug, threadRootId, threadRoots, busy } = options;
  const queryClient = useOptionalQueryClient();
  const chrome = useWorkspaceChrome();
  const [draft, setForm] = React.useState<ShareForm>(() =>
    createShareForm({ conversationId: options.conversationId, threadRootId }),
  );
  const [created, setCreated] = React.useState<CreatedLink | null>(null);
  const [writeError, setWriteError] = React.useState<string | null>(null);
  const { conversationId } = draft;
  const form: ShareForm = {
    ...draft,
    selectedRootIds: draft.selectedRootIds.filter((id) =>
      threadRoots.some((root) => root.id === id),
    ),
  };

  const links = useQuery(
    {
      queryKey: ["share-links", workspaceSlug, conversationId],
      gcTime: 0,
      refetchInterval: ACCESS_POLL_MS,
      queryFn: ({ signal }) =>
        fetchWorkspaceInvitations(workspaceSlug, signal, conversationId),
    },
    queryClient,
  );
  const guests = useQuery(
    {
      queryKey: ["share-guests", workspaceSlug],
      gcTime: 0,
      refetchInterval: ACCESS_POLL_MS,
      queryFn: ({ signal }) => fetchWorkspaceContacts(workspaceSlug, signal),
    },
    queryClient,
  );
  useWorkspaceEvent(["contacts"], () => void guests.refetch());
  useWorkspaceEvent(["invitations"], () => void links.refetch());

  const nowMs = useExternalExpiryClock({
    contacts: guests.data?.contacts ?? [],
    invitations: links.data?.invitations ?? [],
    conversationId,
  });
  const input = buildShareInput(form);

  async function write<T>(
    send: () => Promise<ContactWriteOutcome<T>>,
    onDone: (data: T) => void,
  ): Promise<void> {
    if (busy) return;
    options.onBusyChange(true);
    setWriteError(null);
    try {
      const outcome = await send();
      if (outcome.ok) {
        onDone(outcome.data);
        options.onChanged?.();
      } else {
        setWriteError(outcome.error);
      }
      await Promise.all([links.refetch(), guests.refetch()]);
    } finally {
      options.onBusyChange(false);
    }
  }

  async function press(
    action: "approve" | "revoke",
    contactId: string,
  ): Promise<void> {
    if (busy) return;
    options.onBusyChange(true);
    setWriteError(null);
    try {
      const outcome = await (action === "approve"
        ? submitContactTransition(workspaceSlug, action, contactId)
        : deleteWorkspaceContact(
            workspaceSlug,
            contactId,
            "Stopped in the Share dialog",
          ));
      const [{ data, isError }] = await Promise.all([
        guests.refetch(),
        links.refetch(),
      ]);
      const settled = outcome.ok
        ? DONE
        : settlePress(
            action,
            outcome,
            isError
              ? undefined
              : data?.contacts.find(({ id }) => id === contactId),
          );
      if (settled.kind === "done") options.onChanged?.();
      else setWriteError(settled.text);
    } finally {
      options.onBusyChange(false);
    }
  }

  return {
    form,
    setForm,
    created,
    canCreate: input !== undefined,
    inviter: chrome.status === "ready" ? chrome.viewer.displayName : undefined,
    error: writeError ?? links.error?.message ?? guests.error?.message ?? null,
    links: links.data?.invitations.filter(
      (item) =>
        item.conversationId === conversationId &&
        isShareLinkLiveAt(item, nowMs),
    ),
    guests: guests.data?.contacts.filter(
      (contact) =>
        contact.conversationId === conversationId &&
        isExternalContactActiveAt(contact, nowMs),
    ),
    create: async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (input === undefined) return;
      await write(
        () => createWorkspaceInvitation(workspaceSlug, input),
        ({ invitation, url }) =>
          setCreated({
            invitationId: invitation.id,
            url,
            endsAt: invitation.hardExpiresAt ?? invitation.expiresAt,
          }),
      );
    },
    makeAnother: () => {
      setCreated(null);
      setWriteError(null);
      setForm(createShareForm({ conversationId, threadRootId }));
    },
    stopLink: (invitationId: string) =>
      write(
        () => deleteWorkspaceInvitation(workspaceSlug, invitationId),
        () =>
          setCreated((link) =>
            link?.invitationId === invitationId ? null : link,
          ),
      ),
    stopGuest: (contactId: string) => press("revoke", contactId),
    letIn: (contactId: string) => press("approve", contactId),
  };
}
