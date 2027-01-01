import type { ParticipantId } from "@nech/auth";
import type { WaitingSide } from "@nech/contracts";
import {
  isTerminalHandoffStatus,
  nextHandoffState,
  type HandoffStatus,
} from "./handoffs";
import {
  isRequestOverdue,
  isRequestTerminal,
  nextRequestState,
  type RequestAwaiting,
  type RequestStatus,
} from "./requests";

export const REQUEST_WORK_ACTIONS = [
  "claim",
  "accept",
  "decline",
  "respond",
  "ask_input",
  "renew_lease",
  "release",
  "fail",
  "provide_input",
  "complete",
  "return",
  "cancel",
  "admin_cancel",
] as const;
export type RequestWorkAction = (typeof REQUEST_WORK_ACTIONS)[number];

export const HANDOFF_WORK_ACTIONS = [
  "accept",
  "return_result",
  "ask_clarification",
  "decline",
  "provide_clarification",
  "complete",
  "cancel",
  "admin_cancel",
] as const;
export type HandoffWorkAction = (typeof HANDOFF_WORK_ACTIONS)[number];
export type WorkAction = RequestWorkAction | HandoffWorkAction;

export const WORK_REFUSALS = [
  "closed",
  "expired",
  "not_yours",
  "not_now",
  "archived",
  "read_only",
  "missing_capabilities",
  "other_side_gone",
  "cancel_as_side",
] as const;
export type WorkRefusal = (typeof WORK_REFUSALS)[number];

interface ChatFacts {
  readonly isArchived: boolean;
  readonly isWorkspaceWritable: boolean;
  readonly goneSide: WaitingSide | null;
}

export interface RequestActionFacts extends ChatFacts {
  readonly kind: "request";
  readonly status: RequestStatus;
  readonly awaiting: RequestAwaiting | null;
  readonly isClaimable: boolean;
  readonly requiresReview: boolean;
  readonly requesterParticipantId: ParticipantId;
  readonly assigneeParticipantId: ParticipantId | null;
  readonly requiredCapabilities: readonly string[];
  readonly expiresAt: Date;
  readonly leaseExpiresAt: Date | null;
}

export interface HandoffActionFacts extends ChatFacts {
  readonly kind: "handoff";
  readonly status: HandoffStatus;
  readonly senderParticipantId: ParticipantId;
  readonly recipientParticipantId: ParticipantId;
  readonly isDirectChat: boolean;
}

export type WorkActionFacts = RequestActionFacts | HandoffActionFacts;

export interface WorkViewer {
  readonly participantId: ParticipantId;
  readonly canManageWorkspace: boolean;
  readonly capabilities: readonly string[];
  readonly observedAt: Date;
}

export interface WorkActionVerdict {
  readonly action: WorkAction;
  readonly refusal: WorkRefusal | null;
}

export interface WorkActionAnswer {
  readonly actions: readonly WorkActionVerdict[];
  readonly missingCapabilities: readonly string[];
}

const ENDS_UNDER_READ_ONLY_LOCK: ReadonlySet<WorkAction> = new Set([
  "decline",
  "fail",
  "cancel",
]);

const OPEN_HANDOFF_ACTIONS = [
  "accept",
  "decline",
  ...HANDOFF_WORK_ACTIONS.filter(
    (action) => action !== "accept" && action !== "decline",
  ),
] as const satisfies readonly HandoffWorkAction[];

const allowedFirst = (
  verdicts: readonly WorkActionVerdict[],
): readonly WorkActionVerdict[] => [
  ...verdicts.filter(({ refusal }) => refusal === null),
  ...verdicts.filter(({ refusal }) => refusal !== null),
];

type TurnCheck =
  | { readonly refusal: WorkRefusal }
  | { readonly refusal: null; readonly needsOtherSide: boolean };

function hasLapsedLease(item: RequestActionFacts, now: Date): boolean {
  return (
    item.isClaimable &&
    item.leaseExpiresAt !== null &&
    item.leaseExpiresAt.getTime() <= now.getTime()
  );
}

function backInPool(item: RequestActionFacts): RequestActionFacts {
  return {
    ...item,
    status: "requested",
    awaiting: null,
    assigneeParticipantId: null,
    leaseExpiresAt: null,
  };
}

function requestRoleOf(
  item: RequestActionFacts,
  viewer: WorkViewer,
): "requester" | "assignee" | "candidate" | null {
  if (viewer.participantId === item.requesterParticipantId) return "requester";
  if (viewer.participantId === item.assigneeParticipantId) return "assignee";
  return item.isClaimable ? "candidate" : null;
}

function checkRequestTurn(
  action: Exclude<RequestWorkAction, "admin_cancel">,
  item: RequestActionFacts,
  actorRole: "requester" | "assignee" | "candidate",
): TurnCheck {
  if (action === "renew_lease") {
    if (actorRole !== "assignee") return { refusal: "not_yours" };
    return item.leaseExpiresAt === null
      ? { refusal: "not_now" }
      : { refusal: null, needsOtherSide: false };
  }
  const verdict = nextRequestState({
    fromStatus: item.status,
    action,
    actorRole,
    requiresReview: item.requiresReview,
    awaiting: item.awaiting,
    claimable: item.isClaimable,
  });
  if (verdict.allowed)
    return { refusal: null, needsOtherSide: verdict.needsCounterpartActive };
  return {
    refusal: verdict.errorCode === "forbidden_actor" ? "not_yours" : "not_now",
  };
}

function findMissingCapabilities(
  item: RequestActionFacts,
  viewer: WorkViewer,
): readonly string[] {
  return item.requiredCapabilities.filter(
    (tag) => !viewer.capabilities.includes(tag),
  );
}

function refuseRequestAction(
  action: RequestWorkAction,
  stored: RequestActionFacts,
  viewer: WorkViewer,
): WorkRefusal | null {
  if (
    stored.status === "expired" ||
    isRequestOverdue(stored.status, stored.expiresAt, viewer.observedAt)
  )
    return "expired";
  if (isRequestTerminal(stored.status)) return "closed";
  if (action === "admin_cancel") {
    if (!viewer.canManageWorkspace) return "not_yours";
    return refuseRequestAction("cancel", stored, viewer) === null
      ? "cancel_as_side"
      : null;
  }
  const isLapsed = hasLapsedLease(stored, viewer.observedAt);
  const item = isLapsed ? backInPool(stored) : stored;
  const actorRole = requestRoleOf(item, viewer);
  if (actorRole === null) return "not_yours";
  const turn = checkRequestTurn(action, item, actorRole);
  if (turn.refusal !== null) return turn.refusal;
  if (item.isArchived) return "archived";
  if (
    !item.isWorkspaceWritable &&
    (isLapsed || !ENDS_UNDER_READ_ONLY_LOCK.has(action))
  )
    return "read_only";
  if (action === "claim" && findMissingCapabilities(item, viewer).length > 0)
    return "missing_capabilities";
  const isOtherSideGone =
    actorRole === "requester"
      ? item.assigneeParticipantId === null || item.goneSide === "asked"
      : item.goneSide === "asker";
  return turn.needsOtherSide && isOtherSideGone ? "other_side_gone" : null;
}

function refuseHandoffAction(
  action: HandoffWorkAction,
  item: HandoffActionFacts,
  viewer: WorkViewer,
): WorkRefusal | null {
  if (isTerminalHandoffStatus(item.status)) return "closed";
  if (action === "admin_cancel") {
    if (!viewer.canManageWorkspace) return "not_yours";
    return refuseHandoffAction("cancel", item, viewer) === null
      ? "cancel_as_side"
      : null;
  }
  const isSender = viewer.participantId === item.senderParticipantId;
  if (!isSender && viewer.participantId !== item.recipientParticipantId)
    return "not_yours";
  const verdict = nextHandoffState({
    fromStatus: item.status,
    action,
    actorRole: isSender ? "sender" : "recipient",
  });
  if (!verdict.ok)
    return verdict.reason === "forbidden_actor" ? "not_yours" : "not_now";
  if (item.isArchived) return "archived";
  if (item.isDirectChat && item.goneSide !== null) return "other_side_gone";
  return !item.isWorkspaceWritable && !ENDS_UNDER_READ_ONLY_LOCK.has(action)
    ? "read_only"
    : null;
}

export function allowedWorkActions(
  item: WorkActionFacts,
  viewer: WorkViewer,
): WorkActionAnswer {
  switch (item.kind) {
    case "request":
      return {
        actions: allowedFirst(
          REQUEST_WORK_ACTIONS.map((action) => ({
            action,
            refusal: refuseRequestAction(action, item, viewer),
          })),
        ),
        missingCapabilities: findMissingCapabilities(item, viewer),
      };
    case "handoff":
      return {
        actions: allowedFirst(
          (item.status === "open"
            ? OPEN_HANDOFF_ACTIONS
            : HANDOFF_WORK_ACTIONS
          ).map((action) => ({
            action,
            refusal: refuseHandoffAction(action, item, viewer),
          })),
        ),
        missingCapabilities: [],
      };
    default: {
      const unhandled: never = item;
      return unhandled;
    }
  }
}
