import type {
  ChannelSyncCreateInputDto,
  ChannelSyncUpdateInputDto,
  ChannelSyncSetCredentialsInputDto,
  ChannelSyncListDeliveriesInputDto,
  ChannelSyncListDeliveriesResponseDto,
  ChannelSyncListResponseDto,
} from "@nech/contracts";
import {
  array,
  bool,
  exact,
  id,
  nonBlank,
  nonNegative,
  nullable,
  oneOf,
  optional,
  parser,
  string,
} from "./dto-guards";
import type { WebConversationMessage } from "./workspace-shell-model";

export type Destination = ChannelSyncListResponseDto["items"][number];
export type Delivery = ChannelSyncListDeliveriesResponseDto["items"][number];
export const providers = { slack: "Slack", github: "GitHub", linear: "Linear" };
export const targets = {
  slack: "C0123456789",
  github: "acme/app#42",
  linear: "ENG-12",
};
export const directions = {
  two_way: "Two-way",
  outbound: "Send only",
  inbound: "Receive only",
};
export const policies = {
  hold: "Hold AI posts for approval",
  auto: "Send AI posts automatically",
  skip: "Keep AI posts in Nech",
};
export const states = {
  active: "Active",
  paused: "Paused",
  disabled: "Disabled",
};
export const deliveryStates = {
  awaiting_approval: "Waiting for approval",
  pending: "Queued",
  leased: "Sending",
  sent: "Sent",
  skipped: "Skipped",
  dead_letter: "Delivery failed",
};

export function isInternalOnlyMessage(
  message: Pick<
    WebConversationMessage,
    | "status"
    | "syncExternal"
    | "senderKind"
    | "senderHandle"
    | "senderParticipantId"
  >,
) {
  if (message.status !== "live" || message.syncExternal !== false) return false;
  if (message.senderKind !== "service") return true;
  const id = message.senderParticipantId.toLowerCase().replaceAll("-", "");
  return message.senderHandle !== "sync-" + id.slice(0, 27);
}

export function hasOutbound(
  items: readonly Pick<Destination, "status" | "direction">[],
) {
  return items.some(
    (item) =>
      item.status === "active" &&
      (item.direction === "outbound" || item.direction === "two_way"),
  );
}
export function canManageSync(
  kind: string,
  channelRole: string,
  canManageWorkspace: boolean,
) {
  return kind === "human" && (channelRole === "owner" || canManageWorkspace);
}
export function waitingLabel(count: number) {
  return count === 1
    ? "1 AI message waiting to share"
    : count + " AI messages waiting to share";
}

export function nextDeliveryOffset(offset: number, count: number) {
  return count === 100 ? offset + count : undefined;
}

export function deliveryHistory(
  pages: readonly ChannelSyncListDeliveriesResponseDto[],
  destination: Pick<Destination, "id" | "conversationId">,
) {
  const rows = new Map<string, Delivery>();
  for (const { items } of pages) {
    for (const item of items) {
      if (
        item.syncId === destination.id &&
        item.conversationId === destination.conversationId &&
        !rows.has(item.id)
      )
        rows.set(item.id, item);
    }
  }
  return [...rows.values()];
}

export const provider = oneOf("slack", "github", "linear");
export const direction = oneOf("two_way", "outbound", "inbound");
export const aiSyncMode = oneOf("hold", "auto", "skip");
const status = oneOf("active", "paused", "disabled");
const deliveryStatus = oneOf(
  "awaiting_approval",
  "pending",
  "leased",
  "sent",
  "skipped",
  "dead_letter",
);
const displayName = nonBlank(80);
const targetRef = nonBlank(255);
const options = {
  direction: optional(direction),
  aiSyncMode: optional(aiSyncMode),
};
export const isCreate = exact<ChannelSyncCreateInputDto>({
  conversationId: id,
  provider,
  displayName,
  targetRef,
  team: optional(bool),
  ...options,
});
export type SyncChanges = Omit<ChannelSyncUpdateInputDto, "syncId">;
export const isUpdate = exact<SyncChanges>({
  displayName: optional(displayName),
  status: optional(status),
  ...options,
});
export const isCredential = exact<
  Omit<ChannelSyncSetCredentialsInputDto, "syncId">
>({
  credentialKind: oneOf("api_token", "webhook_secret"),
  secret: (value): value is string =>
    string(value) && /^[!-~]{16,512}$/.test(value),
});
export const isDeliveryQuery = exact<ChannelSyncListDeliveriesInputDto>({
  syncId: optional(id),
  status: optional(deliveryStatus),
  offset: optional(nonNegative),
});
export const parseReceipt = parser(exact<{ id: string }>({ id }));
export const parseSyncList = parser(
  exact<ChannelSyncListResponseDto>({
    items: array(
      exact<Destination>({
        id,
        conversationId: id,
        provider,
        displayName,
        targetRef,
        team: bool,
        direction,
        aiSyncMode,
        status,
      }),
    ),
  }),
);
export const parseDeliveryList = parser(
  exact<ChannelSyncListDeliveriesResponseDto>({
    items: array(
      exact<Delivery>({
        id,
        conversationId: id,
        syncId: id,
        messageId: id,
        senderParticipantId: id,
        status: deliveryStatus,
        attempt: nonNegative,
        createdAt: string,
        approvedByParticipantId: nullable(id),
        rejectedByParticipantId: nullable(id),
        providerMessageId: nullable(string),
        lastFailureCode: nullable(string),
      }),
    ),
  }),
);
