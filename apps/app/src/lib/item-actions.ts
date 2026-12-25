import type { WaitingItemDto } from "@nech/contracts";

export interface ItemAction {
  readonly action: string;
  readonly label: string;
  readonly done: string;
  readonly textField: string;
  readonly needsText: boolean;
}

const DECLINE = {
  action: "decline",
  label: "Decline",
  done: "Declined",
  needsText: false,
} as const;

const REQUEST_ACTIONS = {
  requested: {
    asked: [
      {
        action: "accept",
        label: "Accept the Request",
        done: "Accepted",
        textField: "",
        needsText: false,
      },
      { ...DECLINE, textField: "reason" },
    ],
  },
  submitted: {
    asker: [
      {
        action: "complete",
        label: "Accept the result",
        done: "Result accepted",
        textField: "note",
        needsText: false,
      },
      {
        action: "return",
        label: "Send back",
        done: "Sent back",
        textField: "feedback",
        needsText: true,
      },
    ],
  },
  needs_input: {
    asker: [
      {
        action: "provide_input",
        label: "Send the answer",
        done: "Answer sent",
        textField: "answer",
        needsText: true,
      },
    ],
    asked: [
      {
        action: "respond",
        label: "Send the new result",
        done: "Result sent",
        textField: "text",
        needsText: true,
      },
      {
        action: "fail",
        label: "Say that it failed",
        done: "Marked as failed",
        textField: "reason",
        needsText: true,
      },
    ],
  },
} as const;

const HANDOFF_ACTIONS = {
  open: {
    asked: [
      {
        action: "accept",
        label: "Accept the Handoff",
        done: "Accepted",
        textField: "note",
        needsText: false,
      },
      {
        action: "ask_clarification",
        label: "Ask a question",
        done: "Question sent",
        textField: "note",
        needsText: true,
      },
      { ...DECLINE, textField: "note" },
    ],
  },
  needs_clarification: {
    asker: [
      {
        action: "provide_clarification",
        label: "Send the answer",
        done: "Answer sent",
        textField: "note",
        needsText: true,
      },
    ],
  },
  returned: {
    asker: [
      {
        action: "complete",
        label: "Accept the result",
        done: "Result accepted",
        textField: "note",
        needsText: false,
      },
    ],
  },
} as const;

type ActionsByState = Readonly<
  Record<
    string,
    Readonly<Partial<Record<WaitingItemDto["side"], readonly ItemAction[]>>>
  >
>;

export function listItemActions({
  kind,
  status,
  side,
}: Pick<WaitingItemDto, "kind" | "status" | "side">): readonly ItemAction[] {
  switch (kind) {
    case "request": {
      const actions: ActionsByState = REQUEST_ACTIONS;
      return actions[status]?.[side] ?? [];
    }
    case "handoff": {
      const actions: ActionsByState = HANDOFF_ACTIONS;
      return actions[status]?.[side] ?? [];
    }
    case "approval":
    case "knowledge_request":
      return [];
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

export function buildItemActionBody(
  { textField }: ItemAction,
  text: string,
): Readonly<Record<string, string>> {
  const trimmed = text.trim();
  return textField === "" || trimmed === "" ? {} : { [textField]: trimmed };
}
