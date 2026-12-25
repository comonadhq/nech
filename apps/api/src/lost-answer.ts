export const UNKNOWN_OUTCOME =
  "The database did not answer. Nech does not know if the change was saved.";

export interface LostAnswerReader {
  readonly isAi: boolean;
  readonly hasIdempotencyKey: boolean;
}

export function describeLostAnswer({
  isAi,
  hasIdempotencyKey,
}: LostAnswerReader): string {
  if (!isAi) return UNKNOWN_OUTCOME;
  const nextStep = hasIdempotencyKey
    ? "Send the same call again with the same idempotencyKey."
    : "Read the present state before you call again.";
  return `${UNKNOWN_OUTCOME} ${nextStep}`;
}
