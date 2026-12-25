export type WaitingSide = "asker" | "asked";

export const WAITING_SIDE_BY_STATUS = {
  approval: { pending: "asked", clarification_requested: "turn" },
  request: { requested: "asked", submitted: "asker", needs_input: "turn" },
  handoff: { open: "asked", needs_clarification: "asker", returned: "asker" },
  knowledge_request: { open: "asked" },
} as const;

export type WaitingKind = keyof typeof WAITING_SIDE_BY_STATUS;
export type WaitingStatus = {
  readonly [Kind in WaitingKind]: keyof (typeof WAITING_SIDE_BY_STATUS)[Kind];
}[WaitingKind];

export const WAITING_STATUSES = [
  "pending",
  "clarification_requested",
  "requested",
  "submitted",
  "needs_input",
  "open",
  "needs_clarification",
  "returned",
] as const satisfies readonly WaitingStatus[];

const QUESTION_STATUSES: ReadonlySet<string> = new Set<WaitingStatus>([
  "clarification_requested",
  "needs_input",
  "needs_clarification",
]);

export function isQuestionStatus(status: string): boolean {
  return QUESTION_STATUSES.has(status);
}

export interface WaitingState {
  readonly kind: WaitingKind;
  readonly status: string;
  readonly turn: WaitingSide | null;
}

export interface WaitingFacts extends WaitingState {
  readonly askerParticipantId: string;
  readonly askedParticipantId: string | null;
  readonly closesAtMs: number | null;
  readonly isArchived: boolean;
  readonly goneSide: WaitingSide | null;
  readonly isClaimed: boolean;
  readonly isDirectChat: boolean;
}

export function turnOfRequest(
  awaiting: "requester" | "assignee" | null,
): WaitingSide | null {
  if (awaiting === null) return null;
  return awaiting === "requester" ? "asker" : "asked";
}

export function findWaitingSide({
  kind,
  status,
  turn,
}: WaitingState): WaitingSide | null {
  const sides: ReadonlyMap<string, WaitingSide | "turn"> = new Map(
    Object.entries(WAITING_SIDE_BY_STATUS[kind]),
  );
  const side = sides.get(status) ?? null;
  return side === "turn" ? turn : side;
}

export function resolveWaitingSide(item: WaitingFacts): WaitingSide | null {
  const side = findWaitingSide(item);
  if (side === null || !isQuestionStatus(item.status)) return side;
  if (side === "asker" && item.isClaimed) return side;
  const isClosedForRequester =
    item.kind === "approval" &&
    side === "asker" &&
    item.isArchived &&
    item.goneSide !== "asked";
  if (item.goneSide !== side && !isClosedForRequester) return side;
  return side === "asker" ? "asked" : "asker";
}

export function acceptsActions(
  { kind, closesAtMs, isArchived, goneSide, isDirectChat }: WaitingFacts,
  observedAtMs: number,
): boolean {
  if (closesAtMs !== null && closesAtMs <= observedAtMs) return false;
  switch (kind) {
    case "approval":
      return true;
    case "request":
      return !isArchived;
    case "handoff":
    case "knowledge_request":
      return !isArchived && !(isDirectChat && goneSide !== null);
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

export function isWaitingFor(
  item: WaitingFacts,
  viewer: { readonly participantId: string; readonly observedAtMs: number },
): boolean {
  if (!acceptsActions(item, viewer.observedAtMs)) return false;
  switch (resolveWaitingSide(item)) {
    case "asker":
      return item.askerParticipantId === viewer.participantId;
    case "asked":
      return item.askedParticipantId === viewer.participantId;
    case null:
      return false;
  }
}
