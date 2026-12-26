"use client";

import { Alert, Button, CompactButton } from "@nech/ui";
import * as React from "react";
import { describeButtons, doButtonsShow } from "../../lib/decision-guard";
import { maySendAfter, type FilesLook } from "../../lib/held-files";
import type { SeenEnd } from "../approvals/use-seen-end";
import { DecisionNotice } from "../decision-notice";
import { countCharacters, MAX_ANSWER_CHARACTERS } from "./pending-answer-text";
import type { PendingWords } from "./pending-item";
import type { HeldDecision } from "./use-held-decision";

const FOOT_BUTTON =
  "h-auto min-h-10 whitespace-normal [overflow-wrap:anywhere]";

function describeReadiness(
  { isSending, text, hint, isReady, hasNewReaders }: HeldDecision,
  filesLook: FilesLook,
  {
    isInFoot,
    hasMoreBelow,
    canSendAtAll,
    canRefuse,
  }: Readonly<
    Record<"isInFoot" | "hasMoreBelow" | "canSendAtAll" | "canRefuse", boolean>
  >,
): string {
  if (isSending) return "Your decision is on its way.";
  if (!canRefuse) return "Nobody can decide this now.";
  if (!canSendAtAll) return hint ?? "You can only select “Do not send”.";
  const length = countCharacters(text ?? "");
  if (length > MAX_ANSWER_CHARACTERS)
    return `This text has ${length.toLocaleString("en-GB")} characters. Nech takes ${MAX_ANSWER_CHARACTERS.toLocaleString("en-GB")} at most.`;
  if (hint !== null) return hint;
  if (text?.trim() === "") return "Write your text first.";
  if (hasMoreBelow) return "There is more below.";
  if (filesLook.kind !== "free") return filesLook.words;
  return isInFoot && !hasNewReaders ? describeButtons(isReady) : "";
}

export function PendingAnswerFoot({
  decision,
  words,
  isInFoot,
  isReadOnly,
  canRefuse,
  seenEnd,
  filesLook,
  mayAskNoMore,
  onChangeText,
}: {
  readonly decision: HeldDecision;
  readonly words: PendingWords;
  readonly isInFoot: boolean;
  readonly isReadOnly: boolean;
  readonly canRefuse: boolean;
  readonly seenEnd: SeenEnd;
  readonly filesLook: FilesLook;
  readonly mayAskNoMore: boolean;
  readonly onChangeText: () => void;
}): React.JSX.Element {
  const { draft, text, press, isLocked, isReady, hasNewReaders, isSending } =
    decision;
  const readinessId = React.useId();
  const hasMoreBelow =
    seenEnd.place === "below" && !isLocked && filesLook.kind !== "list";
  const canSendAtAll = !isReadOnly && words.blocker === null;
  const readiness = describeReadiness(decision, filesLook, {
    isInFoot,
    hasMoreBelow,
    canSendAtAll,
    canRefuse,
  });
  const canPress = isReady && !isLocked && !hasNewReaders;
  const canSend =
    canPress &&
    canSendAtAll &&
    seenEnd.place === "seen" &&
    maySendAfter(filesLook) &&
    (text === null ||
      (text.trim() !== "" && countCharacters(text) <= MAX_ANSWER_CHARACTERS));
  const look = isInFoot
    ? ({ size: "lg", className: FOOT_BUTTON } as const)
    : {};
  const nameOf = (label: string) =>
    isInFoot ? {} : { "aria-label": `${label}: ${words.title}` };
  const startChange = words.text === "" ? "Add a text" : "Change it";
  const change = text === null ? startChange : "Undo the change";
  const askNoMore = "Send, and do not ask me again here";
  const line = (
    <div
      className={
        readiness === "" || doButtonsShow(readiness)
          ? "sr-only"
          : "flex items-center gap-3"
      }
    >
      <p
        ref={press.readinessRef}
        id={readinessId}
        tabIndex={-1}
        aria-live="polite"
        data-testid="answer-readiness"
        className="min-w-0 flex-1 text-xs text-ink-secondary [overflow-wrap:anywhere]"
      >
        {readiness}
      </p>
      {hasMoreBelow ? (
        <CompactButton
          variant="secondary"
          data-decision="show-rest"
          onClick={() => {
            seenEnd.showEnd();
            press.readinessRef.current?.focus({ preventScroll: true });
          }}
        >
          Show the rest
        </CompactButton>
      ) : null}
    </div>
  );
  return (
    <div className="relative flex flex-col gap-2">
      {isInFoot ? line : null}
      <div
        ref={press.placeRef}
        className={isInFoot ? "flex flex-col gap-2" : "space-y-3"}
      >
        <div className="flex flex-wrap gap-2">
          <Button
            {...look}
            {...nameOf(words.sendLabel)}
            aria-describedby={readinessId}
            data-decision="approve"
            disabled={!canSend}
            onClick={(event) => {
              if (press.isMeant(event)) decision.decide("send");
            }}
          >
            {words.sendLabel}
          </Button>
          <Button
            {...look}
            {...nameOf(change)}
            variant="secondary"
            disabled={isLocked}
            onClick={(event) => {
              if (!press.isMeant(event)) return;
              if (text === null) onChangeText();
              else decision.changeText(null);
            }}
          >
            {change}
          </Button>
          <Button
            {...look}
            {...nameOf("Do not send")}
            variant={isInFoot ? "secondary" : "ghost"}
            aria-describedby={readinessId}
            data-decision="decline"
            disabled={!canPress || !canRefuse}
            onClick={(event) => {
              if (press.isMeant(event)) decision.decide("refuse");
            }}
          >
            Do not send
          </Button>
          {mayAskNoMore ? (
            <Button
              {...look}
              {...nameOf(askNoMore)}
              variant="secondary"
              aria-describedby={readinessId}
              data-decision="approve-always"
              disabled={!canSend}
              onClick={(event) => {
                if (press.isMeant(event)) decision.decide("send", "chat");
              }}
            >
              {askNoMore}
            </Button>
          ) : null}
        </div>
        {isInFoot ? null : line}
        <DecisionNotice
          isUnknown={draft.unresolved !== null}
          refusal={draft.refused?.text ?? null}
          canSend={isReady && !isSending}
          again={words.tryAgain(draft.unresolved?.decision ?? "send")}
          onSendAgain={(event) => {
            if (press.isMeant(event)) decision.sendAgain();
          }}
        >
          {hasNewReaders && draft.unresolved === null ? (
            <Alert tone="warning">
              <p>
                The people who can read this chat changed. Look at “Read by”.
              </p>
              <Button
                variant="secondary"
                className="mt-2"
                disabled={!isReady}
                onClick={(event) => {
                  if (!press.isMeant(event)) return;
                  decision.acceptReaders();
                  press.readinessRef.current?.focus();
                }}
              >
                These readers are right
              </Button>
            </Alert>
          ) : null}
        </DecisionNotice>
      </div>
    </div>
  );
}
