import type { UnreadMessage } from "./read-position";
import type { WebConversationMessage } from "./workspace-shell-model";

const TOP_CONTEXT_PX = 96;
const PLACED_AT = "nechPlacedAt";

export type FirstPlace =
  | { readonly kind: "end" }
  | { readonly kind: "message"; readonly messageId: string }
  | { readonly kind: "older" };

export function firstPlaceOf(params: {
  readonly messages: readonly WebConversationMessage[];
  readonly target: UnreadMessage | null;
  readonly hasOlder: boolean;
}): FirstPlace {
  const { messages, target, hasOlder } = params;
  if (target === null) return { kind: "end" };
  const wanted = BigInt(target.sequence);
  const [oldest] = messages;
  if (oldest !== undefined && hasOlder && BigInt(oldest.sequence) > wanted)
    return { kind: "older" };
  const shown =
    messages.find(({ sequence }) => BigInt(sequence) >= wanted) ??
    messages.at(-1);
  return shown === undefined
    ? { kind: "end" }
    : { kind: "message", messageId: shown.id };
}

export function contextAbove(viewport: {
  readonly clientHeight: number;
}): number {
  return Math.min(TOP_CONTEXT_PX, viewport.clientHeight / 4);
}

export interface FoldedText {
  readonly maxHeightPx: number;
  readonly buttonHeightPx: number;
}

export function firstPlaceScript(place: FirstPlace, fold: FoldedText): string {
  const goThere =
    place.kind === "older"
      ? "return"
      : `var m=${
          place.kind === "message"
            ? `v.querySelector('[data-message-id="${place.messageId.replace(/[^\w-]/g, "")}"]')`
            : "null"
        };v.scrollTop=m?m.getBoundingClientRect().top-v.getBoundingClientRect().top+v.scrollTop-Math.min(${TOP_CONTEXT_PX},v.clientHeight/4):v.scrollHeight;v.${PLACED_AT}=v.scrollTop`;
  return `(function(s){var v=s&&s.parentElement.querySelector('[data-slot="scroll-area-viewport"]');if(!v)return;v.style.overflowAnchor="none";if(window.ResizeObserver)v.querySelectorAll("[data-clipped]").forEach(function(t){if(t.firstElementChild.scrollHeight>${fold.maxHeightPx}){t.style.maxHeight="${fold.maxHeightPx}px";t.style.overflowY="auto";t.parentElement.style.paddingBottom="${fold.buttonHeightPx}px"}});${goThere}})(document.currentScript)`;
}

export function wasMovedByPerson(viewport: HTMLElement): boolean {
  const placedAt: unknown = Reflect.get(viewport, PLACED_AT);
  Reflect.deleteProperty(viewport, PLACED_AT);
  return (
    typeof placedAt === "number" && Math.abs(viewport.scrollTop - placedAt) > 1
  );
}
