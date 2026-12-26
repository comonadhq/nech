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
  type ApprovalCardView,
  type DecisionDraft,
  type DecisionPayload,
} from "../../lib/approvals-model";
import { mayDecide, type DecisionGuard } from "../../lib/decision-guard";
import { APPROVAL_WORDS, formatExpiry } from "../../lib/item-words";
import { nameWhoLeft, startSentence } from "../../lib/participant-name";
import { formatUtcDateTime } from "../../lib/shared";
import { usePressCheck } from "../use-press-check";
import { KeysHint } from "../keys-hint";
import { ApprovalDecision } from "./approval-decision";
import { ApprovalQuestion } from "./approval-question";
import { ApprovalTalkView } from "./approval-talk-view";
import { ApprovalTextView } from "./approval-text-view";
import { useSeenEnd } from "./use-seen-end";

export interface ApprovalContentProps {
  readonly view: ApprovalCardView | undefined;
  readonly text: ApprovalText | undefined;
  readonly viewer: string;
  readonly nameOf: (participantId: string) => string;
  readonly nowMs: number | null;
  readonly workspaceSlug: string;
  readonly place: "home" | "work" | "chat";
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
  readonly onMoveText: () => void;
  readonly setNote: (note: string) => void;
  readonly decide: (decision: DecisionPayload["decision"]) => void;
  readonly sendAgain: () => void;
  readonly cancel: () => void;
  readonly load: () => void;
  readonly frame?: ApprovalFrame | undefined;
}

export type ApprovalFrame = (
  body: React.ReactNode,
  foot: React.ReactNode,
) => React.JSX.Element;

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
  onMoveText,
  setNote,
  decide,
  sendAgain,
  cancel,
  load,
  frame,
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
  const {
    place: endPlace,
    endRef,
    showEnd,
  } = useSeenEnd(
    frame !== undefined && view?.kind === "loaded",
    `${view?.kind === "loaded" ? view.card.approvalId : ""} ${guard.isTextOpen}`,
  );
  const inFrame = (body: React.JSX.Element) =>
    frame === undefined ? body : frame(body, null);

  if (view?.kind === "unavailable") {
    return inFrame(<p>This Approval is no longer available.</p>);
  }
  const card = view?.card;
  if (card === undefined || text === undefined) {
    return inFrame(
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
      </Card>,
    );
  }
  const words = APPROVAL_WORDS[card.status];
  const requester = nameOf(card.requesterParticipantId);
  const isOpenState =
    card.status === "pending" || card.status === "clarification_requested";
  const isOpen = isOpenState && !isClosed;
  const isInPane = place !== "chat";
  const Frame = isInPane ? "div" : Card;

  const decision = (
    <ApprovalDecision
      card={card}
      text={text}
      controls={controls}
      guard={guard}
      draft={draft}
      endPlace={endPlace}
      isInFoot={frame !== undefined}
      isQuiet={place === "chat" && !hasFocus}
      hasReadFailed={hasReadFailed}
      press={press}
      noteRef={noteRef}
      readinessId={readinessId}
      decide={decide}
      sendAgain={sendAgain}
      cancel={cancel}
      load={load}
      onShowRest={() => {
        showEnd();
        onMoveText();
      }}
    />
  );
  const hasDecision =
    Object.values(controls).includes(true) ||
    unresolved !== null ||
    notice !== null ||
    hasReadFailed;
  const body = (
    <Frame
      className={`space-y-4 text-ink [overflow-wrap:anywhere] ${isInPane ? "" : "p-4"}`}
      onFocus={() => setHasFocus(true)}
    >
      {isInPane ? (
        isOpen || place === "work" ? null : (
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
          endRef={endRef}
          hasActionInTitle={!isInPane}
          headingLevel={isInPane ? "h3" : "h4"}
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
      {controls.ask ? (
        <ApprovalQuestion
          note={note}
          noteRef={noteRef}
          canPress={
            mayDecide(guard, card.approvalId) && !isBusy && unresolved === null
          }
          onAsk={() => decide("request_clarification")}
        />
      ) : null}
      {frame === undefined ? decision : null}
      {isInPane && controls.decline ? (
        <KeysHint first={controls.approve ? "Approve" : null} hasDecline />
      ) : null}
    </Frame>
  );
  return frame === undefined
    ? body
    : frame(body, hasDecision ? decision : null);
}
