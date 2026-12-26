export const UNKNOWN_OUTCOME =
  "The database did not answer. Nech does not know if the change was saved.";

export type NextStep = "repeat" | "look" | "replace" | "renew" | "again";

const NEXT_STEP = {
  repeat: "Send the same call again with the same idempotencyKey.",
  look: "Read the present state before you call again.",
  replace:
    "The link was only in the lost answer. Read the list, which has the newest entry first. If the newest one is yours and from this moment, end it by its ID. Then call again.",
  renew: "Call again. The new one replaces the first one.",
  again: "Call again. The first one ends by itself.",
} as const satisfies Record<NextStep, string>;

export function describeLostAnswer(nextStep: NextStep): string {
  return `${UNKNOWN_OUTCOME} ${NEXT_STEP[nextStep]}`;
}
