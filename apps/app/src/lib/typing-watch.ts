export const TYPING_ENDS_AFTER_MS = 1_500;

const SHORTCUT_LETTERS: ReadonlySet<string> = new Set(["a", "d", "j", "k"]);

export function isLetter(key: string): boolean {
  return Array.from(key).length === 1 && key !== " ";
}

export function isOtherLetter(key: string): boolean {
  return isLetter(key) && !SHORTCUT_LETTERS.has(key.toLowerCase());
}

export function isStillTyping(
  otherLetterAtMs: number | null,
  nowMs: number,
): boolean {
  return (
    otherLetterAtMs !== null && nowMs - otherLetterAtMs < TYPING_ENDS_AFTER_MS
  );
}
