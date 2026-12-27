import type { ChatMemoryEffects } from "../../src/lib/chat-memory";

export const KEEPS_NOTHING: Pick<
  ChatMemoryEffects,
  "readyVersionOf" | "saveCopy" | "endSession"
> = {
  readyVersionOf: () => null,
  saveCopy: async () => undefined,
  endSession: () => undefined,
};
