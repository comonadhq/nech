"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { describeApprovalText } from "../../lib/approval-text";
import {
  applyApprovalReadFailure,
  applyApprovalSnapshot,
  classifyDecisionResponse,
  createDecisionDraft,
  decisionSignature,
  resolveDecisionKey,
  settleDecisionDraft,
  settleDecisionKeys,
  toApprovalCard,
  type ApprovalCardView,
  type DecisionDraft,
  type DecisionMemory,
  type DecisionPayload,
} from "../../lib/approvals-model";
import { mayApprove, mayDecide } from "../../lib/decision-guard";
import { waitingItemHref } from "../../lib/agent-reports-model";
import { governanceResponses } from "../../lib/governance-model";
import { findWaitingItem } from "../home/use-agent-reports";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { useDecisionGuard } from "../use-decision-guard";
import { useNow } from "../use-now";
import { useWorkspaceChrome, useWorkspaceEvent } from "../workspace-chrome";
import { ApprovalContent, type ApprovalNotice } from "./approval-content";
import { fetchApprovalDetailRaw, submitApprovalAction } from "./approvals-api";
import { nameParticipant, startSentence } from "./participant-name";

type ApprovalDetailSnapshot = Awaited<
  ReturnType<typeof fetchApprovalDetailRaw>
>;

const NOT_READ: ApprovalNotice = {
  kind: "not_read",
  text: "Unable to refresh. Try again.",
};

function describeDecision(
  decision: DecisionPayload["decision"],
  action: string,
  requester: string,
): string {
  switch (decision) {
    case "approve":
      return `Approved ${action}. ${startSentence(requester)} can do this once.`;
    case "decline":
      return `Declined ${action}. ${startSentence(requester)} gets a Message.`;
    case "request_clarification":
      return `Question about ${action} sent. ${startSentence(requester)} gets a Message.`;
    default: {
      const unhandled: never = decision;
      return unhandled;
    }
  }
}

export interface ApprovalCardProps {
  readonly approvalId: string;
  readonly workspaceSlug: string;
  readonly viewer: string;
  readonly hasOwnTitle?: boolean;
  readonly memory?: DecisionMemory;
  readonly onEngage?: () => void;
  readonly onChange?: () => void;
  readonly onDecided?: (text: string) => void;
}

export function ApprovalCard({
  approvalId,
  workspaceSlug,
  viewer,
  hasOwnTitle = true,
  memory,
  onEngage,
  onChange,
  onDecided,
}: ApprovalCardProps) {
  const queryClient = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const chrome = useWorkspaceChrome();
  const nowMs = useNow();
  const [view, setView] = useState<ApprovalCardView>();
  const [draft, setDraft] = useState<DecisionDraft>(
    () => memory?.get(approvalId) ?? createDecisionDraft(approvalId),
  );
  const [notice, setNotice] = useState<ApprovalNotice | null>(null);
  const latestDraft = useRef(draft);
  const seq = useRef(0);
  const isSending = useRef(false);
  const pendingBodyRef = useRef<unknown>({});

  const keep = useCallback(
    (next: DecisionDraft) => {
      latestDraft.current = next;
      memory?.set(approvalId, next);
      setDraft(next);
    },
    [memory, approvalId],
  );

  const waitingItem = findWaitingItem(queryClient, workspaceScope, approvalId);
  const participants =
    chrome.status === "ready" ? chrome.sidebar.participants : [];
  const nameOf = (participantId: string) =>
    nameParticipant(participants, viewer, participantId);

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

  useEffect(() => {
    const snapshot = detailQuery.data;
    if (snapshot === undefined) return;
    const loadedSeq = ++seq.current;
    if (snapshot.approval !== null) {
      const approval = snapshot.approval;
      setView((v) =>
        applyApprovalSnapshot(v, toApprovalCard(approval, loadedSeq)),
      );
      keep(settleDecisionDraft(latestDraft.current, approval));
      setNotice((prev) => (prev === NOT_READ ? null : prev));
      return;
    }
    const result = classifyDecisionResponse(snapshot.status, snapshot.data);
    if (result.kind === "forbidden" || result.kind === "unavailable") {
      setView((v) =>
        applyApprovalReadFailure(v, { loadedSeq, reason: result.kind }),
      );
      keep(createDecisionDraft(approvalId));
      setNotice(null);
    } else {
      setNotice(NOT_READ);
    }
  }, [detailQuery.data, detailQuery.dataUpdatedAt, keep, approvalId]);

  const { refetch } = detailQuery;
  const load = useCallback(async () => {
    await refetch();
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

  const actionMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: (action: "decide" | "cancel") => {
        const body = pendingBodyRef.current;
        pendingBodyRef.current = {};
        return submitApprovalAction(workspaceSlug, approvalId, action, body);
      },
    },
    queryClient,
  );

  async function send(action: "decide" | "cancel", body: unknown) {
    isSending.current = true;
    pendingBodyRef.current = body;
    try {
      return await actionMutation.mutateAsync(action);
    } finally {
      isSending.current = false;
      tellGuard("answered");
      pendingBodyRef.current = {};
      actionMutation.reset();
    }
  }

  function loseAccess() {
    const loadedSeq = ++seq.current;
    setView((v) =>
      applyApprovalReadFailure(v, { loadedSeq, reason: "unavailable" }),
    );
    keep(createDecisionDraft(approvalId));
    setNotice(null);
    onChange?.();
  }

  async function decide(payload: DecisionPayload) {
    if (isSending.current || card === undefined || text === undefined) return;
    const isAllowed =
      payload.decision === "approve"
        ? mayApprove(guard, approvalId, text) && !text.isRemoved
        : mayDecide(guard, approvalId);
    if (!isAllowed) return;
    onEngage?.();
    const ledger = resolveDecisionKey(
      draft.ledger,
      payload,
      crypto.randomUUID(),
    );
    const sent: DecisionDraft = { ...draft, ledger, unresolved: null };
    keep(sent);
    setNotice(null);
    const { status, data } = await send("decide", {
      decision: payload.decision,
      idempotencyKey: ledger.keys.get(decisionSignature(payload)),
      ...(payload.note === null ? {} : { note: payload.note }),
    });
    const outcome = classifyDecisionResponse(status, data);
    const settled = settleDecisionKeys(ledger, outcome);
    switch (outcome.kind) {
      case "applied": {
        const done = describeDecision(
          payload.decision,
          card.action,
          nameOf(card.requesterParticipantId),
        );
        keep(createDecisionDraft(approvalId));
        if (onDecided !== undefined) {
          onDecided(done);
          return;
        }
        setNotice({ kind: "done", text: done });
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
        break;
      }
      case "stale":
        keep(createDecisionDraft(approvalId));
        setNotice({ kind: "changed", text: outcome.reason });
        break;
      case "unavailable":
        loseAccess();
        return;
      case "forbidden":
        keep({ ...sent, ledger: settled });
        setNotice({
          kind: "refused",
          text: "The server refused this decision, because you are not its approver now.",
        });
        break;
      case "refused":
      case "invalid":
        keep({ ...sent, ledger: settled });
        setNotice({ kind: "refused", text: outcome.message });
        break;
      case "ambiguous":
        keep({ ...sent, unresolved: payload });
        return;
      default: {
        const unhandled: never = outcome;
        return unhandled;
      }
    }
    await load();
    onChange?.();
  }

  async function cancel() {
    if (isSending.current || card === undefined) return;
    onEngage?.();
    setNotice(null);
    const { status, data } = await send("cancel", {});
    if (status === 200 && governanceResponses.cancelApproval(data)) {
      if (onDecided !== undefined) {
        onDecided(`Cancelled ${card.action}. Nobody can use this Approval.`);
        return;
      }
      const loadedSeq = ++seq.current;
      setView((v) =>
        v?.kind === "loaded"
          ? applyApprovalSnapshot(v, {
              ...v.card,
              status: "cancelled",
              loadedSeq,
            })
          : v,
      );
    } else {
      const outcome = classifyDecisionResponse(status, data);
      if (outcome.kind === "unavailable") {
        loseAccess();
        return;
      }
      setNotice(
        outcome.kind === "stale"
          ? { kind: "changed", text: outcome.reason }
          : {
              kind: "refused",
              text: "The Approval is perhaps not cancelled. Look at its state, and try again.",
            },
      );
    }
    await load();
    onChange?.();
  }

  async function checkState() {
    await load();
    if (latestDraft.current.unresolved === null) return;
    keep({ ...latestDraft.current, unresolved: null });
    setNotice({
      kind: "changed",
      text: "The server has no decision of you yet. You can decide again.",
    });
  }

  const note = draft.note;
  const { unresolved } = draft;
  return (
    <ApprovalContent
      view={view}
      text={text}
      viewer={viewer}
      nameOf={nameOf}
      nowMs={nowMs}
      workspaceSlug={workspaceSlug}
      hasOwnTitle={hasOwnTitle}
      isAnswered={
        waitingItem?.status === "clarification_requested" &&
        waitingItem.side === "asked"
      }
      questionHref={
        waitingItem === undefined || waitingItem.originMessageId === null
          ? null
          : waitingItemHref(workspaceSlug, waitingItem)
      }
      guard={guard}
      onOpenText={() => {
        onEngage?.();
        tellGuard("text-opened");
      }}
      note={note}
      setNote={(next) => keep({ ...draft, note: next })}
      notice={
        unresolved === null
          ? notice
          : {
              kind: "unknown",
              text: "The result is unknown. Send again to finish. The server counts your decision only once.",
            }
      }
      busy={actionMutation.isPending}
      unresolved={unresolved?.decision ?? null}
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
