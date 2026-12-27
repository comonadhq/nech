import type { ChatMemoryEffects } from "../../src/lib/chat-memory";

export const KEEPS_NOTHING: Pick<
  ChatMemoryEffects,
  "progressOf" | "restoreFiles" | "saveCopy" | "endSession"
> = {
  progressOf: () => ({ kind: "waiting" }),
  restoreFiles: () => undefined,
  saveCopy: async () => undefined,
  endSession: () => undefined,
};
