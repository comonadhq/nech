import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  OVERSIGHT_AUDIT_DEDUP_WINDOW_MS,
  replayOversightAuditEvents,
  sortParticipantLockOrder,
  type OversightAuditReplayInput,
  type OversightAuditReplayResult,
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
const baseNow = Date.UTC(2026, 11, 18, 12, 0, 0);

const replaySamples: readonly OversightAuditReplayInput[] = [
  {
    state: { receipts: {} },
    events: [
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
      {
        viewerParticipantId: viewerA,
        conversationId: convA,
        accessScope: "member",
        eventKind: "content_read",
        nowMs: baseNow + OVERSIGHT_AUDIT_DEDUP_WINDOW_MS + 1,
      },
      {
        viewerParticipantId: viewerA,
        conversationId: convA,
        accessScope: "agent_owner",
        eventKind: "content_read",
        nowMs: baseNow + OVERSIGHT_AUDIT_DEDUP_WINDOW_MS + 2,
      },
    ],
  },
  {
    state: { receipts: { [`${viewerA}:${convA}`]: baseNow } },
    events: [
      {
        viewerParticipantId: viewerA,
        conversationId: convA,
        accessScope: "agent_owner",
        eventKind: "artefact_download",
        nowMs: baseNow + 10_000,
      },
      {
        viewerParticipantId: viewerA,
        conversationId: convA,
        accessScope: "agent_owner",
        eventKind: "search",
        nowMs: baseNow + 20_000,
      },
    ],
  },
];

const lockSamples: readonly (readonly ParticipantId[])[] = [
  [],
  [viewerA],
  [agentA, viewerA, viewerB, viewerA],
  [viewerB, agentA, viewerA],
];

function id<T>(value: T): T {
  return value;
}

function replayToInput(
  res: OversightAuditReplayResult,
): OversightAuditReplayInput {
  return { state: res.state, events: res.events };
}

function withEvents(
  events: readonly OversightOpenEvent[],
): (res: OversightAuditReplayResult) => OversightAuditReplayInput {
  return (res) => ({ state: res.state, events });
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

test("[control:b02-category-id-left] left identity preserves oversight audit replay and lock-order sorting without effects", () => {
  withoutSideEffects(() => {
    for (const sample of replaySamples) {
      expect(id(replayOversightAuditEvents(sample))).toEqual(
        replayOversightAuditEvents(sample),
      );
    }
    for (const ids of lockSamples) {
      expect(id(sortParticipantLockOrder(ids))).toEqual(
        sortParticipantLockOrder(ids),
      );
    }
  });
});

test("[control:b02-category-id-right] right identity preserves oversight audit replay and lock-order sorting without effects", () => {
  withoutSideEffects(() => {
    for (const sample of replaySamples) {
      expect(replayOversightAuditEvents(id(sample))).toEqual(
        replayOversightAuditEvents(sample),
      );
    }
    for (const ids of lockSamples) {
      expect(sortParticipantLockOrder(id(ids))).toEqual(
        sortParticipantLockOrder(ids),
      );
    }
  });
});

test("[control:b02-category-assoc] regrouping preserves oversight audit replay and lock-order composition without effects", () => {
  withoutSideEffects(() => {
    const stepA = (input: OversightAuditReplayInput) =>
      replayOversightAuditEvents(input);
    const stepB = (res: OversightAuditReplayResult) =>
      replayOversightAuditEvents(
        withEvents([
          {
            viewerParticipantId: viewerA,
            conversationId: convA,
            accessScope: "agent_owner",
            eventKind: "content_read",
            nowMs: baseNow + OVERSIGHT_AUDIT_DEDUP_WINDOW_MS * 3,
          },
        ])(res),
      );
    const stepC = (res: OversightAuditReplayResult) =>
      replayOversightAuditEvents(replayToInput(res));

    for (const sample of replaySamples) {
      const leftGrouped = stepC(stepB(stepA(sample)));
      const rightGrouped = ((input: OversightAuditReplayInput) => {
        const bc = (res: OversightAuditReplayResult) => stepC(stepB(res));
        return bc(stepA(input));
      })(sample);
      expect(leftGrouped).toEqual(rightGrouped);
      expect(
        replayOversightAuditEvents(
          replayToInput(replayOversightAuditEvents(sample)),
        ),
      ).toEqual({
        state: replayOversightAuditEvents(sample).state,
        events: [],
        emitted: [],
      });
    }

    for (const ids of lockSamples) {
      const a = (xs: readonly ParticipantId[]) => sortParticipantLockOrder(xs);
      const b = (xs: readonly ParticipantId[]) =>
        sortParticipantLockOrder([...xs, viewerB]);
      const c = (xs: readonly ParticipantId[]) => sortParticipantLockOrder(xs);
      expect(c(b(a(ids)))).toEqual(((xs) => c(b(xs)))(a(ids)));
    }
  });
});
