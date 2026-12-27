import {
  isInStateAfter,
  isLasting,
  type ContactAction,
  type ContactRow,
} from "../../lib/contacts-model";
import { NEW_LINK, UNKNOWN_RESULT } from "../people/guest-words";
import {
  fetchWorkspaceContacts,
  type ContactWriteOutcome,
} from "./contacts-api";

export type RefusedWrite = Extract<
  ContactWriteOutcome<unknown>,
  { readonly ok: false }
>;

export type PressResult =
  | { readonly kind: "done" }
  | { readonly kind: "refused"; readonly text: string }
  | { readonly kind: "unknown"; readonly text: string };

type PressedGuest = Pick<ContactRow, "id" | "displayName">;

const UNKNOWN: PressResult = { kind: "unknown", text: UNKNOWN_RESULT };
const CODE_WORD = /^[a-z]+(?:_[a-z]+)*$/u;

function describeRefusal(
  reason: string,
  name: string,
  newest: ContactRow | undefined,
): string | null {
  switch (reason) {
    case "forbidden":
      return `You cannot do this for ${name} any more. Ask a person who manages the channel.`;
    case "conversation_unavailable":
      return "The channel is archived, so nobody can come in.";
    case "hard_expired":
      return `The time of ${name} is over. ${NEW_LINK}`;
    case "no_domain":
      return `${name} has no address any more, so there is nothing to check.`;
    case "busy":
    case "throttled":
    case "stale":
      return `Nech could not check the address of ${name} now. Try again later.`;
    default:
      if (!CODE_WORD.test(reason)) return reason;
      if (newest === undefined) return null;
      return newest.status === "blocked"
        ? `${name} is blocked now, so nothing changed.`
        : `The access of ${name} changed at the same moment. Look at it, and then try again.`;
  }
}

function describeEnd({ displayName, leftAt }: ContactRow): string {
  const end =
    leftAt === null || leftAt === undefined
      ? "has no access any more"
      : "left the chat";
  return `${displayName} ${end}. ${NEW_LINK}`;
}

export async function settlePress(
  workspaceSlug: string,
  action: ContactAction,
  { id, displayName }: PressedGuest,
  refused: RefusedWrite,
): Promise<PressResult> {
  const newest = await fetchWorkspaceContacts(workspaceSlug).then(
    ({ contacts }) => contacts.find((contact) => contact.id === id),
    () => undefined,
  );
  if (
    newest !== undefined &&
    isLasting(action) &&
    isInStateAfter(action, newest)
  )
    return { kind: "done" };
  if (newest?.status === "revoked")
    return { kind: "refused", text: describeEnd(newest) };
  if (refused.isUnknown === true) return UNKNOWN;
  const text = describeRefusal(refused.error, displayName, newest);
  return text === null ? UNKNOWN : { kind: "refused", text };
}
