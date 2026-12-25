import type { ApprovalCardState } from "./approvals-model";

const REMOVED_TEXT = "[redacted]";
const MAX_FOLDED_CHARACTERS = 600;
const MAX_FOLDED_LINES = 12;
export const MAX_FOLDED_PARAMETERS = 12;
const EMOJI_OR_HIDDEN =
  /\p{Extended_Pictographic}\uFE0F?(?:\u200D\p{Extended_Pictographic}\uFE0F?)*|[\p{Cc}\p{Cf}\p{Co}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
const PICTOGRAPH = /^\p{Extended_Pictographic}/u;

export interface ApprovalParameter {
  readonly name: string;
  readonly text: string;
}

export interface ApprovalText {
  readonly reason: string;
  readonly consequences: string;
  readonly parameters: readonly ApprovalParameter[];
  readonly isLong: boolean;
  readonly isRemoved: boolean;
}

export function showHiddenCharacters(text: string): string {
  return text.replace(EMOJI_OR_HIDDEN, (match) => {
    if (match === "\n" || PICTOGRAPH.test(match)) return match;
    const code = match.codePointAt(0) ?? 0;
    return `[U+${code.toString(16).toUpperCase().padStart(4, "0")}]`;
  });
}

function readsAsOtherValue(text: string): boolean {
  if (text.trim() !== text || text === "") return true;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function formatValue(value: unknown): string {
  return typeof value === "string" && !readsAsOtherValue(value)
    ? value
    : JSON.stringify(value, null, 2);
}

export function isLongText(text: string): boolean {
  return (
    text.split("\n").length > MAX_FOLDED_LINES ||
    Array.from(text).length > MAX_FOLDED_CHARACTERS
  );
}

export interface FoldedText {
  readonly start: string;
  readonly hidden: string;
}

export function countOf(count: number, unit: string): string {
  return `${count.toLocaleString("en-GB")} more ${unit}${count === 1 ? "" : "s"}`;
}

export function foldText(text: string): FoldedText {
  const start = Array.from(
    text.split("\n").slice(0, MAX_FOLDED_LINES).join("\n"),
  )
    .slice(0, MAX_FOLDED_CHARACTERS)
    .join("");
  const rest = text.slice(start.length);
  const lines = rest.split("\n").length - 1;
  const characters = countOf(Array.from(rest).length, "character");
  return {
    start,
    hidden: lines > 0 ? `${countOf(lines, "line")}, ${characters}` : characters,
  };
}

export function describeParameters(
  parameters: Readonly<Record<string, unknown>>,
): readonly ApprovalParameter[] {
  return Object.entries(parameters).map(([name, value]) => ({
    name: showHiddenCharacters(
      name.trim() === name && name !== "" ? name : JSON.stringify(name),
    ),
    text: showHiddenCharacters(formatValue(value)),
  }));
}

export function describeApprovalText({
  reason,
  consequences,
  parameters,
}: ApprovalCardState): ApprovalText {
  const shown = {
    reason: showHiddenCharacters(reason),
    consequences: showHiddenCharacters(consequences),
    parameters: describeParameters(parameters),
  };
  return {
    ...shown,
    isLong:
      shown.parameters.length > MAX_FOLDED_PARAMETERS ||
      [
        shown.reason,
        shown.consequences,
        ...shown.parameters.flatMap(({ name, text }) => [name, text]),
      ].some(isLongText),
    isRemoved: reason === REMOVED_TEXT && consequences === REMOVED_TEXT,
  };
}
