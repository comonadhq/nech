"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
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
import { useOptionalQueryClient } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import { ApprovalContent } from "./approval-content";
import { fetchApprovalDetailRaw, submitApprovalAction } from "./approvals-api";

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
  const [view, setView] = useState<ApprovalCardView>();
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState("");
  const seq = useRef(0);
  const ledger = useRef<DecisionKeyLedger>({ approvalId, keys: new Map() });

  const detailQuery = useQuery<number, Error>(
    {
      queryKey: ["approval-detail", workspaceSlug, approvalId],
      gcTime: 0,
      queryFn: async ({ signal }) => {
        const loadedSeq = ++seq.current;
        const { status, data, approval } = await fetchApprovalDetailRaw(
          workspaceSlug,
          approvalId,
          signal,
        );
        if (approval !== null) {
          setView((v) =>
            applyApprovalSnapshot(v, toApprovalCard(approval, loadedSeq)),
          );
          return loadedSeq;
        }
        const result = classifyDecisionResponse(status, data);
        if (result.kind === "forbidden" || result.kind === "unavailable") {
          setView((v) =>
            applyApprovalReadFailure(v, { loadedSeq, reason: result.kind }),
          );
          if (loadedSeq === seq.current) {
            ledger.current = settleDecisionKeys(ledger.current, result);
            setNote("");
            setNotice("");
          }
        } else if (loadedSeq === seq.current) {
          setNotice("Unable to refresh. Try again.");
        }
        return loadedSeq;
      },
    },
    queryClient,
  );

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
      mutationFn: (input: {
        readonly action: "decide" | "cancel";
        readonly body: unknown;
      }) =>
        submitApprovalAction(
          workspaceSlug,
          approvalId,
          input.action,
          input.body,
        ),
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
    const { status, data } = await actionMutation.mutateAsync({
      action: decision === "cancel" ? "cancel" : "decide",
      body,
    });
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
