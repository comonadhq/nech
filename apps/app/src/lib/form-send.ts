import {
  hasNoAnswer,
  provesNothingArrived,
  type GuestSendFailure,
} from "./guest-notices";
import { createSendOnce } from "./send-once";

export type FormSendResult =
  | { readonly ok: true; readonly isClosedCopy?: boolean }
  | (GuestSendFailure & { readonly ok: false; readonly hasEnded: boolean });

export type FormSendOutcome =
  | { readonly kind: "sent" }
  | {
      readonly kind: "unclear" | "refused";
      readonly failure: GuestSendFailure & { readonly hasEnded: boolean };
      readonly hadNoAnswerBefore: boolean;
    };

export interface FormSender {
  readonly send: (
    content: string,
    sendWith: (idempotencyKey: string) => Promise<FormSendResult>,
  ) => Promise<FormSendOutcome>;
  readonly forget: () => void;
}

export function createFormSender(newKey: () => string): FormSender {
  const once = createSendOnce(newKey);
  const unclear = new Set<string>();
  return {
    send: async (content, sendWith) => {
      const first = await once.send(content, sendWith);
      const result =
        first.ok && first.isClosedCopy === true
          ? await once.send(content, sendWith)
          : first;
      if (result.ok || provesNothingArrived(result)) unclear.delete(content);
      if (result.ok) return { kind: "sent" };
      const hadNoAnswerBefore = unclear.has(content);
      if (hasNoAnswer(result)) unclear.add(content);
      return {
        kind: unclear.has(content) ? "unclear" : "refused",
        failure: result,
        hadNoAnswerBefore,
      };
    },
    forget: () => {
      once.forget();
      unclear.clear();
    },
  };
}
