import { ADAPTER_ACCOUNT_KEPT, ADAPTER_KIND_ACTIVE } from "@nech/contracts";
import type { QuotaExceeded } from "@nech/domain";
import { createHash, randomBytes } from "node:crypto";
import type { ParticipantPrincipal } from "@nech/auth";
import {
  Conflict,
  Forbidden,
  InvalidInput,
  IdempotencyConflict,
  StorageUnavailable,
} from "@nech/domain";
import { Effect } from "effect";
import { ParticipantInvocation } from "./messaging";

export type AdapterFailure =
  | QuotaExceeded
  | Forbidden
  | InvalidInput
  | StorageUnavailable
  | IdempotencyConflict
  | Conflict
  | { readonly _tag: "AdapterUnavailable" }
  | { readonly _tag: "TelegramUnavailable" };
export function adapterActor() {
  return Effect.gen(function* () {
    const actor = yield* (yield* ParticipantInvocation).currentPrincipal;
    if (actor.kind !== "human" || actor.authMode !== "jwt")
      return yield* Effect.fail(
        new Forbidden({ reason: "adapter access denied" }),
      );
    return actor;
  });
}
export function adapterOutcome(outcome: string): AdapterFailure | undefined {
  switch (outcome) {
    case "ok":
    case "already_revoked":
      return;
    case "forbidden":
      return new Forbidden({ reason: "adapter access denied" });
    case "invalid_input":
      return new InvalidInput({
        reason: "invalid adapter settings",
        issues: [],
      });
    case "conflict":
      return new IdempotencyConflict({ reason: "adapter conflict" });
    case "account_kept":
      return new Conflict({ reason: ADAPTER_ACCOUNT_KEPT });
    case "kind_active":
      return new Conflict({ reason: ADAPTER_KIND_ACTIVE });
    case "made_by_nech":
      return new InvalidInput({
        reason:
          "Nech makes the webhook token of a Telegram bot. Save the bot token, and Nech gives Telegram a new webhook token.",
        issues: [],
      });
    case "not_found":
      return { _tag: "AdapterUnavailable" };
    default:
      return new StorageUnavailable({ reason: "unexpected adapter outcome" });
  }
}
export function createAdapterCode() {
  const code = randomBytes(24).toString("base64url");
  return { code, hash: createHash("sha256").update(code).digest("hex") };
}
export function mayClaimAdapterEvent(
  principal: ParticipantPrincipal,
  event?: { adapterId: string; bindingId: string },
) {
  return (
    event === undefined ||
    (principal.kind === "human" &&
      principal.authMode === "adapter" &&
      principal.adapterId === event.adapterId &&
      principal.bindingId === event.bindingId)
  );
}
export interface AdapterDeliveryJob {
  readonly workspaceId: string;
  readonly adapterDeliveryId: string;
}
export type EnqueueAdapterDelivery = (
  job: AdapterDeliveryJob,
  options: { idempotencyKey: string; retry: { maxAttempts: 1 } },
) => Promise<void>;
export async function enqueueAdapterDeliveries(
  jobs: readonly AdapterDeliveryJob[],
  enqueue: EnqueueAdapterDelivery,
) {
  for (const job of jobs)
    await enqueue(job, {
      idempotencyKey: "adapter:" + job.adapterDeliveryId,
      retry: { maxAttempts: 1 },
    });
}
