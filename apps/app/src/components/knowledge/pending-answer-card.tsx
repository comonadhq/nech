"use client";

import type { DecidePendingAnswerInputDto } from "@nech/contracts";
import { Alert, Button } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";
import { showHiddenCharacters } from "../../lib/approval-text";
import { mayDecide } from "../../lib/decision-guard";
import { isAmbiguousSubmissionStatus } from "../../lib/m4-client-model";
import { DecisionNotice } from "../decision-notice";
import { useDecisionGuard } from "../use-decision-guard";
import { usePressCheck } from "../use-press-check";
import { Check, TextField } from "../workspace-chrome";
import { PendingAnswerFacts } from "./pending-answer-facts";
import {
  agentOf,
  blockerText,
  countCharacters,
  limitsOf,
  MAX_ANSWER_CHARACTERS,
  reachInChat,
  reachInWorkspace,
} from "./pending-answer-text";
import { submitAnswerDecision } from "./pending-answers-api";
import { wordsOf, type PendingItem } from "./pending-item";

export function PendingAnswerCard({
  pending,
  isWaiting,
  workspace,
  onDecided,
  onStale,
}: {
  readonly pending: PendingItem;
  readonly isWaiting: boolean;
  readonly workspace: { readonly slug: string; readonly name: string };
  readonly onDecided: () => void;
  readonly onStale: () => void;
}): React.JSX.Element {
  const { item } = pending;
  const words = wordsOf(pending);
  const isMessage = pending.kind === "message";
  const [draft, setDraft] = React.useState<string | null>(null);
  const [always, setAlways] =
    React.useState<DecidePendingAnswerInputDto["always"]>();
  const [readKey, setReadKey] = React.useState(item.seenKey);
  const [unsent, setUnsent] =
    React.useState<DecidePendingAnswerInputDto | null>(null);
  const [refused, setRefused] = React.useState<{
    readonly code: string | null;
    readonly text: string;
  } | null>(null);
  const [result, setResult] = React.useState<string | null>(null);
  const resultRef = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();
  const readinessId = React.useId();
  const agentName = agentOf(item);
  const limits = pending.kind === "answer" ? limitsOf(pending.item) : null;
  const inChat = reachInChat(item, workspace.name);
  const blocker = blockerText(item);
  const hasNewReaders = readKey !== item.seenKey;
  const length = countCharacters(draft ?? "");
  const draftWithMarks = draft === null ? null : showHiddenCharacters(draft);
  const isTooLong = length > MAX_ANSWER_CHARACTERS;

  const choiceId = `${item.id}:${readKey}:${item.seenKey}`;
  const { guard, tellGuard } = useDecisionGuard(choiceId);
  const isReady = mayDecide(guard, choiceId);

  React.useEffect(() => {
    if (hasNewReaders) setAlways(undefined);
  }, [hasNewReaders]);
  React.useEffect(() => {
    if (result !== null) resultRef.current?.focus();
  }, [result]);

  const finish = (words: string) => {
    setResult(words);
    onDecided();
  };
  const sending = useMutation({
    mutationFn: (body: DecidePendingAnswerInputDto) =>
      submitAnswerDecision(workspace.slug, body),
    onMutate: () => {
      setRefused(null);
      setUnsent(null);
    },
    onSuccess: (outcome, body) => {
      tellGuard("answered");
      if (outcome.ok) return finish(words.result(outcome.data));
      if (isAmbiguousSubmissionStatus(outcome.status)) return setUnsent(body);
      const reason = words.refusal(outcome.code, outcome.status);
      if (outcome.code === "INVALID_TRANSITION") return finish(reason);
      setRefused({ code: outcome.code, text: reason });
      if (outcome.code === "CONFLICT") onStale();
    },
  });
  const isLocked = sending.isPending || unsent !== null;
  const hasEnded = !isWaiting && !isLocked && result === null;
  const isOpen = result === null && !hasEnded;
  const press = usePressCheck(isOpen);
  const canPress = isReady && !isLocked && !hasNewReaders;
  const canSend =
    canPress && blocker === null && !isTooLong && draft?.trim() !== "";
  const nameButton = (label: string) => `${label}: ${words.title}`;

  function decide(
    event: { readonly detail: number },
    decision: DecidePendingAnswerInputDto["decision"],
    permission = always,
  ) {
    if (!press.isMeant(event)) return;
    sending.mutate({
      pendingAnswerId: item.id,
      seenKey: item.seenKey,
      decision,
      ...(decision === "send" && draft !== null
        ? { answer: draft.trim() }
        : {}),
      ...(decision === "send" && permission !== undefined
        ? { always: permission }
        : {}),
      idempotencyKey: crypto.randomUUID(),
    });
  }

  return (
    <article
      aria-labelledby={titleId}
      data-testid="pending-answer"
      className="space-y-4 rounded-xl border border-edge bg-surface p-5"
    >
      <div className="space-y-1 [overflow-wrap:anywhere]">
        <p className="text-sm text-ink-muted">{words.place}</p>
        <h3 id={titleId} className="font-medium">
          {words.title}
        </h3>
        {words.details.map((detail) => (
          <p key={detail} className="text-sm">
            {detail}
          </p>
        ))}
        {words.askerText === null ? null : (
          <blockquote className="border-l-2 border-edge pl-3 text-sm whitespace-pre-wrap">
            {words.askerText}
          </blockquote>
        )}
      </div>
      {words.newerText === null ? null : (
        <Alert tone="warning">{words.newerText}</Alert>
      )}
      {draft === null ? (
        <p className="border-l-2 border-accent bg-surface-subtle p-4 text-lg font-medium whitespace-pre-wrap [overflow-wrap:anywhere]">
          {showHiddenCharacters(words.text)}
        </p>
      ) : (
        <div className="space-y-1">
          <TextField
            label={`Your text in place of the text of ${agentName}`}
            multiline
            value={draft}
            isReadOnly={isLocked || !isOpen}
            onChange={setDraft}
          />
          <p className="text-sm text-ink-muted">{words.afterTheChange}</p>
          {draftWithMarks === draft ? null : (
            <div className="space-y-1">
              <p className="text-sm">
                This text has characters that nobody can see. Here they show
                their number:
              </p>
              <p className="border-l-2 border-edge pl-3 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
                {draftWithMarks}
              </p>
            </div>
          )}
        </div>
      )}
      {limits === null || draft !== null ? null : (
        <p className="text-sm">{limits}</p>
      )}
      <PendingAnswerFacts pending={pending} isChanged={draft !== null} />
      {isOpen ? (
        <>
          <div className="space-y-2">
            {inChat === null || blocker !== null || isMessage ? null : (
              <Check
                label={`Always answer ${inChat}`}
                checked={always === "chat"}
                disabled={isLocked || hasNewReaders}
                onChange={(isOn) => setAlways(isOn ? "chat" : undefined)}
              />
            )}
            {item.mayPermitWorkspace && blocker === null && !isMessage ? (
              <Check
                label={`Always answer ${reachInWorkspace(workspace.name)}`}
                checked={always === "workspace"}
                disabled={isLocked || hasNewReaders}
                onChange={(isOn) => setAlways(isOn ? "workspace" : undefined)}
              />
            ) : null}
          </div>
          <div ref={press.placeRef} className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button
                aria-label={nameButton(words.sendLabel)}
                aria-describedby={readinessId}
                data-decision="send-answer"
                disabled={!canSend}
                onClick={(event) => decide(event, "send")}
              >
                {words.sendLabel}
              </Button>
              <Button
                variant="secondary"
                aria-label={nameButton(
                  draft === null ? "Change it" : "Undo the change",
                )}
                disabled={isLocked}
                onClick={() => setDraft(draft === null ? words.text : null)}
              >
                {draft === null ? "Change it" : "Undo the change"}
              </Button>
              <Button
                variant="ghost"
                aria-label={nameButton("Do not send")}
                aria-describedby={readinessId}
                data-decision="keep-answer"
                disabled={!canPress}
                onClick={(event) => decide(event, "refuse")}
              >
                Do not send
              </Button>
            </div>
            {inChat === null || !isMessage ? null : (
              <div className="space-y-1">
                <Button
                  variant="secondary"
                  aria-label={nameButton("Send, and do not ask me again here")}
                  aria-describedby={readinessId}
                  data-decision="send-always"
                  className="h-auto whitespace-normal"
                  disabled={!canSend}
                  onClick={(event) => decide(event, "send", "chat")}
                >
                  Send, and do not ask me again here
                </Button>
                <p className="text-sm text-ink-muted">
                  {agentName} then answers {inChat} without you. You can end
                  this on the page of {agentName}.
                </p>
              </div>
            )}
            <p className="text-sm text-ink-muted">
              {words.afterRefusal(refused?.code ?? null)}
            </p>
            {always === undefined ? null : (
              <p className="text-sm text-ink-muted">
                {agentName} then answers these questions without you. You can
                end this on the page of {agentName}.
              </p>
            )}
            <p
              ref={press.readinessRef}
              id={readinessId}
              tabIndex={-1}
              aria-live="polite"
              data-testid="answer-readiness"
              className="text-sm text-ink-muted"
            >
              {sending.isPending
                ? "Your decision is on its way."
                : isTooLong
                  ? `This text has ${length.toLocaleString("en-GB")} characters. Nech takes ${MAX_ANSWER_CHARACTERS.toLocaleString("en-GB")} at most.`
                  : press.hint}
            </p>
            <DecisionNotice
              isUnknown={unsent !== null}
              refusal={refused?.text ?? null}
              canSend={isReady && !sending.isPending}
              again={words.tryAgain(unsent?.decision ?? "send")}
              onSendAgain={(event) => {
                if (unsent !== null && press.isMeant(event))
                  sending.mutate(unsent);
              }}
            >
              {hasNewReaders && unsent === null ? (
                <Alert tone="warning">
                  <p>
                    The people who can read this chat changed. Look at “Read
                    by”.
                  </p>
                  <Button
                    variant="secondary"
                    className="mt-2"
                    disabled={!isReady}
                    onClick={(event) => {
                      if (!press.isMeant(event)) return;
                      setReadKey(item.seenKey);
                      press.readinessRef.current?.focus();
                    }}
                  >
                    These readers are right
                  </Button>
                </Alert>
              ) : null}
            </DecisionNotice>
          </div>
        </>
      ) : (
        <div ref={resultRef} tabIndex={-1}>
          <Alert tone="info">{result ?? words.noLongerWaits}</Alert>
        </div>
      )}
    </article>
  );
}
