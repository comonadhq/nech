import type { ApprovalCardState } from "./approvals-model";

export const REMOVED_TEXT = "[redacted]";
const MAX_FOLDED_CHARACTERS = 600;
const MAX_FOLDED_LINES = 12;
const MAX_FOLDED_PARAMETERS = 12;
const MAX_LINES_OF_PARAMETERS = 24;
const CHARACTERS_OF_A_LINE = MAX_FOLDED_CHARACTERS / MAX_FOLDED_LINES;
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

export const showCodePoint = (character: string): string =>
  `[U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}]`;

export function showHiddenCharacters(text: string): string {
  return text.replace(EMOJI_OR_HIDDEN, (match) =>
    match === "\n" || PICTOGRAPH.test(match) ? match : showCodePoint(match),
  );
}

export const readStoredText = (text: string): string =>
  text === REMOVED_TEXT ? "" : text;

export const showStoredText = (text: string): string =>
  text === REMOVED_TEXT ? "Removed by an admin" : showHiddenCharacters(text);

const MAX_NAME = 120;

export function nameApproval({
  action,
  consequences,
}: {
  readonly action: string;
  readonly consequences: string | null;
}): string {
  const words = consequences === REMOVED_TEXT ? "" : (consequences ?? "");
  const [firstLine = ""] = words.trim().split("\n");
  const characters = Array.from(firstLine.trim());
  const name =
    characters.length > MAX_NAME
      ? `${characters
          .slice(0, MAX_NAME)
          .join("")
          .replace(/\s+\S*$/u, "")}…`
      : characters.join("");
  return showHiddenCharacters(name === "" ? action : name);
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

function countLines(text: string): number {
  return Math.max(
    text.split("\n").length,
    Math.ceil(Array.from(text).length / CHARACTERS_OF_A_LINE),
  );
}

export function foldParameters(
  parameters: readonly ApprovalParameter[],
): readonly ApprovalParameter[] {
  let lines = 0;
  const firstHidden = parameters.findIndex(({ name, text }, index) => {
    lines += Math.min(
      MAX_FOLDED_LINES,
      Math.max(countLines(name), countLines(text)),
    );
    return (
      index >= MAX_FOLDED_PARAMETERS ||
      (index > 0 && lines > MAX_LINES_OF_PARAMETERS)
    );
  });
  return firstHidden === -1 ? parameters : parameters.slice(0, firstHidden);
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
      foldParameters(shown.parameters).length < shown.parameters.length ||
      [
        shown.reason,
        shown.consequences,
        ...shown.parameters.flatMap(({ name, text }) => [name, text]),
      ].some(isLongText),
    isRemoved: reason === REMOVED_TEXT && consequences === REMOVED_TEXT,
  };
}
