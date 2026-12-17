import exportEntities from "./export-entities.json";
import { Schema } from "effect";
import type { PlanId } from "./billing";
import type { RedactedBlock, StoredBlock } from "./messaging";

export function redactBlocks(
  blocks: readonly StoredBlock[],
): readonly [RedactedBlock, ...StoredBlock[]] {
  const marker: RedactedBlock = {
    type: "redacted",
    reason: "correlated_redaction",
  };
  const ref = blocks[1];
  if (
    ref?.type === "request_ref" ||
    ref?.type === "handoff_ref" ||
    ref?.type === "knowledge_ref"
  )
    return [marker, ref];
  return [marker];
}

export const DEFAULT_RETENTION_WINDOWS = {
  revokedBlobRetentionDays: 30,
  deletedMessageRetentionDays: 30,
  aiUsageRetentionDays: 90,
  auditRetentionDays: 365,
};
export type RetentionWindows = typeof DEFAULT_RETENTION_WINDOWS;
export type RetentionBounds = {
  readonly [K in keyof RetentionWindows]: readonly [number, number];
};
const basic: RetentionBounds = {
  revokedBlobRetentionDays: [7, 90],
  deletedMessageRetentionDays: [7, 90],
  aiUsageRetentionDays: [30, 90],
  auditRetentionDays: [365, 365],
};
const expanded: RetentionBounds = {
  revokedBlobRetentionDays: [1, 365],
  deletedMessageRetentionDays: [1, 365],
  aiUsageRetentionDays: [30, 365],
  auditRetentionDays: [365, 2555],
};
export const RETENTION_BOUNDS = {
  beta: basic,
  personal: basic,
  team: expanded,
  business: expanded,
} satisfies Record<PlanId, RetentionBounds>;
export function retentionBounds(plan: PlanId): RetentionBounds {
  return RETENTION_BOUNDS[plan];
}
export function clampRetention(
  windows: RetentionWindows,
  plan: PlanId,
): RetentionWindows {
  const bounds = retentionBounds(plan);
  function clamp(key: keyof RetentionWindows) {
    const [min, max] = bounds[key];
    return Math.min(max, Math.max(min, windows[key]));
  }
  return {
    revokedBlobRetentionDays: clamp("revokedBlobRetentionDays"),
    deletedMessageRetentionDays: clamp("deletedMessageRetentionDays"),
    aiUsageRetentionDays: clamp("aiUsageRetentionDays"),
    auditRetentionDays: clamp("auditRetentionDays"),
  };
}
export function isPurgeDue(
  kind: "blob" | "tombstone" | "ai_usage" | "audit",
  at: number,
  now: number,
  days: number,
): boolean {
  const cutoff = now - days * 86400000;
  switch (kind) {
    case "blob":
    case "tombstone":
      return at <= cutoff;
    case "audit":
      return false;
    case "ai_usage": {
      const date = new Date(now);
      date.setUTCDate(1);
      date.setUTCHours(0, 0, 0, 0);
      return at < cutoff && at < date.getTime();
    }
    default:
      return kind satisfies never;
  }
}
export const REDACTION_REASONS = literals(
  "personal_data",
  "confidential",
  "legal_request",
  "other",
);
export const RedactionReasonSchema = Schema.Literals(REDACTION_REASONS);
export type RedactionReason = Schema.Schema.Type<typeof RedactionReasonSchema>;
function literals<const T extends readonly string[]>(...names: T): T {
  return names;
}
export const EXPORT_ENTITIES = Object.freeze(exportEntities);
export const MAX_EXPORT_BINARY_BYTES = 104_857_600;
export const MAX_EXPORT_ARCHIVE_BYTES = 268_435_456;
export interface ExportEntityEntry {
  readonly entity: (typeof EXPORT_ENTITIES)[number];
  readonly rowCount: number;
  readonly sha256: string;
}
export interface ExportArtefactEntry {
  readonly artefactId: string;
  readonly versionId: string;
  readonly filename: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly truncated: boolean;
}
export interface ExportManifest {
  readonly format: "nech-workspace-export";
  readonly version: 1;
  readonly workspaceId: string;
  readonly exportId: string;
  readonly requestedByParticipantId: string;
  readonly createdAt: string;
  readonly entities: readonly ExportEntityEntry[];
  readonly artefacts: readonly ExportArtefactEntry[];
}
export function buildExportManifest(
  input: Omit<ExportManifest, "format" | "version" | "artefacts"> & {
    readonly artefacts: readonly Omit<ExportArtefactEntry, "truncated">[];
  },
): ExportManifest {
  let remaining = MAX_EXPORT_BINARY_BYTES;
  const artefacts = input.artefacts
    .toSorted((a, b) =>
      a.versionId < b.versionId ? -1 : a.versionId > b.versionId ? 1 : 0,
    )
    .map((entry) => {
      const truncated = entry.sizeBytes > remaining;
      remaining = truncated ? -1 : remaining - entry.sizeBytes;
      return { ...entry, truncated };
    });
  return { ...input, format: "nech-workspace-export", version: 1, artefacts };
}
export function isExcludedExportKey(key: string): boolean {
  return (
    /token|hash|secret|challenge|idempotency|^search.vector|^code./su.test(
      key,
    ) ||
    /^(?:storage.bucket|storage.object.key|frozen.email.body|ciphertext|iv|auth.tag|key.id|dm.pair.key|lease.expires.at|scan.lease.expires.at)$/su.test(
      key,
    )
  );
}
