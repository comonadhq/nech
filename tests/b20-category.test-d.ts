import {
  toA2aTaskState,
  toA2aTaskStatus,
  type A2aTaskState,
  type A2aTaskStatus,
  type RequestStatus,
} from "@nech/domain";
import {
  parseEmailCommand,
  stripQuotedReply,
  type EmailCommand,
} from "@nech/protocols";

type Exact<A, B> = [A, B] extends [B, A] ? true : never;

export type EmailBodyText = string;
export type ReplyText = string;

export const b20CategoryTypedWitness = {
  stripQuotedReply,
  parseEmailCommand,
  toA2aTaskState,
  toA2aTaskStatus,
} satisfies {
  stripQuotedReply: (text: EmailBodyText) => ReplyText;
  parseEmailCommand: (
    text: ReplyText,
    target: "thread" | "approval",
  ) => EmailCommand;
  toA2aTaskState: (status: RequestStatus) => A2aTaskState;
  toA2aTaskStatus: (state: A2aTaskState, at: Date) => A2aTaskStatus;
};

export const b20Composites = {
  emailCommand: (
    body: EmailBodyText,
    target: "thread" | "approval",
  ): EmailCommand => parseEmailCommand(stripQuotedReply(body), target),
  a2aTaskStatus: (status: RequestStatus, at: Date): A2aTaskStatus =>
    toA2aTaskStatus(toA2aTaskState(status), at),
  stripToParse: true satisfies Exact<
    ReturnType<typeof stripQuotedReply>,
    Parameters<typeof parseEmailCommand>[0]
  >,
  stateToStatus: true satisfies Exact<
    ReturnType<typeof toA2aTaskState>,
    Parameters<typeof toA2aTaskStatus>[0]
  >,
};
