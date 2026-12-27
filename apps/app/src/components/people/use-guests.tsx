"use client";

import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import * as React from "react";
import {
  canOpenContactsView,
  isLasting,
  managedConversationIds,
  type ContactAction,
  type ContactRow,
  type InvitationRow,
} from "../../lib/contacts-model";
import type { NotDecidedItem } from "../../lib/decision-news";
import { mayManageGuestsOf, nameGuestRights } from "../../lib/guest-rows";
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
import {
  settlePress,
  type PressResult,
  type RefusedWrite,
} from "../contacts/late-press";
import { useCopyOnce } from "../copy-once-dialog";
import { useDecisionStores } from "../home/decision-store";
import { useOptionalWorkspaceId } from "../providers";
import { useIsOnPage } from "../use-is-on-page";
import { useWorkspaceEvent } from "../workspace-chrome";
import {
  describeAccessFailure,
  nameAction,
  nameAccessItem,
} from "./guest-words";
import { isLinkItem, nameLinkItem } from "./links-words";
import type { GuestRead, PeopleNews } from "./pane-props";

type Done = { readonly ok: true; readonly text: string };
type Outcome = Done | { readonly ok: false; readonly refusal: string | null };

const NO_CONTACTS: readonly ContactRow[] = [];
const NO_FAILURES: readonly NotDecidedItem[] = [];
const GUEST_FACTS = ["workspace-contacts", "workspace-invitations"] as const;
const REFRESH_INTERVAL_MS = 60_000;

const UNKNOWN: Outcome = { ok: false, refusal: null };
const LOST: RefusedWrite = { ok: false, error: "", isUnknown: true };
const KEY_NOT_SEEN =
  "Nech made a new key, but nobody saw it. The old key does not work any more. Make a new key again.";

export function useAccessFailures(workspaceId: string) {
  const queryClient = useQueryClient();
  const queryKey = ["access-failures", workspaceId];
  const { data: all = NO_FAILURES } = useQuery<readonly NotDecidedItem[]>({
    queryKey,
    queryFn: skipToken,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const change = (itemId: string, next: readonly NotDecidedItem[]) =>
    queryClient.setQueryData<readonly NotDecidedItem[]>(
      queryKey,
      (now = NO_FAILURES) => [
        ...now.filter((failure) => failure.itemId !== itemId),
        ...next,
      ],
    );
  return {
    all,
    find: (itemId: string) => all.find((failure) => failure.itemId === itemId),
    keep: (failure: NotDecidedItem) => change(failure.itemId, [failure]),
    forget: (itemId: string) => change(itemId, []),
  };
}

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

const toDone = <Answer,>(
  result: ContactWriteOutcome<Answer>,
  describe: (answer: Answer) => string,
): Done | RefusedWrite =>
  result.ok ? { ok: true, text: describe(result.data) } : result;

const toOutcome = (result: Done | RefusedWrite): Outcome =>
  result.ok
    ? result
    : {
        ok: false,
        refusal: result.isUnknown === true ? null : result.error,
      };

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
  const isOnPage = useIsOnPage();
  const queryClient = useQueryClient();
  const rights = nameGuestRights(view);
  const knownRights = React.useRef(rights);
  React.useEffect(() => {
    const hasChanged = knownRights.current !== rights;
    knownRights.current = rights;
    if (hasChanged || !mayManage) void forgetGuestFacts(queryClient, scope);
  }, [rights, mayManage, queryClient, scope]);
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
  ): Promise<Done | RefusedWrite> {
    const { id, displayName } = contact;
    switch (action) {
      case "approve":
      case "block":
      case "unblock":
        return toDone(await submitContactTransition(slug, action, id), () =>
          DONE_WORDS[action](displayName),
        );
      case "revoke":
        return toDone(await deleteWorkspaceContact(slug, id), () =>
          DONE_WORDS.revoke(displayName),
        );
      case "verifyDomain":
        return toDone(
          await verifyWorkspaceContactDomain(slug, id),
          ({ domainStatus }) =>
            domainStatus === "verified"
              ? `The address of ${displayName} is checked.`
              : `Nech did not find the sign of ${displayName} at this address.`,
        );
      case "rotate": {
        const result = await rotateWorkspaceContactCredential(slug, id);
        if (result.ok && !isOnPage.current)
          return { ok: false, error: KEY_NOT_SEEN };
        return toDone(result, ({ credential }) => {
          enqueue({
            title: `Copy the new key for ${displayName}`,
            description:
              "Nech shows this key one time. The old key does not work any more.",
            value: credential.token,
          });
          return `${displayName} has a new key.`;
        });
      }
      default: {
        const unhandled: never = action;
        return unhandled;
      }
    }
  }

  async function runAndLook(
    contact: ContactRow,
    action: ContactAction,
  ): Promise<Outcome> {
    const result = await run(contact, action).catch(() => LOST);
    if (result.ok) return result;
    const { data, isError } = await contacts.refetch();
    const newest = isError
      ? undefined
      : data?.contacts.find(({ id }) => id === contact.id);
    const settled: PressResult = settlePress(action, result, newest);
    if (settled.kind === "done" && isLasting(action))
      return { ok: true, text: DONE_WORDS[action](contact.displayName) };
    return {
      ok: false,
      refusal: settled.kind === "refused" ? settled.text : null,
    };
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
    }) => runAndLook(contact, action),
  });
  const stopping = useMutation({
    mutationFn: async (invitationId: string) =>
      toOutcome(
        toDone(
          await deleteWorkspaceInvitation(slug, invitationId),
          () => "The link is stopped.",
        ),
      ),
  });
  const isBusy = acting.isPending || stopping.isPending;
  const { tellNotDecided } = useDecisionStores();
  const failures = useAccessFailures(view.workspace.id);

  async function tellResult(
    item: Omit<NotDecidedItem, "refusal">,
    answer: Promise<Outcome>,
  ) {
    failures.forget(item.itemId);
    const outcome = await answer.catch(() => UNKNOWN);
    if (outcome.ok) onNews({ text: outcome.text });
    else {
      const failure = { ...item, refusal: outcome.refusal };
      failures.keep(failure);
      tellNotDecided(failure);
    }
  }

  async function act(contact: ContactRow, action: ContactAction) {
    if (isBusy) return;
    await tellResult(
      {
        ...nameAccessItem(view.workspace, contact.participantId),
        itemName: nameAction(action, contact.displayName),
      },
      acting.mutateAsync({ contact, action }),
    );
    acting.reset();
    await contacts.refetch();
  }

  async function stopLink(link: InvitationRow) {
    if (isBusy) return;
    await tellResult(nameLinkItem(view, link), stopping.mutateAsync(link.id));
    await links.refetch();
  }

  const guestRead = ((): GuestRead => {
    if (!mayManage) return { kind: "done" };
    if (contacts.isError)
      return { kind: "failed", onRetry: () => void contacts.refetch() };
    return { kind: contacts.data === undefined ? "running" : "done" };
  })();

  return {
    mayManage,
    isSettled: !mayManage || contacts.isFetched,
    contacts: mayManage
      ? (contacts.data?.contacts ?? NO_CONTACTS)
      : NO_CONTACTS,
    links: mayManage
      ? links.data?.invitations.filter(({ conversationId }) =>
          mayManageGuestsOf(view, conversationId),
        )
      : undefined,
    haveLinksFailed: links.isError,
    guestRead,
    managed: managedConversationIds(view),
    readError:
      mayManage && (contacts.isError || links.isError)
        ? "Unable to load the guests. The list can be old."
        : "",
    isBusy,
    failureOf: (participantId: string) => {
      const { itemId } = nameAccessItem(view.workspace, participantId);
      const failure = failures.find(itemId);
      return failure === undefined
        ? null
        : (failure.refusal ?? describeAccessFailure(failure));
    },
    linkFailures: failures.all.filter(isLinkItem),
    forgetFailure: failures.forget,
    forgetFailureOf: (participantId: string) =>
      failures.forget(nameAccessItem(view.workspace, participantId).itemId),
    act,
    stopLink,
    dialog,
    refresh: async () => {
      if (mayManage) await Promise.all([contacts.refetch(), links.refetch()]);
    },
  };
}
