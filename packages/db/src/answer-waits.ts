import { REFUSED_TEXT_REFUSAL } from "./access-refusal";
import { mapPolicyBudgetError, type PolicyBudgetDbFailure } from "./governance";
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
    `Your answer to question ${id} waits for your person. Do not send it again. Do not write it in a different place. Continue with other work.`,
  ended: (id: string) =>
    `Question ${id} has ended, so write nothing more in its place. Ask your person, or let the asker send a new question.`,
} as const;

const SAME_WORDS_WAIT =
  "These words already wait for your person. Do not send them again. Do not write them in a different place. Continue with other work.";
const SAME_WORDS_STOP_A_STEP =
  "The same words wait for your person in this chat, so nothing happened here. Try it again after the decision, or ask your person.";
const LOST_ASKER_STOPS_A_STEP =
  "These words waited for the yes of your person, and then their asker left. So nothing happened here. Send only the title, or only the note, as its own message, so that your person can decide. Then try this again.";
const EDIT_CANNOT_WAIT =
  "This text needs the yes of your person, and an edit cannot wait for it. Send a new message with the correction.";

type Write = "message" | "edit" | "step";

function isWaitingState(
  value: string | undefined,
): value is keyof typeof ANSWER_WAITS_REASONS {
  return value === "open" || value === "waiting" || value === "ended";
}

export function mapAnswerWaitsError(
  error: unknown,
  write: Write,
): AnswerWaitsDbFailure | undefined {
  if (readPgErrorCode(error) !== ANSWER_WAITS_SQLSTATE || !isRecord(error))
    return undefined;
  const pg = error.code === ANSWER_WAITS_SQLSTATE ? error : error.cause;
  if (!isRecord(pg) || typeof pg.message !== "string") return undefined;
  if (pg.message === "message_was_refused")
    return { _tag: "Forbidden", reason: REFUSED_TEXT_REFUSAL };
  if (/^message_waits_for_person:.*:same_words$/.test(pg.message))
    return {
      _tag: "Forbidden",
      reason: write === "step" ? SAME_WORDS_STOP_A_STEP : SAME_WORDS_WAIT,
    };
  if (/^message_waits_for_person:.*:lost_asker$/.test(pg.message))
    return { _tag: "Forbidden", reason: LOST_ASKER_STOPS_A_STEP };
  if (
    pg.message.startsWith("message_waits_for_person:") ||
    (write === "edit" && pg.message.startsWith("answer_waits_for_person:"))
  )
    return { _tag: "Forbidden", reason: EDIT_CANNOT_WAIT };
  const [, id, state] =
    /^answer_waits_for_person:([0-9a-f-]{36}):(\w+)$/.exec(pg.message) ?? [];
  if (id === undefined || !isWaitingState(state)) return undefined;
  return { _tag: "Forbidden", reason: ANSWER_WAITS_REASONS[state](id) };
}

export const mapWriteRefusal = (
  error: unknown,
  write: Write,
): AnswerWaitsDbFailure | PolicyBudgetDbFailure | undefined =>
  mapPolicyBudgetError(error) ?? mapAnswerWaitsError(error, write);
