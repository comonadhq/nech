import { Schema } from "effect";
import { UuidStringSchema as id } from "./messaging";

const provider = Schema.Literals(["slack", "github", "linear"]);
const direction = Schema.Literals(["two_way", "outbound", "inbound"]);
const aiSyncMode = Schema.Literals(["hold", "auto", "skip"]);
const status = Schema.Literals(["active", "paused", "disabled"]);
const deliveryStatus = Schema.Literals([
  "awaiting_approval",
  "pending",
  "leased",
  "sent",
  "skipped",
  "dead_letter",
]);
const displayName = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(80),
);
const targetRef = Schema.String.check(
  Schema.isMinCodePoints(2),
  Schema.isMaxCodePoints(255),
);
const options = {
  direction: Schema.optionalKey(direction),
  aiSyncMode: Schema.optionalKey(aiSyncMode),
};
export const ChannelSyncCreateInputSchema = Schema.Struct({
  conversationId: id,
  provider,
  displayName,
  targetRef,
  team: Schema.optionalKey(Schema.Boolean),
  ...options,
});
export const ChannelSyncUpdateInputSchema = Schema.Struct({
  syncId: id,
  displayName: Schema.optionalKey(displayName),
  status: Schema.optionalKey(status),
  ...options,
});
export const ChannelSyncSetCredentialsInputSchema = Schema.Struct({
  syncId: id,
  credentialKind: Schema.Literals(["webhook_secret", "api_token"]),
  secret: Schema.String.check(Schema.isPattern(/^[!-~]{16,512}$/)),
});
export const ChannelSyncListInputSchema = Schema.Struct({
  conversationId: Schema.optionalKey(id),
});
export const ChannelSyncListDeliveriesInputSchema = Schema.Struct({
  syncId: Schema.optionalKey(id),
  status: Schema.optionalKey(deliveryStatus),
  offset: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(2147483647),
    ),
  ),
});
export const ChannelSyncDecisionInputSchema = Schema.Struct({ deliveryId: id });
export const ChannelSyncReceiptSchema = Schema.Struct({ id });
export const ChannelSyncListResponseSchema = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id,
      conversationId: id,
      provider,
      displayName,
      targetRef,
      team: Schema.Boolean,
      direction,
      aiSyncMode,
      status,
    }),
  ),
});
export const ChannelSyncListDeliveriesResponseSchema = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id,
      conversationId: id,
      syncId: id,
      messageId: id,
      senderParticipantId: id,
      status: deliveryStatus,
      attempt: Schema.Int,
      approvedByParticipantId: Schema.NullOr(id),
      rejectedByParticipantId: Schema.NullOr(id),
      providerMessageId: Schema.NullOr(Schema.String),
      lastFailureCode: Schema.NullOr(Schema.String),
      createdAt: Schema.String,
    }),
  ),
});
export type ChannelSyncListInput = typeof ChannelSyncListInputSchema.Type;
export type ChannelSyncListResponse = typeof ChannelSyncListResponseSchema.Type;
export type ChannelSyncListDeliveriesInput =
  typeof ChannelSyncListDeliveriesInputSchema.Type;
export type ChannelSyncListDeliveriesResponse =
  typeof ChannelSyncListDeliveriesResponseSchema.Type;
export type ChannelSyncReceipt = typeof ChannelSyncReceiptSchema.Type;
export type ChannelSyncWrite =
  | { op: "create"; input: typeof ChannelSyncCreateInputSchema.Type }
  | { op: "update"; input: typeof ChannelSyncUpdateInputSchema.Type }
  | {
      op: "setCredentials";
      input: typeof ChannelSyncSetCredentialsInputSchema.Type;
    }
  | {
      op: "approveDelivery" | "rejectDelivery";
      input: typeof ChannelSyncDecisionInputSchema.Type;
    };
export const isSyncList = Schema.is(ChannelSyncListResponseSchema);
export const isSyncDeliveryList = Schema.is(
  ChannelSyncListDeliveriesResponseSchema,
);
export const isSyncReceipt = Schema.is(ChannelSyncReceiptSchema);
