export interface GuestSendFailure {
  readonly status: number;
  readonly code: string;
}

const FILE_GONE_CODES: ReadonlySet<string> = new Set([
  "ARTEFACT_UNAVAILABLE",
  "ARTEFACT_REVOKED",
]);

const CODES_AFTER_THE_KEY: ReadonlySet<string> = new Set([
  ...FILE_GONE_CODES,
  "MESSAGE_UNAVAILABLE",
]);

const hasNoAnswer = (status: number): boolean =>
  status === 0 || status === 408 || status >= 500;

export const hasNoClearAnswer = ({ status }: GuestSendFailure): boolean =>
  status === 429 || hasNoAnswer(status);

export const provesNothingArrived = ({ code }: GuestSendFailure): boolean =>
  CODES_AFTER_THE_KEY.has(code);

export function describeClosedStart(nextTryMs: number | null): string {
  if (nextTryMs === null)
    return 'No answer from the server. Check your connection, then press "Try again".';
  const seconds = Math.max(1, Math.ceil(nextTryMs / 1_000));
  return `No answer from the server. This page tries again in ${seconds === 1 ? "1 second" : `${seconds} seconds`}.`;
}

const FORMS = {
  message: { button: "Send message", content: "text", advice: "" },
  file: {
    button: "Upload file",
    content: "file",
    advice:
      " If this happens again, choose the file again or take a smaller one.",
  },
} as const;

export function describeUnclearSend(
  { status }: GuestSendFailure,
  form: keyof typeof FORMS,
): string | null {
  const { button, content, advice } = FORMS[form];
  if (status === 429)
    return `Nech takes no more from you for a moment. Wait a minute, then press "${button}" again.`;
  if (hasNoAnswer(status))
    return `No answer from the server. Press "${button}" again. The same ${content} arrives only once.${advice}`;
  return null;
}

export function describeUnloaded(
  { status }: GuestSendFailure,
  what: "messages" | "files",
): string {
  if (status === 429)
    return 'Nech takes no more from you for a moment. Wait a minute, then press "Refresh".';
  return hasNoAnswer(status)
    ? `Nech could not load the ${what}. Check your connection, then press "Refresh".`
    : `Nech could not load the ${what}. Press "Refresh" to try again.`;
}

export function describeUnsentMessage(failure: GuestSendFailure): string {
  const unclear = describeUnclearSend(failure, "message");
  if (unclear !== null) return unclear;
  if (failure.code === "MESSAGE_UNAVAILABLE")
    return "The first message of this thread is not here any more, so nobody can answer in it.";
  return FILE_GONE_CODES.has(failure.code)
    ? 'A file of this message is not here any more. Choose your files again, then press "Send message".'
    : "Nech did not send your message. Ask the person who sent your link if this chat still takes messages.";
}
