import type {
  HeldWakeDto,
  ListHeldWakesResponseDto,
  ReleaseHeldWakeResponseDto,
} from "@nech/contracts";
export interface HeldWakesView {
  readonly items: readonly HeldWakeDto[];
  readonly loadedGen: number;
  readonly released: ReadonlySet<string>;
}

export function heldWakeKey(
  wake: Pick<HeldWakeDto, "connectionId" | "conversationId">,
) {
  return wake.connectionId + ":" + wake.conversationId;
}
export function applyHeldWakesPage(
  view: HeldWakesView,
  page: ListHeldWakesResponseDto,
  gen: number,
  latestGen: number,
): HeldWakesView {
  return gen === latestGen
    ? { items: page.items, loadedGen: gen, released: new Set() }
    : view;
}
export function releaseHeldWake(
  view: HeldWakesView,
  key: string,
  outcome: ReleaseHeldWakeResponseDto,
): HeldWakesView {
  if (outcome.outcome === "busy" || outcome.outcome === "held") return view;
  return {
    ...view,
    items: view.items.filter((w) => heldWakeKey(w) !== key),
    released: new Set(view.released).add(key),
  };
}
