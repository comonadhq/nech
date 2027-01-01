export const TYPING_ENDS_AFTER_MS = 1_500;

const SHORTCUT_LETTERS: ReadonlySet<string> = new Set(["a", "d", "j", "k"]);

export function isLetter(key: string): boolean {
  return Array.from(key).length === 1 && key !== " ";
}

export interface PressedKey {
  readonly key: string;
  readonly code: string;
}

function findShortcutLetter({ key, code }: PressedKey): string | undefined {
  const letter = key.toLowerCase();
  return /^[a-z0-9]$/.test(letter)
    ? letter
    : /^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase();
}

export function isOtherLetter(pressed: PressedKey): boolean {
  const letter = findShortcutLetter(pressed);
  return (
    isLetter(pressed.key) &&
    !(letter !== undefined && SHORTCUT_LETTERS.has(letter))
  );
}

export function isStillTyping(
  otherLetterAtMs: number | null,
  nowMs: number,
): boolean {
  return (
    otherLetterAtMs !== null && nowMs - otherLetterAtMs < TYPING_ENDS_AFTER_MS
  );
}
