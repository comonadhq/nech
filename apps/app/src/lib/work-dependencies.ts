import type { RequestSummaryDto } from "@nech/contracts";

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
