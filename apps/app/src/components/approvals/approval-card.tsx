"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  applyApprovalReadFailure,
  applyApprovalSnapshot,
  classifyDecisionResponse,
  decisionSignature,
  resolveDecisionKey,
  settleDecisionKeys,
  toApprovalCard,
  type ApprovalCardView,
  type DecisionKeyLedger,
  type DecisionPayload,
} from "../../lib/approvals-model";
import { governanceResponses } from "../../lib/governance-model";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import { ApprovalContent } from "./approval-content";
import { fetchApprovalDetailRaw, submitApprovalAction } from "./approvals-api";

type ApprovalDetailSnapshot = Awaited<
  ReturnType<typeof fetchApprovalDetailRaw>
>;

export function ApprovalCard({
  approvalId,
  workspaceSlug,
  viewer,
  onChange,
}: {
  readonly approvalId: string;
  readonly workspaceSlug: string;
  readonly viewer: string;
  readonly onChange?: () => void;
}) {
  const queryClient = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const [view, setView] = useState<ApprovalCardView>();
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState("");
  const seq = useRef(0);
  const ledger = useRef<DecisionKeyLedger>({ approvalId, keys: new Map() });
  const pendingBodyRef = useRef<unknown>({});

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
      setNotice((prev) =>
        prev === "Unable to refresh. Try again." ? "" : prev,
      );
      return;
    }
    const result = classifyDecisionResponse(snapshot.status, snapshot.data);
    if (result.kind === "forbidden" || result.kind === "unavailable") {
      setView((v) =>
        applyApprovalReadFailure(v, { loadedSeq, reason: result.kind }),
      );
      ledger.current = settleDecisionKeys(ledger.current, result);
      setNote("");
      setNotice("");
    } else {
      setNotice("Unable to refresh. Try again.");
    }
  }, [detailQuery.data, detailQuery.dataUpdatedAt]);

  const load = useCallback(async () => {
    await detailQuery.refetch();
  }, [detailQuery]);

  useWorkspaceEvent(
    [onChange ? "approval-detail" : "approval-cards"],
    () => void load(),
    { approvalId },
  );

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

  async function submit(decision: DecisionPayload["decision"] | "cancel") {
    if (actionMutation.isPending || view?.kind !== "loaded") return;
    let body: unknown = {};
    if (decision !== "cancel") {
      const payload = { approvalId, decision, note: note || null };
      ledger.current = resolveDecisionKey(
        ledger.current,
        payload,
        crypto.randomUUID(),
      );
      body = {
        decision,
        idempotencyKey: ledger.current.keys.get(decisionSignature(payload)),
        ...(note ? { note } : {}),
      };
    }
    pendingBodyRef.current = body;
    let status: number | null;
    let data: unknown;
    try {
      const result = await actionMutation.mutateAsync(
        decision === "cancel" ? "cancel" : "decide",
      );
      status = result.status;
      data = result.data;
    } finally {
      pendingBodyRef.current = {};
      actionMutation.reset();
    }
    const cancelled =
      decision === "cancel" &&
      status === 200 &&
      governanceResponses.cancelApproval(data);
    const outcome = classifyDecisionResponse(status, data);
    ledger.current = cancelled
      ? { approvalId, keys: new Map() }
      : settleDecisionKeys(ledger.current, outcome);
    if (outcome.kind === "forbidden" || outcome.kind === "unavailable") {
      const loadedSeq = ++seq.current;
      setView((v) =>
        applyApprovalReadFailure(v, { loadedSeq, reason: outcome.kind }),
      );
      setNote("");
      setNotice("");
      onChange?.();
      return;
    }
    if (cancelled || outcome.kind === "applied" || outcome.kind === "stale") {
      setNotice(outcome.kind === "stale" ? outcome.reason : "");
      setNote("");
      const loadedSeq = ++seq.current;
      if (outcome.kind !== "stale") {
        const nextStatus =
          outcome.kind === "applied" ? outcome.receipt.status : "cancelled";
        setView((v) =>
          v?.kind === "loaded"
            ? applyApprovalSnapshot(v, {
                ...v.card,
                status: nextStatus,
                loadedSeq,
              })
            : v,
        );
      }
      await load();
      onChange?.();
    } else {
      setNotice(
        outcome.kind === "invalid"
          ? outcome.message
          : "The result is unknown. Send again to finish.",
      );
    }
  }

  return (
    <ApprovalContent
      view={view}
      viewer={viewer}
      note={note}
      setNote={setNote}
      notice={notice}
      busy={actionMutation.isPending}
      submit={submit}
      load={load}
    />
  );
}
