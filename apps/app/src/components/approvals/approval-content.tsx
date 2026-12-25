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
import type { ApprovalTalk } from "../../lib/approval-talk";
import {
  showHiddenCharacters,
  type ApprovalText,
} from "../../lib/approval-text";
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
import { APPROVAL_WORDS, formatExpiry } from "../../lib/item-words";
import { formatUtcDateTime } from "../../lib/shared";
import { useSteadyPress } from "../use-steady-press";
import { ConfirmAction } from "../workspace-chrome";
import { ApprovalTextView } from "./approval-text-view";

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
    ? "The buttons work now."
    : "Show all of the text before you approve.";
}

function Talk({ talk }: { readonly talk: ApprovalTalk }): React.JSX.Element {
  return (
    <div className="space-y-2 rounded-lg border border-accent/25 bg-accent-subtle px-4 py-3 text-sm text-ink">
      <p>{talk.state}</p>
      {(
        [
          ["Question", talk.question],
          ["Answer", talk.answer],
        ] as const
      ).map(([label, text]) =>
        text === null ? null : (
          <p
            key={label}
            className="whitespace-pre-wrap [overflow-wrap:anywhere]"
          >
            <span className="font-semibold">{label}: </span>
            {showHiddenCharacters(text)}
          </p>
        ),
      )}
    </div>
  );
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
  readonly isCancelling: boolean;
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
  isCancelling,
  onOpenText,
  setNote,
  decide,
  sendAgain,
  cancel,
  load,
}: ApprovalContentProps): React.JSX.Element {
  const noteRef = React.useRef<HTMLTextAreaElement>(null);
  const buttonsRef = React.useRef<HTMLDivElement>(null);
  const noticeRef = React.useRef<HTMLDivElement>(null);
  const [hint, setHint] = React.useState<string | null>(null);
  const [hasFocus, setHasFocus] = React.useState(false);
  const readinessId = React.useId();
  const { note, unresolved, notice } = draft;
  const isBusy = draft.sending !== null || isCancelling;
  const controls =
    view === undefined ? undefined : approvalViewControls(view, viewer);
  const isSteadyPress = useSteadyPress(buttonsRef, {
    isActive: controls?.decline === true,
    countsScroll: place === "chat",
  });
  const noticeKind = unresolved === null ? notice?.kind : "unknown";
  React.useEffect(() => {
    if (noticeKind === undefined || noticeKind === "done") return;
    const { activeElement } = document;
    if (activeElement === null || activeElement === document.body)
      noticeRef.current?.focus();
  }, [noticeKind]);

  if (view?.kind === "unavailable") {
    return <p>This Approval is no longer available.</p>;
  }
  const card = view?.card;
  if (card === undefined || text === undefined || controls === undefined) {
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
  const isOpen =
    card.status === "pending" || card.status === "clarification_requested";
  const canPress =
    mayDecide(guard, card.approvalId) && !isBusy && unresolved === null;
  const canSendAgain =
    !isBusy &&
    (unresolved?.decision === "approve"
      ? mayApprove(guard, card.approvalId, text)
      : mayDecide(guard, card.approvalId));
  const Frame = place === "home" ? "div" : Card;

  function press(
    event: { readonly detail: number },
    decision: DecisionPayload["decision"],
  ) {
    if (!isSteadyPress(event)) {
      setHint("The page moved. Select again.");
      return;
    }
    if (decision === "request_clarification" && note.trim() === "") {
      setHint("Write your question first.");
      noteRef.current?.focus();
      return;
    }
    setHint(null);
    decide(decision);
  }

  return (
    <Frame
      className={`space-y-4 break-words text-ink ${place === "home" ? "" : "p-4"}`}
      onFocus={() => setHasFocus(true)}
    >
      {place === "home" ? (
        isOpen ? null : (
          <p className="flex items-center gap-2 text-sm text-ink-secondary">
            <Badge tone={words.tone}>{words.text}</Badge> This Approval no
            longer waits for you.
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
      {talk === null ? null : <Talk talk={talk} />}
      {talk === null || threadHref === null ? null : (
        <a className="text-sm text-accent underline" href={threadHref}>
          Open the Thread
        </a>
      )}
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
      {controls.decline ? (
        <Field>
          <FieldLabel>Note or question for {requester}</FieldLabel>
          <Textarea
            ref={noteRef}
            value={note}
            maxLength={2000}
            onChange={(event) => {
              setNote(event.target.value);
              setHint(null);
            }}
            disabled={isBusy || unresolved !== null}
          />
        </Field>
      ) : null}
      <div ref={buttonsRef} className="flex flex-wrap gap-2">
        {controls.approve && !text.isRemoved ? (
          <Button
            size="lg"
            className={BUTTON_CLASS}
            data-decision="approve"
            aria-describedby={readinessId}
            disabled={!canPress || !mayApprove(guard, card.approvalId, text)}
            onClick={(event) => press(event, "approve")}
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
            onClick={(event) => press(event, "decline")}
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
            onClick={(event) => press(event, "request_clarification")}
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
          id={readinessId}
          aria-live={place === "chat" && !hasFocus ? "off" : "polite"}
          data-testid="approval-readiness"
          className="text-xs text-ink-secondary [overflow-wrap:anywhere]"
        >
          {draft.sending === null
            ? (hint ?? describeReadiness(card, text, guard))
            : "Your decision is on its way."}
        </p>
      ) : null}
      <div
        ref={noticeRef}
        tabIndex={-1}
        className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        {unresolved === null ? null : (
          <Alert tone="warning">
            <AlertDescription>
              The result is unknown. Send again to finish. The server counts
              your decision only once.
              {hasReadFailed ? " The state of the Approval is not known." : ""}
            </AlertDescription>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="lg"
                data-decision="send-again"
                aria-describedby={readinessId}
                disabled={!canSendAgain}
                onClick={sendAgain}
              >
                Send again
              </Button>
              <Button
                size="lg"
                variant="secondary"
                disabled={isBusy}
                onClick={load}
              >
                Check the state
              </Button>
            </div>
          </Alert>
        )}
        {unresolved !== null || notice === null ? null : (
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
          </Alert>
        )}
        {unresolved === null && hasReadFailed ? (
          <Alert tone="warning">
            <AlertDescription>
              Unable to refresh. Try again.{" "}
              <Button variant="secondary" size="sm" onClick={load}>
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
      </div>
    </Frame>
  );
}
