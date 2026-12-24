import type { SendKey } from "@nech/ui";

export interface SendKeyPress {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly isComposing: boolean;
  readonly keyCode: number;
}

const COMPOSITION_KEY_CODE = 229;

export function isSendPress(
  press: SendKeyPress,
  input: { readonly sendKey: SendKey; readonly isTouch: boolean },
): boolean {
  if (press.key !== "Enter" || press.shiftKey || press.altKey) return false;
  if (press.isComposing || press.keyCode === COMPOSITION_KEY_CODE) return false;
  if (press.metaKey || press.ctrlKey) return true;
  return input.sendKey === "enter" && !input.isTouch;
}

export function isLinePress(
  press: SendKeyPress,
  input: { readonly sendKey: SendKey; readonly isTouch: boolean },
): boolean {
  return (
    press.key === "Enter" &&
    !press.isComposing &&
    press.keyCode !== COMPOSITION_KEY_CODE &&
    !press.metaKey &&
    !press.ctrlKey &&
    !isSendPress(press, input)
  );
}

export function describeSendKey(input: {
  readonly sendKey: SendKey;
  readonly isTouch: boolean;
  readonly isApple: boolean;
}): string {
  if (input.isTouch) return "";
  if (input.sendKey === "enter") return "Enter sends. Shift+Enter adds a line.";
  return `${input.isApple ? "⌘" : "Ctrl"}+Enter sends. Enter adds a line.`;
}
