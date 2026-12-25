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
import type { ApprovalText } from "../../lib/approval-text";
import {
  approvalViewControls,
  type ApprovalCardState,
  type ApprovalCardView,
  type DecisionPayload,
} from "../../lib/approvals-model";
import {
  mayApprove,
  mayDecide,
  type DecisionGuard,
} from "../../lib/decision-guard";
import { APPROVAL_WORDS, formatTimeLeft } from "../../lib/item-words";
import { formatUtcDateTime } from "../../lib/shared";
import { ConfirmAction } from "../workspace-chrome";
import { ApprovalTextView } from "./approval-text-view";
import { startSentence } from "./participant-name";

export interface ApprovalNotice {
  readonly kind: "done" | "changed" | "refused" | "unknown" | "not_read";
  readonly text: string;
}

const BUTTON_CLASS =
  "h-auto min-h-10 whitespace-normal [overflow-wrap:anywhere]";

function describeReadiness(
  card: ApprovalCardState,
  text: ApprovalText,
  guard: DecisionGuard,
): string {
  if (!mayDecide(guard, card.approvalId))
    return "The buttons work in a moment.";
  if (text.isRemoved) return "You can only decline this Approval.";
  return mayApprove(guard, card.approvalId, text)
    ? `You can decide ${card.action} now.`
    : "Show all of the text before you approve.";
}

export interface ApprovalContentProps {
  readonly view: ApprovalCardView | undefined;
  readonly text: ApprovalText | undefined;
  readonly viewer: string;
  readonly nameOf: (participantId: string) => string;
  readonly nowMs: number;
  readonly workspaceSlug: string;
  readonly hasOwnTitle: boolean;
  readonly isAnswered: boolean;
  readonly questionHref: string | null;
  readonly guard: DecisionGuard;
  readonly onOpenText: () => void;
  readonly note: string;
  readonly setNote: (note: string) => void;
  readonly notice: ApprovalNotice | null;
  readonly busy: boolean;
  readonly unresolved: DecisionPayload["decision"] | null;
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
  hasOwnTitle,
  isAnswered,
  questionHref,
  guard,
  onOpenText,
  note,
  setNote,
  notice,
  busy,
  unresolved,
  decide,
  sendAgain,
  cancel,
  load,
}: ApprovalContentProps): React.JSX.Element {
  const noteRef = React.useRef<HTMLTextAreaElement>(null);
  const [asksForNote, setAsksForNote] = React.useState(false);
  const readinessId = React.useId();
  if (view?.kind === "unavailable") {
    return <p>This Approval is no longer available.</p>;
  }
  const card = view?.card;
  if (view === undefined || card === undefined || text === undefined) {
    return (
      <Card className="p-4 text-ink">
        {notice === null ? (
          "Loading approval…"
        ) : (
          <Alert tone="danger">
            <AlertDescription>
              {notice.text}{" "}
              <Button variant="secondary" size="sm" onClick={load}>
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        )}
      </Card>
    );
  }
  const controls = approvalViewControls(view, viewer);
  const words = APPROVAL_WORDS[card.status];
  const requester = nameOf(card.requesterParticipantId);
  const approver = nameOf(card.requiredApproverParticipantId);
  const isOpenForDecision =
    card.status === "pending" || card.status === "clarification_requested";
  const canPress =
    mayDecide(guard, card.approvalId) && !busy && unresolved === null;
  const canSendAgain =
    !busy &&
    (unresolved === "approve"
      ? mayApprove(guard, card.approvalId, text)
      : mayDecide(guard, card.approvalId));
  const hasQuestion = card.status === "clarification_requested";

  const Frame = hasOwnTitle ? Card : "div";
  return (
    <Frame
      className={`space-y-4 break-words text-ink ${hasOwnTitle ? "p-4" : ""}`}
    >
      {hasOwnTitle ? (
        <h3 className="flex flex-wrap items-center gap-2 font-semibold">
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {card.action}
          </span>{" "}
          <Badge tone={words.tone}>{words.text}</Badge>
        </h3>
      ) : null}
      {hasOwnTitle ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-secondary">
          <span>
            From {requester} to {approver}.
          </span>
          {isOpenForDecision ? (
            <time
              dateTime={card.expiresAt}
              title={`${formatUtcDateTime(card.expiresAt)} UTC`}
            >
              Expires {formatTimeLeft(card.expiresAt, nowMs)}.
            </time>
          ) : null}
        </p>
      ) : isOpenForDecision ? null : (
        <p className="flex items-center gap-2 text-sm text-ink-secondary">
          <Badge tone={words.tone}>{words.text}</Badge> This Approval no longer
          waits for you.
        </p>
      )}
      {hasQuestion ? (
        <Alert tone="info">
          <AlertDescription>
            {isAnswered
              ? `${startSentence(requester)} answered the question of ${approver}.`
              : controls.cancel
                ? "Waits for your answer."
                : `Waits for an answer of ${requester}.`}{" "}
            {controls.approve
              ? "You can decide at any time. "
              : controls.cancel
                ? "Answer in the Thread. "
                : null}
            {questionHref === null ? null : (
              <a className="text-accent underline" href={questionHref}>
                Open the Thread
              </a>
            )}
          </AlertDescription>
        </Alert>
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
          title={
            controls.approve
              ? "You approve exactly this"
              : "This Approval permits exactly this"
          }
        />
      )}
      {controls.approve ? (
        <>
          <Field>
            <FieldLabel>Note or question for {requester}</FieldLabel>
            <Textarea
              ref={noteRef}
              value={note}
              maxLength={2000}
              onChange={(event) => {
                setNote(event.target.value);
                setAsksForNote(false);
              }}
              disabled={busy || unresolved !== null}
            />
          </Field>
          <p
            id={readinessId}
            aria-live="polite"
            data-testid="approval-readiness"
            className="text-xs text-ink-secondary"
          >
            {asksForNote
              ? "Write your question first."
              : describeReadiness(card, text, guard)}
          </p>
        </>
      ) : null}
      {notice === null ? null : (
        <Alert
          tone={
            notice.kind === "done"
              ? "success"
              : notice.kind === "refused"
                ? "danger"
                : "warning"
          }
        >
          <AlertDescription>{notice.text}</AlertDescription>
          {notice.kind === "unknown" ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="lg"
                aria-describedby={readinessId}
                disabled={!canSendAgain}
                onClick={sendAgain}
              >
                Send again
              </Button>
              <Button
                size="lg"
                variant="secondary"
                disabled={busy}
                onClick={load}
              >
                Check the state
              </Button>
            </div>
          ) : notice.kind === "not_read" ? (
            <Button
              className="mt-2"
              variant="secondary"
              size="sm"
              onClick={load}
            >
              Try again
            </Button>
          ) : null}
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        {controls.approve && !text.isRemoved ? (
          <Button
            size="lg"
            className={BUTTON_CLASS}
            data-decision="approve"
            aria-describedby={readinessId}
            disabled={!canPress || !mayApprove(guard, card.approvalId, text)}
            onClick={() => decide("approve")}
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
            onClick={() => decide("decline")}
          >
            Decline
          </Button>
        ) : null}
        {controls.requestClarification ? (
          <Button
            size="lg"
            className={BUTTON_CLASS}
            aria-describedby={readinessId}
            disabled={!canPress}
            variant="ghost"
            onClick={() => {
              if (note.trim() === "") {
                setAsksForNote(true);
                noteRef.current?.focus();
              } else decide("request_clarification");
            }}
          >
            Ask a question
          </Button>
        ) : null}
        {controls.cancel ? (
          <ConfirmAction label="Cancel" disabled={busy} onConfirm={cancel} />
        ) : null}
      </div>
    </Frame>
  );
}
