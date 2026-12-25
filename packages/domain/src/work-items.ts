import type { ConversationId, ParticipantId } from "@nech/auth";
import {
  acceptsActions,
  isWaitingFor,
  resolveWaitingSide,
  turnOfRequest,
  type WaitingFacts,
  type WaitingSide,
} from "@nech/contracts";
import {
  QUIET_AFTER_MS,
  type AgentReportConversation,
  type ReportViewer,
} from "./agent-reports";
import type { HandoffStatus } from "./handoffs";
import type { RequestAwaiting, RequestStatus } from "./requests";
import type { WaitingParty } from "./waiting-items";
import {
  allowedWorkActions,
  type WorkAction,
  type WorkActionFacts,
} from "./work-actions";

export const WORK_GROUPS = [
  "needs_you",
  "in_progress",
  "silent",
  "waits_for_others",
  "not_started",
  "finished",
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

type StageOfStatus =
  "not_started" | "in_progress" | "asks" | "finished" | "closed";

const FORWARD_ACTIONS: ReadonlySet<WorkAction> = new Set([
  "claim",
  "accept",
  "provide_input",
  "provide_clarification",
  "respond",
  "return_result",
  "complete",
]);

const STAGE_BY_STATUS = {
  request: {
    requested: "not_started",
    accepted: "in_progress",
    needs_input: "asks",
    submitted: "asks",
    completed: "finished",
    declined: "closed",
    failed: "closed",
    cancelled: "closed",
    expired: "closed",
  },
  handoff: {
    open: "not_started",
    accepted: "in_progress",
    needs_clarification: "asks",
    returned: "asks",
    completed: "finished",
    declined: "closed",
    cancelled: "closed",
  },
} as const satisfies {
  readonly request: Readonly<Record<RequestStatus, StageOfStatus>>;
  readonly handoff: Readonly<Record<HandoffStatus, StageOfStatus>>;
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
  readonly requiresReview: boolean;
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
  readonly group: WorkGroup;
  readonly waitsForParticipantId: ParticipantId | null;
};

export type WorkRow = WorkItem & {
  readonly nextAction: WorkAction | null;
};

export type WorkClosedCounts = Readonly<
  Record<"finished" | WorkClosedWord, number>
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
  readonly isWorkspaceWritable: boolean;
}

export type WorkShow =
  | {
      readonly by: "waiting" | "fits" | "hands";
      readonly participantId: ParticipantId;
    }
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

export interface WorkValueCount<Id> {
  readonly id: Id;
  readonly count: number;
}

export interface WorkOpenCounts {
  readonly conversations: readonly WorkValueCount<ConversationId>[];
  readonly holders: readonly WorkValueCount<ParticipantId>[];
  readonly starters: readonly WorkValueCount<ParticipantId>[];
  readonly kinds: Readonly<Record<WorkItemFacts["kind"], number>>;
}

export interface WorkPage {
  readonly observedAt: Date;
  readonly groups: readonly {
    readonly group: WorkGroup;
    readonly count: number;
    readonly rows: readonly WorkRow[];
  }[];
  readonly stateCounts: Readonly<Record<WorkState, number>>;
  readonly numbers: {
    readonly waiting: number;
    readonly inHands: number;
    readonly openToClaim: number;
    readonly fits: number;
  };
  readonly openCounts: WorkOpenCounts | null;
  readonly hasMoreOpenItems: boolean;
}

const NO_CLOSED_ITEMS: WorkSnapshot["closed"] = {
  counts: { finished: 0, declined: 0, failed: 0, cancelled: 0, expired: 0 },
  rowsOfState: [],
};

function groupOf(
  item: WorkItemFacts,
  waitsForParticipantId: ParticipantId | null,
  { participantId, observedAt }: ReportViewer,
): WorkGroup {
  if (waitsForParticipantId === participantId) return "needs_you";
  const stage =
    item.kind === "request"
      ? STAGE_BY_STATUS.request[item.status]
      : STAGE_BY_STATUS.handoff[item.status];
  const unchangedForMs = observedAt.getTime() - item.changedAt.getTime();
  switch (stage) {
    case "asks":
      return "waits_for_others";
    case "in_progress":
      return unchangedForMs >= QUIET_AFTER_MS ? "silent" : "in_progress";
    case "not_started":
    case "finished":
    case "closed":
      return stage;
    default: {
      const unhandled: never = stage;
      return unhandled;
    }
  }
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

export function toWorkItem(
  item: WorkItemFacts,
  viewer: ReportViewer,
): WorkItem {
  const waitsForParticipantId = findPersonWhoMustAct(item, viewer.observedAt);
  return {
    ...item,
    group: groupOf(item, waitsForParticipantId, viewer),
    waitsForParticipantId,
  };
}

export function toWorkActionFacts(
  item: WorkItemFacts,
  isWorkspaceWritable: boolean,
): WorkActionFacts {
  const chat = {
    isArchived: item.conversation.archived,
    isWorkspaceWritable,
    goneSide: item.goneSide,
  };
  if (item.kind === "handoff")
    return {
      ...chat,
      kind: "handoff",
      status: item.status,
      senderParticipantId: item.starter.participantId,
      recipientParticipantId: item.holder.participantId,
      isDirectChat: item.conversation.kind === "dm",
    };
  return {
    ...chat,
    kind: "request",
    status: item.status,
    awaiting: item.awaiting,
    isClaimable: item.isClaimable,
    requiresReview: item.requiresReview,
    requesterParticipantId: item.starter.participantId,
    assigneeParticipantId: item.holder?.participantId ?? null,
    requiredCapabilities: item.requiredCapabilities,
    expiresAt: item.expiresAt,
    leaseExpiresAt: item.leaseExpiresAt,
  };
}

function findNextAction(
  item: WorkItem,
  { people, isWorkspaceWritable }: WorkSnapshot,
  { participantId, observedAt }: ReportViewer,
): WorkAction | null {
  const mustAct = item.waitsForParticipantId === participantId;
  if (item.waitsForParticipantId !== null && !mustAct) return null;
  const { actions } = allowedWorkActions(
    toWorkActionFacts(item, isWorkspaceWritable),
    {
      participantId,
      observedAt,
      canManageWorkspace: false,
      capabilities: people.get(participantId)?.capabilities ?? [],
    },
  );
  const allowed = actions
    .filter(({ refusal }) => refusal === null)
    .map(({ action }) => action);
  const forward = allowed.find((action) => FORWARD_ACTIONS.has(action));
  const canOnlyEnd = mustAct && item.goneSide !== null;
  return forward ?? (canOnlyEnd ? allowed[0] : undefined) ?? null;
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

function isInHandsOf(
  item: WorkItemFacts,
  participantId: ParticipantId,
  observedAt: Date,
): boolean {
  return (
    item.status === "accepted" &&
    item.holder?.participantId === participantId &&
    acceptsActions(waitingFactsOf(item), observedAt.getTime())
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
    case "hands":
      return (
        isInHandsOf(item, show.participantId, viewer.observedAt) &&
        canRead(item, show.participantId, people, viewer)
      );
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

function matchesState(item: WorkItem, state: WorkState): boolean {
  return item.group === state || item.status === state;
}

function byNewestChange(a: WorkItemFacts, b: WorkItemFacts): number {
  return (
    b.changedAt.getTime() - a.changedAt.getTime() ||
    (a.itemId < b.itemId ? 1 : a.itemId > b.itemId ? -1 : 0)
  );
}

function countValues<Id>(ids: readonly Id[]): readonly WorkValueCount<Id>[] {
  const counts = new Map<Id, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts]
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count);
}

function countOpenItems(items: readonly WorkItem[]): WorkOpenCounts {
  return {
    conversations: countValues(
      items.map(({ conversation }) => conversation.conversationId),
    ),
    holders: countValues(
      items.flatMap(({ holder }) =>
        holder === null ? [] : [holder.participantId],
      ),
    ),
    starters: countValues(items.map(({ starter }) => starter.participantId)),
    kinds: {
      request: items.filter(({ kind }) => kind === "request").length,
      handoff: items.filter(({ kind }) => kind === "handoff").length,
    },
  };
}

function countStates(
  open: readonly WorkItem[],
  closed: WorkClosedCounts,
): WorkPage["stateCounts"] {
  const count = (group: WorkGroup) =>
    open.filter((item) => item.group === group).length;
  return {
    needs_you: count("needs_you"),
    in_progress: count("in_progress"),
    silent: count("silent"),
    waits_for_others: count("waits_for_others"),
    not_started: count("not_started"),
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
  const toItem = (item: WorkItemFacts) => toWorkItem(item, viewer);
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
  const openShown = openInState.filter((item) => matches(item, show));
  const shown = [...openShown, ...closed.rowsOfState.map(toItem)].sort(
    byNewestChange,
  );
  return {
    observedAt,
    groups: WORK_GROUPS.map((group) => ({
      group,
      count: countGroup(group, state, stateCounts),
      rows: shown
        .filter((item) => item.group === group)
        .slice(0, windows[group])
        .map((item) => ({
          ...item,
          nextAction: findNextAction(item, snapshot, viewer),
        })),
    })),
    stateCounts,
    numbers: {
      waiting: countOf({ by: "waiting", participantId }),
      inHands: countOf({ by: "hands", participantId }),
      openToClaim: countOf({ by: "open" }),
      fits: countOf({ by: "fits", participantId }),
    },
    openCounts: snapshot.hasMoreOpenItems ? null : countOpenItems(openShown),
    hasMoreOpenItems: snapshot.hasMoreOpenItems,
  };
}
