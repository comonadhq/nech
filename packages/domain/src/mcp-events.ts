import {
  computeSha256Hex,
  parseConversationId,
  parseMessageId,
  type MessageId,
  type ConversationId,
  type ParticipantScope,
  type Result,
} from "@nech/auth";
import { Data } from "effect";
import { canonicalJson, sha256Hex } from "./approvals";
import type { DeliveryPayloadMode } from "./delivery";
import {
  parseDestinationUrl,
  type CanonicalDestinationUrl,
  type DestinationPolicyOptions,
} from "./egress";

export const MCP_EVENT_NAMES = [
  "message.mentioned",
  "message.created",
  "request.assigned",
  "request.ready",
  "handoff.assigned",
  "knowledge_request.received",
  "knowledge_request.answered",
  "approval.decided",
] as const;

export type McpEventName = (typeof MCP_EVENT_NAMES)[number];

export const MCP_EVENTS_EXTENSION_URI = "io.modelcontextprotocol/events";
export const MCP_EVENT_SUBSCRIPTION_CAP = 32;
export const MCP_EVENT_MIN_TTL_MS = 5 * 60 * 1000;
export const MCP_EVENT_MAX_TTL_MS = 24 * 60 * 60 * 1000;
export const MCP_EVENT_DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
export const MCP_EVENT_MIN_REFRESH_LEAD_MS = 60 * 1000;
export const MCP_EVENT_SECRET_OVERLAP_MS = 5 * 60 * 1000;
export const MCP_EVENT_VERIFICATION_TIMEOUT_MS = 8_000;
export const MCP_EVENT_VERIFICATION_MAX_RESPONSE_BYTES = 4_096;
export const MCP_EVENT_VERIFICATION_CACHE_TTL_MS = 15 * 60 * 1000;
export const MCP_EVENT_VERIFICATION_CACHE_MAX_ENTRIES = 4_096;
export const MCP_EVENT_MAX_PAYLOAD_BYTES = 262_144;
export const MCP_EVENT_MAX_ATTEMPTS = 8;
export const MCP_EVENT_DELIVERY_TTL_MS = 24 * 60 * 60 * 1000;
export const MCP_EVENT_CALLBACK_ERROR_CODE = -32015;
export const STANDARD_WEBHOOK_SECRET_PREFIX = "whsec_";
export const STANDARD_WEBHOOK_MIN_BYTES = 24;
export const STANDARD_WEBHOOK_MAX_BYTES = 64;

export class CallbackEndpointError extends Data.TaggedError(
  "CallbackEndpointError",
)<{
  readonly reason: string;
}> {}

export class DeliveryFailed extends Data.TaggedError("DeliveryFailed")<{
  readonly reason: string;
  readonly retryable: boolean;
}> {}

export type McpEventArguments =
  | {
      readonly conversationId?: ConversationId;
      readonly threadRootMessageId?: never;
      readonly rootsOnly?: boolean;
    }
  | {
      readonly conversationId: ConversationId;
      readonly threadRootMessageId: MessageId;
      readonly rootsOnly?: false;
    };

export interface McpEventCatalogItem {
  readonly name: McpEventName;
  readonly description: string;
  readonly delivery: readonly ["webhook"];
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly payloadSchema: Readonly<Record<string, unknown>>;
}

export interface ParsedMcpEventSubscribe {
  readonly name: McpEventName;
  readonly arguments: McpEventArguments;
  readonly canonicalArgumentsJson: string;
  readonly destination: CanonicalDestinationUrl;
  readonly rawSecret: string;
  readonly secretBytes: Uint8Array;
  readonly secretSha256: string;
  readonly grantedTtlMs: number;
}

export type ParsedMcpEventUnsubscribe =
  | {
      readonly kind: "by_identity";
      readonly name: McpEventName;
      readonly arguments: McpEventArguments;
      readonly canonicalArgumentsJson: string;
      readonly destination: CanonicalDestinationUrl;
    }
  | {
      readonly kind: "by_id";
      readonly subscriptionId: string;
    };

export interface SubscriptionRecord {
  readonly id: string;
  readonly ownerKey: string;
  readonly generation: number;
  readonly expiresAtMs: number;
  readonly revoked: boolean;
  readonly secretSha256: string;
  readonly prevSecretSha256: string | null;
  readonly overlapUntilMs: number | null;
}

export interface SubscriptionState {
  readonly subscriptions: readonly SubscriptionRecord[];
  readonly nowMs: number;
}

export type SubscriptionAction =
  | {
      readonly _tag: "subscribe";
      readonly id: string;
      readonly ownerKey: string;
      readonly verified: boolean;
      readonly secretSha256: string;
      readonly ttlMs: number;
      readonly nowMs: number;
    }
  | {
      readonly _tag: "unsubscribe";
      readonly id: string;
      readonly ownerKey: string;
      readonly nowMs: number;
    }
  | {
      readonly _tag: "revoke_410";
      readonly id: string;
      readonly leaseToken: string;
      readonly expectedLeaseToken: string;
      readonly generation: number;
      readonly nowMs: number;
    }
  | {
      readonly _tag: "tick";
      readonly nowMs: number;
    };

export interface SubscriptionRequest {
  readonly state: SubscriptionState;
  readonly action: SubscriptionAction;
}

export type SubscriptionDecision =
  | {
      readonly ok: true;
      readonly state: SubscriptionState;
      readonly generation: number;
      readonly refreshBeforeMs: number;
      readonly expiresAtMs: number;
      readonly rotatedOverlap: boolean;
    }
  | {
      readonly ok: false;
      readonly state: SubscriptionState;
      readonly reason:
        | "callback_unverified"
        | "cap_reached"
        | "invalid_ttl"
        | "stale_generation"
        | "stale_lease"
        | "not_found";
    };

export interface SubscriptionHistory {
  readonly state: SubscriptionState;
  readonly actions: readonly SubscriptionAction[];
}

export interface DeliveryState {
  readonly status: "pending" | "leased" | "sent" | "dead_letter";
  readonly attemptCount: number;
  readonly leaseToken: string | null;
  readonly subscriptionGeneration: number;
  readonly expiresAtMs: number;
}

export interface DeliveryTask {
  readonly deliveryId: string;
  readonly eventId: string;
  readonly subscriptionId: string;
  readonly subscriptionGeneration: number;
  readonly leaseToken: string;
  readonly attemptCount: number;
  readonly expiresAtMs: number;
  readonly nowMs: number;
}

export interface DeliveryReceipt {
  readonly outcome: "sent" | "retry" | "dead_letter";
  readonly revokeSubscription: boolean;
  readonly reason: string;
  readonly nextRetryAtMs: number | null;
}

export type McpDeliveryHttpOutcome =
  | {
      readonly kind: "http_response";
      readonly status: number;
      readonly responseBodyTruncated?: boolean | undefined;
    }
  | { readonly kind: "redirect_refused" }
  | { readonly kind: "destination_rejected" }
  | { readonly kind: "network_error"; readonly reason: string }
  | { readonly kind: "timeout" };

export type McpDeliveryClassification =
  | { readonly _tag: "sent" }
  | {
      readonly _tag: "retry";
      readonly reason: string;
      readonly nextRetryAtMs: number;
    }
  | {
      readonly _tag: "dead_letter";
      readonly reason: string;
      readonly revokeSubscription: boolean;
    };

export interface McpEventEnvelopeInput {
  readonly eventId: string;
  readonly name: McpEventName;
  readonly timestamp: string;
  readonly payloadMode: DeliveryPayloadMode;
  readonly workspaceId: string;
  readonly conversationId: string;
  readonly messageId: string;
  readonly sequence: string;
  readonly threadRootMessageId: string | null;
  readonly authorParticipantId: string;
  readonly createdAt: string;
  readonly requestId?: string | null | undefined;
  readonly handoffId?: string | null | undefined;
  readonly knowledgeRequestId?: string | null;
  readonly approvalId?: string | null;
  readonly text?: string | undefined;
}

export interface SerializedMcpEventEnvelope {
  readonly body: string;
  readonly byteLength: number;
  readonly truncated: boolean;
}

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function isPlainRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function decodeStrictStandardBase64(input: string): Uint8Array | undefined {
  if (input.length === 0 || input.length % 4 !== 0) {
    return undefined;
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(input)) {
    return undefined;
  }
  const padding = input.endsWith("==") ? 2 : input.endsWith("=") ? 1 : 0;
  const outputLength = (input.length / 4) * 3 - padding;
  const out = new Uint8Array(outputLength);
  let outIndex = 0;
  for (let i = 0; i < input.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(input.charAt(i));
    const c1 = BASE64_ALPHABET.indexOf(input.charAt(i + 1));
    const ch2 = input.charAt(i + 2);
    const ch3 = input.charAt(i + 3);
    const c2 = ch2 === "=" ? 0 : BASE64_ALPHABET.indexOf(ch2);
    const c3 = ch3 === "=" ? 0 : BASE64_ALPHABET.indexOf(ch3);
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      return undefined;
    }
    if (ch2 === "=" && ch3 !== "=") {
      return undefined;
    }
    if (ch2 === "=" && (c1 & 0x0f) !== 0) {
      return undefined;
    }
    if (ch3 === "=" && ch2 !== "=" && (c2 & 0x03) !== 0) {
      return undefined;
    }
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    out[outIndex] = (triple >> 16) & 0xff;
    outIndex += 1;
    if (ch2 !== "=") {
      out[outIndex] = (triple >> 8) & 0xff;
      outIndex += 1;
    }
    if (ch3 !== "=") {
      out[outIndex] = triple & 0xff;
      outIndex += 1;
    }
  }
  return out;
}

export function parseStandardWebhookSecret(
  rawSecret: string,
): Result<Uint8Array, string> {
  if (rawSecret.length === 0) {
    return { ok: false, error: "signing secret cannot be empty" };
  }
  if (rawSecret !== rawSecret.trim()) {
    return {
      ok: false,
      error: "signing secret must not have leading or trailing whitespace",
    };
  }
  if (hasControlChar(rawSecret)) {
    return {
      ok: false,
      error: "signing secret must not contain control characters",
    };
  }
  if (!rawSecret.startsWith(STANDARD_WEBHOOK_SECRET_PREFIX)) {
    return {
      ok: false,
      error: "signing secret must start with whsec_",
    };
  }
  const decoded = decodeStrictStandardBase64(
    rawSecret.slice(STANDARD_WEBHOOK_SECRET_PREFIX.length),
  );
  if (decoded === undefined) {
    return {
      ok: false,
      error: "whsec_ signing secret has invalid standard base64 payload",
    };
  }
  if (
    decoded.length < STANDARD_WEBHOOK_MIN_BYTES ||
    decoded.length > STANDARD_WEBHOOK_MAX_BYTES
  ) {
    return {
      ok: false,
      error: `decoded whsec_ signing secret must be between ${STANDARD_WEBHOOK_MIN_BYTES} and ${STANDARD_WEBHOOK_MAX_BYTES} bytes`,
    };
  }
  return { ok: true, value: decoded };
}

export function isMcpEventName(value: string): value is McpEventName {
  return MCP_EVENT_NAMES.some((name) => name === value);
}

function isMessageEvent(name: McpEventName) {
  return name === "message.created" || name === "message.mentioned";
}

export function requiredScopeForMcpEvent(name: McpEventName): ParticipantScope {
  switch (name) {
    case "message.mentioned":
    case "message.created":
      return "messages:read";
    case "request.ready":
    case "request.assigned":
      return "requests:read";
    case "handoff.assigned":
      return "handoffs:read";
    case "knowledge_request.received":
    case "knowledge_request.answered":
      return "knowledge:read";
    case "approval.decided":
      return "approvals:read";
    default: {
      const unhandled: never = name;
      return unhandled;
    }
  }
}

export function resolveMcpEventPayloadMode(input: {
  readonly principalKind: "human" | "machine" | "external-contact";
  readonly connectionPayloadMode?: DeliveryPayloadMode | undefined;
}): DeliveryPayloadMode {
  switch (input.principalKind) {
    case "external-contact":
      return "pointer";
    case "human":
      return "full";
    case "machine":
      return input.connectionPayloadMode === "pointer" ? "pointer" : "full";
    default: {
      const unhandled: never = input.principalKind;
      return unhandled;
    }
  }
}

const EVENT_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    conversation_id: {
      type: "string",
      format: "uuid",
      description: "Optional conversation UUID filter",
    },
  },
};

const MESSAGE_INPUT_SCHEMA = {
  ...EVENT_INPUT_SCHEMA,
  properties: {
    ...EVENT_INPUT_SCHEMA.properties,
    thread_root_message_id: {
      type: "string",
      format: "uuid",
      description:
        "Follow one thread in conversation_id. Omit roots_only or set it to false.",
    },
    roots_only: {
      type: "boolean",
      description: "Receive only messages that start a thread.",
    },
  },
  anyOf: [
    { not: { required: ["thread_root_message_id"] } },
    {
      required: ["conversation_id"],
      properties: { roots_only: { const: false } },
    },
  ],
};

function payloadSchemaForEvent(
  name: McpEventName,
  payloadMode: DeliveryPayloadMode,
): Readonly<Record<string, unknown>> {
  const baseProperties: Record<string, unknown> = {
    workspaceId: { type: "string", format: "uuid" },
    conversationId: { type: "string", format: "uuid" },
    messageId: { type: "string", format: "uuid" },
    sequence: { type: "string" },
    threadRootMessageId: { type: ["string", "null"], format: "uuid" },
    authorParticipantId: { type: "string", format: "uuid" },
    createdAt: { type: "string", format: "date-time" },
  };
  if (name === "request.assigned") {
    baseProperties.requestId = { type: ["string", "null"], format: "uuid" };
  }
  if (name === "handoff.assigned") {
    baseProperties.handoffId = { type: ["string", "null"], format: "uuid" };
  }
  const required = [
    "workspaceId",
    "conversationId",
    "messageId",
    "sequence",
    "threadRootMessageId",
    "authorParticipantId",
    "createdAt",
  ];
  if (name === "request.ready") {
    baseProperties.requestId = { type: "string", format: "uuid" };
    required.push("requestId");
  }
  if (
    name === "knowledge_request.received" ||
    name === "knowledge_request.answered"
  ) {
    baseProperties.knowledgeRequestId = { type: "string", format: "uuid" };
    required.push("knowledgeRequestId");
  }
  if (name === "approval.decided") {
    baseProperties.approvalId = { type: "string", format: "uuid" };
    required.push("approvalId");
  }
  if (payloadMode === "pointer") {
    baseProperties.pointerOnly = { type: "boolean", const: true };
    required.push("pointerOnly");
    return {
      type: "object",
      additionalProperties: false,
      required,
      properties: baseProperties,
    };
  }
  baseProperties.text = { type: "string" };
  baseProperties.truncated = { type: "boolean" };
  required.push("text", "truncated");
  return {
    type: "object",
    additionalProperties: false,
    required,
    properties: baseProperties,
  };
}

function eventDescription(name: McpEventName): string {
  switch (name) {
    case "message.mentioned":
      return "Fires when a joined conversation message mentions the subscribed participant.";
    case "message.created":
      return "Fires when another participant posts a message in a joined conversation.";
    case "request.ready":
      return "Someone finishes the last prerequisite for a request assigned to you or one you can claim.";
    case "request.assigned":
      return "Fires when a work request is assigned to or claimed by the subscribed participant.";
    case "handoff.assigned":
      return "Fires when a portable handoff targets the subscribed participant.";
    case "knowledge_request.received":
      return "Someone asks you a question.";
    case "knowledge_request.answered":
      return "Someone posts an answer to your question.";
    case "approval.decided":
      return "The approver accepts your request, declines it or asks for clarification.";
    default: {
      const unhandled: never = name;
      return unhandled;
    }
  }
}

export function listMcpEventDefinitions(
  scopes: readonly ParticipantScope[],
  payloadMode: DeliveryPayloadMode,
): readonly McpEventCatalogItem[] {
  const scopeSet = new Set<ParticipantScope>(scopes);
  const items: McpEventCatalogItem[] = [];
  for (const name of MCP_EVENT_NAMES) {
    if (!scopeSet.has(requiredScopeForMcpEvent(name))) {
      continue;
    }
    items.push({
      name,
      description: eventDescription(name),
      delivery: ["webhook"],
      inputSchema: isMessageEvent(name)
        ? MESSAGE_INPUT_SCHEMA
        : EVENT_INPUT_SCHEMA,
      payloadSchema: payloadSchemaForEvent(name, payloadMode),
    });
  }
  return items;
}

export function canonicalizeMcpEventArguments(args: McpEventArguments): string {
  return canonicalJson({
    ...(args.conversationId === undefined
      ? {}
      : { conversation_id: args.conversationId }),
    ...(args.threadRootMessageId === undefined
      ? {}
      : { thread_root_message_id: args.threadRootMessageId }),
    ...(args.rootsOnly ? { roots_only: true } : {}),
  });
}

export function deriveMcpEventSubscriptionId(input: {
  readonly workspaceId: string;
  readonly ownerKey: string;
  readonly canonicalUrl: string;
  readonly name: McpEventName;
  readonly canonicalArgumentsJson: string;
}): string {
  const digest = sha256Hex(
    canonicalJson({
      workspaceId: input.workspaceId,
      ownerKey: input.ownerKey,
      url: input.canonicalUrl,
      name: input.name,
      arguments: input.canonicalArgumentsJson,
    }),
  );
  return `sub_${digest.slice(0, 32)}`;
}

export function normalizeMcpEventTtlMs(
  rawTtlMs: unknown,
): Result<number, string> {
  if (rawTtlMs === undefined || rawTtlMs === null) {
    return { ok: true, value: MCP_EVENT_DEFAULT_TTL_MS };
  }
  if (
    typeof rawTtlMs !== "number" ||
    !Number.isSafeInteger(rawTtlMs) ||
    rawTtlMs <= 0
  ) {
    return {
      ok: false,
      error: "ttlMs must be a positive integer or null",
    };
  }
  const clamped = Math.min(
    MCP_EVENT_MAX_TTL_MS,
    Math.max(MCP_EVENT_MIN_TTL_MS, rawTtlMs),
  );
  return { ok: true, value: clamped };
}

export function computeMcpRefreshBeforeMs(
  nowMs: number,
  grantedTtlMs: number,
): number {
  const lead = Math.max(
    MCP_EVENT_MIN_REFRESH_LEAD_MS,
    Math.floor(grantedTtlMs * 0.9),
  );
  return nowMs + Math.min(lead, grantedTtlMs - 1);
}

function parseEventArguments(
  name: McpEventName,
  rawArgs: unknown,
): Result<McpEventArguments, string> {
  if (rawArgs === undefined || rawArgs === null) {
    return { ok: true, value: {} };
  }
  if (!isPlainRecord(rawArgs)) {
    return { ok: false, error: "arguments must be an object" };
  }
  const schema = isMessageEvent(name)
    ? MESSAGE_INPUT_SCHEMA
    : EVENT_INPUT_SCHEMA;
  for (const key of Object.keys(rawArgs)) {
    if (!Object.hasOwn(schema.properties, key)) {
      return { ok: false, error: `unsupported event argument: ${key}` };
    }
  }
  const { conversation_id, thread_root_message_id, roots_only } = rawArgs;
  if (roots_only !== undefined && typeof roots_only !== "boolean") {
    return { ok: false, error: "roots_only must be a boolean" };
  }
  const filters = roots_only ? { rootsOnly: true } : {};
  if (conversation_id === undefined) {
    if (thread_root_message_id !== undefined)
      return {
        ok: false,
        error: "thread_root_message_id requires conversation_id",
      };
    return { ok: true, value: filters };
  }
  const conversation =
    typeof conversation_id === "string"
      ? parseConversationId(conversation_id)
      : null;
  if (!conversation?.ok)
    return { ok: false, error: "conversation_id must be a valid UUID" };
  const conversationId = conversation.value;
  if (thread_root_message_id === undefined)
    return { ok: true, value: { conversationId, ...filters } };
  if (roots_only)
    return { ok: false, error: "Choose thread_root_message_id or roots_only" };
  const root =
    typeof thread_root_message_id === "string"
      ? parseMessageId(thread_root_message_id)
      : null;
  if (!root?.ok)
    return { ok: false, error: "thread_root_message_id must be a valid UUID" };
  return {
    ok: true,
    value: { conversationId, threadRootMessageId: root.value },
  };
}

export function parseMcpEventSubscribeParams(
  raw: unknown,
  destinationOptions?: DestinationPolicyOptions,
): Result<ParsedMcpEventSubscribe, string> {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "subscribe params must be an object" };
  }
  const rawName = raw.name;
  if (typeof rawName !== "string" || !isMcpEventName(rawName)) {
    return { ok: false, error: "unsupported event name" };
  }
  const parsedArgs = parseEventArguments(rawName, raw.arguments);
  if (!parsedArgs.ok) {
    return parsedArgs;
  }
  const rawDelivery = raw.delivery;
  if (!isPlainRecord(rawDelivery)) {
    return { ok: false, error: "delivery must be an object" };
  }
  if (rawDelivery.mode !== "webhook") {
    return { ok: false, error: "delivery.mode must be webhook" };
  }
  if (typeof rawDelivery.url !== "string") {
    return { ok: false, error: "delivery.url must be a string" };
  }
  const parsedUrl = parseDestinationUrl(rawDelivery.url, destinationOptions);
  if (!parsedUrl.ok) {
    return { ok: false, error: parsedUrl.error.message };
  }
  if (typeof rawDelivery.secret !== "string") {
    return { ok: false, error: "delivery.secret must be a whsec_ string" };
  }
  const parsedSecret = parseStandardWebhookSecret(rawDelivery.secret);
  if (!parsedSecret.ok) {
    return { ok: false, error: parsedSecret.error };
  }
  if (
    raw.cursor !== undefined &&
    raw.cursor !== null &&
    typeof raw.cursor !== "string"
  ) {
    return { ok: false, error: "cursor must be a string or null" };
  }
  const parsedTtl = normalizeMcpEventTtlMs(raw.ttlMs);
  if (!parsedTtl.ok) {
    return parsedTtl;
  }
  const canonicalArgumentsJson = canonicalizeMcpEventArguments(
    parsedArgs.value,
  );
  const secretSha256 = computeSha256Hex(parsedSecret.value);
  return {
    ok: true,
    value: {
      name: rawName,
      arguments: parsedArgs.value,
      canonicalArgumentsJson,
      destination: parsedUrl.value,
      rawSecret: rawDelivery.secret,
      secretBytes: parsedSecret.value,
      secretSha256,
      grantedTtlMs: parsedTtl.value,
    },
  };
}

export function parseMcpEventUnsubscribeParams(
  raw: unknown,
  destinationOptions?: DestinationPolicyOptions,
): Result<ParsedMcpEventUnsubscribe, string> {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "unsubscribe params must be an object" };
  }
  const directId =
    typeof raw.id === "string"
      ? raw.id
      : typeof raw.subscriptionId === "string"
        ? raw.subscriptionId
        : undefined;
  if (
    directId !== undefined &&
    raw.name === undefined &&
    raw.delivery === undefined
  ) {
    if (!/^sub_[a-f0-9]{16,64}$/.test(directId)) {
      return { ok: false, error: "invalid subscription id" };
    }
    return { ok: true, value: { kind: "by_id", subscriptionId: directId } };
  }
  const rawName = raw.name;
  if (typeof rawName !== "string" || !isMcpEventName(rawName)) {
    return { ok: false, error: "unsupported event name" };
  }
  const parsedArgs = parseEventArguments(rawName, raw.arguments);
  if (!parsedArgs.ok) {
    return parsedArgs;
  }
  const rawDelivery = raw.delivery;
  if (!isPlainRecord(rawDelivery)) {
    return { ok: false, error: "delivery must be an object" };
  }
  if (rawDelivery.mode !== "webhook") {
    return { ok: false, error: "delivery.mode must be webhook" };
  }
  if (typeof rawDelivery.url !== "string") {
    return { ok: false, error: "delivery.url must be a string" };
  }
  const parsedUrl = parseDestinationUrl(rawDelivery.url, destinationOptions);
  if (!parsedUrl.ok) {
    return { ok: false, error: parsedUrl.error.message };
  }
  return {
    ok: true,
    value: {
      kind: "by_identity",
      name: rawName,
      arguments: parsedArgs.value,
      canonicalArgumentsJson: canonicalizeMcpEventArguments(parsedArgs.value),
      destination: parsedUrl.value,
    },
  };
}

export function planMcpSubscription(
  request: SubscriptionRequest,
): SubscriptionDecision {
  const { state, action } = request;
  switch (action._tag) {
    case "tick": {
      const nextNow = Math.max(state.nowMs, action.nowMs);
      return {
        ok: true,
        state: { ...state, nowMs: nextNow },
        generation: 0,
        refreshBeforeMs: nextNow,
        expiresAtMs: nextNow,
        rotatedOverlap: false,
      };
    }
    case "unsubscribe": {
      const nextNow = Math.max(state.nowMs, action.nowMs);
      const nextSubs = state.subscriptions.map((sub) =>
        sub.id === action.id && sub.ownerKey === action.ownerKey
          ? { ...sub, revoked: true }
          : sub,
      );
      return {
        ok: true,
        state: { subscriptions: nextSubs, nowMs: nextNow },
        generation: 0,
        refreshBeforeMs: nextNow,
        expiresAtMs: nextNow,
        rotatedOverlap: false,
      };
    }
    case "revoke_410": {
      const nextNow = Math.max(state.nowMs, action.nowMs);
      if (action.leaseToken !== action.expectedLeaseToken) {
        return {
          ok: false,
          state: { ...state, nowMs: nextNow },
          reason: "stale_lease",
        };
      }
      const existing = state.subscriptions.find((sub) => sub.id === action.id);
      if (existing === undefined) {
        return {
          ok: false,
          state: { ...state, nowMs: nextNow },
          reason: "not_found",
        };
      }
      if (existing.generation !== action.generation) {
        return {
          ok: false,
          state: { ...state, nowMs: nextNow },
          reason: "stale_generation",
        };
      }
      const nextSubs = state.subscriptions.map((sub) =>
        sub.id === action.id ? { ...sub, revoked: true } : sub,
      );
      return {
        ok: true,
        state: { subscriptions: nextSubs, nowMs: nextNow },
        generation: existing.generation,
        refreshBeforeMs: nextNow,
        expiresAtMs: existing.expiresAtMs,
        rotatedOverlap: false,
      };
    }
    case "subscribe": {
      const nextNow = Math.max(state.nowMs, action.nowMs);
      if (!action.verified) {
        return {
          ok: false,
          state: { ...state, nowMs: nextNow },
          reason: "callback_unverified",
        };
      }
      const ttlResult = normalizeMcpEventTtlMs(action.ttlMs);
      if (!ttlResult.ok) {
        return {
          ok: false,
          state: { ...state, nowMs: nextNow },
          reason: "invalid_ttl",
        };
      }
      const grantedTtlMs = ttlResult.value;
      const expiresAtMs = nextNow + grantedTtlMs;
      const refreshBeforeMs = computeMcpRefreshBeforeMs(nextNow, grantedTtlMs);
      const existing = state.subscriptions.find(
        (sub) => sub.id === action.id && sub.ownerKey === action.ownerKey,
      );
      const otherActiveCount = state.subscriptions.filter(
        (sub) =>
          sub.ownerKey === action.ownerKey &&
          sub.id !== action.id &&
          !sub.revoked &&
          sub.expiresAtMs > nextNow,
      ).length;
      if (otherActiveCount >= MCP_EVENT_SUBSCRIPTION_CAP) {
        return {
          ok: false,
          state: { ...state, nowMs: nextNow },
          reason: "cap_reached",
        };
      }
      if (existing === undefined) {
        const created: SubscriptionRecord = {
          id: action.id,
          ownerKey: action.ownerKey,
          generation: 1,
          expiresAtMs,
          revoked: false,
          secretSha256: action.secretSha256,
          prevSecretSha256: null,
          overlapUntilMs: null,
        };
        return {
          ok: true,
          state: {
            subscriptions: [...state.subscriptions, created],
            nowMs: nextNow,
          },
          generation: 1,
          refreshBeforeMs,
          expiresAtMs,
          rotatedOverlap: false,
        };
      }
      const secretChanged = existing.secretSha256 !== action.secretSha256;
      const nextGeneration = existing.generation + 1;
      const updated: SubscriptionRecord = {
        ...existing,
        generation: nextGeneration,
        expiresAtMs,
        revoked: false,
        secretSha256: action.secretSha256,
        prevSecretSha256: secretChanged
          ? existing.secretSha256
          : existing.prevSecretSha256,
        overlapUntilMs: secretChanged
          ? nextNow + MCP_EVENT_SECRET_OVERLAP_MS
          : existing.overlapUntilMs,
      };
      return {
        ok: true,
        state: {
          subscriptions: state.subscriptions.map((sub) =>
            sub.id === existing.id && sub.ownerKey === existing.ownerKey
              ? updated
              : sub,
          ),
          nowMs: nextNow,
        },
        generation: nextGeneration,
        refreshBeforeMs,
        expiresAtMs,
        rotatedOverlap: secretChanged,
      };
    }
    default: {
      const unhandled: never = action;
      return unhandled;
    }
  }
}

export function applySubscriptionAction(
  state: SubscriptionState,
  action: SubscriptionAction,
): SubscriptionState {
  return planMcpSubscription({ state, action }).state;
}

export function replaySubscriptionHistory(
  history: SubscriptionHistory,
): SubscriptionHistory {
  return {
    state: history.actions.reduce(applySubscriptionAction, history.state),
    actions: [],
  };
}

export function selectMcpSigningSecretSlots(input: {
  readonly currentSecret: Uint8Array;
  readonly prevSecret: Uint8Array | null;
  readonly overlapUntilMs: number | null;
  readonly nowMs: number;
}): readonly Uint8Array[] {
  if (
    input.prevSecret !== null &&
    input.overlapUntilMs !== null &&
    input.nowMs < input.overlapUntilMs
  ) {
    return [input.currentSecret, input.prevSecret];
  }
  return [input.currentSecret];
}

const utf8Encoder = new TextEncoder();

function sliceSafeCodeUnits(text: string, maxCodeUnits: number): string {
  if (maxCodeUnits <= 0) return "";
  if (maxCodeUnits >= text.length) return text;
  const last = text.charCodeAt(maxCodeUnits - 1);
  if (last >= 0xd800 && last <= 0xdbff) {
    return text.slice(0, maxCodeUnits - 1);
  }
  return text.slice(0, maxCodeUnits);
}

export function serializeMcpEventEnvelope(
  input: McpEventEnvelopeInput,
): SerializedMcpEventEnvelope {
  const baseData: Record<string, unknown> = {
    workspaceId: input.workspaceId,
    conversationId: input.conversationId,
    messageId: input.messageId,
    sequence: input.sequence,
    threadRootMessageId: input.threadRootMessageId,
    authorParticipantId: input.authorParticipantId,
    createdAt: input.createdAt,
  };
  if (input.name === "request.assigned" || input.name === "request.ready") {
    baseData.requestId = input.requestId ?? null;
  }
  if (input.name === "handoff.assigned") {
    baseData.handoffId = input.handoffId ?? null;
  }

  if (
    input.name === "knowledge_request.received" ||
    input.name === "knowledge_request.answered"
  )
    baseData.knowledgeRequestId = input.knowledgeRequestId;
  if (input.name === "approval.decided") baseData.approvalId = input.approvalId;
  if (input.payloadMode === "pointer") {
    baseData.pointerOnly = true;
    const body = JSON.stringify({
      eventId: input.eventId,
      name: input.name,
      timestamp: input.timestamp,
      data: baseData,
      cursor: null,
    });
    return {
      body,
      byteLength: utf8Encoder.encode(body).byteLength,
      truncated: false,
    };
  }

  const rawText = input.text ?? "";
  const fullBody = JSON.stringify({
    eventId: input.eventId,
    name: input.name,
    timestamp: input.timestamp,
    data: { ...baseData, text: rawText, truncated: false },
    cursor: null,
  });
  const fullBytes = utf8Encoder.encode(fullBody).byteLength;
  if (fullBytes <= MCP_EVENT_MAX_PAYLOAD_BYTES) {
    return {
      body: fullBody,
      byteLength: fullBytes,
      truncated: false,
    };
  }

  let low = 0;
  let high = rawText.length;
  let bestBody = JSON.stringify({
    eventId: input.eventId,
    name: input.name,
    timestamp: input.timestamp,
    data: { ...baseData, text: "", truncated: true },
    cursor: null,
  });
  let bestBytes = utf8Encoder.encode(bestBody).byteLength;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidateText = sliceSafeCodeUnits(rawText, mid);
    const candidateBody = JSON.stringify({
      eventId: input.eventId,
      name: input.name,
      timestamp: input.timestamp,
      data: { ...baseData, text: candidateText, truncated: true },
      cursor: null,
    });
    const candidateBytes = utf8Encoder.encode(candidateBody).byteLength;
    if (candidateBytes <= MCP_EVENT_MAX_PAYLOAD_BYTES) {
      bestBody = candidateBody;
      bestBytes = candidateBytes;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return {
    body: bestBody,
    byteLength: bestBytes,
    truncated: true,
  };
}

export function computeMcpRetryDelayMs(attemptCount: number): number {
  const clampedAttempt = Math.max(1, Math.min(attemptCount, 8));
  return Math.min(30 * 60 * 1000, 10_000 * 2 ** (clampedAttempt - 1));
}

export function classifyMcpDeliveryOutcome(input: {
  readonly outcome: McpDeliveryHttpOutcome;
  readonly attemptCount: number;
  readonly nowMs: number;
  readonly expiresAtMs: number;
}): McpDeliveryClassification {
  const { outcome, attemptCount, nowMs, expiresAtMs } = input;
  switch (outcome.kind) {
    case "redirect_refused":
      return {
        _tag: "dead_letter",
        reason: "redirect_refused",
        revokeSubscription: false,
      };
    case "destination_rejected":
      return {
        _tag: "dead_letter",
        reason: "destination_rejected",
        revokeSubscription: false,
      };
    case "timeout":
    case "network_error": {
      const reason = outcome.kind === "timeout" ? "timeout" : outcome.reason;
      const nextRetryAtMs = nowMs + computeMcpRetryDelayMs(attemptCount);
      if (
        attemptCount >= MCP_EVENT_MAX_ATTEMPTS ||
        nextRetryAtMs > expiresAtMs
      ) {
        return {
          _tag: "dead_letter",
          reason,
          revokeSubscription: false,
        };
      }
      return { _tag: "retry", reason, nextRetryAtMs };
    }
    case "http_response": {
      if (outcome.status >= 200 && outcome.status < 300) {
        return { _tag: "sent" };
      }
      if (outcome.status === 410) {
        return {
          _tag: "dead_letter",
          reason: "subscription_gone",
          revokeSubscription: true,
        };
      }
      const isRetryable =
        outcome.status === 408 ||
        outcome.status === 429 ||
        outcome.status >= 500;
      const reason = `http_${outcome.status}`;
      if (!isRetryable) {
        return {
          _tag: "dead_letter",
          reason,
          revokeSubscription: false,
        };
      }
      const nextRetryAtMs = nowMs + computeMcpRetryDelayMs(attemptCount);
      if (
        attemptCount >= MCP_EVENT_MAX_ATTEMPTS ||
        nextRetryAtMs > expiresAtMs
      ) {
        return {
          _tag: "dead_letter",
          reason,
          revokeSubscription: false,
        };
      }
      return { _tag: "retry", reason, nextRetryAtMs };
    }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}
