export const WORDS_BEFORE_A_SENDER = {
  person: "",
  ai: "the AI ",
  guest: "the guest ",
} as const;

export type UploadSenderKind = keyof typeof WORDS_BEFORE_A_SENDER;
