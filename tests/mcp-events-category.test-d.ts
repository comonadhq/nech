import {
  classifyMcpDeliveryOutcome,
  replaySubscriptionHistory,
  serializeMcpEventEnvelope,
  type McpDeliveryClassification,
  type McpDeliveryHttpOutcome,
  type McpEventEnvelopeInput,
  type McpEventName,
  type SerializedMcpEventEnvelope,
  type SubscriptionHistory,
} from "../packages/domain/src/mcp-events";

type Exact<A, B> = [A, B] extends [B, A] ? true : never;

type ClassificationInput = {
  readonly outcome: McpDeliveryHttpOutcome;
  readonly attemptCount: number;
  readonly nowMs: number;
  readonly expiresAtMs: number;
};

export const mcpEventsCategoryTypedWitness = {
  replaySubscriptionHistory,
  serializeMcpEventEnvelope,
  classifyMcpDeliveryOutcome,
} satisfies {
  replaySubscriptionHistory: (
    history: SubscriptionHistory,
  ) => SubscriptionHistory;
  serializeMcpEventEnvelope: (
    input: McpEventEnvelopeInput,
  ) => SerializedMcpEventEnvelope;
  classifyMcpDeliveryOutcome: (
    input: ClassificationInput,
  ) => McpDeliveryClassification;
};

export const mcpEventsComposites = {
  doubleReplay: (history: SubscriptionHistory): SubscriptionHistory =>
    replaySubscriptionHistory(replaySubscriptionHistory(history)),
  envelopeBytes: (input: McpEventEnvelopeInput): number =>
    serializeMcpEventEnvelope(input).byteLength,
  replayReturn: true satisfies Exact<
    ReturnType<typeof replaySubscriptionHistory>,
    SubscriptionHistory
  >,
  serializeReturn: true satisfies Exact<
    ReturnType<typeof serializeMcpEventEnvelope>,
    SerializedMcpEventEnvelope
  >,
  classifyReturn: true satisfies Exact<
    ReturnType<typeof classifyMcpDeliveryOutcome>,
    McpDeliveryClassification
  >,
};

export const eventNames = true satisfies Exact<
  McpEventName,
  | "message.created"
  | "message.mentioned"
  | "request.assigned"
  | "request.ready"
  | "handoff.assigned"
  | "knowledge_request.received"
  | "knowledge_request.answered"
  | "approval.decided"
>;
