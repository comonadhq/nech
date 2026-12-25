"use client";

import type { DecidePendingAnswerInputDto } from "@nech/contracts";
import { Alert, Button } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";
import {
  isAmbiguousSubmissionStatus,
  resolveSubmissionKey,
  type PendingSubmissionKey,
} from "../../lib/m4-client-model";
import { formatUtcDateTime } from "../../lib/shared";
import { Check, TextField } from "../workspace-chrome";
import {
  chatOf,
  countCharacters,
  hiddenSourcesOf,
  limitsOf,
  MAX_ANSWER_CHARACTERS,
  nameOf,
  reachInChat,
  reachInWorkspace,
  readersOf,
  refusalText,
  resultText,
  sourceTitle,
  textThatGoesOut,
  whyItWaits,
  type PendingAnswer,
} from "./pending-answer-text";
import { submitAnswerDecision } from "./pending-answers-api";

function AnswerFacts({
  item,
  isChanged,
}: {
  readonly item: PendingAnswer;
  readonly isChanged: boolean;
}): React.JSX.Element {
  const hidden = hiddenSourcesOf(item);
  return (
    <dl className="grid grid-cols-[5rem_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2 [overflow-wrap:anywhere]">
      <dt className="text-sm text-ink-muted">Read by</dt>
      <dd>
        <ul>
          {readersOf(item).map((reader) => (
            <li key={reader}>{reader}</li>
          ))}
        </ul>
      </dd>
      {hidden !== null && !isChanged ? (
        <>
          <dt className="text-sm text-ink-muted">Not shown</dt>
          <dd>{hidden}</dd>
        </>
      ) : null}
      <dt className="text-sm text-ink-muted">Source</dt>
      <dd className="space-y-2">
        {item.sources.length === 0 ? (
          <p>{item.agent.displayName} named no source</p>
        ) : (
          item.sources.map((source, index) => (
            <div key={index}>
              <p>{sourceTitle(source)}</p>
              {source.kind === "message" && source.quote !== null ? (
                <blockquote className="border-l-2 border-edge pl-3 text-sm">
                  {source.quote}
                </blockquote>
              ) : null}
            </div>
          ))
        )}
      </dd>
      <dt className="text-sm text-ink-muted">Ends</dt>
      <dd>{formatUtcDateTime(item.expiresAt)} UTC</dd>
    </dl>
  );
}

export function PendingAnswerCard({
  item,
  workspace,
  onDecided,
  onStale,
}: {
  readonly item: PendingAnswer;
  readonly workspace: { readonly slug: string; readonly name: string };
  readonly onDecided: () => void;
  readonly onStale: () => void;
}): React.JSX.Element {
  const [draft, setDraft] = React.useState<string | null>(null);
  const [always, setAlways] =
    React.useState<DecidePendingAnswerInputDto["always"]>();
  const [readKey, setReadKey] = React.useState(item.seenKey);
  const [refusal, setRefusal] = React.useState("");
  const [result, setResult] = React.useState("");
  const keyRef = React.useRef<PendingSubmissionKey | null>(null);
  const resultRef = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();
  const agentName = item.agent.displayName;
  const text = textThatGoesOut(item);
  const why = whyItWaits(item);
  const limits = limitsOf(item);
  const inChat = reachInChat(item, workspace.name);
  const hasNewReaders = readKey !== item.seenKey;
  const length = countCharacters(draft ?? "");
  const tooLong = length > MAX_ANSWER_CHARACTERS;

  React.useEffect(() => {
    if (hasNewReaders) setAlways(undefined);
  }, [hasNewReaders]);
  React.useEffect(() => {
    if (result !== "") resultRef.current?.focus();
  }, [result]);

  const decision = useMutation({
    mutationFn: async (choice: DecidePendingAnswerInputDto["decision"]) => {
      const body = {
        pendingAnswerId: item.id,
        seenKey: item.seenKey,
        decision: choice,
        ...(choice === "send" && draft !== null
          ? { answer: draft.trim() }
          : {}),
        ...(choice === "send" && always !== undefined ? { always } : {}),
      };
      const submission = resolveSubmissionKey(
        keyRef.current,
        JSON.stringify(body),
        () => crypto.randomUUID(),
      );
      keyRef.current = submission;
      const outcome = await submitAnswerDecision(workspace.slug, {
        ...body,
        idempotencyKey: submission.key,
      });
      if (outcome.ok || !isAmbiguousSubmissionStatus(outcome.status))
        keyRef.current = null;
      return outcome;
    },
    onMutate: () => setRefusal(""),
    onSuccess: (outcome) => {
      if (outcome.ok) {
        setResult(resultText(outcome.data, item.asker));
        onDecided();
        return;
      }
      const reason = refusalText(outcome.code, outcome.message);
      if (outcome.code === "INVALID_TRANSITION") {
        setResult(reason);
        onDecided();
        return;
      }
      setRefusal(reason);
      if (outcome.code === "CONFLICT") onStale();
    },
  });
  const nameButton = (label: string) => `${label}: ${item.question}`;

  return (
    <article
      aria-labelledby={titleId}
      data-testid="pending-answer"
      className="space-y-4 rounded-xl border border-edge bg-surface p-5"
    >
      <div className="space-y-1">
        <p className="text-sm text-ink-muted">
          {nameOf(item.asker)} asks {agentName} in {chatOf(item.chat)}
        </p>
        <h3 id={titleId} className="font-medium">
          {item.question}
        </h3>
        <p className="text-sm">{item.purpose}</p>
        {why === null ? null : <p className="text-sm">{why}</p>}
      </div>
      {draft === null ? (
        <p className="border-l-2 border-accent bg-surface-subtle p-4 text-lg font-medium whitespace-pre-wrap [overflow-wrap:anywhere]">
          {text}
        </p>
      ) : (
        <div className="space-y-1">
          <TextField
            label={`Your text in place of the text of ${agentName}`}
            multiline
            value={draft}
            disabled={result !== ""}
            onChange={setDraft}
          />
          <p className="text-sm text-ink-muted">
            Only this text goes out, with no source.
          </p>
          {tooLong ? (
            <Alert tone="danger">
              This text has {length.toLocaleString("en-GB")} characters. Nech
              takes {MAX_ANSWER_CHARACTERS.toLocaleString("en-GB")} at most.
            </Alert>
          ) : null}
        </div>
      )}
      {limits === null || draft !== null ? null : (
        <p className="text-sm">{limits}</p>
      )}
      <AnswerFacts item={item} isChanged={draft !== null} />
      {result === "" ? (
        <>
          {hasNewReaders ? (
            <Alert tone="warning">
              Other people can read this chat now. Look at “Read by” again.{" "}
              <Button
                variant="secondary"
                onClick={() => setReadKey(item.seenKey)}
              >
                These readers are right
              </Button>
            </Alert>
          ) : null}
          <div className="space-y-2">
            {inChat === null ? null : (
              <Check
                label={`Always answer ${inChat}`}
                checked={always === "chat"}
                disabled={decision.isPending || hasNewReaders}
                onChange={(isOn) => setAlways(isOn ? "chat" : undefined)}
              />
            )}
            {item.mayPermitWorkspace ? (
              <Check
                label={`Always answer ${reachInWorkspace(workspace.name)}`}
                checked={always === "workspace"}
                disabled={decision.isPending || hasNewReaders}
                onChange={(isOn) => setAlways(isOn ? "workspace" : undefined)}
              />
            ) : null}
            {always === undefined ? null : (
              <p className="text-sm text-ink-muted">
                {agentName} then answers these questions without you. You can
                end this on the page of {agentName}.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              aria-label={nameButton("Send answer")}
              disabled={
                decision.isPending ||
                hasNewReaders ||
                tooLong ||
                draft?.trim() === ""
              }
              onClick={() => decision.mutate("send")}
            >
              Send answer
            </Button>
            <Button
              variant="secondary"
              aria-label={nameButton(
                draft === null ? "Change it" : "Undo the change",
              )}
              disabled={decision.isPending}
              onClick={() => setDraft(draft === null ? text : null)}
            >
              {draft === null ? "Change it" : "Undo the change"}
            </Button>
            <Button
              variant="ghost"
              aria-label={nameButton("Do not send")}
              disabled={decision.isPending || hasNewReaders}
              onClick={() => decision.mutate("refuse")}
            >
              Do not send
            </Button>
          </div>
          <p className="text-sm text-ink-muted">
            After “Do not send”, {nameOf(item.asker)} reads that you keep the
            answer, and the question ends.
          </p>
          {refusal ? <Alert tone="danger">{refusal}</Alert> : null}
        </>
      ) : (
        <div ref={resultRef} tabIndex={-1}>
          <Alert tone="info">{result}</Alert>
        </div>
      )}
    </article>
  );
}
