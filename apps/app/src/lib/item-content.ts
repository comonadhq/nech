import { describeParameters, type ApprovalParameter } from "./approval-text";

const DEADLINE_MARGIN_MS = 5 * 60_000;

export function isDeadlineOver(
  { deadlineMs }: { readonly deadlineMs: number | null },
  nowMs: number,
): boolean {
  return deadlineMs !== null && deadlineMs - nowMs < DEADLINE_MARGIN_MS;
}

export type ItemSection = { readonly label: string } & (
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "data"; readonly data: readonly ApprovalParameter[] }
);

export function writeText(
  label: string,
  text: string | null | undefined,
): readonly ItemSection[] {
  return text === null || text === undefined || text.trim() === ""
    ? []
    : [{ kind: "text", label, text }];
}

export function writeData(
  label: string,
  data: Readonly<Record<string, unknown>> | undefined,
): readonly ItemSection[] {
  return data === undefined || Object.keys(data).length === 0
    ? []
    : [{ kind: "data", label, data: describeParameters(data) }];
}

export function writeList(
  label: string,
  lines: readonly string[],
): readonly ItemSection[] {
  return writeText(label, lines.map((line) => `• ${line}`).join("\n"));
}
