"use client";

import * as React from "react";
import type { NotDecided } from "../../lib/decision-news";
import type { ItemMemory } from "../../lib/item-memory";
import { isAmbiguousSubmissionStatus } from "../../lib/m4-client-model";
import { describeCreateRefusal, type NewWorkMessage } from "../../lib/new-work";
import {
  describeRefusedAgain,
  canBeStoredAlready,
  startNewWork,
  type NewWorkState,
  type UnsentWork,
} from "../../lib/new-work-state";
import { readApiErrorDto } from "../../lib/shared";
import { createDirectMessage } from "../knowledge/knowledge-api";
import { useItemDraft } from "../use-item-draft";

export type CreateWork = (send: {
  readonly workspaceSlug: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly idempotencyKey: string;
}) => Promise<
  | { readonly ok: true; readonly itemId: string }
  | {
      readonly ok: false;
      readonly status: number | null;
      readonly raw?: unknown;
    }
>;

async function sendWork(
  workspaceSlug: string,
  { message, key }: UnsentWork,
  create: CreateWork,
): ReturnType<CreateWork> {
  const { directMessageWith, payload } = message;
  if (directMessageWith === null)
    return create({ workspaceSlug, payload, idempotencyKey: key });
  const chat = await createDirectMessage({
    workspaceSlug,
    participantId: directMessageWith,
  });
  return chat.ok
    ? create({
        workspaceSlug,
        payload: { conversationId: chat.data, ...payload },
        idempotencyKey: key,
      })
    : chat;
}

export interface NewWork<Draft> {
  readonly draft: Draft;
  readonly isBusy: boolean;
  readonly isUnknown: boolean;
  readonly refusal: string | null;
  readonly change: (next: Partial<Draft>) => void;
  readonly send: (message: NewWorkMessage, title: string) => void;
  readonly sendAgain: () => void;
  readonly discard: () => void;
}

export function useNewWork<Draft>({
  memory,
  draftId,
  empty,
  workspaceSlug,
  create,
  beforeSend,
  repair,
  onSent,
  onNotSent,
  onDiscarded,
}: {
  readonly memory: ItemMemory<NewWorkState<Draft>>;
  readonly draftId: string;
  readonly empty: Draft;
  readonly workspaceSlug: string;
  readonly create: CreateWork;
  readonly beforeSend?: (isAgain: boolean) => Promise<string | null>;
  readonly repair?: (raw: unknown, draft: Draft) => Promise<Draft | null>;
  readonly onSent: (itemId: string, title: string) => void;
  readonly onNotSent: (news: NotDecided) => void;
  readonly onDiscarded: (bringBack: () => boolean) => void;
}): NewWork<Draft> {
  const start = React.useMemo(() => startNewWork(empty), [empty]);
  const {
    draft: state,
    read,
    write,
    forget,
  } = useItemDraft(memory, draftId, start);

  async function send(unsent: UnsentWork) {
    const before = read();
    if (before.sending !== null) return;
    const isAgain = before.unresolved !== null;
    write({ ...startNewWork(before.draft), sending: unsent });
    const keepNotSent = (
      refusal: string | null,
      unresolved: UnsentWork | null,
    ) => {
      write({ ...startNewWork(read().draft), unresolved, refusal });
      onNotSent({ itemName: unsent.title, refusal });
    };
    const reason = (await beforeSend?.(isAgain)) ?? null;
    if (reason !== null) {
      keepNotSent(reason, isAgain ? unsent : null);
      return;
    }
    const result = await sendWork(workspaceSlug, unsent, create);
    if (result.ok) {
      forget();
      onSent(result.itemId, unsent.title);
      return;
    }
    const status = result.status ?? 0;
    const code = readApiErrorDto(result.raw)?.code ?? null;
    if (isAmbiguousSubmissionStatus(result.status)) {
      keepNotSent(null, unsent);
      return;
    }
    if (canBeStoredAlready(isAgain, code)) {
      keepNotSent(describeRefusedAgain(status), unsent);
      return;
    }
    const repaired = (await repair?.(result.raw, read().draft)) ?? null;
    if (repaired !== null) {
      write(startNewWork(repaired));
      onNotSent({ itemName: unsent.title, refusal: "Look at the facts." });
      return;
    }
    keepNotSent(describeCreateRefusal(status, code), null);
  }

  return {
    draft: state.draft,
    isBusy: state.sending !== null,
    isUnknown: state.unresolved !== null,
    refusal: state.refusal,
    change: (next) => {
      const { draft, sending, unresolved } = read();
      if (sending === null && unresolved === null)
        write(startNewWork({ ...draft, ...next }));
    },
    send: (message, title) =>
      void send({ message, title, key: crypto.randomUUID() }),
    sendAgain: () => {
      const { unresolved } = read();
      if (unresolved !== null) void send(unresolved);
    },
    discard: () => {
      const discarded = read();
      forget();
      onDiscarded(() => {
        if (JSON.stringify(read().draft) !== JSON.stringify(empty))
          return false;
        write(discarded);
        return true;
      });
    },
  };
}
