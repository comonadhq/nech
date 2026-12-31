import type { RequestSummaryDto } from "@nech/contracts";
import type { WorkGroupDto, WorkRowDto } from "./work-words";

type Prerequisites = Pick<
  RequestSummaryDto,
  "dependsOnRequestIds" | "waitingOnRequestIds" | "status" | "ready"
>;

export function describeDependencies(request: Prerequisites) {
  const count = request.waitingOnRequestIds.length;
  if (count > 0 || (request.status === "requested" && !request.ready))
    return {
      label:
        count === 0
          ? "Waiting"
          : `Waiting on ${count} ${count === 1 ? "task" : "tasks"}`,
      wait:
        count === 1
          ? "Wait for the earlier task to finish first."
          : "Wait for the earlier tasks to finish first.",
    };
  return request.ready && request.dependsOnRequestIds.length > 0
    ? { label: "Ready", wait: null }
    : null;
}

export type DependencyFact = NonNullable<
  ReturnType<typeof describeDependencies>
>;

export const DEPENDENCY_ERROR = "Nech could not check the earlier tasks.";

export type WorkDependencies =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly kind: "loaded";
      readonly byRequestId: ReadonlyMap<string, DependencyFact | null>;
    };

const unknownDependency = (message: string) => ({
  label: "State not known",
  wait: message,
});

export function uncheckedDependency(
  check: WorkDependencies,
): DependencyFact | null {
  switch (check.kind) {
    case "loading":
      return {
        label: "Checking earlier tasks",
        wait: "Nech is checking the earlier tasks.",
      };
    case "error":
      return unknownDependency(check.message);
    case "loaded":
      return null;
    default: {
      const unhandled: never = check;
      return unhandled;
    }
  }
}

export function rowDependency(
  row: WorkRowDto,
  check: WorkDependencies,
): DependencyFact | null {
  if (row.kind !== "request") return null;
  if (check.kind !== "loaded")
    return row.status === "requested" ? uncheckedDependency(check) : null;
  const fact = check.byRequestId.get(row.itemId);
  if (fact !== undefined) return fact;
  return row.status === "requested"
    ? unknownDependency(DEPENDENCY_ERROR)
    : null;
}

export type PoolAvailability = "unknown" | "waiting" | "free";

export function poolAvailability(
  groups: readonly WorkGroupDto[],
  check: WorkDependencies,
): PoolAvailability {
  if (check.kind !== "loaded") return "unknown";
  return groups.some(({ rows }) =>
    rows.some(
      (row) => row.request?.isClaimable && rowDependency(row, check)?.wait,
    ),
  )
    ? "waiting"
    : "free";
}
