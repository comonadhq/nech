import type { WaitingItemDto } from "@nech/contracts";

export const RENEWED_DEADLINE_SECONDS = 259_200;

export interface ItemAction {
  readonly action: string;
  readonly label: string;
  readonly done: string;
  readonly textField: string | null;
  readonly maxText: number;
  readonly needsText: boolean;
  readonly peer: "any" | "present" | "gone";
  readonly needsLease: boolean;
  readonly renewsDeadline: boolean;
  readonly worksReadOnly: boolean;
}

const MAX_REQUEST_TEXT = 2_000;
const MAX_RESULT_TEXT = 12_000;
const MAX_HANDOFF_TEXT = 4_000;

const PLAIN = {
  textField: "note",
  maxText: MAX_REQUEST_TEXT,
  needsText: false,
  peer: "any",
  needsLease: false,
  renewsDeadline: false,
  worksReadOnly: false,
} as const;

const DECLINE = {
  ...PLAIN,
  action: "decline",
  label: "Decline",
  done: "Declined",
  worksReadOnly: true,
} as const;

const ACCEPT_RESULT = {
  ...PLAIN,
  action: "complete",
  label: "Accept the result",
  done: "Result accepted",
} as const;

const REQUEST_ACTIONS = {
  requested: {
    asked: [
      {
        ...PLAIN,
        action: "accept",
        label: "Accept the Request",
        done: "Accepted",
        textField: null,
        peer: "present",
      },
      { ...DECLINE, textField: "reason" },
    ],
  },
  submitted: {
    asker: [
      ACCEPT_RESULT,
      {
        ...PLAIN,
        action: "return",
        label: "Send back",
        done: "Sent back",
        textField: "feedback",
        needsText: true,
        peer: "present",
        renewsDeadline: true,
      },
    ],
  },
  needs_input: {
    asker: [
      {
        ...PLAIN,
        action: "provide_input",
        label: "Send the answer",
        done: "Answer sent",
        textField: "answer",
        needsText: true,
        peer: "present",
      },
      {
        ...PLAIN,
        action: "cancel",
        label: "Cancel the Request",
        done: "Cancelled",
        textField: "reason",
        peer: "gone",
        worksReadOnly: true,
      },
    ],
    asked: [
      {
        ...PLAIN,
        action: "respond",
        label: "Send the new result",
        done: "Result sent",
        textField: "text",
        maxText: MAX_RESULT_TEXT,
        needsText: true,
        peer: "present",
        needsLease: true,
      },
      {
        ...PLAIN,
        action: "fail",
        label: "Say that it failed",
        done: "Marked as failed",
        textField: "reason",
        needsText: true,
        needsLease: true,
        worksReadOnly: true,
      },
    ],
  },
} as const;

const PLAIN_HANDOFF = { ...PLAIN, maxText: MAX_HANDOFF_TEXT } as const;
const DECLINE_HANDOFF = { ...DECLINE, maxText: MAX_HANDOFF_TEXT } as const;

const HANDOFF_ACTIONS = {
  open: {
    asked: [
      {
        ...PLAIN_HANDOFF,
        action: "accept",
        label: "Accept the Handoff",
        done: "Accepted",
      },
      {
        ...PLAIN_HANDOFF,
        action: "ask_clarification",
        label: "Ask a question",
        done: "Question sent",
        needsText: true,
        peer: "present",
      },
      DECLINE_HANDOFF,
    ],
  },
  needs_clarification: {
    asker: [
      {
        ...PLAIN_HANDOFF,
        action: "provide_clarification",
        label: "Send the answer",
        done: "Answer sent",
        needsText: true,
        peer: "present",
      },
      {
        ...PLAIN_HANDOFF,
        action: "cancel",
        label: "Cancel the Handoff",
        done: "Cancelled",
        peer: "gone",
        worksReadOnly: true,
      },
    ],
    asked: [{ ...DECLINE_HANDOFF, peer: "gone" }],
  },
  returned: { asker: [{ ...ACCEPT_RESULT, maxText: MAX_HANDOFF_TEXT }] },
} as const;

type ActionsByState = Readonly<
  Record<
    string,
    Readonly<Partial<Record<WaitingItemDto["side"], readonly ItemAction[]>>>
  >
>;

const ACTIONS_BY_KIND: Readonly<
  Record<WaitingItemDto["kind"], ActionsByState>
> = {
  approval: {},
  request: REQUEST_ACTIONS,
  handoff: HANDOFF_ACTIONS,
  knowledge_request: {},
};

export function listItemActions({
  kind,
  status,
  side,
  isPeerGone,
}: Pick<
  WaitingItemDto,
  "kind" | "status" | "side" | "isPeerGone"
>): readonly ItemAction[] {
  return (ACTIONS_BY_KIND[kind][status]?.[side] ?? []).filter(
    ({ peer }) => peer === "any" || (peer === "gone") === isPeerGone,
  );
}

export function nameTextField(actions: readonly ItemAction[]): string {
  if (actions.every(({ needsText }) => needsText)) return "Your answer";
  if (actions.every(({ worksReadOnly }) => worksReadOnly)) return "Reason";
  if (actions.some(({ textField }) => textField === null))
    return "Reason, if you decline";
  if (actions.some(({ action }) => action === "return"))
    return "Note, or what must change";
  return actions.some(({ needsText }) => needsText)
    ? "Note or question"
    : "Note";
}

export function findLimitProblem(text: string, limit: number): string | null {
  const length = Array.from(text.trim()).length;
  return length > limit
    ? `Your text has ${length.toLocaleString("en-GB")} characters. The limit is ${limit.toLocaleString("en-GB")}.`
    : null;
}

export function findTextProblem(
  { label, textField, maxText, needsText }: ItemAction,
  text: string,
): string | null {
  const hasText = text.trim() !== "";
  const limitProblem =
    textField === null ? null : findLimitProblem(text, maxText);
  if (limitProblem !== null) return limitProblem;
  if (needsText && !hasText)
    return `Write your text first, then select "${label}".`;
  return textField === null && hasText
    ? `"${label}" sends no text. Remove your text here, or write it in the chat.`
    : null;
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
