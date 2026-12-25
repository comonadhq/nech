import { READY_AFTER_MS } from "./decision-guard";

export interface Place {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface SeenPlace {
  readonly onScreen: Place;
  readonly onPage: Place;
}

export interface SteadyPlace {
  readonly seen: SeenPlace | null;
  readonly sinceMs: number;
}

export const NOWHERE: SteadyPlace = { seen: null, sinceMs: 0 };

function isSamePlace(a: Place, b: Place): boolean {
  return (
    Math.abs(a.left - b.left) < 1 &&
    Math.abs(a.top - b.top) < 1 &&
    Math.abs(a.width - b.width) < 1 &&
    Math.abs(a.height - b.height) < 1
  );
}

export function observePlace(
  steady: SteadyPlace,
  seen: SeenPlace | null,
  nowMs: number,
  isPersonScrolling: boolean,
): SteadyPlace {
  const isSteady =
    steady.seen !== null &&
    seen !== null &&
    (isSamePlace(steady.seen.onScreen, seen.onScreen) ||
      (isPersonScrolling && isSamePlace(steady.seen.onPage, seen.onPage)));
  return { seen, sinceMs: isSteady ? steady.sinceMs : nowMs };
}

export function isPlaceSteady(steady: SteadyPlace, nowMs: number): boolean {
  return steady.seen !== null && nowMs - steady.sinceMs >= READY_AFTER_MS;
}
