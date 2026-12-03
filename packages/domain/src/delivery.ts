import {
  parseOutboxId,
  parseWorkspaceId,
  type OutboxId,
  type WorkspaceId,
} from "@nech/auth";
import { Data, Effect, Schema } from "effect";
import {
  Forbidden,
  InvalidInput,
  StorageUnavailable,
  UuidStringSchema,
} from "./messaging";

export const DeliveryJobSchema = Schema.Struct({
  workspaceId: UuidStringSchema,
  outboxId: UuidStringSchema,
});

export type DeliveryJobInput = Schema.Schema.Type<typeof DeliveryJobSchema>;

export interface DeliveryJobCommand {
  readonly workspaceId: WorkspaceId;
  readonly outboxId: OutboxId;
}

export interface DeliveryJobResult {
  readonly workspaceId: string;
  readonly outboxId: string;
  readonly messageId: string;
  readonly conversationId: string;
  readonly sequence: string;
  readonly status: string;
}

export class OutboxUnavailable extends Data.TaggedError("OutboxUnavailable")<{
  readonly reason: string;
}> {}

export type DeliveryJobFailure =
  InvalidInput | Forbidden | OutboxUnavailable | StorageUnavailable;

export function parseDeliveryJobCommand(
  input: DeliveryJobInput,
): Effect.Effect<DeliveryJobCommand, InvalidInput> {
  const parsedWorkspace = parseWorkspaceId(input.workspaceId);
  const parsedOutbox = parseOutboxId(input.outboxId);
  if (!parsedWorkspace.ok || !parsedOutbox.ok) {
    return Effect.fail(
      new InvalidInput({
        reason: "invalid DeliveryJob identifiers",
        issues: ["invalid DeliveryJob identifiers"],
      }),
    );
  }
  return Effect.succeed({
    workspaceId: parsedWorkspace.value,
    outboxId: parsedOutbox.value,
  });
}
