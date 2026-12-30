import { pageSection } from "./step-of-chats";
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

export function stepsToPreviousPage(): number {
  const state: unknown = window.history.state;
  if (
    !isRecord(state) ||
    state.nechDocument !== performance.timeOrigin ||
    typeof state.nechPageDistance !== "number"
  )
    return 0;
  return state.nechPageDistance;
}

export function notePage(
  step: unknown,
  push: boolean,
  address: string | URL | null | undefined,
): unknown {
  if (window.navigation || (step !== null && !isRecord(step))) return step;
  const here = window.location.pathname;
  const next = new URL(address ?? window.location.href, window.location.href)
    .pathname;
  const base = /^\/w\/[^/]+/u.exec(next)?.[0];
  if (!base || (here !== base && !here.startsWith(base + "/"))) return step;
  const crossed = pageSection(here) !== pageSection(next);
  const distance = crossed ? 0 : stepsToPreviousPage();
  return {
    ...step,
    nechDocument: performance.timeOrigin,
    nechPageDistance:
      push && (crossed || distance > 0) ? distance + 1 : distance,
  };
}
