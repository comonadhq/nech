import type {
  GetApprovalResponseDto,
  DecideApprovalInputDto,
  DecideApprovalResponseDto,
  ListApprovalsResponseDto,
} from "@nech/contracts";
import { isAmbiguousSubmissionStatus } from "./m4-client-model";
import { isRecord, readApiError } from "./shared";
export type ApprovalStatus = GetApprovalResponseDto["status"];
export type ApprovalAnchor =
  | { readonly kind: "request"; readonly requestId: string }
  | { readonly kind: "handoff"; readonly handoffId: string }
  | { readonly kind: "none" };
export interface ApprovalCardState {
  readonly approvalId: string;
  readonly conversationId: string;
  readonly status: ApprovalStatus;
  readonly action: string;
  readonly parameters: GetApprovalResponseDto["parameters"];
  readonly parametersSha256: string;
  readonly reason: string;
  readonly consequences: string;
  readonly expiresAt: string;
  readonly requesterParticipantId: string;
  readonly requiredApproverParticipantId: string;
  readonly artefact: {
    readonly versionId: string;
    readonly sha256: string;
  } | null;
  readonly anchor: ApprovalAnchor;
  readonly loadedSeq: number;
}
export interface ApprovalControls {
  readonly approve: boolean;
  readonly decline: boolean;
  readonly requestClarification: boolean;
  readonly cancel: boolean;
}

export type ApprovalReadFailure = {
  readonly loadedSeq: number;
  readonly reason: "forbidden" | "unavailable";
};
export type ApprovalCardView =
  | { readonly kind: "loaded"; readonly card: ApprovalCardState }
  | {
      readonly kind: "unavailable";
      readonly loadedSeq: number;
      readonly reason: ApprovalReadFailure["reason"];
    };

export interface DecisionPayload {
  readonly approvalId: string;
  readonly decision: DecideApprovalInputDto["decision"];
  readonly note: string | null;
}
export interface DecisionKeyLedger {
  readonly approvalId: string;
  readonly keys: ReadonlyMap<string, string>;
}
export interface ApprovalNotice {
  readonly kind: "done" | "changed" | "refused";
  readonly text: string;
}
export interface DecisionDraft {
  readonly note: string;
  readonly ledger: DecisionKeyLedger;
  readonly sending: DecisionPayload | null;
  readonly isCancelling: boolean;
  readonly unresolved: DecisionPayload | null;
  readonly notice: ApprovalNotice | null;
}

export function createDecisionDraft(approvalId: string): DecisionDraft {
  return {
    note: "",
    ledger: { approvalId, keys: new Map() },
    sending: null,
    isCancelling: false,
    unresolved: null,
    notice: null,
  };
}

export function isDecisionOpen(
  status: ApprovalStatus,
  decision: DecisionPayload["decision"] | undefined,
): boolean {
  return (
    status === "pending" ||
    (status === "clarification_requested" &&
      decision !== "request_clarification")
  );
}

export function settleDecisionDraft(
  draft: DecisionDraft,
  { approvalId, status }: Pick<ApprovalCardState, "approvalId" | "status">,
): DecisionDraft {
  if (isDecisionOpen(status, draft.unresolved?.decision)) return draft;
  const { note, sending, isCancelling, notice } = draft;
  return {
    ...createDecisionDraft(approvalId),
    note,
    sending,
    isCancelling,
    notice,
  };
}

export type DecisionOutcome =
  | { readonly kind: "applied"; readonly receipt: DecideApprovalResponseDto }
  | { readonly kind: "stale"; readonly reason: string }
  | { readonly kind: "unavailable" }
  | { readonly kind: "forbidden" }
  | { readonly kind: "invalid"; readonly message: string }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "ambiguous"; readonly status: number | null };

export type QueueTab = "awaiting" | "requested" | "all";

export const statuses = [
  "pending",
  "clarification_requested",
  "approved",
  "declined",
  "expired",
  "consumed",
  "cancelled",
] as const;
export function toApprovalCard(
  dto: GetApprovalResponseDto,
  loadedSeq: number,
): ApprovalCardState {
  const {
    approvalId,
    conversationId,
    status,
    action,
    parameters,
    parametersSha256,
    reason,
    consequences,
    expiresAt,
    requesterParticipantId,
    requiredApproverParticipantId,
    artefactVersionId,
    artefactSha256,
    requestId,
    handoffId,
  } = dto;
  return {
    approvalId,
    conversationId,
    status,
    action,
    parameters,
    parametersSha256,
    reason,
    consequences,
    expiresAt,
    requesterParticipantId,
    requiredApproverParticipantId,
    loadedSeq,
    artefact:
      artefactVersionId && artefactSha256
        ? { versionId: artefactVersionId, sha256: artefactSha256 }
        : null,
    anchor: requestId
      ? { kind: "request", requestId }
      : handoffId
        ? { kind: "handoff", handoffId }
        : { kind: "none" },
  };
}
export function approvalControls(
  card: ApprovalCardState,
  viewer: string,
): ApprovalControls {
  const open =
    card.status === "pending" || card.status === "clarification_requested";
  const approve = open && viewer === card.requiredApproverParticipantId;
  return {
    approve,
    decline: approve,
    requestClarification: approve && card.status === "pending",
    cancel: open && viewer === card.requesterParticipantId,
  };
}
function newer(current: ApprovalCardView | undefined, next: ApprovalCardView) {
  const seq = (v: ApprovalCardView) =>
    v.kind === "loaded" ? v.card.loadedSeq : v.loadedSeq;
  return current && seq(current) >= seq(next) ? current : next;
}
export function applyApprovalSnapshot(
  current: ApprovalCardView | undefined,
  card: ApprovalCardState,
) {
  return newer(current, { kind: "loaded", card });
}
export function applyApprovalReadFailure(
  current: ApprovalCardView | undefined,
  failure: ApprovalReadFailure,
) {
  return newer(current, { kind: "unavailable", ...failure });
}
export function approvalViewControls(
  view: ApprovalCardView,
  viewer: string,
): ApprovalControls {
  return view.kind === "loaded"
    ? approvalControls(view.card, viewer)
    : {
        approve: false,
        decline: false,
        requestClarification: false,
        cancel: false,
      };
}
export function decisionSignature(p: DecisionPayload) {
  return JSON.stringify([p.approvalId, p.decision, p.note]);
}
export function resolveDecisionKey(
  ledger: DecisionKeyLedger,
  payload: DecisionPayload,
  freshKey: string,
): DecisionKeyLedger {
  const key = decisionSignature(payload);
  return ledger.keys.has(key)
    ? ledger
    : {
        approvalId: payload.approvalId,
        keys: new Map(
          ledger.approvalId === payload.approvalId ? ledger.keys : [],
        ).set(key, freshKey),
      };
}
export function classifyDecisionResponse(
  status: number | null,
  body: unknown,
): DecisionOutcome {
  const error = isRecord(body) && isRecord(body.error) ? body.error : body;
  const code = isRecord(error) ? error.code : null;
  if (
    status === 200 &&
    isRecord(body) &&
    typeof body.approvalId === "string" &&
    typeof body.messageId === "string" &&
    typeof body.replayed === "boolean"
  ) {
    const state = statuses.find((s) => s === body.status);
    if (state)
      return {
        kind: "applied",
        receipt: {
          approvalId: body.approvalId,
          messageId: body.messageId,
          replayed: body.replayed,
          status: state,
        },
      };
  }
  if (status === 403) return { kind: "forbidden" };
  if (status === 404 || code === "APPROVAL_UNAVAILABLE")
    return { kind: "unavailable" };
  if (
    status === 409 &&
    (code === "APPROVAL_STALE" || code === "INVALID_TRANSITION")
  )
    return {
      kind: "stale",
      reason: "This Approval changed. The card shows its current state.",
    };
  if (status === 400 || (status === 409 && code === "IDEMPOTENCY_CONFLICT"))
    return { kind: "invalid", message: "Check the decision and note." };
  if (isAmbiguousSubmissionStatus(status) || status === null || status < 400)
    return { kind: "ambiguous", status };
  return {
    kind: "refused",
    message:
      status === 402
        ? "The Workspace is read-only now, or its plan has reached a limit. The Approval did not change."
        : readApiError(
            body,
            "The server refused this. The Approval did not change.",
          ),
  };
}
export function settleDecisionKeys(
  ledger: DecisionKeyLedger,
  outcome: DecisionOutcome,
): DecisionKeyLedger {
  return outcome.kind === "ambiguous"
    ? ledger
    : { approvalId: ledger.approvalId, keys: new Map() };
}
export function approvalsForTab(
  items: readonly ApprovalCardState[],
  tab: QueueTab,
  viewer: string,
) {
  return items.filter(
    (c) =>
      tab === "all" ||
      (tab === "requested"
        ? c.requesterParticipantId === viewer
        : approvalControls(c, viewer).approve),
  );
}
export function mergeApprovalCards(
  existing: readonly ApprovalCardState[],
  incoming: readonly ApprovalCardState[],
): readonly ApprovalCardState[] {
  const seen = new Map<string, number>();
  const merged = existing.map((card, index) => {
    seen.set(card.approvalId, index);
    return card;
  });
  for (const card of incoming) {
    const index = seen.get(card.approvalId);
    if (index === undefined) {
      seen.set(card.approvalId, merged.length);
      merged.push(card);
    } else if (card.loadedSeq >= (merged[index]?.loadedSeq ?? 0)) {
      merged[index] = card;
    }
  }
  return merged;
}
export async function collectPaginatedApprovals<E>(
  fetchPage: (
    cursor: string | undefined,
  ) => Promise<
    | { readonly ok: true; readonly data: ListApprovalsResponseDto }
    | { readonly ok: false; readonly error: E }
  >,
  maxPages = 20,
): Promise<
  | {
      readonly ok: true;
      readonly items: readonly GetApprovalResponseDto[];
      readonly nextCursor: string | null;
    }
  | { readonly ok: false; readonly error: E }
> {
  const items: GetApprovalResponseDto[] = [];
  const seenIds = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  let nextCursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const result = await fetchPage(cursor);
    if (!result.ok) return result;
    for (const row of result.data.items) {
      if (!seenIds.has(row.approvalId)) {
        seenIds.add(row.approvalId);
        items.push(row);
      }
    }
    nextCursor = result.data.nextCursor;
    if (nextCursor === null || seenCursors.has(nextCursor)) {
      if (nextCursor !== null) nextCursor = null;
      break;
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
  return { ok: true, items, nextCursor };
}
