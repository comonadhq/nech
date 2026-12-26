import {
  canActAsParticipant,
  type AccessCaller,
  type ConnectionSummaryDto,
  type DeliverySummaryDto,
} from "@nech/contracts";

export interface AiTrouble {
  readonly kind: "access_ended" | "not_sent";
  readonly text: string;
}

const ENDED_WORDS: Readonly<Record<string, string>> = {
  agent_owner_changed: "access ended with the new owner",
  made_by_different_person: "connect it again",
};

function describeEnd(
  connections: readonly ConnectionSummaryDto[],
): AiTrouble | null {
  const active = connections.filter(({ status }) => status === "active");
  if (connections.length > 0 && active.length === 0)
    return { kind: "access_ended", text: "access stopped" };
  const reasons = active.map(
    ({ revokeReason }) => ENDED_WORDS[revokeReason ?? ""],
  );
  const reason = reasons.find((word) => word !== undefined);
  return reason === undefined || reasons.includes(undefined)
    ? null
    : { kind: "access_ended", text: reason };
}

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
          ? `${count} or more not sent`
          : `${count} not sent`,
      });
  }
  return trouble;
}
