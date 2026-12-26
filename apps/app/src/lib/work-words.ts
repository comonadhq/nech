import type { ReadWorkResponseDto } from "@nech/contracts";

export type WorkPageDto = ReadWorkResponseDto;
export type WorkGroupDto = ReadWorkResponseDto["groups"][number];
export type WorkGroupId = WorkGroupDto["group"];
export type WorkRowDto = WorkGroupDto["rows"][number];
export type WorkActionId = NonNullable<WorkRowDto["nextAction"]>;
export type WorkStateId = keyof ReadWorkResponseDto["stateCounts"];

export const WORK_STATE_WORDS = {
  needs_you: "Needs you",
  in_progress: "In progress",
  silent: "Silent",
  waits_for_others: "Waits for other people",
  not_started: "Not started",
  finished: "Finished",
  closed: "Closed",
  declined: "Declined",
  failed: "Failed",
  cancelled: "Cancelled",
  expired: "Nobody finished it",
} as const satisfies Readonly<Record<WorkStateId, string>>;

export const WORK_KIND_WORDS = {
  request: "Request",
  handoff: "Passed on",
} as const satisfies Readonly<Record<WorkRowDto["kind"], string>>;

export const ROW_BUTTON_WORDS = {
  claim: null,
  accept: "Decide",
  provide_input: "Answer",
  provide_clarification: "Answer",
  respond: "Write result",
  return_result: "Write result",
  complete: "Check",
  decline: "End it",
  fail: "End it",
  cancel: "End it",
  return: "Check",
  ask_input: "Ask",
  ask_clarification: "Ask",
  renew_lease: "Keep it",
  release: "Give it back",
  admin_cancel: "End it",
} as const satisfies Readonly<Record<WorkActionId, string | null>>;

export const capitalize = (text: string): string =>
  `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export function formatShortTime(durationMs: number): string {
  if (durationMs < MINUTE_MS) return "1 min";
  if (durationMs < HOUR_MS) return `${Math.floor(durationMs / MINUTE_MS)} min`;
  if (durationMs < 2 * DAY_MS) return `${Math.floor(durationMs / HOUR_MS)} h`;
  return `${Math.floor(durationMs / DAY_MS)} d`;
}
