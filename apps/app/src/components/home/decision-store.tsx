"use client";

import { toast } from "@nech/ui";
import { useRouter } from "next/navigation";
import * as React from "react";
import type { DecisionDraft } from "../../lib/approvals-model";
import {
  describeNotDecided,
  type ItemPlace,
  type NotDecided,
  type NotDecidedItem,
} from "../../lib/decision-news";
import type { HeldDraft } from "../../lib/held-draft";
import type { MessageEditDraft } from "../../lib/message-edit-draft";
import type { ItemDraft } from "../../lib/item-draft";
import { createItemMemory, type ItemMemory } from "../../lib/item-memory";
import { hasQuestionText, type QuestionDraft } from "../../lib/new-question";
import type { NewWorkDrafts, NewWorkState } from "../../lib/new-work-state";
import type { InstructionsDraft } from "../conversations/channel-instructions-panel";
import type { KnowledgeDraft } from "../knowledge/knowledge-answer-form";
import { hasUnsavedText, type ProfileDraft } from "../people/profile-draft";
import { useAskBeforeLoss } from "../use-ask-before-loss";
import { listTextsToLose, type LostText } from "./texts-to-lose";

export interface DecisionStore {
  readonly approvals: ItemMemory<DecisionDraft>;
  readonly items: ItemMemory<ItemDraft>;
  readonly questions: ItemMemory<KnowledgeDraft>;
  readonly heldTexts: ItemMemory<HeldDraft>;
  readonly replies: ItemMemory<string>;
  readonly edits: ItemMemory<MessageEditDraft | null>;
  readonly instructions: ItemMemory<InstructionsDraft | null>;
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
  readonly listTextsToLose: () => readonly LostText[];
  readonly subscribe: (listener: () => void) => () => void;
  readonly tellNotDecided: (item: NotDecidedItem) => void;
  readonly tellOnHome: (home: OpenHome) => () => void;
  readonly forgetNotDecided: (place: ItemPlace) => void;
  readonly showItem: (place: ItemPlace) => () => void;
  readonly openItem: (item: ItemPlace & Pick<NotDecidedItem, "href">) => void;
  readonly openAgain: (place: ItemPlace, open: () => void) => () => void;
}

export function createDecisionStore(): DecisionStore {
  return {
    approvals: createItemMemory(),
    items: createItemMemory(),
    questions: createItemMemory(),
    heldTexts: createItemMemory(),
    replies: createItemMemory(),
    edits: createItemMemory(),
    instructions: createItemMemory(),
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
    const keyOf = ({ workspaceId, itemId }: ItemPlace) =>
      `${workspaceId}:${itemId}`;
    const toastId = (place: ItemPlace) => `not-decided:${keyOf(place)}`;
    const inToasts = new Map<string, NotDecidedItem>();
    const shownItems = new Set<string>();
    const openers = new Map<string, () => void>();
    let wantedKey: string | null = null;
    let openHome: OpenHome | null = null;
    const openItem: DecisionStores["openItem"] = (item) => {
      const open = openers.get(keyOf(item));
      if (open !== undefined) {
        open();
        return;
      }
      wantedKey = keyOf(item);
      routerRef.current.push(item.href);
    };
    return {
      find: (workspaceId, participantId) => {
        const key = `${workspaceId}:${participantId}`;
        const store = byPerson.get(key) ?? createDecisionStore();
        byPerson.set(key, store);
        return store;
      },
      clear: () => byPerson.clear(),
      hasTextToKeep: () => [...byPerson.values()].some(hasTextToKeep),
      listTextsToLose: () => [...byPerson.values()].flatMap(listTextsToLose),
      subscribe: (listener) => {
        const ends = [...byPerson.values()]
          .flatMap((store) => Object.values(store))
          .map((memory) => memory.subscribe(listener));
        return () => {
          for (const end of ends) end();
        };
      },
      tellNotDecided: (item) => {
        const key = keyOf(item);
        if (shownItems.has(key)) return;
        if (openHome?.workspaceId === item.workspaceId) {
          openHome.show(item);
          return;
        }
        inToasts.set(key, item);
        toast.error(describeNotDecided(item, false), {
          id: toastId(item),
          duration: Infinity,
          action: {
            label: "Open",
            onAction: () => {
              inToasts.delete(key);
              openItem(item);
            },
          },
          onDismiss: () => {
            inToasts.delete(key);
          },
        });
      },
      tellOnHome: (home) => {
        openHome = home;
        const items = [...inToasts.values()].filter(
          ({ workspaceId }) => workspaceId === home.workspaceId,
        );
        for (const item of items) {
          toast.dismiss(toastId(item));
          home.show(item);
        }
        return () => {
          if (openHome === home) openHome = null;
        };
      },
      forgetNotDecided: (place) => {
        toast.dismiss(toastId(place));
      },
      showItem: (place) => {
        const key = keyOf(place);
        shownItems.add(key);
        toast.dismiss(toastId(place));
        return () => {
          shownItems.delete(key);
        };
      },
      openItem,
      openAgain: (place, open) => {
        const key = keyOf(place);
        openers.set(key, open);
        if (wantedKey === key) {
          wantedKey = null;
          open();
        }
        return () => {
          if (openers.get(key) === open) openers.delete(key);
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

export function useKnownStore(
  workspaceId: string,
  participantId: string,
): DecisionStore | undefined {
  return React.useContext(DecisionStoresContext)?.find(
    workspaceId,
    participantId,
  );
}

export function useShownItem({
  workspaceId,
  itemId,
  href,
}: Omit<NotDecidedItem, keyof NotDecided>): (news: NotDecided) => void {
  const stores = React.useContext(DecisionStoresContext);
  React.useEffect(
    () => requireStores(stores).showItem({ workspaceId, itemId }),
    [stores, workspaceId, itemId],
  );
  return (news) =>
    requireStores(stores).tellNotDecided({
      ...news,
      workspaceId,
      itemId,
      href,
    });
}

export function useOpenAgain(
  { workspaceId, itemId }: ItemPlace,
  open: () => void,
): void {
  const stores = React.useContext(DecisionStoresContext);
  const latest = React.useRef(open);
  latest.current = open;
  React.useEffect(
    () =>
      requireStores(stores).openAgain({ workspaceId, itemId }, () =>
        latest.current(),
      ),
    [stores, workspaceId, itemId],
  );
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
