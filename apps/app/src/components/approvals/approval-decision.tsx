"use client";

import { Alert, AlertDescription, Button } from "@nech/ui";
import type * as React from "react";
import type { ApprovalText } from "../../lib/approval-text";
import type {
  ApprovalCardState,
  DecisionDraft,
  DecisionPayload,
} from "../../lib/approvals-model";
import {
  mayApprove,
  mayDecide,
  type DecisionGuard,
} from "../../lib/decision-guard";
import { findLimitProblem } from "../../lib/item-actions";
import { DecisionNotice } from "../decision-notice";
import type { PressCheck } from "../use-press-check";
import { ConfirmAction } from "../workspace-chrome";

const MAX_NOTE = 2_000;
const BUTTON_CLASS =
  "h-auto min-h-10 whitespace-normal [overflow-wrap:anywhere]";

function maySendAgain(
  { approvalId }: ApprovalCardState,
  text: ApprovalText,
  guard: DecisionGuard,
  isEndSeen: boolean,
  { unresolved }: DecisionDraft,
): boolean {
  return unresolved?.decision === "approve"
    ? mayApprove(guard, approvalId, text) && isEndSeen && !text.isRemoved
    : mayDecide(guard, approvalId);
}

function describeReadiness(
  card: ApprovalCardState,
  text: ApprovalText,
  guard: DecisionGuard,
  isEndSeen: boolean,
  draft: DecisionDraft,
): string {
  if (draft.sending !== null || draft.isCancelling)
    return "Your decision is on its way.";
  if (draft.unresolved !== null)
    return maySendAgain(card, text, guard, isEndSeen, draft) ||
      !mayDecide(guard, card.approvalId)
      ? "Send again, or check the state first."
      : text.isRemoved
        ? "Check the state first."
        : "Show all of the text first. Then send again.";
  if (draft.notice?.kind === "refused") return "Not done. The reason is below.";
  if (!mayDecide(guard, card.approvalId))
    return "The buttons work in a moment.";
  if (text.isRemoved) return "You can only decline this Approval.";
  if (!mayApprove(guard, card.approvalId, text))
    return "Show all of the text before you approve.";
  return isEndSeen ? "The buttons work now." : "There is more text below.";
}

export interface ApprovalControls {
  readonly approve: boolean;
  readonly decline: boolean;
  readonly ask: boolean;
  readonly cancel: boolean;
}

export function ApprovalDecision({
  card,
  text,
  controls,
  guard,
  draft,
  isEndSeen,
  isQuiet,
  hasReadFailed,
  press,
  noteRef,
  readinessId,
  decide,
  sendAgain,
  cancel,
  load,
  onShowRest,
}: {
  readonly card: ApprovalCardState;
  readonly text: ApprovalText;
  readonly controls: ApprovalControls;
  readonly guard: DecisionGuard;
  readonly draft: DecisionDraft;
  readonly isEndSeen: boolean;
  readonly isQuiet: boolean;
  readonly hasReadFailed: boolean;
  readonly press: PressCheck;
  readonly noteRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly readinessId: string;
  readonly decide: (decision: DecisionPayload["decision"]) => void;
  readonly sendAgain: () => void;
  readonly cancel: () => void;
  readonly load: () => void;
  readonly onShowRest: () => void;
}): React.JSX.Element {
  const { note, unresolved, notice } = draft;
  const isBusy = draft.sending !== null || draft.isCancelling;
  const canPress =
    mayDecide(guard, card.approvalId) && !isBusy && unresolved === null;
  const mayReadOn =
    controls.approve && !isEndSeen && mayApprove(guard, card.approvalId, text);

  function choose(
    event: { readonly detail: number },
    decision: DecisionPayload["decision"],
  ) {
    if (!press.isMeant(event)) return;
    const problem =
      decision === "request_clarification" && note.trim() === ""
        ? "Write your question first."
        : findLimitProblem(note, MAX_NOTE);
    if (problem !== null) {
      press.setHint(problem);
      noteRef.current?.focus();
      return;
    }
    decide(decision);
  }

  return (
    <div ref={press.placeRef} className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {controls.approve ? (
          <Button
            size="lg"
            className={BUTTON_CLASS}
            data-decision="approve"
            aria-describedby={readinessId}
            disabled={
              !canPress ||
              !isEndSeen ||
              !mayApprove(guard, card.approvalId, text)
            }
            onClick={(event) => choose(event, "approve")}
          >
            Approve {card.action}
          </Button>
        ) : null}
        {controls.decline ? (
          <Button
            size="lg"
            className={BUTTON_CLASS}
            data-decision="decline"
            aria-describedby={readinessId}
            disabled={!canPress}
            variant="secondary"
            onClick={(event) => choose(event, "decline")}
          >
            Decline
          </Button>
        ) : null}
        {controls.cancel ? (
          <ConfirmAction
            label="Cancel Approval"
            disabled={isBusy}
            onConfirm={cancel}
          />
        ) : null}
      </div>
      {controls.decline ? (
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          <p
            ref={press.readinessRef}
            id={readinessId}
            tabIndex={-1}
            aria-live={isQuiet ? "off" : "polite"}
            data-testid="approval-readiness"
            className="min-w-0 flex-1 basis-24 text-xs text-ink-secondary [overflow-wrap:anywhere]"
          >
            {press.hint ??
              describeReadiness(card, text, guard, isEndSeen, draft)}
          </p>
          {mayReadOn ? (
            <Button
              size="lg"
              className={BUTTON_CLASS}
              variant="secondary"
              data-decision="show-rest"
              onClick={onShowRest}
            >
              Show the rest
            </Button>
          ) : controls.ask ? (
            <Button
              size="lg"
              className={BUTTON_CLASS}
              aria-describedby={readinessId}
              disabled={!canPress}
              variant="ghost"
              onClick={(event) => choose(event, "request_clarification")}
            >
              Ask a question
            </Button>
          ) : null}
        </div>
      ) : null}
      <DecisionNotice
        isUnknown={unresolved !== null}
        refusal={notice?.kind === "refused" ? notice.text : null}
        otherNews={notice?.text ?? null}
        canSend={maySendAgain(card, text, guard, isEndSeen, draft) && !isBusy}
        onSendAgain={(event) => {
          if (press.isMeant(event)) sendAgain();
        }}
        before={
          <Button
            size="lg"
            variant="secondary"
            disabled={isBusy}
            onClick={load}
          >
            Check the state
          </Button>
        }
      >
        {notice === null || notice.kind === "refused" ? null : (
          <Alert tone={notice.kind === "done" ? "success" : "warning"}>
            <AlertDescription>{notice.text}</AlertDescription>
          </Alert>
        )}
        {hasReadFailed ? (
          <Alert tone="warning">
            <AlertDescription>
              {unresolved === null
                ? "Unable to refresh. Try again."
                : "Unable to read the state of this Approval."}{" "}
              {unresolved === null ? (
                <Button variant="secondary" size="sm" onClick={load}>
                  Try again
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}
      </DecisionNotice>
    </div>
  );
}
