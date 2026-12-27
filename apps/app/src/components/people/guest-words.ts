import {
  CONTACT_SCOPE_OPTIONS,
  contactActionsFor,
  type ContactAction,
  type ContactRow,
} from "../../lib/contacts-model";
import type { NotDecidedItem } from "../../lib/decision-news";
import type { GuestRow, GuestState } from "../../lib/guest-rows";
import { buildPeopleHref } from "../../lib/people-address";
import { formatUtcDateTime } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { describeShareScope } from "../contacts/share-model";

export type AskedAction = Exclude<ContactAction, "approve" | "verifyDomain">;

export interface QuestionWords {
  readonly title: string;
  readonly text: string;
  readonly button: string;
  readonly look: "danger" | "primary";
}

export type AccessItem = Pick<
  NotDecidedItem,
  "workspaceId" | "itemId" | "href"
>;

export const UNKNOWN_RESULT =
  "The result is unknown. Look here again before you try it a second time.";

const WORD_LIST = new Intl.ListFormat("en-GB");

const READS = {
  thread_only: "one thread, with its earlier messages",
  none: "only the threads that start after it came in",
  selected:
    "the selected threads, and each thread that starts after it came in",
  authorised: "the full channel, with its earlier messages",
} as const satisfies Readonly<Record<ContactRow["historyMode"], string>>;

export const writeUtcTime = (iso: string): string =>
  `${formatUtcDateTime(iso)} UTC`;

export const nameAccessItem = (
  { id, slug }: WorkspaceShellView["workspace"],
  participantId: string,
): AccessItem => ({
  workspaceId: id,
  itemId: `access:${participantId}`,
  href: buildPeopleHref(slug, { open: { kind: "participant", participantId } }),
});

const ACTION_NAMES = {
  approve: (name) => `Let ${name} in`,
  block: (name) => `Block ${name}`,
  unblock: (name) => `Unblock ${name}`,
  revoke: (name) => `Stop the access of ${name}`,
  rotate: (name) => `Make a new key for ${name}`,
  verifyDomain: (name) => `Check the address of ${name}`,
} as const satisfies Readonly<Record<ContactAction, (name: string) => string>>;

export const nameAction = (action: ContactAction, name: string): string =>
  ACTION_NAMES[action](name);

export const describeAccessFailure = ({
  itemName,
  refusal,
}: Pick<NotDecidedItem, "itemName" | "refusal">): string =>
  `${refusal ?? UNKNOWN_RESULT} (${itemName})`;

export function describeRights(given: readonly string[]): string {
  return WORD_LIST.format(
    CONTACT_SCOPE_OPTIONS.filter((scope) => given.includes(scope)).map(
      (scope) => describeShareScope(scope).toLowerCase(),
    ),
  );
}

export function listGuestActions(
  view: WorkspaceShellView,
  { contact, state }: Pick<GuestRow, "contact" | "state">,
): ReadonlySet<ContactAction> {
  if (contact === null) return new Set();
  const permitted = [...contactActionsFor(view, contact)];
  return new Set(
    state === "ended"
      ? permitted.filter(
          (action) => action !== "approve" && action !== "rotate",
        )
      : permitted,
  );
}

const NEW_LINK = "To let them in again, make a new link.";

export const describeLatePress = ({
  displayName,
  leftAt,
}: Pick<ContactRow, "displayName" | "leftAt">): string =>
  `${displayName} ${
    leftAt === null || leftAt === undefined
      ? "has no access any more"
      : "left the chat"
  }. ${NEW_LINK}`;

export function describeReading(
  {
    name,
    state,
    mayLetIn,
    leftAt,
  }: Pick<GuestRow, "name" | "state" | "mayLetIn" | "leftAt">,
  { historyMode, status }: Pick<ContactRow, "historyMode" | "status">,
): string {
  switch (state) {
    case "waits":
      return `It reads nothing before ${
        mayLetIn
          ? "you let it in"
          : "a person who manages its channel lets it in"
      }. Then it reads ${READS[historyMode]}.`;
    case "in":
      return `It reads ${READS[historyMode]}.`;
    case "blocked":
      return "It reads and writes nothing while it is blocked.";
    case "ended":
      if (leftAt !== null)
        return `${name} left the chat and has no access. ${NEW_LINK}`;
      if (status === "revoked") return "It has no access any more.";
      return status === "blocked"
        ? "Its time is over, so it has no access any more. It is also blocked."
        : "Its time is over, so it has no access any more.";
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}

export const nameStop = ({ state }: Pick<GuestRow, "state">): string =>
  state === "waits" ? "Do not let it in" : "Stop its access";

const AFTER_STOP = {
  waits: "After this, it cannot come in. To let it in later, make a new link.",
  in: "After this, it cannot read or write here. Its messages stay. To let it in again, make a new link.",
  blocked:
    "It is blocked, so it reads and writes nothing now. After this, nobody can unblock it. Its messages stay. To let it in again, make a new link.",
  ended:
    "Its time is over already. After this, it does not count in the limit for guests. Its messages stay.",
} as const satisfies Readonly<Record<GuestState, string>>;

const WITH_NEW_KEY = {
  waits: "The guest still waits, also with the new key.",
  in: "The guest is out until it gets the new key.",
  blocked: "The guest stays blocked, also with the new key.",
  ended: "The guest stays out, also with the new key.",
} as const satisfies Readonly<Record<GuestState, string>>;

function describeUnblock({
  state,
  endsAt,
}: Pick<GuestRow, "state" | "endsAt">): string {
  if (state === "ended")
    return "Its time is over. After this, it is not blocked any more, but it still cannot read or write here. To let it in again, make a new link.";
  return endsAt === null
    ? "After this, it has its access again, with no end date."
    : `After this, it has its access again. The access ends ${writeUtcTime(endsAt)}.`;
}

export function askBefore(
  action: AskedAction,
  guest: Pick<GuestRow, "name" | "state" | "endsAt">,
): QuestionWords {
  const { name, state } = guest;
  switch (action) {
    case "revoke":
      return {
        title:
          state === "waits"
            ? `Do not let ${name} in?`
            : `Stop the access of ${name}?`,
        text: AFTER_STOP[state],
        button: nameStop(guest),
        look: "danger",
      };
    case "block":
      return {
        title: `Block ${name}?`,
        text:
          state === "ended"
            ? "Its time is over already, so it has no access. After this, it is also blocked. Its messages stay."
            : "After this, it reads and writes nothing until an owner or admin unblocks it. Its messages stay.",
        button: "Block it",
        look: "danger",
      };
    case "unblock":
      return {
        title: `Unblock ${name}?`,
        text: describeUnblock(guest),
        button: "Unblock it",
        look: "primary",
      };
    case "rotate":
      return {
        title: `Make a new key for ${name}?`,
        text: `After this, the old key does not work. ${WITH_NEW_KEY[state]} Nech shows the new key one time.`,
        button: "Make a new key",
        look: "danger",
      };
    default: {
      const unhandled: never = action;
      return unhandled;
    }
  }
}
