export const READY_AFTER_MS = 700;

const BUTTONS_WAIT = "The buttons work in a moment.";
const BUTTONS_WORK = "The buttons work now.";

export function describeButtons(doWork: boolean): string {
  return doWork ? BUTTONS_WORK : BUTTONS_WAIT;
}

export function doButtonsShow(words: string): boolean {
  return words === BUTTONS_WORK || words === BUTTONS_WAIT;
}

export interface DecisionGuard {
  readonly itemId: string | null;
  readonly turn: number;
  readonly isReady: boolean;
  readonly isTextOpen: boolean;
}

export interface DecisionGuardEvent {
  readonly type: "shown" | "ready" | "text-opened" | "text-moved" | "answered";
  readonly itemId: string;
}

export const NOTHING_SHOWN: DecisionGuard = {
  itemId: null,
  turn: 0,
  isReady: false,
  isTextOpen: false,
};

export function reduceDecisionGuard(
  guard: DecisionGuard,
  { type, itemId }: DecisionGuardEvent,
): DecisionGuard {
  const isSameItem = guard.itemId === itemId;
  const waitAgain = { ...guard, turn: guard.turn + 1, isReady: false };
  switch (type) {
    case "shown":
      return isSameItem ? guard : { ...waitAgain, itemId, isTextOpen: false };
    case "ready":
      return isSameItem ? { ...guard, isReady: true } : guard;
    case "text-opened":
      return isSameItem ? { ...waitAgain, isTextOpen: true } : guard;
    case "text-moved":
    case "answered":
      return isSameItem ? waitAgain : guard;
    default: {
      const unhandled: never = type;
      return unhandled;
    }
  }
}

export function mayDecide(guard: DecisionGuard, itemId: string): boolean {
  return guard.itemId === itemId && guard.isReady;
}

export function isWholeTextOpen(
  guard: DecisionGuard,
  itemId: string,
  text: { readonly isLong: boolean },
): boolean {
  return !text.isLong || (guard.itemId === itemId && guard.isTextOpen);
}

export function mayApprove(
  guard: DecisionGuard,
  itemId: string,
  text: { readonly isLong: boolean },
): boolean {
  return mayDecide(guard, itemId) && isWholeTextOpen(guard, itemId, text);
}
