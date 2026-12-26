import { isRecord } from "./shared";

const STEP_BELOW = "nechStepBelow";

export function isStepBelow(path: string): boolean {
  const state: unknown = window.history.state;
  return isRecord(state) && state[STEP_BELOW] === path;
}

export function noteStepBelow(path: string): void {
  window.history.replaceState(
    { ...window.history.state, [STEP_BELOW]: path },
    "",
  );
}

export function keepStepBelow(next: unknown, present: unknown): unknown {
  if (!isRecord(present) || present[STEP_BELOW] === undefined) return next;
  if (next !== null && !isRecord(next)) return next;
  return { [STEP_BELOW]: present[STEP_BELOW], ...next };
}
