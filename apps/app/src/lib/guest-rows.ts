import {
  canOpenContactsView,
  contactActionsFor,
  managedConversationIds,
  type ContactRow,
} from "./contacts-model";
import type { DirectoryRow } from "./people-directory-model";
import type { WorkspaceShellView } from "./workspace-shell-model";

export type GuestState = "waits" | "in" | "blocked" | "ended";

export interface GuestRow {
  readonly participantId: string;
  readonly contact: ContactRow | null;
  readonly name: string;
  readonly handle: string;
  readonly state: GuestState;
  readonly mayLetIn: boolean;
  readonly address: string | null;
  readonly isAddressKnown: boolean;
  readonly place: string | null;
  readonly endsAt: string | null;
  readonly leftAt: string | null;
  readonly invitedByName: string | null;
  readonly isInvitedByViewer: boolean;
  readonly lastMessageAt: string | null;
}

export interface GuestGroups {
  readonly waiting: readonly GuestRow[];
  readonly inside: readonly GuestRow[];
  readonly stopped: readonly GuestRow[];
}

const HIDDEN_CHAT = "a private channel";

export function nameChatForViewer(
  view: Pick<WorkspaceShellView, "channels" | "discoverableChannels">,
  conversationId: string | null,
): string | null {
  if (conversationId === null) return null;
  const channel = [...view.channels, ...view.discoverableChannels].find(
    (known) => known.conversationId === conversationId,
  );
  return channel === undefined ? HIDDEN_CHAT : `#${channel.slug}`;
}

export function describeAddress({
  domain,
  domainStatus,
}: Pick<ContactRow, "domain" | "domainStatus">): string {
  if (domain === null) return "company not known";
  return domainStatus === "verified"
    ? `${domain}, checked`
    : `says ${domain}, not checked`;
}

export const mayManageGuestsOf = (
  view: WorkspaceShellView,
  conversationId: string | null,
): boolean =>
  view.viewer.canManageWorkspace ||
  (conversationId !== null && managedConversationIds(view).has(conversationId));

export const nameGuestRights = (view: WorkspaceShellView): string =>
  [
    view.viewer.role,
    canOpenContactsView(view),
    ...[...managedConversationIds(view)].toSorted(),
  ].join(" ");

function readState(
  { status, hardExpiresAt }: Pick<ContactRow, "status" | "hardExpiresAt">,
  nowMs: number,
): GuestState {
  if (
    status === "revoked" ||
    (hardExpiresAt !== null && Date.parse(hardExpiresAt) <= nowMs)
  )
    return "ended";
  if (status === "blocked") return "blocked";
  return status === "pending_approval" ? "waits" : "in";
}

const byName = (a: GuestRow, b: GuestRow) =>
  a.name.localeCompare(b.name) ||
  a.participantId.localeCompare(b.participantId);
const byLastMessage = (a: GuestRow, b: GuestRow) =>
  (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? "") || byName(a, b);

export const nameInviter = ({
  invitedByName,
  isInvitedByViewer,
}: Pick<GuestRow, "invitedByName" | "isInvitedByViewer">): string | null =>
  isInvitedByViewer ? "you" : invitedByName;

export function groupGuests({
  view,
  contacts,
  directory,
  nowMs,
}: {
  readonly view: WorkspaceShellView;
  readonly contacts: readonly ContactRow[];
  readonly directory: readonly DirectoryRow[];
  readonly nowMs: number;
}): GuestGroups {
  const viewerId = view.viewer.participantId;
  const facts = new Map(directory.map((row) => [row.participantId, row]));
  const own = contacts.filter(({ conversationId }) =>
    mayManageGuestsOf(view, conversationId),
  );
  const managed = own.map((contact): GuestRow => {
    const place = nameChatForViewer(view, contact.conversationId);
    const known = facts.get(contact.participantId);
    return {
      participantId: contact.participantId,
      contact,
      name: contact.displayName,
      handle: contact.handle,
      state: readState(contact, nowMs),
      mayLetIn:
        readState(contact, nowMs) === "waits" &&
        contactActionsFor(view, contact).has("approve"),
      address: describeAddress(contact),
      isAddressKnown: contact.domain !== null,
      place:
        place !== null && contact.historyMode === "thread_only"
          ? `one thread in ${place}`
          : place,
      endsAt: contact.hardExpiresAt,
      leftAt: contact.leftAt ?? null,
      invitedByName: known?.invitedByName ?? null,
      isInvitedByViewer: known?.invitedById === viewerId,
      lastMessageAt: known?.lastMessageAt ?? null,
    };
  });
  const managedIds = new Set(managed.map(({ participantId }) => participantId));
  const others = directory
    .filter(({ participantId }) => !managedIds.has(participantId))
    .map((row): GuestRow => ({
      participantId: row.participantId,
      contact: null,
      name: row.name,
      handle: row.handle,
      state: "in",
      mayLetIn: false,
      address: null,
      isAddressKnown: false,
      place: null,
      endsAt: null,
      leftAt: null,
      invitedByName: row.invitedByName,
      isInvitedByViewer: row.invitedById === viewerId,
      lastMessageAt: row.lastMessageAt,
    }));
  const all = [...managed, ...others];
  return {
    waiting: all.filter(({ mayLetIn }) => mayLetIn).toSorted(byName),
    inside: all
      .filter(
        ({ state, mayLetIn }) =>
          state === "in" || (state === "waits" && !mayLetIn),
      )
      .toSorted(byLastMessage),
    stopped: all
      .filter(({ state }) => state === "blocked" || state === "ended")
      .toSorted(byName),
  };
}
