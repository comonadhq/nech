import {
  Forbidden,
  type RedactionReason,
  type Unauthenticated,
  type InvalidInput,
  type MessageUnavailable,
  type Conflict,
  StorageUnavailable,
} from "@nech/domain";
import type { ParticipantPrincipal } from "@nech/auth";
import { ParticipantInvocation } from "./messaging";
import { Context, Effect } from "effect";
import type { Result, WorkspaceId } from "@nech/auth";

export interface ComplianceStorageEntry {
  readonly name: string;
  readonly folder: boolean;
}

export interface ComplianceStorage<Failure> {
  listObjects(
    bucket: string,
    prefix: string,
    options: { readonly offset: number; readonly limit: number },
  ): Promise<Result<readonly ComplianceStorageEntry[], Failure>>;
  deleteObject(bucket: string, key: string): Promise<Result<void, Failure>>;
}

export class ComplianceObjectStore extends Context.Service<
  ComplianceObjectStore,
  ComplianceStorage<{ readonly _tag: string }>
>()("@nech/application/ComplianceObjectStore") {}

export function purgeWorkspaceStorage(workspaceId: WorkspaceId) {
  return Effect.gen(function* () {
    const storage = yield* ComplianceObjectStore;
    let deleted = 0;
    for (const bucket of ["artefacts", "workspace-exports"]) {
      const result = yield* Effect.tryPromise({
        try: () => purgeStoragePrefix(storage, bucket, workspaceId),
        catch: () =>
          new StorageUnavailable({ reason: "workspace storage purge failed" }),
      });
      if (!result.ok)
        return yield* new StorageUnavailable({ reason: result.error._tag });
      deleted += result.value;
    }
    return deleted;
  });
}

export async function purgeStoragePrefix<Failure>(
  storage: ComplianceStorage<Failure>,
  bucket: string,
  prefix: string,
): Promise<Result<number, Failure>> {
  let deleted = 0;
  const directories = [prefix.replace(/\/$/u, "")];
  for (const prefix of directories) {
    const keys: string[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await storage.listObjects(bucket, prefix, {
        offset,
        limit: 100,
      });
      if (!page.ok) return page;
      for (const entry of page.value) {
        const key = prefix + "/" + entry.name;
        if (entry.folder) directories.push(key);
        else keys.push(key);
      }
      if (page.value.length < 100) break;
    }
    for (const key of keys) {
      const result = await storage.deleteObject(bucket, key);
      if (!result.ok) return result;
      deleted++;
    }
  }
  return { ok: true, value: deleted };
}

export interface WorkspaceExportAttempt {
  readonly put: () => Promise<void>;
  readonly complete: () => Promise<"ready" | "already_published" | "stale">;
  readonly fail: () => Promise<
    "failed" | "already_published" | "stale" | "invalid_input"
  >;
  readonly remove: () => Promise<void>;
}

export function publishWorkspaceExport(attempt: WorkspaceExportAttempt) {
  return Effect.uninterruptible(
    Effect.tryPromise(async () => {
      let outcome;
      try {
        await attempt.put();
        outcome = await attempt.complete();
      } catch {
        outcome = await attempt.fail();
      }
      if (outcome === "failed" || outcome === "stale") await attempt.remove();
      if (outcome === "invalid_input")
        throw new Error("invalid export failure input");
      return outcome;
    }),
  );
}

export type ComplianceCommand =
  | {
      readonly type: "audit.list";
      readonly eventType?: string;
      readonly entityType?: string;
      readonly entityId?: string;
      readonly actorParticipantId?: string;
      readonly conversationId?: string;
      readonly from?: string;
      readonly to?: string;
      readonly afterOccurredAt?: string;
      readonly afterId?: string;
      readonly limit?: number;
    }
  | { readonly type: "audit.get"; readonly auditEventId: string }
  | { readonly type: "retention.get" }
  | {
      readonly type: "retention.update";
      readonly revokedBlobRetentionDays?: number;
      readonly deletedMessageRetentionDays?: number;
      readonly aiUsageRetentionDays?: number;
      readonly auditRetentionDays?: number;
    }
  | {
      readonly type: "messages.redactCorrelated";
      readonly messageId: string;
      readonly reason: RedactionReason;
    }
  | { readonly type: "exports.create"; readonly idempotencyKey: string }
  | { readonly type: "exports.list"; readonly limit?: number }
  | {
      readonly type: "exports.get" | "exports.download";
      readonly exportId: string;
    }
  | {
      readonly type: "workspaces.requestDeletion" | "workspaces.cancelDeletion";
    };

export type ComplianceFailure =
  | Unauthenticated
  | Forbidden
  | InvalidInput
  | MessageUnavailable
  | Conflict
  | StorageUnavailable;

export class ComplianceStore extends Context.Service<
  ComplianceStore,
  {
    readonly execute: (
      principal: ParticipantPrincipal,
      command: ComplianceCommand,
    ) => Effect.Effect<unknown, ComplianceFailure>;
  }
>()("@nech/application/ComplianceStore") {}

export function executeCompliance(command: ComplianceCommand) {
  return Effect.gen(function* () {
    const principal = yield* (yield* ParticipantInvocation).currentPrincipal;
    if (principal.kind !== "human" || principal.authMode !== "jwt")
      return yield* new Forbidden({ reason: "human JWT required" });
    return yield* (yield* ComplianceStore).execute(principal, command);
  });
}
