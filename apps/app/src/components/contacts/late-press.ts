import {
  isInStateAfter,
  isLasting,
  type ContactAction,
  type ContactRow,
} from "../../lib/contacts-model";
import { NEW_LINK, UNKNOWN_RESULT } from "../people/guest-words";
import type { ContactWriteOutcome } from "./contacts-api";

export type RefusedWrite = Extract<
  ContactWriteOutcome<unknown>,
  { readonly ok: false }
>;

export type PressResult =
  | { readonly kind: "done" }
  | { readonly kind: "refused"; readonly text: string }
  | { readonly kind: "unknown"; readonly text: string };

const UNKNOWN: PressResult = { kind: "unknown", text: UNKNOWN_RESULT };

function describeLatePress(
  action: ContactAction,
  { displayName, status, leftAt, hardExpiresAt }: ContactRow,
  nowMs: number,
): string {
  if (status === "revoked")
    return `${displayName} ${
      leftAt === null || leftAt === undefined
        ? "has no access any more"
        : "left the chat"
    }. ${NEW_LINK}`;
  if (action === "verifyDomain")
    return `Nech could not check the address of ${displayName} now. Try again later.`;
  if (status === "blocked")
    return `${displayName} is blocked now, so nothing changed.`;
  if (hardExpiresAt !== null && Date.parse(hardExpiresAt) <= nowMs)
    return `The time of ${displayName} is over. ${NEW_LINK}`;
  return `The access of ${displayName} changed at the same moment. Look at it, and then try again.`;
}

export function settlePress(
  action: ContactAction,
  refused: RefusedWrite,
  newest: ContactRow | undefined,
  nowMs = Date.now(),
): PressResult {
  if (newest === undefined)
    return refused.isUnknown === true || refused.isConflict === true
      ? UNKNOWN
      : { kind: "refused", text: refused.error };
  if (isLasting(action) && isInStateAfter(action, newest))
    return { kind: "done" };
  if (newest.status !== "revoked" && refused.isUnknown === true) return UNKNOWN;
  return newest.status === "revoked" || refused.isConflict === true
    ? { kind: "refused", text: describeLatePress(action, newest, nowMs) }
    : { kind: "refused", text: refused.error };
}
