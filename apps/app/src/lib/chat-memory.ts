import {
  EMPTY_OUTBOX,
  nextToSend,
  reduceOutbox,
  type Outbox,
  type OutboxEvent,
} from "./outbox";
import type { PendingSubmission } from "./pending-send";

export interface ChatScope {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly conversationId: string;
}

export interface Draft {
  readonly text: string;
  readonly artefactVersionIds: readonly string[];
}

export type SendOutcome =
  | {
      readonly kind: "sent";
      readonly messageId: string;
      readonly sequence: string;
    }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "signed-out" };

export interface ChatMemoryEffects {
  readonly send: (
    scope: ChatScope,
    submission: PendingSubmission,
  ) => Promise<SendOutcome>;
  readonly showSent: (scope: ChatScope) => Promise<void>;
  readonly leave: () => void;
}

export interface ChatMemory {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getDraft: (scope: ChatScope) => Draft;
  readonly setDraft: (scope: ChatScope, draft: Draft) => void;
  readonly getOutbox: (scope: ChatScope) => Outbox;
  readonly write: (
    scope: ChatScope,
    submission: PendingSubmission,
    afterSequence: string,
  ) => void;
  readonly retry: (scope: ChatScope, key: string) => void;
  readonly remove: (scope: ChatScope, key: string) => void;
  readonly clear: () => void;
}

export const EMPTY_DRAFT: Draft = { text: "", artefactVersionIds: [] };

function keyOf(scope: ChatScope): string {
  return `${scope.workspaceId}:${scope.conversationId}`;
}

export function createChatMemory(effects: ChatMemoryEffects): ChatMemory {
  const listeners = new Set<() => void>();
  let drafts: ReadonlyMap<string, Draft> = new Map();
  let outboxes: ReadonlyMap<string, Outbox> = new Map();
  let person = 0;

  function announce(): void {
    for (const listener of listeners) listener();
  }

  function getOutbox(scope: ChatScope): Outbox {
    return outboxes.get(keyOf(scope)) ?? EMPTY_OUTBOX;
  }

  function apply(scope: ChatScope, event: OutboxEvent): void {
    outboxes = new Map(outboxes).set(
      keyOf(scope),
      reduceOutbox(getOutbox(scope), event),
    );
    announce();
  }

  function clear(): void {
    person += 1;
    drafts = new Map();
    outboxes = new Map();
    announce();
  }

  async function sendWaiting(scope: ChatScope): Promise<void> {
    const sender = person;
    for (
      let next = nextToSend(getOutbox(scope));
      next !== null;
      next = nextToSend(getOutbox(scope))
    ) {
      const { submission } = next;
      const key = submission.idempotencyKey;
      apply(scope, { kind: "send", key });
      const outcome = await effects.send(scope, submission);
      if (person !== sender) return;
      switch (outcome.kind) {
        case "sent":
          apply(scope, {
            kind: "confirm",
            key,
            messageId: outcome.messageId,
            sequence: outcome.sequence,
          });
          void effects.showSent(scope).finally(() => {
            if (person === sender) apply(scope, { kind: "show", key });
          });
          break;
        case "failed":
          apply(scope, { kind: "fail", key, reason: outcome.reason });
          break;
        case "signed-out":
          clear();
          effects.leave();
          return;
        default: {
          const unhandled: never = outcome;
          return unhandled;
        }
      }
    }
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getDraft: (scope) => drafts.get(keyOf(scope)) ?? EMPTY_DRAFT,
    setDraft: (scope, draft) => {
      drafts = new Map(drafts).set(keyOf(scope), draft);
      announce();
    },
    getOutbox,
    write: (scope, submission, afterSequence) => {
      apply(scope, { kind: "write", submission, afterSequence });
      void sendWaiting(scope);
    },
    retry: (scope, key) => {
      apply(scope, { kind: "retry", key });
      void sendWaiting(scope);
    },
    remove: (scope, key) => apply(scope, { kind: "delete", key }),
    clear,
  };
}
