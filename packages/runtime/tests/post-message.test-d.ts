import {
  sendMessage,
  type ParticipantInvocation,
  type UnitOfWork,
} from "@nech/application";
import type {
  InvalidInput,
  OutputEncodingFailure,
  HeldMessage,
  PostedMessage,
  PostMessageFailure,
  SendFailure,
  SendMessage,
  SendMessageResponse,
} from "@nech/domain";
import { Effect } from "effect";
import { decodeSend, encodePosted, postMessage } from "../src/contracts";

type AssertAssignable<T, U extends T> = [T, U];

export type DecodeSendWitness = AssertAssignable<
  (raw: unknown) => Effect.Effect<SendMessage, InvalidInput>,
  typeof decodeSend
>;

export type SendMessageWitness = AssertAssignable<
  (
    command: SendMessage,
  ) => Effect.Effect<
    PostedMessage | HeldMessage,
    SendFailure,
    ParticipantInvocation | UnitOfWork
  >,
  typeof sendMessage
>;

export type EncodePostedWitness = AssertAssignable<
  (
    posted: PostedMessage | HeldMessage,
  ) => Effect.Effect<SendMessageResponse, OutputEncodingFailure>,
  typeof encodePosted
>;

export type PostMessageWitness = AssertAssignable<
  (
    raw: unknown,
  ) => Effect.Effect<
    SendMessageResponse,
    PostMessageFailure,
    ParticipantInvocation | UnitOfWork
  >,
  typeof postMessage
>;

export const composedPipeline = (
  raw: unknown,
): Effect.Effect<
  SendMessageResponse,
  PostMessageFailure,
  ParticipantInvocation | UnitOfWork
> =>
  decodeSend(raw).pipe(
    Effect.flatMap(sendMessage),
    Effect.flatMap(encodePosted),
  );
