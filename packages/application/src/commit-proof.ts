import { isCommitOutcomeUnknown } from "@nech/contracts";
import { Cause, Option } from "effect";

export function provesThatNothingWasSaved(
  cause: Cause.Cause<{ readonly _tag: string; readonly reason?: string }>,
): boolean {
  if (Cause.hasInterrupts(cause)) return false;
  const failure = Option.getOrUndefined(Cause.findErrorOption(cause));
  if (failure === undefined) return false;
  return (
    failure._tag !== "StorageUnavailable" ||
    !isCommitOutcomeUnknown(failure.reason ?? "")
  );
}
