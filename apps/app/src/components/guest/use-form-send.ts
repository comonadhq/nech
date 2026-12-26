"use client";

import * as React from "react";
import {
  hasNoClearAnswer,
  provesNothingArrived,
  type GuestSendFailure,
} from "../../lib/guest-notices";
import { createSendOnce } from "../../lib/send-once";

export type FormSendResult =
  | { readonly ok: true }
  | (GuestSendFailure & { readonly ok: false; readonly hasEnded: boolean });

export type FormSendOutcome = "sent" | "unclear" | "refused";

export function useFormSend({
  content,
  endsKeysWhenEmpty,
  describe,
}: {
  readonly content: string | null;
  readonly endsKeysWhenEmpty: boolean;
  readonly describe: (
    failure: GuestSendFailure,
    hadNoAnswerBefore: boolean,
  ) => string;
}): {
  readonly notice: string | null;
  readonly send: (
    sendWith: (idempotencyKey: string) => Promise<FormSendResult>,
  ) => Promise<FormSendOutcome>;
} {
  const [once] = React.useState(() =>
    createSendOnce(() => crypto.randomUUID()),
  );
  const unclear = React.useRef(new Set<string>());
  const [failed, setFailed] = React.useState<{
    readonly content: string;
    readonly notice: string;
  } | null>(null);
  const isOver = endsKeysWhenEmpty && content === null;
  React.useEffect(() => {
    if (!isOver) return;
    once.forget();
    unclear.current.clear();
    setFailed(null);
  }, [isOver, once]);
  return {
    notice:
      failed !== null && failed.content === content ? failed.notice : null,
    send: async (sendWith) => {
      if (content === null) return "refused";
      setFailed(null);
      const result = await once.send(content, sendWith);
      if (result.ok) {
        unclear.current.delete(content);
        return "sent";
      }
      const hadNoAnswerBefore = unclear.current.has(content);
      if (!result.hasEnded)
        setFailed({ content, notice: describe(result, hadNoAnswerBefore) });
      if (hasNoClearAnswer(result)) unclear.current.add(content);
      if (provesNothingArrived(result)) unclear.current.delete(content);
      return unclear.current.has(content) ? "unclear" : "refused";
    },
  };
}
