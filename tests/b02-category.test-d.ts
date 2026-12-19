import type { ParticipantId } from "@nech/auth";
import {
  decideOversightAudit,
  evaluateOversightAccess,
  replayOversightAuditEvents,
  sortParticipantLockOrder,
  type OversightAccessDecision,
  type OversightAccessState,
  type OversightAuditDecision,
  type OversightAuditReplayInput,
  type OversightAuditReplayResult,
  type OversightAuditState,
  type OversightOpenEvent,
} from "../packages/domain/src/oversight";

type Exact<A, B> = [A, B] extends [B, A] ? true : never;

export const b02CategoryTypedWitness = {
  decideOversightAudit,
  replayOversightAuditEvents,
  sortParticipantLockOrder,
  evaluateOversightAccess,
} satisfies {
  decideOversightAudit: (
    state: OversightAuditState,
    event: OversightOpenEvent,
  ) => OversightAuditDecision;
  replayOversightAuditEvents: (
    input: OversightAuditReplayInput,
  ) => OversightAuditReplayResult;
  sortParticipantLockOrder: (
    ids: readonly ParticipantId[],
  ) => readonly ParticipantId[];
  evaluateOversightAccess: (
    state: OversightAccessState,
    target: Parameters<typeof evaluateOversightAccess>[1],
  ) => OversightAccessDecision;
};

export const b02Composites = {
  doubleSort: (ids: readonly ParticipantId[]): readonly ParticipantId[] =>
    sortParticipantLockOrder(sortParticipantLockOrder(ids)),
  replayIdempotent: (
    input: OversightAuditReplayInput,
  ): OversightAuditReplayResult => {
    const first = replayOversightAuditEvents(input);
    return replayOversightAuditEvents({
      state: first.state,
      events: first.events,
    });
  },
  auditDecisionReturn: true satisfies Exact<
    ReturnType<typeof decideOversightAudit>,
    OversightAuditDecision
  >,
  replayReturn: true satisfies Exact<
    ReturnType<typeof replayOversightAuditEvents>,
    OversightAuditReplayResult
  >,
  sortReturn: true satisfies Exact<
    ReturnType<typeof sortParticipantLockOrder>,
    readonly ParticipantId[]
  >,
};
