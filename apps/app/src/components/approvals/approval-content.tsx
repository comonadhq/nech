"use client";

import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  Field,
  FieldLabel,
  Textarea,
} from "@nech/ui";
import {
  approvalViewControls,
  type ApprovalCardView,
  type ApprovalStatus,
  type DecisionPayload,
} from "../../lib/approvals-model";
import { ConfirmAction } from "../workspace-chrome";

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
  readonly view: ApprovalCardView | undefined;
  readonly viewer: string;
  readonly note: string;
  readonly setNote: (n: string) => void;
  readonly notice: string;
  readonly busy: boolean;
  readonly submit: (decision: DecisionPayload["decision"] | "cancel") => void;
  readonly load: () => void;
}) {
  if (view?.kind === "unavailable") {
    return <p>This Approval is no longer available.</p>;
  }
  const card = view?.card;
  const controls = view && approvalViewControls(view, viewer);

  return (
    <Card className="space-y-3 break-words p-4 text-ink">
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
            Parameters SHA-256:{" "}
            <code className="break-all">{card.parametersSha256}</code>
          </p>
          {card.artefact ? (
            <p className="break-all">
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
