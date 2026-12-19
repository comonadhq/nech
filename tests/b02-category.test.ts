import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  OVERSIGHT_AUDIT_DEDUP_WINDOW_MS,
  purgeIneligibleOutboundFrames,
  replayOversightAuditEvents,
  sortParticipantLockOrder,
  type OversightAuditAction,
  type OversightAuditReplayResult,
  type OversightAuditState,
  type OversightOpenEvent,
} from "../packages/domain/src/oversight";
import { parseParticipantId, type ParticipantId } from "@nech/auth";

function pid(raw: string): ParticipantId {
  const parsed = parseParticipantId(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

const viewerA = pid("00000000-0000-4000-8000-000000000011");
const viewerB = pid("00000000-0000-4000-8000-000000000022");
const agentA = pid("00000000-0000-4000-8000-000000000033");
const convA = "00000000-0000-4000-8000-000000000044";
const convB = "00000000-0000-4000-8000-000000000055";
const baseNow = Date.UTC(2026, 11, 18, 12, 0, 0);

interface QueueFrameSample {
  readonly frame: string;
  readonly conversationId: string | null;
  readonly restrictedToParticipantId: string | null;
}

const tracePart1: readonly OversightOpenEvent[] = [
  {
    viewerParticipantId: viewerA,
    conversationId: convA,
    accessScope: "agent_owner",
    eventKind: "content_read",
    nowMs: baseNow,
  },
  {
    viewerParticipantId: viewerA,
    conversationId: convA,
    accessScope: "agent_owner",
    eventKind: "content_read",
    nowMs: baseNow + 60_000,
  },
];

const tracePart2: readonly OversightOpenEvent[] = [
  {
    viewerParticipantId: viewerA,
    conversationId: convA,
    accessScope: "member",
    eventKind: "content_read",
    nowMs: baseNow + OVERSIGHT_AUDIT_DEDUP_WINDOW_MS - 1_000,
  },
  {
    viewerParticipantId: viewerA,
    conversationId: convA,
    accessScope: "agent_owner",
    eventKind: "artefact_download",
    nowMs: baseNow + OVERSIGHT_AUDIT_DEDUP_WINDOW_MS - 500,
  },
];

const tracePart3: readonly OversightOpenEvent[] = [
  {
    viewerParticipantId: viewerA,
    conversationId: convA,
    accessScope: "agent_owner",
    eventKind: "content_read",
    nowMs: baseNow + OVERSIGHT_AUDIT_DEDUP_WINDOW_MS + 1,
  },
  {
    viewerParticipantId: viewerB,
    conversationId: convA,
    accessScope: "agent_owner",
    eventKind: "content_read",
    nowMs: baseNow + OVERSIGHT_AUDIT_DEDUP_WINDOW_MS + 2,
  },
];

const queuePart1: readonly QueueFrameSample[] = [
  { frame: "msg-a", conversationId: convA, restrictedToParticipantId: null },
  { frame: "msg-b", conversationId: convB, restrictedToParticipantId: null },
];

const queuePart2: readonly QueueFrameSample[] = [
  {
    frame: "self-res",
    conversationId: convA,
    restrictedToParticipantId: viewerA,
  },
  {
    frame: "other-res",
    conversationId: convA,
    restrictedToParticipantId: viewerB,
  },
];

function threadReplay(
  initial: OversightAuditState,
  chunks: readonly (readonly OversightOpenEvent[])[],
): OversightAuditReplayResult {
  let state = initial;
  const emitted: OversightAuditAction[] = [];
  for (const chunk of chunks) {
    const step = replayOversightAuditEvents({ state, events: chunk });
    state = step.state;
    for (const item of step.emitted) {
      emitted.push(item);
    }
  }
  return { state, events: [], emitted };
}

function withoutSideEffects<T>(run: () => T): T {
  const spies = [
    spyOn(fs, "writeFileSync"),
    spyOn(fs, "appendFileSync"),
    spyOn(fs, "rmSync"),
    spyOn(globalThis, "fetch"),
    spyOn(Date, "now"),
  ];
  try {
    return run();
  } finally {
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  }
}

test("[control:b02-category-id-left] left identity preserves oversight audit replay, lock-order sorting, and SSE purge without effects", () => {
  withoutSideEffects(() => {
    const emptyState: OversightAuditState = { receipts: {} };
    const full = [...tracePart1, ...tracePart2, ...tracePart3];
    const direct = replayOversightAuditEvents({
      state: emptyState,
      events: full,
    });
    const leftId = threadReplay(emptyState, [[], full]);
    expect(leftId).toEqual(direct);
    expect(direct.emitted).toEqual([
      "oversight.conversation_viewed",
      "oversight.artefact_downloaded",
      "oversight.conversation_viewed",
      "oversight.conversation_viewed",
    ]);

    const emptyIds: readonly ParticipantId[] = [];
    const sorted = sortParticipantLockOrder([
      agentA,
      viewerA,
      viewerB,
      viewerA,
    ]);
    expect(sortParticipantLockOrder([...emptyIds, ...sorted])).toEqual(sorted);
    expect(sorted).toEqual([viewerA, viewerB, agentA]);

    const emptyQueue: readonly QueueFrameSample[] = [];
    const eligible = new Set<string>([convA]);
    const purged = purgeIneligibleOutboundFrames(
      [...queuePart1, ...queuePart2],
      viewerA,
      eligible,
    );
    expect(
      purgeIneligibleOutboundFrames(
        [...emptyQueue, ...purged],
        viewerA,
        eligible,
      ),
    ).toEqual(purged);
    expect(purged.map((item) => item.frame)).toEqual(["msg-a", "self-res"]);
  });
});

test("[control:b02-category-id-right] right identity preserves oversight audit replay, lock-order sorting, and SSE purge without effects", () => {
  withoutSideEffects(() => {
    const emptyState: OversightAuditState = { receipts: {} };
    const full = [...tracePart1, ...tracePart2, ...tracePart3];
    const direct = replayOversightAuditEvents({
      state: emptyState,
      events: full,
    });
    const rightId = threadReplay(emptyState, [full, []]);
    expect(rightId).toEqual(direct);

    const idle = replayOversightAuditEvents({
      state: direct.state,
      events: [],
    });
    expect(idle).toEqual({ state: direct.state, events: [], emitted: [] });

    const perm1 = sortParticipantLockOrder([viewerB, agentA, viewerA]);
    const perm2 = sortParticipantLockOrder([viewerA, viewerB, agentA]);
    expect(perm1).toEqual(perm2);
    expect(sortParticipantLockOrder(perm1)).toEqual(perm1);
  });
});

test("[control:b02-category-assoc] associative chunking preserves oversight audit replay, lock-order merge, and SSE purge homomorphism without effects", () => {
  withoutSideEffects(() => {
    const emptyState: OversightAuditState = { receipts: {} };
    const allOneShot = replayOversightAuditEvents({
      state: emptyState,
      events: [...tracePart1, ...tracePart2, ...tracePart3],
    });
    const leftGrouped = threadReplay(emptyState, [
      [...tracePart1, ...tracePart2],
      tracePart3,
    ]);
    const rightGrouped = threadReplay(emptyState, [
      tracePart1,
      [...tracePart2, ...tracePart3],
    ]);
    const stepByStep = threadReplay(emptyState, [
      tracePart1,
      tracePart2,
      tracePart3,
    ]);

    expect(leftGrouped).toEqual(allOneShot);
    expect(rightGrouped).toEqual(allOneShot);
    expect(stepByStep).toEqual(allOneShot);

    const mergeLeft = sortParticipantLockOrder([
      ...sortParticipantLockOrder([agentA, viewerB]),
      ...sortParticipantLockOrder([viewerA, viewerB]),
    ]);
    const mergeRight = sortParticipantLockOrder([
      ...sortParticipantLockOrder([agentA]),
      ...sortParticipantLockOrder([viewerB, viewerA, viewerB]),
    ]);
    expect(mergeLeft).toEqual(mergeRight);
    expect(mergeLeft).toEqual([viewerA, viewerB, agentA]);

    const eligible = new Set<string>([convA]);
    const combinedPurge = purgeIneligibleOutboundFrames(
      [...queuePart1, ...queuePart2],
      viewerA,
      eligible,
    );
    const splitPurge = [
      ...purgeIneligibleOutboundFrames(queuePart1, viewerA, eligible),
      ...purgeIneligibleOutboundFrames(queuePart2, viewerA, eligible),
    ];
    expect(combinedPurge).toEqual(splitPurge);
    expect(combinedPurge.map((item) => item.frame)).toEqual([
      "msg-a",
      "self-res",
    ]);
  });
});
