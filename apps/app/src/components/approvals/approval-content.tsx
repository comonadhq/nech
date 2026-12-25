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
import * as React from "react";
import type { ApprovalTalk, RequesterPlace } from "../../lib/approval-talk";
import type { ApprovalText } from "../../lib/approval-text";
import {
  approvalViewControls,
  type ApprovalCardState,
  type ApprovalCardView,
  type DecisionDraft,
  type DecisionPayload,
} from "../../lib/approvals-model";
import {
  mayApprove,
  mayDecide,
  type DecisionGuard,
} from "../../lib/decision-guard";
import { findLimitProblem } from "../../lib/item-actions";
import { APPROVAL_WORDS, formatExpiry } from "../../lib/item-words";
import { nameWhoLeft, startSentence } from "../../lib/participant-name";
import { formatUtcDateTime } from "../../lib/shared";
import { DecisionNotice } from "../decision-notice";
import { usePressCheck } from "../use-press-check";
import { ConfirmAction } from "../workspace-chrome";
import { KeysHint } from "../keys-hint";
import { ApprovalTalkView } from "./approval-talk-view";
import { ApprovalTextView } from "./approval-text-view";

const MAX_NOTE = 2_000;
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
  if (!mayDecide(guard, card.approvalId))
    return "The buttons work in a moment.";
  if (text.isRemoved) return "You can only decline this Approval.";
  return mayApprove(guard, card.approvalId, text)
    ? "The buttons work now."
    : "Show all of the text before you approve.";
}

export interface ApprovalContentProps {
  readonly view: ApprovalCardView | undefined;
  readonly text: ApprovalText | undefined;
  readonly viewer: string;
  readonly nameOf: (participantId: string) => string;
  readonly nowMs: number | null;
  readonly workspaceSlug: string;
  readonly place: "home" | "page" | "chat";
  readonly talk: ApprovalTalk | null;
  readonly threadHref: string | null;
  readonly guard: DecisionGuard;
  readonly draft: DecisionDraft;
  readonly hasReadFailed: boolean;
  readonly isClosed: boolean;
  readonly isReadOnly: boolean;
  readonly requesterPlace: RequesterPlace;
  readonly canAsk: boolean;
  readonly onOpenText: () => void;
  readonly setNote: (note: string) => void;
  readonly decide: (decision: DecisionPayload["decision"]) => void;
  readonly sendAgain: () => void;
  readonly cancel: () => void;
  readonly load: () => void;
}

export function ApprovalContent({
  view,
  text,
  viewer,
  nameOf,
  nowMs,
  workspaceSlug,
  place,
  talk,
  threadHref,
  guard,
  draft,
  hasReadFailed,
  isClosed,
  isReadOnly,
  requesterPlace,
  canAsk,
  onOpenText,
  setNote,
  decide,
  sendAgain,
  cancel,
  load,
}: ApprovalContentProps): React.JSX.Element {
  const noteRef = React.useRef<HTMLTextAreaElement>(null);
  const [hasFocus, setHasFocus] = React.useState(false);
  const readinessId = React.useId();
  const { note, unresolved, notice } = draft;
  const isBusy = draft.sending !== null || draft.isCancelling;
  const open =
    view === undefined || isClosed
      ? undefined
      : approvalViewControls(view, viewer);
  const controls = {
    approve: open?.approve === true && !isReadOnly && text?.isRemoved === false,
    decline: open?.decline === true,
    ask:
      open?.requestClarification === true &&
      !isReadOnly &&
      canAsk &&
      requesterPlace === "here",
    cancel: open?.cancel === true,
  };
  const press = usePressCheck(controls.decline || unresolved !== null);

  if (view?.kind === "unavailable") {
    return <p>This Approval is no longer available.</p>;
  }
  const card = view?.card;
  if (card === undefined || text === undefined) {
    return (
      <Card className="p-4 text-ink">
        {hasReadFailed ? (
          <Alert tone="danger">
            <AlertDescription>
              Unable to read this Approval.{" "}
              <Button variant="secondary" size="sm" onClick={load}>
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          "Loading approval…"
        )}
      </Card>
    );
  }
  const words = APPROVAL_WORDS[card.status];
  const requester = nameOf(card.requesterParticipantId);
  const isOpenState =
    card.status === "pending" || card.status === "clarification_requested";
  const isOpen = isOpenState && !isClosed;
  const isReady = mayDecide(guard, card.approvalId);
  const canPress = isReady && !isBusy && unresolved === null;
  const Frame = place === "home" ? "div" : Card;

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
    <Frame
      className={`space-y-4 text-ink [overflow-wrap:anywhere] ${place === "home" ? "" : "p-4"}`}
      onFocus={() => setHasFocus(true)}
    >
      {place === "home" ? (
        isOpen ? null : (
          <p className="flex items-center gap-2 text-sm text-ink-secondary">
            {isOpenState ? null : <Badge tone={words.tone}>{words.text}</Badge>}{" "}
            This Approval no longer waits for you.
          </p>
        )
      ) : (
        <>
          <h3 className="flex flex-wrap items-center gap-2 font-semibold">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {card.action}
            </span>{" "}
            <Badge tone={words.tone}>{words.text}</Badge>
          </h3>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-secondary">
            <span>
              From {requester} to {nameOf(card.requiredApproverParticipantId)}.
            </span>
            {isOpen ? (
              <time
                dateTime={card.expiresAt}
                title={`${formatUtcDateTime(card.expiresAt)} UTC`}
              >
                {formatExpiry(card.expiresAt, nowMs)}.
              </time>
            ) : null}
          </p>
        </>
      )}
      {talk === null ? null : (
        <ApprovalTalkView talk={talk} threadHref={threadHref} />
      )}
      {requesterPlace === "here" || !controls.approve ? null : (
        <p className="text-sm font-medium text-warning">
          {requesterPlace === "removed"
            ? `${nameWhoLeft(requester)} left. Nobody can use this Approval after you approve it.`
            : `${startSentence(requester)} is not in this chat now. It can use this Approval if it comes back before the expiry.`}
        </p>
      )}
      {isReadOnly && controls.decline ? (
        <p className="text-sm font-medium text-warning">
          This Workspace is read-only now. You can only decline.
        </p>
      ) : null}
      {isReadOnly && controls.cancel ? (
        <p className="text-sm font-medium text-warning">
          This Workspace is read-only now. Nobody can answer or approve, and you
          can cancel.
        </p>
      ) : null}
      {text.isRemoved ? (
        <Alert tone="warning">
          <AlertDescription>
            The content of this Approval was removed. Nobody can see what it
            permits, so you cannot approve it.
          </AlertDescription>
        </Alert>
      ) : (
        <ApprovalTextView
          card={card}
          text={text}
          isOpen={guard.itemId === card.approvalId && guard.isTextOpen}
          onOpen={onOpenText}
          workspaceSlug={workspaceSlug}
          requester={requester}
          headingLevel={place === "home" ? "h3" : "h4"}
          title={
            controls.approve
              ? "You approve exactly this"
              : isOpen
                ? "This Approval permits exactly this"
                : "This Approval was about this"
          }
        />
      )}
      {controls.decline || note !== "" ? (
        <Field>
          <FieldLabel>
            {controls.ask || !controls.decline
              ? `Note or question for ${requester}`
              : `Note for ${requester}`}
          </FieldLabel>
          <Textarea
            ref={noteRef}
            value={note}
            readOnly={!controls.decline || isBusy || unresolved !== null}
            onChange={(event) => {
              setNote(event.target.value);
              press.setHint(null);
            }}
          />
        </Field>
      ) : null}
      <div ref={press.placeRef} className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {controls.approve ? (
            <Button
              size="lg"
              className={BUTTON_CLASS}
              data-decision="approve"
              aria-describedby={readinessId}
              disabled={!canPress || !mayApprove(guard, card.approvalId, text)}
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
          {controls.ask ? (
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
          {controls.cancel ? (
            <ConfirmAction
              label="Cancel Approval"
              disabled={isBusy}
              onConfirm={cancel}
            />
          ) : null}
        </div>
        {controls.decline ? (
          <p
            ref={press.readinessRef}
            id={readinessId}
            tabIndex={-1}
            aria-live={place === "chat" && !hasFocus ? "off" : "polite"}
            data-testid="approval-readiness"
            className="text-xs text-ink-secondary [overflow-wrap:anywhere]"
          >
            {press.hint ?? describeReadiness(card, text, guard, draft)}
          </p>
        ) : null}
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
      {place === "home" && controls.decline ? (
        <KeysHint first={controls.approve ? "Approve" : null} hasDecline />
      ) : null}
    </Frame>
  );
}
