export type SendResult =
  { readonly ok: true } | { readonly ok: false; readonly code: string };

export interface SendOnce {
  readonly send: <T extends SendResult>(
    content: string,
    sendWith: (idempotencyKey: string) => Promise<T>,
    caller?: AbortSignal,
  ) => Promise<T>;
  readonly forget: () => void;
}

export function createSendOnce(newKey: () => string): SendOnce {
  const unanswered = new Map<string, string>();
  return {
    send: async (content, sendWith, caller) => {
      const key = unanswered.get(content) ?? newKey();
      unanswered.set(content, key);
      const result = await sendWith(key);
      const isSettled = result.ok
        ? caller?.aborted !== true
        : result.code === "IDEMPOTENCY_CONFLICT";
      if (isSettled && unanswered.get(content) === key)
        unanswered.delete(content);
      return result;
    },
    forget: () => unanswered.clear(),
  };
}
