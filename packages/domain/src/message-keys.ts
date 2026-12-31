export const SERVER_KEY_WORDS = [
  "approval-request",
  "approval-response",
  "handoff:create",
  "handoff:transition",
  "knowledge:answer",
  "knowledge:ask",
  "knowledge:cancel",
  "purged",
  "request-create",
  "request-transition",
  "scheduled",
  "share-notice",
  "sync",
] as const;

export const toServerKey = (
  word: (typeof SERVER_KEY_WORDS)[number],
  id: string,
): string => `${word}:${id}`;

const SERVER_KEY_FORM = new RegExp(
  `^(?:${SERVER_KEY_WORDS.join("|")}):[0-9a-f]{8}(?:-?[0-9a-f]{4}){3}-?[0-9a-f]{12}(?::[0-9]+)?$`,
  "iu",
);

export const isServerKey = (key: string): boolean => SERVER_KEY_FORM.test(key);
