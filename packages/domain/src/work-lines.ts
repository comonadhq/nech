import type { WorkItemFacts } from "./work-items";

export const WORK_LINE_KINDS = [
  "question",
  "changes",
  "result",
  "reason",
] as const;
export type WorkLineKind = (typeof WORK_LINE_KINDS)[number];

export interface WorkLine {
  readonly kind: WorkLineKind;
  readonly text: string;
}

export const MAX_WORK_LINE_CHARACTERS = 120;

export function workLineSource(item: WorkItemFacts): WorkLineKind | null {
  switch (item.status) {
    case "needs_input":
      return item.awaiting === "assignee" ? "changes" : "question";
    case "needs_clarification":
      return "question";
    case "submitted":
    case "returned":
    case "completed":
      return "result";
    case "declined":
    case "failed":
    case "cancelled":
      return "reason";
    case "requested":
    case "open":
    case "accepted":
    case "expired":
      return null;
    default: {
      const unhandled: never = item;
      return unhandled;
    }
  }
}

export function toWorkLine(text: string): string | null {
  const line = text
    .split("\n")
    .map((part) => part.replace(/[ \t\r]+/g, " ").trim())
    .find((part) => part !== "");
  if (line === undefined) return null;
  const characters = Array.from(line);
  if (characters.length <= MAX_WORK_LINE_CHARACTERS) return line;
  const start = characters.slice(0, MAX_WORK_LINE_CHARACTERS - 1);
  const isEndOfWord = characters[start.length] === " ";
  const lastSpace = start.lastIndexOf(" ");
  const kept =
    isEndOfWord || lastSpace <= 0 ? start : start.slice(0, lastSpace);
  return `${kept.join("").trimEnd()}…`;
}
