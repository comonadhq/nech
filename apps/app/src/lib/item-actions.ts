export const RENEWED_DEADLINE_SECONDS = 259_200;

export interface ItemAction {
  readonly action: string;
  readonly label: string;
  readonly done: string;
  readonly textField: string | null;
  readonly maxText: number;
  readonly needsText: boolean;
  readonly needsLease: boolean;
  readonly renewsDeadline: boolean;
}

export function findLimitProblem(text: string, limit: number): string | null {
  const length = Array.from(text.trim()).length;
  return length > limit
    ? `Your text has ${length.toLocaleString("en-GB")} characters. The limit is ${limit.toLocaleString("en-GB")}.`
    : null;
}

export function findTextProblem(
  {
    label,
    maxText,
    needsText,
  }: Pick<ItemAction, "label" | "maxText" | "needsText">,
  text: string,
): string | null {
  return needsText && text.trim() === ""
    ? `Write your text first, then select "${label}".`
    : findLimitProblem(text, maxText);
}

export function buildItemActionBody(
  { textField, needsLease, renewsDeadline }: ItemAction,
  text: string,
  facts: {
    readonly leaseToken: number | null;
    readonly isDeadlineOver: boolean;
  },
): Readonly<Record<string, string | number>> {
  const trimmed = text.trim();
  return {
    ...(textField === null || trimmed === "" ? {} : { [textField]: trimmed }),
    ...(needsLease && facts.leaseToken !== null
      ? { leaseToken: facts.leaseToken }
      : {}),
    ...(renewsDeadline && facts.isDeadlineOver
      ? { expiresInSeconds: RENEWED_DEADLINE_SECONDS }
      : {}),
  };
}

export function describeRefusal(status: number | null): string {
  switch (status) {
    case 402:
      return "The Workspace is read-only now, or its plan has reached a limit.";
    case 403:
    case 404:
      return "You cannot act on this now.";
    case 409:
      return "The server refused this, because the item changed or somebody left. You see its newest state.";
    default:
      return "The server refused this action.";
  }
}
