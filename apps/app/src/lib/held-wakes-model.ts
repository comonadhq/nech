import type {
  HeldWakeDto,
  ListHeldWakesResponseDto,
  ReleaseHeldWakeResponseDto,
} from "@nech/contracts";
export interface HeldWakesView {
  readonly items: readonly HeldWakeDto[];
  readonly loadedGen: number;
  readonly released: ReadonlySet<string>;
  readonly nextCursor?: string | null;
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
    ? {
        items: page.items,
        loadedGen: gen,
        released: new Set(),
        nextCursor: page.nextCursor,
      }
    : view;
}
export function canLoadMoreHeldWakes(
  view: HeldWakesView,
  latestGen: number,
): boolean {
  return (
    Boolean(view.nextCursor) &&
    view.loadedGen > 0 &&
    view.loadedGen === latestGen
  );
}
export function appendHeldWakesPage(
  view: HeldWakesView,
  page: ListHeldWakesResponseDto,
  gen: number,
  latestGen: number,
): HeldWakesView {
  if (gen !== latestGen || gen !== view.loadedGen) return view;
  const seen = new Set(view.items.map(heldWakeKey));
  const merged = [...view.items];
  for (const wake of page.items) {
    const key = heldWakeKey(wake);
    if (!seen.has(key) && !view.released.has(key)) {
      seen.add(key);
      merged.push(wake);
    }
  }
  return {
    items: merged,
    loadedGen: view.loadedGen,
    released: view.released,
    nextCursor: page.nextCursor,
  };
}
export type HeldWakesNotice =
  | { readonly kind: "none" }
  | { readonly kind: "load-error"; readonly text: string }
  | { readonly kind: "release"; readonly text: string };
export type HeldWakesNoticeEvent =
  | { readonly kind: "load-ok" }
  | { readonly kind: "load-error"; readonly text: string }
  | { readonly kind: "release"; readonly text: string };
export function nextHeldWakesNotice(
  current: HeldWakesNotice,
  event: HeldWakesNoticeEvent,
): HeldWakesNotice {
  switch (event.kind) {
    case "load-ok":
      return current.kind === "load-error" ? { kind: "none" } : current;
    case "load-error":
      return { kind: "load-error", text: event.text };
    case "release":
      return { kind: "release", text: event.text };
  }
  const unreachable: never = event;
  return unreachable;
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
