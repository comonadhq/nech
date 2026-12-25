"use client";

import { Alert, AlertDescription, Button, CompactButton } from "@nech/ui";
import type * as React from "react";
import type { ApprovalText } from "../../lib/approval-text";
import type {
  ApprovalCardState,
  DecisionDraft,
  DecisionPayload,
} from "../../lib/approvals-model";
import {
  describeButtons,
  doButtonsShow,
  isWholeTextOpen,
  mayApprove,
  mayDecide,
  type DecisionGuard,
} from "../../lib/decision-guard";
import { findLimitProblem } from "../../lib/item-actions";
import { DecisionNotice } from "../decision-notice";
import type { PressCheck } from "../use-press-check";
import { ConfirmAction } from "../workspace-chrome";
import type { EndPlace } from "./use-seen-end";

export const MAX_NOTE = 2_000;
const BUTTON_CLASS =
  "h-auto min-h-10 whitespace-normal [overflow-wrap:anywhere]";

function maySendAgain(
  { approvalId }: ApprovalCardState,
  text: ApprovalText,
  guard: DecisionGuard,
  { unresolved }: DecisionDraft,
): boolean {
  return unresolved?.decision === "approve"
    ? mayApprove(guard, approvalId, text) && !text.isRemoved
    : mayDecide(guard, approvalId);
}

function describeReadiness(
  card: ApprovalCardState,
  text: ApprovalText,
  guard: DecisionGuard,
  { approve: canApprove }: ApprovalControls,
  endPlace: EndPlace,
  draft: DecisionDraft,
): string {
  if (draft.sending !== null || draft.isCancelling)
    return "Your decision is on its way.";
  if (draft.unresolved !== null)
    return maySendAgain(card, text, guard, draft) ||
      !mayDecide(guard, card.approvalId)
      ? "Send again, or check the state first."
      : text.isRemoved
        ? "Check the state first."
        : "Show all of the text first. Then send again.";
  if (draft.notice?.kind === "refused") return "Not done. The reason is below.";
  if (!canApprove) return "You can only decline this Approval.";
  if (!isWholeTextOpen(guard, card.approvalId, text))
    return "Show all of the text before you approve.";
  if (endPlace === "below") return "There is more text below.";
  return describeButtons(
    mayDecide(guard, card.approvalId) && endPlace === "seen",
  );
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
  endPlace,
  isInFoot,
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
  readonly endPlace: EndPlace;
  readonly isInFoot: boolean;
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
  const words =
    press.hint ??
    describeReadiness(card, text, guard, controls, endPlace, draft);
  const isForReaderOnly = doButtonsShow(words);
  const mayReadOn =
    controls.approve &&
    unresolved === null &&
    endPlace === "below" &&
    isWholeTextOpen(guard, card.approvalId, text);

  function choose(
    event: { readonly detail: number },
    decision: DecisionPayload["decision"],
  ) {
    if (!press.isMeant(event)) return;
    const problem = findLimitProblem(note, MAX_NOTE);
    if (problem !== null) {
      press.setHint(problem);
      noteRef.current?.focus();
      return;
    }
    decide(decision);
  }

  const line = controls.decline ? (
    <div
      className={
        isInFoot && isForReaderOnly && !mayReadOn
          ? "sr-only"
          : "flex min-h-(--nech-size-control) items-center gap-3"
      }
    >
      <p
        ref={press.readinessRef}
        id={readinessId}
        tabIndex={-1}
        aria-live={isQuiet ? "off" : "polite"}
        data-testid="approval-readiness"
        className={
          isForReaderOnly
            ? "sr-only"
            : "min-w-0 flex-1 text-xs text-ink-secondary [overflow-wrap:anywhere]"
        }
      >
        {words}
      </p>
      {mayReadOn ? (
        <CompactButton
          variant="secondary"
          data-decision="show-rest"
          onClick={() => {
            onShowRest();
            press.readinessRef.current?.focus({ preventScroll: true });
          }}
        >
          Show the rest
        </CompactButton>
      ) : null}
    </div>
  ) : null;

  return (
    <div className="relative flex flex-col gap-2">
      {isInFoot ? line : null}
      <div ref={press.placeRef} className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          {controls.approve ? (
            <Button
              size="lg"
              className={BUTTON_CLASS}
              data-decision="approve"
              aria-describedby={readinessId}
              disabled={
                !canPress ||
                endPlace !== "seen" ||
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
        {isInFoot ? null : line}
        <DecisionNotice
          isUnknown={unresolved !== null}
          refusal={notice?.kind === "refused" ? notice.text : null}
          otherNews={notice?.text ?? null}
          canSend={maySendAgain(card, text, guard, draft) && !isBusy}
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
    </div>
  );
}
