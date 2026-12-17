import type { PlanId } from "../packages/domain/src/billing";
import {
  clampRetention,
  isPurgeDue,
  redactBlocks,
  retentionBounds,
  type RetentionBounds,
  type RetentionWindows,
} from "../packages/domain/src/compliance";
import type {
  RedactedBlock,
  StoredBlock,
} from "../packages/domain/src/messaging";

type Exact<A, B> = [A, B] extends [B, A] ? true : never;

export type PurgeKind = "blob" | "tombstone" | "ai_usage" | "audit";
export type PurgeDueFlag = boolean;
export type StoredBlockList = readonly StoredBlock[];
export type RedactedBlockList = readonly [RedactedBlock, ...StoredBlock[]];

export const b23CategoryTypedWitness = {
  retentionBounds,
  clampRetention,
  isPurgeDue,
  redactBlocks,
} satisfies {
  retentionBounds: (plan: PlanId) => RetentionBounds;
  clampRetention: (windows: RetentionWindows, plan: PlanId) => RetentionWindows;
  isPurgeDue: (
    kind: PurgeKind,
    at: number,
    now: number,
    days: number,
  ) => PurgeDueFlag;
  redactBlocks: (blocks: StoredBlockList) => RedactedBlockList;
};

export const b23Composites = {
  doubleClamp: (windows: RetentionWindows, plan: PlanId): RetentionWindows =>
    clampRetention(clampRetention(windows, plan), plan),
  purgeDueAfterClamp: (
    windows: RetentionWindows,
    plan: PlanId,
    at: number,
    now: number,
  ): PurgeDueFlag =>
    isPurgeDue(
      "blob",
      at,
      now,
      clampRetention(windows, plan).revokedBlobRetentionDays,
    ),
  clampChain: true satisfies Exact<
    ReturnType<typeof clampRetention>,
    RetentionWindows
  >,
  purgeChain: true satisfies Exact<ReturnType<typeof isPurgeDue>, PurgeDueFlag>,
  redactChain: true satisfies Exact<
    ReturnType<typeof redactBlocks>,
    RedactedBlockList
  >,
};
