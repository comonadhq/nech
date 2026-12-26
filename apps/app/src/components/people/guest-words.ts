import {
  CONTACT_SCOPE_OPTIONS,
  contactActionsFor,
  type ContactAction,
  type ContactRow,
} from "../../lib/contacts-model";
import type { GuestRow } from "../../lib/guest-rows";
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

export function describeReading(
  { state, mayLetIn }: Pick<GuestRow, "state" | "mayLetIn">,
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
      return status === "revoked"
        ? "It has no access any more."
        : "Its time is over, so it has no access any more.";
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}

export const nameStop = ({ state }: Pick<GuestRow, "state">): string =>
  state === "waits" ? "Do not let it in" : "Stop its access";

function askBeforeStop({
  name,
  state,
}: Pick<GuestRow, "name" | "state">): QuestionWords {
  const button = nameStop({ state });
  if (state === "waits")
    return {
      title: `Do not let ${name} in?`,
      text: "It gets no access. To let it in later, make a new link.",
      button,
      look: "danger",
    };
  return {
    title: `Stop the access of ${name}?`,
    text:
      state === "ended"
        ? "Its time is over already. After this, it does not count in the limit for guests. Its messages stay."
        : "It cannot read or write here any more. Its messages stay. To let it in again, make a new link.",
    button,
    look: "danger",
  };
}

export function askBefore(
  action: AskedAction,
  guest: Pick<GuestRow, "name" | "state">,
): QuestionWords {
  const { name } = guest;
  switch (action) {
    case "revoke":
      return askBeforeStop(guest);
    case "block":
      return {
        title: `Block ${name}?`,
        text: "It reads and writes nothing until an owner or admin unblocks it. Its messages stay.",
        button: "Block it",
        look: "danger",
      };
    case "unblock":
      return {
        title: `Unblock ${name}?`,
        text: "It can read and write again until its access ends.",
        button: "Unblock it",
        look: "primary",
      };
    case "rotate":
      return {
        title: `Make a new key for ${name}?`,
        text: "The old key stops at once. The guest is out until it gets the new key. Nech shows the new key one time.",
        button: "Make a new key",
        look: "danger",
      };
    default: {
      const unhandled: never = action;
      return unhandled;
    }
  }
}
