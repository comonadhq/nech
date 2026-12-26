"use client";

import * as React from "react";
import {
  createFormSender,
  type FormSendOutcome,
  type FormSendResult,
} from "../../lib/form-send";
import type { GuestSendFailure } from "../../lib/guest-notices";

export function useFormSend({
  content,
  shown,
  endsKeysWhenEmpty,
  describe,
}: {
  readonly content: string | null;
  readonly shown: string | null;
  readonly endsKeysWhenEmpty: boolean;
  readonly describe: (
    failure: GuestSendFailure,
    hadNoAnswerBefore: boolean,
  ) => string;
}): {
  readonly notice: string | null;
  readonly send: (
    sendWith: (idempotencyKey: string) => Promise<FormSendResult>,
  ) => Promise<FormSendOutcome["kind"]>;
} {
  const [sender] = React.useState(() =>
    createFormSender(() => crypto.randomUUID()),
  );
  const [failed, setFailed] = React.useState<{
    readonly shown: string | null;
    readonly notice: string;
  } | null>(null);
  const isOver = endsKeysWhenEmpty && shown === null;
  React.useEffect(() => {
    if (!isOver) return;
    sender.forget();
    setFailed(null);
  }, [isOver, sender]);
  return {
    notice: failed !== null && failed.shown === shown ? failed.notice : null,
    send: async (sendWith) => {
      if (content === null) return "refused";
      setFailed(null);
      const outcome = await sender.send(content, sendWith);
      if (outcome.kind !== "sent" && !outcome.failure.hasEnded)
        setFailed({
          shown,
          notice: describe(outcome.failure, outcome.hadNoAnswerBefore),
        });
      return outcome.kind;
    },
  };
}
