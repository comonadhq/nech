export const COMMIT_OUTCOME_UNKNOWN = "commit outcome unknown";

export function isCommitOutcomeUnknown(reason: string): boolean {
  return reason === COMMIT_OUTCOME_UNKNOWN;
}
