export const UNKNOWN_OUTCOME =
  "The database did not answer. Nech does not know if the change was saved.";

export type NextStep = "repeat" | "look" | "replace";

const NEXT_STEP = {
  repeat: "Send the same call again with the same idempotencyKey.",
  look: "Read the present state before you call again.",
  replace:
    "Read the present state. The first answer had a secret, and it is lost. So end the first one if it is there, and then call again.",
} as const satisfies Record<NextStep, string>;

export function describeLostAnswer(nextStep: NextStep): string {
  return `${UNKNOWN_OUTCOME} ${NEXT_STEP[nextStep]}`;
}
