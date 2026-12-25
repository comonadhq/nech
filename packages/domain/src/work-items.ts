import type { ConversationId, ParticipantId } from "@nech/auth";
import {
  acceptsActions,
  isWaitingFor,
  resolveWaitingSide,
  turnOfRequest,
  type WaitingFacts,
  type WaitingSide,
} from "@nech/contracts";
import type { AgentReportConversation, ReportViewer } from "./agent-reports";
import type { HandoffStatus } from "./handoffs";
import type { RequestAwaiting, RequestStatus } from "./requests";
import type { WaitingParty } from "./waiting-items";

export const WORK_GROUPS = [
  "needs_input",
  "in_review",
  "in_progress",
  "requested",
  "done",
  "closed",
] as const;
export type WorkGroup = (typeof WORK_GROUPS)[number];

export const WORK_CLOSED_WORDS = [
  "declined",
  "failed",
  "cancelled",
  "expired",
] as const;
export type WorkClosedWord = (typeof WORK_CLOSED_WORDS)[number];
export type WorkState = WorkGroup | WorkClosedWord;

export const WORK_GROUP_BY_STATUS = {
  request: {
    requested: "requested",
    accepted: "in_progress",
    needs_input: "needs_input",
    submitted: "in_review",
    completed: "done",
    declined: "closed",
    failed: "closed",
    cancelled: "closed",
    expired: "closed",
  },
  handoff: {
    open: "requested",
    accepted: "in_progress",
    needs_clarification: "needs_input",
    returned: "in_review",
    completed: "done",
    declined: "closed",
    cancelled: "closed",
  },
} as const satisfies {
  readonly request: Readonly<Record<RequestStatus, WorkGroup>>;
  readonly handoff: Readonly<Record<HandoffStatus, WorkGroup>>;
};

interface WorkFactsOfBothKinds {
  readonly itemId: string;
  readonly title: string;
  readonly conversation: AgentReportConversation;
  readonly starter: WaitingParty;
  readonly goneSide: WaitingSide | null;
  readonly changedAt: Date;
}

export interface WorkRequestFacts extends WorkFactsOfBothKinds {
  readonly kind: "request";
  readonly holder: WaitingParty | null;
  readonly status: RequestStatus;
  readonly awaiting: RequestAwaiting | null;
  readonly isClaimable: boolean;
  readonly requiredCapabilities: readonly string[];
  readonly expiresAt: Date;
  readonly leaseExpiresAt: Date | null;
}

export interface WorkHandoffFacts extends WorkFactsOfBothKinds {
  readonly kind: "handoff";
  readonly holder: WaitingParty;
  readonly status: HandoffStatus;
}

export type WorkItemFacts = WorkRequestFacts | WorkHandoffFacts;

export type WorkItem = WorkItemFacts & {
  readonly waitsForParticipantId: ParticipantId | null;
};

export type WorkClosedCounts = Readonly<
  Record<"done" | WorkClosedWord, number>
>;

export interface WorkReader {
  readonly capabilities: readonly string[] | null;
  readonly conversationIds: ReadonlySet<ConversationId>;
}

export interface WorkSnapshot {
  readonly open: readonly WorkItemFacts[];
  readonly hasMoreOpenItems: boolean;
  readonly closed: {
    readonly counts: WorkClosedCounts;
    readonly rowsOfState: readonly WorkItemFacts[];
  };
  readonly people: ReadonlyMap<ParticipantId, WorkReader>;
}

export type WorkShow =
  | { readonly by: "waiting" | "fits"; readonly participantId: ParticipantId }
  | { readonly by: "open" };

export interface WorkQuery {
  readonly conversationId?: ConversationId | undefined;
  readonly holderParticipantId?: ParticipantId | undefined;
  readonly starterParticipantId?: ParticipantId | undefined;
  readonly kind?: WorkItemFacts["kind"] | undefined;
  readonly state?: WorkState | undefined;
  readonly show?: WorkShow | undefined;
  readonly windows: Readonly<Record<WorkGroup, number>>;
}

export interface WorkPage {
  readonly observedAt: Date;
  readonly groups: readonly {
    readonly group: WorkGroup;
    readonly count: number;
    readonly rows: readonly WorkItem[];
  }[];
  readonly stateCounts: Readonly<Record<WorkState, number>>;
  readonly numbers: {
    readonly waiting: number;
    readonly inHands: number;
    readonly openToClaim: number;
    readonly fits: number;
  };
  readonly hasMoreOpenItems: boolean;
}

const NO_CLOSED_ITEMS: WorkSnapshot["closed"] = {
  counts: { done: 0, declined: 0, failed: 0, cancelled: 0, expired: 0 },
  rowsOfState: [],
};

function groupOf(item: WorkItemFacts): WorkGroup {
  return item.kind === "request"
    ? WORK_GROUP_BY_STATUS.request[item.status]
    : WORK_GROUP_BY_STATUS.handoff[item.status];
}

function waitingFactsOf(item: WorkItemFacts): WaitingFacts {
  const facts = {
    askerParticipantId: item.starter.participantId,
    askedParticipantId: item.holder?.participantId ?? null,
    isArchived: item.conversation.archived,
    isDirectChat: item.conversation.kind === "dm",
    goneSide: item.goneSide,
  };
  if (item.kind === "handoff")
    return {
      ...facts,
      kind: "handoff",
      status: item.status,
      turn: null,
      closesAtMs: null,
      isClaimed: false,
    };
  return {
    ...facts,
    kind: "request",
    status: item.status,
    turn: turnOfRequest(item.awaiting),
    closesAtMs:
      item.status === "submitted"
        ? null
        : Math.min(
            item.expiresAt.getTime(),
            item.leaseExpiresAt?.getTime() ?? Infinity,
          ),
    isClaimed: item.isClaimable,
  };
}

function findPersonWhoMustAct(
  item: WorkItemFacts,
  observedAt: Date,
): ParticipantId | null {
  const facts = waitingFactsOf(item);
  const side = resolveWaitingSide(facts);
  if (side !== null && side === item.goneSide) return null;
  const participantId =
    side === "asker"
      ? item.starter.participantId
      : (item.holder?.participantId ?? null);
  return participantId !== null &&
    isWaitingFor(facts, { participantId, observedAtMs: observedAt.getTime() })
    ? participantId
    : null;
}

export function toWorkItem(item: WorkItemFacts, observedAt: Date): WorkItem {
  return {
    ...item,
    waitsForParticipantId: findPersonWhoMustAct(item, observedAt),
  };
}

function isOpenToClaim(
  item: WorkItemFacts,
  observedAt: Date,
): item is WorkRequestFacts {
  return (
    item.kind === "request" &&
    item.isClaimable &&
    item.status === "requested" &&
    item.goneSide !== "asker" &&
    item.expiresAt.getTime() > observedAt.getTime() &&
    !item.conversation.archived
  );
}

function canRead(
  item: WorkItemFacts,
  participantId: ParticipantId,
  people: WorkSnapshot["people"],
  viewer: ReportViewer,
): boolean {
  const { conversationId } = item.conversation;
  return (
    participantId === viewer.participantId ||
    people.get(participantId)?.conversationIds.has(conversationId) === true
  );
}

function matchesShow(
  item: WorkItem,
  show: WorkShow,
  people: WorkSnapshot["people"],
  viewer: ReportViewer,
): boolean {
  switch (show.by) {
    case "waiting":
      return (
        item.waitsForParticipantId === show.participantId &&
        canRead(item, show.participantId, people, viewer)
      );
    case "open":
      return isOpenToClaim(item, viewer.observedAt);
    case "fits": {
      const capabilities = people.get(show.participantId)?.capabilities ?? null;
      return (
        capabilities !== null &&
        isOpenToClaim(item, viewer.observedAt) &&
        item.starter.participantId !== show.participantId &&
        item.requiredCapabilities.every((tag) => capabilities.includes(tag)) &&
        canRead(item, show.participantId, people, viewer)
      );
    }
    default: {
      const unhandled: never = show;
      return unhandled;
    }
  }
}

function isInHandsOf(item: WorkItem, viewer: ReportViewer): boolean {
  return (
    item.status === "accepted" &&
    item.holder?.participantId === viewer.participantId &&
    acceptsActions(waitingFactsOf(item), viewer.observedAt.getTime())
  );
}

function matchesState(item: WorkItemFacts, state: WorkState): boolean {
  return groupOf(item) === state || item.status === state;
}

function byNewestChange(a: WorkItemFacts, b: WorkItemFacts): number {
  return (
    b.changedAt.getTime() - a.changedAt.getTime() ||
    (a.itemId < b.itemId ? 1 : a.itemId > b.itemId ? -1 : 0)
  );
}

function countStates(
  open: readonly WorkItemFacts[],
  closed: WorkClosedCounts,
): WorkPage["stateCounts"] {
  const count = (group: WorkGroup) =>
    open.filter((item) => groupOf(item) === group).length;
  return {
    needs_input: count("needs_input"),
    in_review: count("in_review"),
    in_progress: count("in_progress"),
    requested: count("requested"),
    closed: closed.declined + closed.failed + closed.cancelled + closed.expired,
    ...closed,
  };
}

function countGroup(
  group: WorkGroup,
  state: WorkState | undefined,
  stateCounts: WorkPage["stateCounts"],
): number {
  if (state === undefined || state === group) return stateCounts[group];
  const isWordOfClosed = WORK_CLOSED_WORDS.some((word) => word === state);
  return group === "closed" && isWordOfClosed ? stateCounts[state] : 0;
}

export function selectWorkItems(
  snapshot: WorkSnapshot,
  query: WorkQuery,
  viewer: ReportViewer,
): WorkPage {
  const { observedAt, participantId } = viewer;
  const { show, state, windows } = query;
  const toItem = (item: WorkItemFacts) => toWorkItem(item, observedAt);
  const matches = (item: WorkItem, wanted: WorkShow | undefined) =>
    wanted === undefined || matchesShow(item, wanted, snapshot.people, viewer);
  const isInState = (item: WorkItem) =>
    state === undefined || matchesState(item, state);

  const open = snapshot.open.map(toItem);
  const openInState = open.filter(isInState);
  const countOf = (wanted: WorkShow) =>
    openInState.filter((item) => matches(item, wanted)).length;
  const closed = show === undefined ? snapshot.closed : NO_CLOSED_ITEMS;
  const stateCounts = countStates(
    open.filter((item) => matches(item, show)),
    closed.counts,
  );
  const shown = [
    ...openInState.filter((item) => matches(item, show)),
    ...closed.rowsOfState.map(toItem),
  ].sort(byNewestChange);
  return {
    observedAt,
    groups: WORK_GROUPS.map((group) => ({
      group,
      count: countGroup(group, state, stateCounts),
      rows: shown
        .filter((item) => groupOf(item) === group)
        .slice(0, windows[group]),
    })),
    stateCounts,
    numbers: {
      waiting: countOf({ by: "waiting", participantId }),
      inHands: openInState.filter((item) => isInHandsOf(item, viewer)).length,
      openToClaim: countOf({ by: "open" }),
      fits: countOf({ by: "fits", participantId }),
    },
    hasMoreOpenItems: snapshot.hasMoreOpenItems,
  };
}
