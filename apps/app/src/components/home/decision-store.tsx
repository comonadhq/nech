"use client";

import { toast } from "@nech/ui";
import { useRouter } from "next/navigation";
import * as React from "react";
import type { DecisionDraft } from "../../lib/approvals-model";
import {
  describeNotDecided,
  type NotDecided,
  type NotDecidedItem,
} from "../../lib/decision-news";
import type { HeldDraft } from "../../lib/held-draft";
import type { ItemDraft } from "../../lib/item-draft";
import { createItemMemory, type ItemMemory } from "../../lib/item-memory";
import { hasQuestionText, type QuestionDraft } from "../../lib/new-question";
import type { NewWorkDrafts, NewWorkState } from "../../lib/new-work-state";
import type { KnowledgeDraft } from "../knowledge/knowledge-answer-form";
import { hasUnsavedText, type ProfileDraft } from "../people/profile-draft";
import { useAskBeforeLoss } from "../use-ask-before-loss";

export interface DecisionStore {
  readonly approvals: ItemMemory<DecisionDraft>;
  readonly items: ItemMemory<ItemDraft>;
  readonly questions: ItemMemory<KnowledgeDraft>;
  readonly heldTexts: ItemMemory<HeldDraft>;
  readonly replies: ItemMemory<string>;
  readonly newRequests: ItemMemory<NewWorkDrafts["request"]>;
  readonly newHandoffs: ItemMemory<NewWorkDrafts["handoff"]>;
  readonly profiles: ItemMemory<ProfileDraft>;
  readonly newQuestions: ItemMemory<NewWorkState<QuestionDraft>>;
}

interface OpenHome {
  readonly workspaceId: string;
  readonly show: (item: NotDecidedItem) => void;
}

interface DecisionStores {
  readonly find: (workspaceId: string, participantId: string) => DecisionStore;
  readonly clear: () => void;
  readonly hasTextToKeep: () => boolean;
  readonly tellNotDecided: (item: NotDecidedItem) => void;
  readonly tellOnHome: (home: OpenHome) => () => void;
  readonly forgetNotDecided: (itemId: string) => void;
  readonly showItem: (itemId: string) => () => void;
}

export function createDecisionStore(): DecisionStore {
  return {
    approvals: createItemMemory(),
    items: createItemMemory(),
    questions: createItemMemory(),
    heldTexts: createItemMemory(),
    replies: createItemMemory(),
    newRequests: createItemMemory(),
    newHandoffs: createItemMemory(),
    profiles: createItemMemory(),
    newQuestions: createItemMemory(),
  };
}

export const hasTextToKeep = ({
  profiles,
  newQuestions,
}: DecisionStore): boolean =>
  profiles.entries().some(([, draft]) => hasUnsavedText(draft)) ||
  newQuestions.entries().some(([, { draft }]) => hasQuestionText(draft));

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
    const inToasts = new Map<string, NotDecidedItem>();
    const shownItems = new Set<string>();
    let openHome: OpenHome | null = null;
    return {
      find: (workspaceId, participantId) => {
        const key = `${workspaceId}:${participantId}`;
        const store = byPerson.get(key) ?? createDecisionStore();
        byPerson.set(key, store);
        return store;
      },
      clear: () => byPerson.clear(),
      hasTextToKeep: () => [...byPerson.values()].some(hasTextToKeep),
      tellNotDecided: (item) => {
        const { itemId, href } = item;
        if (shownItems.has(itemId)) return;
        if (openHome?.workspaceId === item.workspaceId) {
          openHome.show(item);
          return;
        }
        inToasts.set(itemId, item);
        toast.error(describeNotDecided(item, false), {
          id: toastId(itemId),
          duration: Infinity,
          action: {
            label: "Open",
            onAction: () => routerRef.current.push(href),
          },
          onDismiss: () => {
            inToasts.delete(itemId);
          },
        });
      },
      tellOnHome: (home) => {
        openHome = home;
        const items = [...inToasts.values()].filter(
          ({ workspaceId }) => workspaceId === home.workspaceId,
        );
        for (const item of items) {
          toast.dismiss(toastId(item.itemId));
          home.show(item);
        }
        return () => {
          if (openHome === home) openHome = null;
        };
      },
      forgetNotDecided: (itemId) => {
        toast.dismiss(toastId(itemId));
      },
      showItem: (itemId) => {
        shownItems.add(itemId);
        toast.dismiss(toastId(itemId));
        return () => {
          shownItems.delete(itemId);
        };
      },
    };
  });
  useAskBeforeLoss(stores.hasTextToKeep);
  return (
    <DecisionStoresContext.Provider value={stores}>
      {children}
    </DecisionStoresContext.Provider>
  );
}

function requireStores(stores: DecisionStores | null): DecisionStores {
  if (stores === null) throw new Error("DecisionStoresProvider is missing");
  return stores;
}

export function useDecisionStores(): DecisionStores {
  return requireStores(React.useContext(DecisionStoresContext));
}

export function useShownItem({
  workspaceId,
  itemId,
  href,
}: Omit<NotDecidedItem, keyof NotDecided>): (news: NotDecided) => void {
  const stores = React.useContext(DecisionStoresContext);
  React.useEffect(
    () => requireStores(stores).showItem(itemId),
    [stores, itemId],
  );
  return (news) =>
    requireStores(stores).tellNotDecided({
      ...news,
      workspaceId,
      itemId,
      href,
    });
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
        ...store.heldTexts.entries().filter(([, d]) => d.unresolved !== null),
      ]
        .map(([itemId]) => itemId)
        .join(),
    () => "",
  );
  return React.useMemo(() => new Set(ids.split(",")), [ids]);
}
