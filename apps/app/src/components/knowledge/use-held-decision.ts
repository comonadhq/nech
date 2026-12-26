"use client";

import type { DecidePendingAnswerInputDto } from "@nech/contracts";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";
import { mayDecide } from "../../lib/decision-guard";
import type { NotDecided } from "../../lib/decision-news";
import {
  acceptHeldReaders,
  changeHeldText,
  EMPTY_HELD_DRAFT,
  findLastingYes,
  readersKeyOf,
  startFromEarlierCard,
  type HeldDraft,
  type LastingYes,
} from "../../lib/held-draft";
import type { ItemMemory } from "../../lib/item-memory";
import { isAmbiguousSubmissionStatus } from "../../lib/m4-client-model";
import { useDecisionGuard } from "../use-decision-guard";
import { useItemDraft } from "../use-item-draft";
import { usePressCheck } from "../use-press-check";
import { submitAnswerDecision } from "./pending-answers-api";
import type { PendingItem, PendingWords } from "./pending-item";

type Decision = DecidePendingAnswerInputDto["decision"];

export function useHeldDecision({
  pending,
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
  const { item } = pending;
  const questionId =
    pending.kind === "answer" ? pending.item.knowledgeRequestId : null;
  const readers = readersKeyOf(item.readers);
  const current = { readKey: item.seenKey, readers };
  const [first] = React.useState<HeldDraft>(() =>
    memory === undefined || memory.read(item.id) !== undefined
      ? EMPTY_HELD_DRAFT
      : startFromEarlierCard(memory.entries(), item.id, questionId, current),
  );
  const { draft, read, write } = useItemDraft(memory, item.id, first);
  const [isOfEarlierCard, setIsOfEarlierCard] = React.useState(
    first.text !== null,
  );
  const [firstRead, setFirstRead] = React.useState(current);
  const [always, setAlways] = React.useState<LastingYes>();
  const readKey = draft.readKey ?? firstRead.readKey;
  const hasNewReaders = readKey !== item.seenKey;
  React.useEffect(() => {
    if (hasNewReaders) setAlways(undefined);
  }, [hasNewReaders]);

  const choiceId = `${item.id}:${readKey}:${item.seenKey}`;
  const { guard, tellGuard } = useDecisionGuard(choiceId);
  const isSending = draft.sending !== null;
  const isLocked = isSending || draft.unresolved !== null;
  const { result } = draft;
  const isOpen = result === null && (isWaiting || isLocked);
  const press = usePressCheck(isOpen);
  const tickPress = usePressCheck(isOpen);

  const end = (endWords: string) =>
    write({
      ...EMPTY_HELD_DRAFT,
      result: { words: endWords, text: read().text },
    });
  const forgetEarlierCards = () => {
    for (const [id, earlier] of memory?.entries() ?? [])
      if (questionId !== null && earlier.questionId === questionId)
        memory?.forget(id);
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
        forgetEarlierCards();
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
    isTextOfEarlierCard: isOfEarlierCard,
    text: result === null ? draft.text : result.text,
    result: result?.words ?? null,
    always: findLastingYes(draft, always),
    setAlways,
    press,
    tickPress,
    hint: press.hint ?? tickPress.hint,
    isOpen,
    isSending,
    isLocked,
    hasNewReaders,
    isReady: mayDecide(guard, choiceId),
    changeText: (text: string | null) => {
      if (text === null) setIsOfEarlierCard(false);
      write(
        changeHeldText(read(), text, {
          readKey,
          readers: draft.readers ?? firstRead.readers,
          seenKey: item.seenKey,
          questionId: text === words.text ? null : questionId,
        }),
      );
    },
    acceptReaders: () => {
      setFirstRead(current);
      write(acceptHeldReaders(read(), item.seenKey, readers));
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
