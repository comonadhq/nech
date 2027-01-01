import {
  canActAsParticipant,
  type AccessCaller,
  type ConnectionSummaryDto,
  type DeliverySummaryDto,
} from "@nech/contracts";

export interface AiTrouble {
  readonly kind: "stopped" | "access_ended" | "not_sent";
  readonly text: string;
}

const ENDED_BY_NECH: ReadonlySet<string | null> = new Set([
  "agent_owner_changed",
  "made_by_different_person",
]);

function describeEnd(
  connections: readonly ConnectionSummaryDto[],
): AiTrouble | null {
  const active = connections.filter(({ status }) => status === "active");
  if (active.length === 0) return { kind: "stopped", text: "no access" };
  return active.every(({ revokeReason }) => ENDED_BY_NECH.has(revokeReason))
    ? { kind: "access_ended", text: "connect it again" }
    : null;
}

export const needsPerson = ({ kind }: AiTrouble): boolean => kind !== "stopped";

export function findAiTrouble({
  viewer,
  connections,
  failed,
}: {
  readonly viewer: AccessCaller;
  readonly connections: readonly ConnectionSummaryDto[];
  readonly failed: {
    readonly items: readonly DeliverySummaryDto[];
    readonly hasMore: boolean;
  };
}): ReadonlyMap<string, AiTrouble> {
  const ofAi = new Map<string, ConnectionSummaryDto[]>();
  for (const connection of connections) {
    if (
      connection.participantKind === "external_contact" ||
      !canActAsParticipant(viewer, connection)
    )
      continue;
    const known = ofAi.get(connection.participantId) ?? [];
    known.push(connection);
    ofAi.set(connection.participantId, known);
  }
  const trouble = new Map<string, AiTrouble>();
  for (const [participantId, own] of ofAi) {
    const end = describeEnd(own);
    const activeIds = new Set(
      own
        .filter(({ status }) => status === "active")
        .map(({ connectionId }) => connectionId),
    );
    const count = failed.items.filter(({ connectionId }) =>
      activeIds.has(connectionId),
    ).length;
    if (end !== null) trouble.set(participantId, end);
    else if (count > 0)
      trouble.set(participantId, {
        kind: "not_sent",
        text: failed.hasMore
          ? `${count}+ wake-ups failed`
          : `${count} ${count === 1 ? "wake-up" : "wake-ups"} failed`,
      });
  }
  return trouble;
}
