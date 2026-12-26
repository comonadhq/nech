export interface GuestSendFailure {
  readonly status: number;
  readonly code: string;
}

const BUSY = "Nech takes no more from you for a moment.";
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

export function describeClosedStart(
  { status }: GuestSendFailure,
  nextTryMs: number | null,
): string {
  const isBusy = status === 429;
  if (nextTryMs === null)
    return isBusy
      ? `${BUSY} Wait a minute, then press "Try again".`
      : 'No answer from the server. Check your connection, then press "Try again".';
  const seconds = Math.max(1, Math.ceil(nextTryMs / 1_000));
  const wait = seconds === 1 ? "1 second" : `${seconds} seconds`;
  return `${isBusy ? BUSY : "No answer from the server."} This page tries again in ${wait}.`;
}

export function describeUnloaded(
  { status }: GuestSendFailure,
  what: "messages" | "files",
): string {
  if (status === 429) return `${BUSY} Wait a minute, then press "Refresh".`;
  return hasNoAnswer(status)
    ? `Nech could not load the ${what}. Check your connection, then press "Refresh".`
    : `Nech could not load the ${what}. Press "Refresh" to try again.`;
}

export function describeUnsentMessage(
  failure: GuestSendFailure,
  hadNoAnswerBefore: boolean,
): string {
  if (failure.status === 429)
    return `${BUSY} Wait a minute, then press "Send message" again.`;
  if (hasNoAnswer(failure.status))
    return 'No answer from the server. Press "Send message" again. The same text arrives only once.';
  if (failure.code === "MESSAGE_UNAVAILABLE")
    return "The first message of this thread is not here any more, so nobody can answer in it.";
  if (FILE_GONE_CODES.has(failure.code))
    return 'A file of this message is not here any more. Choose your files again, then press "Send message".';
  return hadNoAnswerBefore
    ? "Nech did not take this message now. An earlier try can be in the chat already. Look there before you write it again."
    : "Nech did not send your message. Ask the person who sent your link if this chat still takes messages.";
}

export function describeUnsentFile(
  failure: GuestSendFailure,
  hadNoAnswerBefore: boolean,
): string {
  if (failure.status === 429)
    return `${BUSY} Wait a minute, then press "Upload file" again.`;
  if (hasNoAnswer(failure.status))
    return 'No answer from the server. Press "Upload file" again. The same file arrives only once. If this happens again, choose the file again or take a smaller one.';
  if (hadNoAnswerBefore)
    return "Nech did not take this file now. An earlier try can be in the list already. Look there before you upload it again.";
  if (failure.code === "QUOTA_EXCEEDED")
    return "This workspace cannot take this file now. Ask the person who invited you.";
  return failure.status === 413
    ? "This file is too large. Choose a smaller one."
    : "Nech did not take this file. Try a different file, or ask the person who sent your link if this chat still takes files.";
}
