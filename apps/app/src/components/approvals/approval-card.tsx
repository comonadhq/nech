"use client";

import { useQuery } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { waitingItemHref } from "../../lib/agent-reports-model";
import {
  describeApprovalTalk,
  describeDecision,
} from "../../lib/approval-talk";
import { describeApprovalText } from "../../lib/approval-text";
import {
  applyApprovalReadFailure,
  applyApprovalSnapshot,
  classifyDecisionResponse,
  createDecisionDraft,
  decisionSignature,
  isDecisionOpen,
  resolveDecisionKey,
  settleDecisionDraft,
  settleDecisionKeys,
  toApprovalCard,
  type ApprovalCardState,
  type ApprovalCardView,
  type DecisionDraft,
  type DecisionPayload,
} from "../../lib/approvals-model";
import { mayApprove, mayDecide } from "../../lib/decision-guard";
import { governanceResponses } from "../../lib/governance-model";
import type { ItemMemory } from "../../lib/item-memory";
import { forgetDecidedItem, useKnownItems } from "../home/use-agent-reports";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { useDecisionGuard } from "../use-decision-guard";
import { useItemDraft } from "../use-item-draft";
import { useNow } from "../use-now";
import { useWorkspaceChrome, useWorkspaceEvent } from "../workspace-chrome";
import { ApprovalContent, type ApprovalContentProps } from "./approval-content";
import { fetchApprovalDetailRaw, submitApprovalAction } from "./approvals-api";
import { nameParticipant } from "../../lib/participant-name";

type ApprovalDetailSnapshot = Awaited<
  ReturnType<typeof fetchApprovalDetailRaw>
>;

export interface ApprovalCardProps {
  readonly approvalId: string;
  readonly workspaceSlug: string;
  readonly viewer: string;
  readonly place?: ApprovalContentProps["place"];
  readonly isClosed?: boolean;
  readonly isReadOnly?: boolean;
  readonly nowMs?: number | null;
  readonly memory?: ItemMemory<DecisionDraft>;
  readonly onEngage?: () => void;
  readonly onChange?: () => void;
  readonly onDecided?: (text: string) => void;
  readonly onNotDecided?: (text: string) => void;
}

export function ApprovalCard({
  approvalId,
  workspaceSlug,
  viewer,
  place = "chat",
  isClosed = false,
  isReadOnly = false,
  nowMs: homeNowMs,
  memory,
  onEngage,
  onChange,
  onDecided,
  onNotDecided,
}: ApprovalCardProps) {
  const queryClient = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const chrome = useWorkspaceChrome();
  const ownNowMs = useNow();
  const nowMs = homeNowMs === undefined ? ownNowMs : homeNowMs;
  const [view, setView] = useState<ApprovalCardView>();
  const [emptyDraft] = useState(() => createDecisionDraft(approvalId));
  const { draft, read, write } = useItemDraft(memory, approvalId, emptyDraft);
  const [hasReadFailed, setHasReadFailed] = useState(false);
  const newest = useRef<ApprovalCardState | null>(null);
  const seq = useRef(0);

  const participants =
    chrome.status === "ready" ? chrome.sidebar.participants : [];
  const known = useKnownItems(queryClient, workspaceScope)(approvalId);
  const isInWorkspace = (participantId: string) =>
    participants.some((person) => person.participantId === participantId);
  const nameOf = (participantId: string) =>
    known.item?.from.participantId === participantId &&
    !isInWorkspace(participantId)
      ? known.item.from.displayName
      : nameParticipant(participants, viewer, participantId);

  const detailQuery = useQuery<ApprovalDetailSnapshot, Error>(
    {
      queryKey: ["approval-detail", workspaceScope, approvalId],
      gcTime: 0,
      networkMode: "always",
      queryFn: ({ signal }) =>
        fetchApprovalDetailRaw(workspaceSlug, approvalId, signal),
    },
    queryClient,
  );

  const showUnavailable = useCallback(() => {
    const loadedSeq = ++seq.current;
    setView((v) =>
      applyApprovalReadFailure(v, { loadedSeq, reason: "unavailable" }),
    );
    write(createDecisionDraft(approvalId));
  }, [approvalId, write]);

  useEffect(() => {
    const snapshot = detailQuery.data;
    if (snapshot === undefined) return;
    if (snapshot.approval !== null) {
      const card = toApprovalCard(snapshot.approval, ++seq.current);
      newest.current = card;
      setView((v) => applyApprovalSnapshot(v, card));
      const now = read();
      const settled = settleDecisionDraft(now, card);
      if (settled !== now) write(settled);
      setHasReadFailed(false);
      return;
    }
    const result = classifyDecisionResponse(snapshot.status, snapshot.data);
    if (result.kind === "forbidden" || result.kind === "unavailable")
      showUnavailable();
    else setHasReadFailed(true);
  }, [
    detailQuery.data,
    detailQuery.dataUpdatedAt,
    read,
    write,
    showUnavailable,
  ]);

  const { refetch } = detailQuery;
  const load = useCallback(async () => {
    const { data } = await refetch();
    return data?.approval ?? null;
  }, [refetch]);

  useWorkspaceEvent(
    [onChange ? "approval-detail" : "approval-cards"],
    () => void load(),
    { approvalId },
  );

  const card = view?.kind === "loaded" ? view.card : undefined;
  const text = useMemo(
    () => (card === undefined ? undefined : describeApprovalText(card)),
    [card],
  );
  const { guard, tellGuard } = useDecisionGuard(card?.approvalId ?? null);
  const isSending = draft.sending !== null;
  const wasSending = useRef(isSending);
  useLayoutEffect(() => {
    if (wasSending.current && !isSending) tellGuard("answered");
    wasSending.current = isSending;
  }, [isSending, tellGuard]);
  const isRequesterGone =
    card !== undefined &&
    chrome.status === "ready" &&
    (known.item?.isPeerGone ??
      (card.requesterParticipantId !== viewer &&
        !isInWorkspace(card.requesterParticipantId)));

  function finish(done: string) {
    if (onDecided !== undefined) {
      write(createDecisionDraft(approvalId));
      onDecided(done);
      return;
    }
    write({
      ...createDecisionDraft(approvalId),
      notice: { kind: "done", text: done },
    });
    void forgetDecidedItem(queryClient, workspaceScope, approvalId);
    void load();
    onChange?.();
  }

  const settle = (next: DecisionDraft) =>
    newest.current === null ? next : settleDecisionDraft(next, newest.current);

  async function decide(payload: DecisionPayload) {
    const before = read();
    if (before.sending !== null || card === undefined || text === undefined)
      return;
    const isAllowed =
      payload.decision === "approve"
        ? mayApprove(guard, approvalId, text) && !text.isRemoved
        : mayDecide(guard, approvalId);
    if (!isAllowed) return;
    onEngage?.();
    const ledger = resolveDecisionKey(
      before.ledger,
      payload,
      crypto.randomUUID(),
    );
    write({
      ...before,
      ledger,
      sending: payload,
      unresolved: null,
      notice: null,
    });
    const { status, data } = await submitApprovalAction(
      workspaceSlug,
      approvalId,
      "decide",
      {
        decision: payload.decision,
        idempotencyKey: ledger.keys.get(decisionSignature(payload)),
        ...(payload.note === null ? {} : { note: payload.note }),
      },
    );
    tellGuard("answered");
    const outcome = classifyDecisionResponse(status, data);
    const sent: DecisionDraft = {
      ...read(),
      ledger: settleDecisionKeys(ledger, outcome),
      sending: null,
    };
    const refuse = (reason: string) => {
      write({ ...sent, notice: { kind: "refused", text: reason } });
      onNotDecided?.(`${card.action}: ${reason}`);
    };
    switch (outcome.kind) {
      case "applied": {
        const loadedSeq = ++seq.current;
        setView((v) =>
          v?.kind === "loaded"
            ? applyApprovalSnapshot(v, {
                ...v.card,
                status: outcome.receipt.status,
                loadedSeq,
              })
            : v,
        );
        finish(
          describeDecision(
            payload.decision,
            card.action,
            nameOf(card.requesterParticipantId),
            isRequesterGone,
          ),
        );
        return;
      }
      case "stale":
        write({
          ...createDecisionDraft(approvalId),
          notice: { kind: "changed", text: outcome.reason },
        });
        onNotDecided?.(`${card.action}: ${outcome.reason}`);
        break;
      case "unavailable":
        showUnavailable();
        onNotDecided?.(`${card.action}: This Approval is no longer available.`);
        break;
      case "forbidden":
        refuse(
          "The server refused this decision, because you are not its approver now.",
        );
        break;
      case "refused":
      case "invalid":
        refuse(outcome.message);
        break;
      case "ambiguous":
        write(settle({ ...sent, unresolved: payload }));
        onNotDecided?.(
          `${card.action}: The result is unknown. Open it, and send again.`,
        );
        return;
      default: {
        const unhandled: never = outcome;
        return unhandled;
      }
    }
    void load();
    onChange?.();
  }

  async function cancel() {
    if (read().isCancelling || card === undefined) return;
    onEngage?.();
    write({ ...read(), isCancelling: true, notice: null });
    const { status, data } = await submitApprovalAction(
      workspaceSlug,
      approvalId,
      "cancel",
      {},
    );
    write({ ...read(), isCancelling: false });
    if (status === 200 && governanceResponses.cancelApproval(data)) {
      finish(`Cancelled ${card.action}. Nobody can use this Approval.`);
      return;
    }
    const outcome = classifyDecisionResponse(status, data);
    if (outcome.kind === "unavailable") showUnavailable();
    else {
      const notice: DecisionDraft["notice"] =
        outcome.kind === "stale"
          ? { kind: "changed", text: outcome.reason }
          : {
              kind: "refused",
              text: "The Approval is perhaps not cancelled. Look at its state, and try again.",
            };
      write({ ...read(), notice });
      onNotDecided?.(`${card.action}: ${notice.text}`);
    }
    void load();
    onChange?.();
  }

  async function checkState() {
    const approval = await load();
    tellGuard("answered");
    const now = read();
    if (approval === null || now.unresolved === null) return;
    if (!isDecisionOpen(approval.status, now.unresolved.decision)) return;
    write({
      ...now,
      unresolved: null,
      notice: {
        kind: "changed",
        text: "The server has no decision of you yet. You can decide again.",
      },
    });
  }

  const { note, unresolved } = draft;
  return (
    <ApprovalContent
      view={view}
      text={text}
      viewer={viewer}
      nameOf={nameOf}
      nowMs={nowMs}
      workspaceSlug={workspaceSlug}
      place={place}
      talk={
        card === undefined
          ? null
          : describeApprovalTalk(card, viewer, nameOf, known)
      }
      threadHref={
        known.item === undefined || known.item.originMessageId === null
          ? null
          : waitingItemHref(workspaceSlug, known.item)
      }
      guard={guard}
      draft={draft}
      hasReadFailed={hasReadFailed}
      isClosed={isClosed}
      isReadOnly={isReadOnly}
      isRequesterGone={isRequesterGone}
      onOpenText={() => {
        onEngage?.();
        tellGuard("text-opened");
      }}
      setNote={(next) => write({ ...read(), note: next })}
      decide={(decision) =>
        void decide({ approvalId, decision, note: note.trim() || null })
      }
      sendAgain={() => {
        if (unresolved !== null) void decide(unresolved);
      }}
      cancel={() => void cancel()}
      load={() => void (unresolved === null ? load() : checkState())}
    />
  );
}
