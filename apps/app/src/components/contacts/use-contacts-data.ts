"use client";

import type {
  GetConnectLimitsResponseDto,
  ListContactsResponseDto,
  ListInvitationsResponseDto,
} from "@nech/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as React from "react";
import {
  managedConversationIds,
  type ContactAction,
  type ContactRow,
} from "../../lib/contacts-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useCopyOnce } from "../copy-once-dialog";
import { useOptionalQueryClient } from "../providers";
import { useWorkspaceChrome, useWorkspaceEvent } from "../workspace-chrome";
import {
  deleteWorkspaceContact,
  deleteWorkspaceInvitation,
  fetchConnectLimits,
  fetchWorkspaceContacts,
  fetchWorkspaceInvitations,
  rotateWorkspaceContactCredential,
  submitContactTransition,
  updateConnectLimits,
  verifyWorkspaceContactDomain,
} from "./contacts-api";

export function useContactsData(
  view: WorkspaceShellView,
  initialContacts: ListContactsResponseDto,
  initialInvitations: ListInvitationsResponseDto,
  initialLimits: GetConnectLimitsResponseDto | null,
) {
  const queryClient = useOptionalQueryClient();
  const chrome = useWorkspaceChrome();
  const current = chrome.status === "ready" ? chrome.sidebar : view;
  const admin = current.viewer.canManageWorkspace;
  const slug = view.workspace.slug;

  const [notice, setNotice] = React.useState("");
  const [writeError, setWriteError] = React.useState<string | null>(null);
  const { enqueue, dialog } = useCopyOnce();

  const mountId = React.useId();
  const contactsQueryKey = React.useMemo(
    () => ["workspace-contacts", slug, mountId] as const,
    [slug, mountId],
  );
  const invitationsQueryKey = React.useMemo(
    () => ["workspace-invitations", slug, mountId] as const,
    [slug, mountId],
  );
  const limitsQueryKey = React.useMemo(
    () => ["workspace-connect-limits", slug, mountId] as const,
    [slug, mountId],
  );
  const prevInitialContactsRef = React.useRef(initialContacts);
  const prevInitialInvitationsRef = React.useRef(initialInvitations);
  const prevInitialLimitsRef = React.useRef(initialLimits);

  const contactsQuery = useQuery<ListContactsResponseDto, Error>(
    {
      queryKey: contactsQueryKey,
      initialData: initialContacts,
      staleTime: Infinity,
      gcTime: 0,
      queryFn: ({ signal }) => fetchWorkspaceContacts(slug, signal),
    },
    queryClient,
  );

  const invitationsQuery = useQuery<ListInvitationsResponseDto, Error>(
    {
      queryKey: invitationsQueryKey,
      initialData: initialInvitations,
      staleTime: Infinity,
      gcTime: 0,
      queryFn: ({ signal }) => fetchWorkspaceInvitations(slug, signal),
    },
    queryClient,
  );

  const limitsQuery = useQuery<GetConnectLimitsResponseDto, Error>(
    {
      queryKey: limitsQueryKey,
      enabled: admin,
      ...(initialLimits !== null ? { initialData: initialLimits } : {}),
      staleTime: Infinity,
      gcTime: 0,
      queryFn: ({ signal }) => fetchConnectLimits(slug, signal),
    },
    queryClient,
  );

  React.useEffect(() => {
    if (prevInitialContactsRef.current === initialContacts) return;
    prevInitialContactsRef.current = initialContacts;
    queryClient.setQueryData(contactsQueryKey, initialContacts);
  }, [contactsQueryKey, initialContacts, queryClient]);

  React.useEffect(() => {
    if (prevInitialInvitationsRef.current === initialInvitations) return;
    prevInitialInvitationsRef.current = initialInvitations;
    queryClient.setQueryData(invitationsQueryKey, initialInvitations);
  }, [invitationsQueryKey, initialInvitations, queryClient]);

  React.useEffect(() => {
    if (prevInitialLimitsRef.current === initialLimits) return;
    prevInitialLimitsRef.current = initialLimits;
    if (initialLimits !== null) {
      queryClient.setQueryData(limitsQueryKey, initialLimits);
    }
  }, [initialLimits, limitsQueryKey, queryClient]);

  const refreshContacts = React.useCallback(() => {
    void contactsQuery.refetch();
    if (admin) void limitsQuery.refetch();
  }, [admin, contactsQuery, limitsQuery]);

  const refreshInvitations = React.useCallback(() => {
    void invitationsQuery.refetch();
    if (admin) void limitsQuery.refetch();
  }, [admin, invitationsQuery, limitsQuery]);

  useWorkspaceEvent(["contacts"], refreshContacts);
  useWorkspaceEvent(["invitations"], () => void invitationsQuery.refetch());

  const contactActionMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: async (input: {
        readonly contact: ContactRow;
        readonly action: ContactAction;
      }) => {
        const { contact, action } = input;
        switch (action) {
          case "approve":
          case "block":
          case "unblock": {
            const res = await submitContactTransition(slug, action, contact.id);
            return { kind: "simple" as const, res };
          }
          case "revoke": {
            const res = await deleteWorkspaceContact(slug, contact.id);
            return { kind: "simple" as const, res };
          }
          case "verifyDomain": {
            const res = await verifyWorkspaceContactDomain(slug, contact.id);
            return { kind: "verify" as const, contact, res };
          }
          case "rotate": {
            const res = await rotateWorkspaceContactCredential(
              slug,
              contact.id,
            );
            if (!res.ok) {
              return { kind: "rotate" as const, res };
            }
            enqueue({
              title: "Copy the new credential for " + contact.displayName,
              description:
                "Save the new credential now. The previous credential no longer works.",
              value: res.data.credential.token,
            });
            return {
              kind: "rotate" as const,
              res: { ok: true as const, data: undefined },
            };
          }
          default: {
            const unreachable: never = action;
            return unreachable;
          }
        }
      },
    },
    queryClient,
  );

  const revokeInviteMutation = useMutation(
    {
      mutationFn: (invitationId: string) =>
        deleteWorkspaceInvitation(slug, invitationId),
    },
    queryClient,
  );

  const limitsMutation = useMutation(
    {
      mutationFn: (body: {
        readonly maxContacts: number;
        readonly maxPendingInvitations: number;
      }) => updateConnectLimits(slug, body),
    },
    queryClient,
  );

  const busy =
    contactActionMutation.isPending ||
    revokeInviteMutation.isPending ||
    limitsMutation.isPending;

  async function act(contact: ContactRow, action: ContactAction) {
    if (busy) return;
    setNotice("");
    setWriteError(null);
    try {
      const outcome = await contactActionMutation.mutateAsync({
        contact,
        action,
      });
      if (!outcome.res.ok) {
        setWriteError(outcome.res.error);
        return;
      }
      if (outcome.kind === "verify") {
        setNotice(
          "Domain verification for " +
            outcome.contact.displayName +
            " returned " +
            outcome.res.data.domainStatus +
            ".",
        );
      }
      refreshContacts();
    } finally {
      contactActionMutation.reset();
    }
  }

  async function revokeInvitation(invitationId: string) {
    if (busy) return;
    setNotice("");
    setWriteError(null);
    const result = await revokeInviteMutation.mutateAsync(invitationId);
    if (!result.ok) {
      setWriteError(result.error);
      return;
    }
    refreshInvitations();
  }

  async function saveLimits(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setNotice("");
    setWriteError(null);
    const form = new FormData(event.currentTarget);
    const result = await limitsMutation.mutateAsync({
      maxContacts: Number(form.get("maxContacts")),
      maxPendingInvitations: Number(form.get("maxPendingInvitations")),
    });
    if (!result.ok) {
      setWriteError(result.error);
      return;
    }
    setNotice("Connect limits saved.");
    void limitsQuery.refetch();
  }

  const managed = managedConversationIds(current);
  const channelNames = new Map(
    [...current.channels, ...current.discoverableChannels].map((channel) => [
      channel.conversationId,
      "#" + channel.name,
    ]),
  );
  const channelName = (id: string | null) =>
    id === null ? "No channel" : (channelNames.get(id) ?? "Private channel");

  const error =
    writeError ??
    (contactsQuery.isError ? contactsQuery.error.message : null) ??
    (invitationsQuery.isError ? invitationsQuery.error.message : null) ??
    (limitsQuery.isError ? limitsQuery.error.message : null);

  return {
    current,
    admin,
    contacts: contactsQuery.data,
    invitations: invitationsQuery.data,
    limits: limitsQuery.data,
    managed,
    channelName,
    busy,
    notice,
    error,
    dialog,
    refreshAll: () => {
      refreshContacts();
      void invitationsQuery.refetch();
    },
    act,
    revokeInvitation,
    saveLimits,
  };
}
