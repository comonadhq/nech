"use client";

import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import * as React from "react";
import {
  canOpenContactsView,
  managedConversationIds,
  type ContactAction,
  type ContactRow,
} from "../../lib/contacts-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import {
  deleteWorkspaceContact,
  deleteWorkspaceInvitation,
  fetchWorkspaceContacts,
  fetchWorkspaceInvitations,
  rotateWorkspaceContactCredential,
  submitContactTransition,
  verifyWorkspaceContactDomain,
  type ContactWriteOutcome,
} from "../contacts/contacts-api";
import { useCopyOnce } from "../copy-once-dialog";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import type { PeopleNews } from "./pane-props";

type Outcome =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly error: string };

const NO_CONTACTS: readonly ContactRow[] = [];
const GUEST_FACTS = ["workspace-contacts", "workspace-invitations"] as const;
const REFRESH_INTERVAL_MS = 60_000;

const UNKNOWN_RESULT =
  "The result is unknown. Look here again before you try it a second time.";

export async function forgetGuestFacts(
  queryClient: QueryClient,
  scope: string,
): Promise<void> {
  await Promise.all(
    GUEST_FACTS.map(async (kind) => {
      const queryKey = [kind, scope];
      await queryClient.cancelQueries({ queryKey });
      await queryClient.resetQueries({ queryKey });
    }),
  );
}

function toOutcome<Answer>(
  result: ContactWriteOutcome<Answer>,
  describe: (answer: Answer) => string,
): Outcome {
  if (result.ok) return { ok: true, text: describe(result.data) };
  return {
    ok: false,
    error: result.isUnknown === true ? UNKNOWN_RESULT : result.error,
  };
}

const DONE_WORDS = {
  approve: (name: string) => `${name} is in now.`,
  block: (name: string) => `${name} is blocked.`,
  unblock: (name: string) => `${name} is not blocked any more.`,
  revoke: (name: string) => `${name} has no access any more.`,
} as const;

export function useGuests(
  view: WorkspaceShellView,
  onNews: (news: PeopleNews) => void,
) {
  const slug = view.workspace.slug;
  const scope = useOptionalWorkspaceId() ?? slug;
  const mayManage = canOpenContactsView(view);
  const { enqueue, dialog } = useCopyOnce();
  const queryClient = useQueryClient();
  React.useEffect(() => {
    if (!mayManage) void forgetGuestFacts(queryClient, scope);
  }, [mayManage, queryClient, scope]);
  const contacts = useQuery({
    queryKey: [GUEST_FACTS[0], scope],
    enabled: mayManage,
    retry: false,
    refetchInterval: REFRESH_INTERVAL_MS,
    queryFn: ({ signal }) => fetchWorkspaceContacts(slug, signal),
  });
  const links = useQuery({
    queryKey: [GUEST_FACTS[1], scope],
    enabled: mayManage,
    retry: false,
    refetchInterval: REFRESH_INTERVAL_MS,
    queryFn: ({ signal }) => fetchWorkspaceInvitations(slug, signal),
  });
  useWorkspaceEvent(["contacts"], () => {
    if (mayManage) void contacts.refetch();
  });
  useWorkspaceEvent(["invitations"], () => {
    if (mayManage) void links.refetch();
  });

  async function run(
    contact: ContactRow,
    action: ContactAction,
  ): Promise<Outcome> {
    const { id, displayName } = contact;
    switch (action) {
      case "approve":
      case "block":
      case "unblock":
        return toOutcome(await submitContactTransition(slug, action, id), () =>
          DONE_WORDS[action](displayName),
        );
      case "revoke":
        return toOutcome(await deleteWorkspaceContact(slug, id), () =>
          DONE_WORDS.revoke(displayName),
        );
      case "verifyDomain":
        return toOutcome(
          await verifyWorkspaceContactDomain(slug, id),
          ({ domainStatus }) =>
            domainStatus === "verified"
              ? `The address of ${displayName} is checked.`
              : `Nech did not find the sign of ${displayName} at this address.`,
        );
      case "rotate":
        return toOutcome(
          await rotateWorkspaceContactCredential(slug, id),
          ({ credential }) => {
            enqueue({
              title: `Copy the new key for ${displayName}`,
              description:
                "Nech shows this key one time. The old key does not work any more.",
              value: credential.token,
            });
            return `${displayName} has a new key.`;
          },
        );
      default: {
        const unhandled: never = action;
        return unhandled;
      }
    }
  }

  const acting = useMutation({
    gcTime: 0,
    networkMode: "always",
    mutationFn: ({
      contact,
      action,
    }: {
      readonly contact: ContactRow;
      readonly action: ContactAction;
    }) => run(contact, action),
  });
  const stopping = useMutation({
    mutationFn: (invitationId: string) =>
      deleteWorkspaceInvitation(slug, invitationId),
  });
  const [failure, setFailure] = React.useState<{
    readonly id: string;
    readonly text: string;
  } | null>(null);
  const isBusy = acting.isPending || stopping.isPending;

  async function act(contact: ContactRow, action: ContactAction) {
    if (isBusy) return;
    setFailure(null);
    try {
      const outcome = await acting.mutateAsync({ contact, action });
      if (outcome.ok) onNews({ text: outcome.text });
      else setFailure({ id: contact.participantId, text: outcome.error });
    } catch {
      setFailure({
        id: contact.participantId,
        text: UNKNOWN_RESULT,
      });
    } finally {
      acting.reset();
      await contacts.refetch();
    }
  }

  async function stopLink(invitationId: string) {
    if (isBusy) return;
    setFailure(null);
    try {
      const outcome = toOutcome(
        await stopping.mutateAsync(invitationId),
        () => "The link is stopped.",
      );
      if (outcome.ok) onNews({ text: outcome.text });
      else setFailure({ id: "links", text: outcome.error });
    } catch {
      setFailure({
        id: "links",
        text: UNKNOWN_RESULT,
      });
    } finally {
      await links.refetch();
    }
  }

  return {
    mayManage,
    isSettled: !mayManage || contacts.isFetched,
    contacts: mayManage
      ? (contacts.data?.contacts ?? NO_CONTACTS)
      : NO_CONTACTS,
    links: mayManage ? links.data?.invitations : undefined,
    managed: managedConversationIds(view),
    readError:
      mayManage && (contacts.isError || links.isError)
        ? "Unable to load the guests. The list can be old."
        : "",
    isBusy,
    failureOf: (id: string) => (failure?.id === id ? failure.text : null),
    act,
    stopLink,
    dialog,
    refresh: async () => {
      if (mayManage) await Promise.all([contacts.refetch(), links.refetch()]);
    },
  };
}
