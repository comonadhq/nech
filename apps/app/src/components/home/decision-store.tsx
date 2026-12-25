"use client";

import { toast } from "@nech/ui";
import { useRouter } from "next/navigation";
import * as React from "react";
import type { DecisionDraft } from "../../lib/approvals-model";
import {
  describeNotDecided,
  type NotDecidedItem,
} from "../../lib/decision-news";
import { createItemMemory, type ItemMemory } from "../../lib/item-memory";
import type { KnowledgeDraft } from "../knowledge/knowledge-answer-form";
import type { ItemDraft } from "./item-decision";

export interface DecisionStore {
  readonly approvals: ItemMemory<DecisionDraft>;
  readonly items: ItemMemory<ItemDraft>;
  readonly questions: ItemMemory<KnowledgeDraft>;
  readonly replies: ItemMemory<string>;
}

interface DecisionStores {
  readonly find: (workspaceId: string, participantId: string) => DecisionStore;
  readonly clear: () => void;
  readonly tellNotDecided: (item: NotDecidedItem) => void;
  readonly forgetNotDecided: (itemId: string) => void;
}

export function createDecisionStore(): DecisionStore {
  return {
    approvals: createItemMemory(),
    items: createItemMemory(),
    questions: createItemMemory(),
    replies: createItemMemory(),
  };
}

const DecisionStoresContext = React.createContext<DecisionStores | null>(null);

export function DecisionStoresProvider({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const router = useRouter();
  const routerRef = React.useRef(router);
  routerRef.current = router;
  const [stores] = React.useState((): DecisionStores => {
    const byPerson = new Map<string, DecisionStore>();
    const toastId = (itemId: string) => `not-decided:${itemId}`;
    return {
      find: (workspaceId, participantId) => {
        const key = `${workspaceId}:${participantId}`;
        const store = byPerson.get(key) ?? createDecisionStore();
        byPerson.set(key, store);
        return store;
      },
      clear: () => byPerson.clear(),
      tellNotDecided: (item) => {
        const { itemId, href } = item;
        toast.error(describeNotDecided(item, false), {
          id: toastId(itemId),
          duration: Infinity,
          action: {
            label: "Open",
            onAction: () => routerRef.current.push(href),
          },
        });
      },
      forgetNotDecided: (itemId) => {
        toast.dismiss(toastId(itemId));
      },
    };
  });
  return (
    <DecisionStoresContext.Provider value={stores}>
      {children}
    </DecisionStoresContext.Provider>
  );
}

export function useDecisionStores(): DecisionStores {
  const stores = React.useContext(DecisionStoresContext);
  if (stores === null) throw new Error("DecisionStoresProvider is missing");
  return stores;
}

export function useUnknownResults(store: DecisionStore): ReadonlySet<string> {
  const subscribe = React.useCallback(
    (listener: () => void) => {
      const ends = Object.values(store).map((memory) =>
        memory.subscribe(listener),
      );
      return () => {
        for (const end of ends) end();
      };
    },
    [store],
  );
  const ids = React.useSyncExternalStore(
    subscribe,
    () =>
      [
        ...store.approvals.entries().filter(([, d]) => d.unresolved !== null),
        ...store.items.entries().filter(([, d]) => d.unresolved !== null),
        ...store.questions.entries().filter(([, d]) => d.isUnknown),
      ]
        .map(([itemId]) => itemId)
        .join(),
    () => "",
  );
  return React.useMemo(() => new Set(ids.split(",")), [ids]);
}
