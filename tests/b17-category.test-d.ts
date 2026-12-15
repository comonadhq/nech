import {
  decideContactTransition,
  encodePointerBody,
  gcraDecide,
  matchWellKnown,
  parseWellKnownFetch,
  toPointerDeliveryRecord,
  toPointerWakeWebhookPayload,
  type ContactTransitionInput,
  type ContactTransitionResult,
  type DomainCheck,
  type GcraDecision,
  type GcraInput,
  type PointerDeliveryRecord,
  type PointerWakeBody,
  type PointerWakeRow,
  type PointerWakeWebhook,
  type WellKnownCandidate,
  type WellKnownFetchInput,
} from "@nech/domain";

type Exact<A, B> = [A, B] extends [B, A] ? true : never;

export const b17CategoryTypedWitness = {
  toPointerDeliveryRecord,
  toPointerWakeWebhookPayload,
  encodePointerBody,
  parseWellKnownFetch,
  matchWellKnown,
  decideContactTransition,
  gcraDecide,
} satisfies {
  toPointerDeliveryRecord: (input: PointerWakeRow) => PointerDeliveryRecord;
  toPointerWakeWebhookPayload: (
    input: PointerDeliveryRecord,
  ) => PointerWakeWebhook;
  encodePointerBody: (input: PointerWakeWebhook) => PointerWakeBody;
  parseWellKnownFetch: (input: WellKnownFetchInput) => WellKnownCandidate;
  matchWellKnown: (input: WellKnownCandidate) => DomainCheck;
  decideContactTransition: (
    input: ContactTransitionInput,
  ) => ContactTransitionResult;
  gcraDecide: (input: GcraInput) => GcraDecision;
};

export const b17Composites = {
  pointer: (row: PointerWakeRow): PointerWakeBody =>
    encodePointerBody(
      toPointerWakeWebhookPayload(toPointerDeliveryRecord(row)),
    ),
  domain: (input: WellKnownFetchInput): DomainCheck =>
    matchWellKnown(parseWellKnownFetch(input)),
  recordToPayload: true satisfies Exact<
    ReturnType<typeof toPointerDeliveryRecord>,
    Parameters<typeof toPointerWakeWebhookPayload>[0]
  >,
  payloadToBody: true satisfies Exact<
    ReturnType<typeof toPointerWakeWebhookPayload>,
    Parameters<typeof encodePointerBody>[0]
  >,
  candidateToMatch: true satisfies Exact<
    ReturnType<typeof parseWellKnownFetch>,
    Parameters<typeof matchWellKnown>[0]
  >,
};
