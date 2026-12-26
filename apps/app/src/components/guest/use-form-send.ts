"use client";

import * as React from "react";
import { createSendOnce } from "../../lib/send-once";

export type FormSendResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: string;
      readonly notice: string | null;
    };

export function useFormSend(
  content: string | null,
  isEmpty = content === null,
): {
  readonly notice: string | null;
  readonly send: (
    sendWith: (idempotencyKey: string) => Promise<FormSendResult>,
  ) => Promise<boolean>;
} {
  const [once] = React.useState(() =>
    createSendOnce(() => crypto.randomUUID()),
  );
  const [failed, setFailed] = React.useState<{
    readonly content: string;
    readonly notice: string | null;
  } | null>(null);
  React.useEffect(() => {
    if (!isEmpty) return;
    once.forget();
    setFailed(null);
  }, [isEmpty, once]);
  return {
    notice:
      failed !== null && failed.content === content ? failed.notice : null,
    send: async (sendWith) => {
      if (content === null) return false;
      setFailed(null);
      const result = await once.send(content, sendWith);
      if (!result.ok) setFailed({ content, notice: result.notice });
      return result.ok;
    },
  };
}
