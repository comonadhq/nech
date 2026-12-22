"use client";

import * as React from "react";
import {
  parseContactResult,
  parseContacts,
  parseCreatedInvitation,
  parseInvitations,
  parseRevokedInvitation,
  type ContactRow,
  type InvitationRow,
} from "../../lib/contacts-model";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import {
  formatUtcDateTime,
  readApiError,
  readJsonSafe,
} from "../../lib/shared";
import { useCopyOnce } from "../copy-once-dialog";
import {
  buildShareChannelInput,
  createDefaultShareChannelForm,
  isExternalContactActiveAt,
  isShareLinkLiveAt,
  type ShareChannelForm,
} from "./share-channel-model";
import { useExternalExpiryClock } from "./use-external-expiry-clock";

export function useShareChannelDialog(options: {
  readonly workspaceSlug: string;
  readonly initialConversationId: string;
  readonly onChanged?: (() => void) | undefined;
}) {
  const { workspaceSlug, initialConversationId, onChanged } = options;
  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState<ShareChannelForm>(() =>
    createDefaultShareChannelForm(initialConversationId),
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [invitations, setInvitations] = React.useState<
    readonly InvitationRow[]
  >([]);
  const [contacts, setContacts] = React.useState<readonly ContactRow[]>([]);
  const { enqueue, dialog } = useCopyOnce();

  const invitationsPath = `/api/workspaces/${encodeURIComponent(workspaceSlug)}/invitations`;
  const contactsPath = `/api/workspaces/${encodeURIComponent(workspaceSlug)}/contacts`;

  React.useEffect(() => {
    if (!open && initialConversationId) {
      setForm(createDefaultShareChannelForm(initialConversationId));
    }
  }, [initialConversationId, open]);

  const reloadLists = React.useCallback(
    async (conversationId: string) => {
      if (!conversationId) return;
      try {
        const [invRes, contactRes] = await Promise.all([
          fetchWorkspaceApi(
            `${invitationsPath}?conversationId=${encodeURIComponent(conversationId)}`,
            {
              cache: "no-store",
              credentials: "same-origin",
            },
          ),
          fetchWorkspaceApi(contactsPath, {
            cache: "no-store",
            credentials: "same-origin",
          }),
        ]);
        const [invRaw, contactRaw] = await Promise.all([
          readJsonSafe(invRes),
          readJsonSafe(contactRes),
        ]);
        if (invRes.ok) {
          const parsed = parseInvitations(invRaw);
          if (parsed) setInvitations(parsed.invitations);
        }
        if (contactRes.ok) {
          const parsed = parseContacts(contactRaw);
          if (parsed) setContacts(parsed.contacts);
        }
      } catch {
        setError("Unable to load active external access.");
      }
    },
    [contactsPath, invitationsPath],
  );

  React.useEffect(() => {
    if (!open || !form.conversationId) return;
    void reloadLists(form.conversationId);
  }, [form.conversationId, open, reloadLists]);

  const nowMs = useExternalExpiryClock({
    contacts,
    invitations,
    conversationId: form.conversationId,
  });
  const liveShareLinks = invitations.filter(
    (item) =>
      item.conversationId === form.conversationId &&
      isShareLinkLiveAt(item, nowMs),
  );
  const activeChannelContacts = contacts.filter(
    (contact) =>
      contact.conversationId === form.conversationId &&
      isExternalContactActiveAt(contact, nowMs),
  );
  const input = buildShareChannelInput(form);

  async function handleCreate(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!input || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetchWorkspaceApi(invitationsPath, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      const raw = await readJsonSafe(response);
      if (!response.ok) {
        setError(readApiError(raw, "Could not create share link."));
        return;
      }
      const created = parseCreatedInvitation(raw);
      if (!created) {
        setError("Invalid share link response.");
        return;
      }
      const deadline =
        created.invitation.hardExpiresAt ?? created.invitation.expiresAt;
      enqueue({
        title: "Copy time-limited Share Link",
        description:
          "Share this single-use WebMCP link carefully. Nech shows it only once.",
        value: created.url,
        hint: `Hard expiry ${formatUtcDateTime(deadline)} UTC · Revoke anytime in Contacts`,
      });
      setForm(createDefaultShareChannelForm(form.conversationId));
      await reloadLists(form.conversationId);
      onChanged?.();
    } catch {
      setError("Network error while creating share link.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeLink(invitationId: string): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetchWorkspaceApi(
        `${invitationsPath}?invitationId=${encodeURIComponent(invitationId)}`,
        { method: "DELETE", credentials: "same-origin" },
      );
      const raw = await readJsonSafe(response);
      if (!response.ok || !parseRevokedInvitation(raw)) {
        setError(readApiError(raw, "Could not revoke share link."));
        return;
      }
      await reloadLists(form.conversationId);
      onChanged?.();
    } catch {
      setError("Network error while revoking share link.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeContact(contactId: string): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const query = new URLSearchParams({
        contactId,
        reason: "Revoked from share dialog",
      });
      const response = await fetchWorkspaceApi(
        `${contactsPath}?${query.toString()}`,
        {
          method: "DELETE",
          credentials: "same-origin",
        },
      );
      const raw = await readJsonSafe(response);
      if (!response.ok || !parseContactResult(raw)) {
        setError(readApiError(raw, "Could not revoke guest access."));
        return;
      }
      await reloadLists(form.conversationId);
      onChanged?.();
    } catch {
      setError("Network error while revoking guest access.");
    } finally {
      setBusy(false);
    }
  }

  return {
    open,
    setOpen: (next: boolean) => {
      if (busy) return;
      setOpen(next);
      if (!next) {
        setForm(createDefaultShareChannelForm(initialConversationId));
        setError("");
      }
    },
    form,
    setForm,
    busy,
    error,
    input,
    liveShareLinks,
    activeChannelContacts,
    handleCreate,
    handleRevokeLink,
    handleRevokeContact,
    dialog,
  };
}
