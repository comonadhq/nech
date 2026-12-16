"use client";
import { useState, useRef, useCallback, useEffect } from "react";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  Textarea,
  Field,
  FieldLabel,
} from "@nech/ui";
import {
  applyApprovalSnapshot,
  applyApprovalReadFailure,
  approvalViewControls,
  toApprovalCard,
  classifyDecisionResponse,
  decisionSignature,
  resolveDecisionKey,
  settleDecisionKeys,
  type ApprovalCardView,
  type DecisionKeyLedger,
  type DecisionPayload,
  type ApprovalStatus,
} from "../lib/approvals-model";
import { governanceResponses, workspaceRequest } from "../lib/governance-model";
import { ConfirmAction, useWorkspaceEvent } from "./workspace-chrome";
function statusTone(status: ApprovalStatus) {
  switch (status) {
    case "pending":
      return "warning";
    case "clarification_requested":
      return "accent";
    case "approved":
      return "success";
    case "declined":
      return "danger";
    case "consumed":
    case "expired":
    case "cancelled":
      return "neutral";
  }
  const unreachable: never = status;
  return unreachable;
}
export function ApprovalCard({
  approvalId,
  workspaceSlug,
  viewer,
  onChange,
}: {
  approvalId: string;
  workspaceSlug: string;
  viewer: string;
  onChange?: () => void;
}) {
  const [view, setView] = useState<ApprovalCardView>();
  const [note, setNote] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const seq = useRef(0),
    ledger = useRef<DecisionKeyLedger>({ approvalId, keys: new Map() });
  const path = "approvals/" + encodeURIComponent(approvalId);
  const load = useCallback(async () => {
    const loadedSeq = ++seq.current;
    const { status, data } = await workspaceRequest(workspaceSlug, path);
    if (
      status === 200 &&
      governanceResponses.getApproval(data) &&
      data.approvalId === approvalId
    ) {
      setView((v) => applyApprovalSnapshot(v, toApprovalCard(data, loadedSeq)));
      return;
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
    } else if (loadedSeq === seq.current)
      setNotice("Unable to refresh. Try again.");
  }, [approvalId, path, workspaceSlug]);
  useEffect(() => {
    void load();
  }, [load]);
  useWorkspaceEvent(
    [onChange ? "approval-detail" : "approval-cards"],
    () => void load(),
    { approvalId },
  );
  async function submit(decision: DecisionPayload["decision"] | "cancel") {
    if (busy || view?.kind !== "loaded") return;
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
    setBusy(true);
    const { status, data } = await workspaceRequest(
      workspaceSlug,
      path + (decision === "cancel" ? "/cancel" : "/decide"),
      body,
    );
    setBusy(false);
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
        const status =
          outcome.kind === "applied" ? outcome.receipt.status : "cancelled";
        setView((v) =>
          v?.kind === "loaded"
            ? applyApprovalSnapshot(v, { ...v.card, status, loadedSeq })
            : v,
        );
      }
      await load();
      onChange?.();
    } else
      setNotice(
        outcome.kind === "invalid"
          ? outcome.message
          : "The result is unknown. Send again to finish.",
      );
  }
  return (
    <ApprovalContent
      view={view}
      viewer={viewer}
      note={note}
      setNote={setNote}
      notice={notice}
      busy={busy}
      submit={submit}
      load={load}
    />
  );
}
export function ApprovalContent({
  view,
  viewer,
  note,
  setNote,
  notice,
  busy,
  submit,
  load,
}: {
  view: ApprovalCardView | undefined;
  viewer: string;
  note: string;
  setNote: (n: string) => void;
  notice: string;
  busy: boolean;
  submit: (decision: DecisionPayload["decision"] | "cancel") => void;
  load: () => void;
}) {
  if (view?.kind === "unavailable")
    return <p>This Approval is no longer available.</p>;
  const card = view?.card,
    controls = view && approvalViewControls(view, viewer);
  return (
    <Card className="space-y-3 p-4 text-ink break-words">
      {notice ? (
        <Alert>
          <AlertDescription>
            {notice} <Button onClick={() => void load()}>Refresh</Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {card && controls ? (
        <>
          <h3 className="font-semibold">
            {card.action}{" "}
            <Badge tone={statusTone(card.status)}>{card.status}</Badge>
          </h3>
          <p>Reason: {card.reason}</p>
          <p>Consequences: {card.consequences}</p>
          <p>
            Parameters SHA-256: <code>{card.parametersSha256}</code>
          </p>
          {card.artefact ? (
            <p>
              Artefact {card.artefact.versionId} · {card.artefact.sha256}
            </p>
          ) : null}
          {card.anchor.kind === "request" ? (
            <p>Request {card.anchor.requestId}</p>
          ) : card.anchor.kind === "handoff" ? (
            <p>Handoff {card.anchor.handoffId}</p>
          ) : null}
          <p>Expires {card.expiresAt}</p>
          <p>
            Requester {card.requesterParticipantId} · Approver{" "}
            {card.requiredApproverParticipantId}
          </p>
          {controls.approve ? (
            <Field>
              <FieldLabel>Decision note</FieldLabel>
              <Textarea
                aria-label="Decision note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                disabled={busy}
              />
            </Field>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {controls.approve ? (
              <Button disabled={busy} onClick={() => void submit("approve")}>
                Approve
              </Button>
            ) : null}
            {controls.decline ? (
              <Button
                disabled={busy}
                variant="secondary"
                onClick={() => void submit("decline")}
              >
                Decline
              </Button>
            ) : null}
            {controls.requestClarification ? (
              <Button
                disabled={busy}
                variant="secondary"
                onClick={() => void submit("request_clarification")}
              >
                Request clarification
              </Button>
            ) : null}
            {controls.cancel ? (
              <ConfirmAction
                label="Cancel"
                disabled={busy}
                onConfirm={() => void submit("cancel")}
              />
            ) : null}
          </div>
        </>
      ) : notice ? null : (
        "Loading approval…"
      )}
    </Card>
  );
}
