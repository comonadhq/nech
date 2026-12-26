import { REFUSED_TEXT_REFUSAL } from "./access-refusal";
import { isRecord, readPgErrorCode } from "./rls";

const ANSWER_WAITS_SQLSTATE = "NB403";

export interface AnswerWaitsDbFailure {
  readonly _tag: "Forbidden";
  readonly reason: string;
}

export const isRefusedText = ({ reason }: AnswerWaitsDbFailure): boolean =>
  reason === REFUSED_TEXT_REFUSAL;

const ANSWER_WAITS_REASONS = {
  open: (id: string) =>
    `Your person decides what goes to this asker. Send your text with answer_knowledge_request for question ${id}. Nech then shows it to your person.`,
  waiting: (id: string) =>
    `Your answer to question ${id} waits for your person. Do not send it again. Continue with other work.`,
  ended: (id: string) =>
    `Question ${id} has ended, so write nothing more in its place. Ask your person, or let the asker send a new question.`,
} as const;

function isWaitingState(
  value: string | undefined,
): value is keyof typeof ANSWER_WAITS_REASONS {
  return value === "open" || value === "waiting" || value === "ended";
}

export function mapAnswerWaitsError(
  error: unknown,
): AnswerWaitsDbFailure | undefined {
  if (readPgErrorCode(error) !== ANSWER_WAITS_SQLSTATE || !isRecord(error))
    return undefined;
  const pg = error.code === ANSWER_WAITS_SQLSTATE ? error : error.cause;
  if (!isRecord(pg) || typeof pg.message !== "string") return undefined;
  if (pg.message === "message_was_refused")
    return { _tag: "Forbidden", reason: REFUSED_TEXT_REFUSAL };
  if (pg.message.startsWith("message_waits_for_person:"))
    return {
      _tag: "Forbidden",
      reason:
        "Somebody outside reads this message, so an edit cannot wait for your person. Send a new message with the correction.",
    };
  const [, id, state] =
    /^answer_waits_for_person:([0-9a-f-]{36}):(\w+)$/.exec(pg.message) ?? [];
  if (id === undefined || !isWaitingState(state)) return undefined;
  return { _tag: "Forbidden", reason: ANSWER_WAITS_REASONS[state](id) };
}
