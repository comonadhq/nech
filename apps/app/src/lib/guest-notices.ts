export interface GuestSendFailure {
  readonly status: number;
  readonly code: string;
}

const FILE_GONE_CODES: ReadonlySet<string> = new Set([
  "ARTEFACT_UNAVAILABLE",
  "ARTEFACT_REVOKED",
]);

const hasNoAnswer = (status: number): boolean =>
  status === 0 || status === 408 || status >= 500;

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

export function describeUnsentMessage(failure: GuestSendFailure): string {
  const unclear = describeUnclearSend(failure, "message");
  if (unclear !== null) return unclear;
  if (failure.code === "MESSAGE_UNAVAILABLE")
    return "The first message of this thread is not here any more, so nobody can answer in it.";
  return FILE_GONE_CODES.has(failure.code)
    ? 'A file of this message is not here any more. Choose your files again, then press "Send message".'
    : "Nech did not send your message. Ask the person who sent your link if this chat still takes messages.";
}
