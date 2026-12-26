"use client";

import type { DecidePendingAnswerInputDto } from "@nech/contracts";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";
import { mayDecide } from "../../lib/decision-guard";
import type { NotDecided } from "../../lib/decision-news";
import { EMPTY_HELD_DRAFT, type HeldDraft } from "../../lib/held-draft";
import type { ItemMemory } from "../../lib/item-memory";
import { isAmbiguousSubmissionStatus } from "../../lib/m4-client-model";
import { useDecisionGuard } from "../use-decision-guard";
import { useItemDraft } from "../use-item-draft";
import { usePressCheck } from "../use-press-check";
import { submitAnswerDecision } from "./pending-answers-api";
import type { PendingItem, PendingWords } from "./pending-item";

type Decision = DecidePendingAnswerInputDto["decision"];
export type LastingYes = DecidePendingAnswerInputDto["always"];

export function useHeldDecision({
  pending: { item },
  words,
  isWaiting,
  workspaceSlug,
  memory,
  onDecided,
  onNotDecided,
  onStale,
}: {
  readonly pending: PendingItem;
  readonly words: PendingWords;
  readonly isWaiting: boolean;
  readonly workspaceSlug: string;
  readonly memory: ItemMemory<HeldDraft> | undefined;
  readonly onDecided: (text: string) => void;
  readonly onNotDecided?: ((news: NotDecided) => void) | undefined;
  readonly onStale: () => void;
}) {
  const { draft, read, write, forget } = useItemDraft(
    memory,
    item.id,
    EMPTY_HELD_DRAFT,
  );
  const [firstKey, setFirstKey] = React.useState(item.seenKey);
  const [always, setAlways] = React.useState<LastingYes>();
  const [result, setResult] = React.useState<{
    readonly words: string;
    readonly text: string | null;
  } | null>(null);
  const readKey = draft.readKey ?? firstKey;
  const hasNewReaders = readKey !== item.seenKey;
  React.useEffect(() => {
    if (hasNewReaders) setAlways(undefined);
  }, [hasNewReaders]);

  const choiceId = `${item.id}:${readKey}:${item.seenKey}`;
  const { guard, tellGuard } = useDecisionGuard(choiceId);
  const isSending = draft.sending !== null;
  const isLocked = isSending || draft.unresolved !== null;
  const isOpen = result === null && (isWaiting || isLocked);
  const press = usePressCheck(isOpen);

  const end = (endWords: string) => {
    setResult({ words: endWords, text: read().text });
    forget();
  };
  const tellNotDecided = (refusal: string | null) =>
    onNotDecided?.({ itemName: words.title, refusal });
  const { mutate } = useMutation({
    mutationFn: (body: DecidePendingAnswerInputDto) =>
      submitAnswerDecision(workspaceSlug, body),
    onSuccess: (outcome, body) => {
      tellGuard("answered");
      if (outcome.ok) {
        const done = words.result(outcome.data);
        end(done);
        onDecided(done);
        return;
      }
      if (isAmbiguousSubmissionStatus(outcome.status)) {
        write({ ...read(), sending: null, unresolved: body });
        tellNotDecided(null);
        return;
      }
      const { code } = outcome;
      const text = words.refusal(code, outcome.status);
      if (code === "INVALID_TRANSITION") end(text);
      else write({ ...read(), sending: null, refused: { code, text } });
      tellNotDecided(text);
      if (code === "INVALID_TRANSITION" || code === "CONFLICT") onStale();
    },
  });

  function send(body: DecidePendingAnswerInputDto) {
    const now = read();
    if (now.sending !== null) return;
    write({ ...now, sending: body, unresolved: null, refused: null });
    mutate(body);
  }

  return {
    draft,
    text: result === null ? draft.text : result.text,
    result: result?.words ?? null,
    always,
    setAlways,
    press,
    isOpen,
    isSending,
    isLocked,
    hasNewReaders,
    isReady: mayDecide(guard, choiceId),
    changeText: (text: string | null) =>
      write({
        ...read(),
        text,
        readKey: text === null ? null : readKey,
      }),
    acceptReaders: () => {
      setFirstKey(item.seenKey);
      if (read().readKey !== null) write({ ...read(), readKey: item.seenKey });
    },
    decide: (decision: Decision, permission: LastingYes = always) => {
      const { text } = read();
      send({
        pendingAnswerId: item.id,
        seenKey: item.seenKey,
        decision,
        ...(decision === "send" && text !== null
          ? { answer: text.trim() }
          : {}),
        ...(decision === "send" && permission !== undefined
          ? { always: permission }
          : {}),
        idempotencyKey: crypto.randomUUID(),
      });
    },
    sendAgain: () => {
      const { unresolved } = read();
      if (unresolved !== null) send(unresolved);
    },
  };
}

export type HeldDecision = ReturnType<typeof useHeldDecision>;
