import type { AdapterBindingId, AdapterId } from "@nech/auth";
import type { RequestStatus } from "./messaging";
export type AdapterKind = "email" | "telegram";
export function telegramBotAccount(token: string): string | null {
  return /^([0-9]+):[A-Za-z0-9_-]+$/.exec(token)?.[1] ?? null;
}
export type AdapterBindingState = "active" | "revoked";
export type AdapterDeliveryState =
  "pending" | "leased" | "sent" | "dead_letter";
export type A2aTaskState =
  | "submitted"
  | "working"
  | "input-required"
  | "completed"
  | "canceled"
  | "failed"
  | "rejected";
export interface AdapterEventClaim {
  readonly adapterId: AdapterId;
  readonly bindingId: AdapterBindingId;
  readonly eventId: string;
}
export interface A2aTaskStatus {
  readonly state: A2aTaskState;
  readonly timestamp: string;
}
export function toA2aTaskState(status: RequestStatus): A2aTaskState {
  switch (status) {
    case "requested":
      return "submitted";
    case "accepted":
    case "submitted":
      return "working";
    case "needs_input":
      return "input-required";
    case "completed":
      return "completed";
    case "declined":
      return "rejected";
    case "failed":
    case "expired":
      return "failed";
    case "cancelled":
      return "canceled";
    default: {
      const unreachable: never = status;
      return unreachable;
    }
  }
}
export function toA2aTaskStatus(state: A2aTaskState, at: Date): A2aTaskStatus {
  return { state, timestamp: at.toISOString() };
}
export function buildOutboundA2aEnvelope(
  deliveryId: string,
  conversationId: string,
  frozenBody: string,
): string {
  const data: unknown = JSON.parse(frozenBody);
  if (typeof data !== "object" || data === null || Array.isArray(data))
    throw new TypeError("Expected a frozen object");
  return `{"jsonrpc":"2.0","id":${JSON.stringify(deliveryId)},"method":"message/send","params":{"message":{"kind":"message","role":"agent","messageId":${JSON.stringify(deliveryId)},"contextId":${JSON.stringify(conversationId)},"parts":[{"kind":"data","data":${frozenBody}}]}}}`;
}
