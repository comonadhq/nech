import type { OpenWorkItemResponseDto } from "@nech/contracts";
import { buildItemActionBody, type ItemAction } from "./item-actions";
import { capitalize, type WorkActionId, type WorkRowDto } from "./work-words";

export interface WorkAction extends ItemAction {
  readonly action: WorkActionId;
  readonly place: "main" | "second" | "menu";
  readonly fieldLabel: string | null;
  readonly menuLabel: string;
}

const LEASE_SECONDS = 3_600;

type ActionWords = Pick<
  WorkAction,
  "label" | "done" | "place" | "fieldLabel" | "textField"
> &
  Partial<
    Pick<
      WorkAction,
      "needsText" | "maxText" | "menuLabel" | "needsLease" | "renewsDeadline"
    >
  >;

const MAX_NOTE = 2_000;
const MAX_RESULT = 12_000;
const MAX_HANDOFF_TEXT = 4_000;
const REASON = "Reason, if you want to give one";

const END = {
  place: "menu",
  fieldLabel: REASON,
  textField: "reason",
} as const;
const ANSWER = {
  label: "Send answer",
  done: "Answer sent",
  place: "main",
  fieldLabel: "Your answer",
  needsText: true,
} as const;
const RESULT = {
  label: "Send result",
  menuLabel: "Write result",
  done: "Result sent",
  place: "main",
  fieldLabel: "Your result",
  needsText: true,
} as const;
const QUESTION = {
  label: "Ask a question",
  done: "Question sent",
  place: "second",
  fieldLabel: "Your question",
  needsText: true,
} as const;

const ACTIONS = {
  claim: {
    label: "Take",
    done: "You have it for one hour",
    place: "main",
    fieldLabel: null,
    textField: null,
  },
  accept: {
    label: "Accept work",
    done: "Accepted",
    place: "main",
    fieldLabel: null,
    textField: null,
  },
  respond: {
    ...RESULT,
    textField: "text",
    maxText: MAX_RESULT,
    needsLease: true,
  },
  return_result: {
    ...RESULT,
    textField: "resultSummary",
    maxText: MAX_RESULT,
  },
  provide_input: { ...ANSWER, textField: "answer" },
  provide_clarification: { ...ANSWER, textField: "note" },
  complete: {
    label: "Accept result",
    done: "Result accepted",
    place: "main",
    fieldLabel: null,
    textField: null,
  },
  return: {
    label: "Send back",
    done: "Sent back",
    place: "second",
    fieldLabel: "Say what must change",
    textField: "feedback",
    needsText: true,
    renewsDeadline: true,
  },
  decline: {
    label: "Decline",
    done: "Declined",
    place: "second",
    fieldLabel: REASON,
    textField: "reason",
  },
  ask_input: { ...QUESTION, textField: "question", needsLease: true },
  ask_clarification: { ...QUESTION, textField: "note" },
  renew_lease: {
    label: "Keep it",
    done: "You have it for one more hour",
    place: "second",
    fieldLabel: null,
    textField: null,
    needsLease: true,
  },
  release: {
    ...END,
    label: "Give it back",
    done: "Given back",
    needsLease: true,
  },
  fail: {
    ...END,
    label: "Say that it failed",
    done: "Marked as failed",
    needsLease: true,
  },
  cancel: { ...END, label: "Cancel it", done: "Cancelled" },
  admin_cancel: { ...END, label: "End it", done: "Ended" },
} as const satisfies Readonly<Record<WorkActionId, ActionWords>>;

const ORDER: readonly WorkActionId[] = [
  "claim",
  "accept",
  "respond",
  "return_result",
  "provide_input",
  "provide_clarification",
  "complete",
  "return",
  "decline",
  "ask_input",
  "ask_clarification",
  "renew_lease",
  "release",
  "fail",
  "cancel",
  "admin_cancel",
];

export function toWorkAction(
  action: WorkActionId,
  kind: WorkRowDto["kind"],
): WorkAction {
  const words: ActionWords = ACTIONS[action];
  const isHandoff = kind === "handoff";
  return {
    needsText: false,
    menuLabel: words.menuLabel ?? words.label,
    needsLease: false,
    renewsDeadline: false,
    ...words,
    action,
    maxText: words.maxText ?? (isHandoff ? MAX_HANDOFF_TEXT : MAX_NOTE),
    textField:
      isHandoff && (action === "decline" || action === "cancel")
        ? "note"
        : words.textField,
  };
}

export function actionsDuringEditHold(
  opened: OpenWorkItemResponseDto,
  viewerId: string,
): OpenWorkItemResponseDto {
  const { item } = opened;
  const canResumePool =
    item.starter.participantId === viewerId &&
    item.status === "needs_input" &&
    item.request?.awaiting === "requester" &&
    item.request.isClaimable &&
    !item.holder &&
    opened.isWorkspaceWritable &&
    !item.conversation.archived;
  return {
    ...opened,
    actions: opened.actions
      .filter(
        ({ action }) =>
          action === "provide_input" ||
          action === "cancel" ||
          action === "admin_cancel",
      )
      .map((answer) =>
        canResumePool &&
        answer.action === "provide_input" &&
        answer.refusal === "other_side_gone"
          ? { ...answer, refusal: null }
          : answer,
      ),
  };
}

export function listWorkActions(
  { actions, item }: Pick<OpenWorkItemResponseDto, "actions" | "item">,
  leaseToken: number | null,
): readonly WorkAction[] {
  const allowed = new Set(
    actions
      .filter(({ refusal }) => refusal === null)
      .map(({ action }) => action),
  );
  const isClaimed = item.request?.isClaimable === true;
  const usable = ORDER.filter((action) => allowed.has(action))
    .map((action) => toWorkAction(action, item.kind))
    .filter(
      ({ needsLease }) => !needsLease || !isClaimed || leaseToken !== null,
    );
  const first = usable.find(({ place }) => place === "main");
  return usable.map((action) =>
    action.place === "main" && action !== first
      ? { ...action, place: "menu" }
      : action,
  );
}

export function buildWorkActionBody(
  action: WorkAction,
  text: string,
  facts: Parameters<typeof buildItemActionBody>[2],
): Readonly<Record<string, string | number>> {
  const startsLease =
    action.action === "claim" || action.action === "renew_lease";
  return {
    ...buildItemActionBody(action, text, facts),
    ...(startsLease ? { leaseSeconds: LEASE_SECONDS } : {}),
  };
}

export function findFirstField(
  actions: readonly WorkAction[],
): WorkAction | null {
  return (
    actions.find(({ place, needsText }) => place === "main" && needsText) ??
    null
  );
}

const joinWords = (words: readonly string[]) =>
  words.length < 2
    ? words.join()
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

const isOver = ({ group }: Pick<WorkRowDto, "group">): boolean =>
  group === "finished" || group === "closed";

const canDo = (
  { actions }: Pick<OpenWorkItemResponseDto, "actions">,
  wanted: WorkActionId,
): boolean =>
  actions.some(({ action, refusal }) => action === wanted && refusal === null);

export function describeNeeds(
  opened: OpenWorkItemResponseDto,
  viewerId: string,
): string | null {
  const { item } = opened;
  const needs = item.request?.requiredCapabilities ?? [];
  const isWithViewer = item.holder?.participantId === viewerId;
  if (needs.length === 0 || isOver(item) || isWithViewer) return null;
  if (canDo(opened, "claim"))
    return `This fits you. You wrote that you know ${joinWords(needs)}.`;
  return lacksKnowledge(opened)
    ? null
    : `This needs somebody who knows ${joinWords(needs)}.`;
}

export const lacksKnowledge = ({
  actions,
  item,
}: Pick<OpenWorkItemResponseDto, "actions" | "item">): boolean =>
  !isOver(item) &&
  actions.some(({ refusal }) => refusal === "missing_capabilities");

export function describeReview(
  { item, requiresReview }: OpenWorkItemResponseDto,
  viewerId: string,
  starterName: string,
): string | null {
  if (item.kind !== "request" || isOver(item) || item.status === "submitted")
    return null;
  const result =
    item.holder?.participantId === viewerId ? "your result" : "the result";
  if (!requiresReview)
    return `${capitalize(result)} closes the request, because nobody checks it first.`;
  return item.starter.participantId === viewerId
    ? "You check the result before the request is finished."
    : `${starterName} checks ${result} before the request is finished.`;
}

export function describeWhyNot(
  { actions, missingCapabilities, item }: OpenWorkItemResponseDto,
  goneName: string,
): string | null {
  const refusals = new Set(actions.map(({ refusal }) => refusal));
  if (isOver(item)) return null;
  if (refusals.has("read_only"))
    return "This Workspace is read-only now, so most actions are off.";
  if (refusals.has("archived"))
    return "This chat is archived, so nobody can go on with this here.";
  if (refusals.has("expired"))
    return "The time is over, so nobody can go on with this.";
  if (refusals.has("other_side_gone"))
    return `${goneName} is not in this chat any more, so you have fewer choices.`;
  return refusals.has("missing_capabilities")
    ? `Only somebody who knows ${joinWords(missingCapabilities)} can take this. You can add it to your profile.`
    : null;
}

const PASSED_ON_AND_BACK: readonly string[] = [
  "returned",
  "completed",
  "declined",
  "cancelled",
];

export const isInHandsOf = (
  { holder, status }: Pick<WorkRowDto, "holder" | "status">,
  participantId: string,
): boolean =>
  holder?.participantId === participantId &&
  (status === "accepted" || status === "needs_input");

export function describePassOn(
  { item, isWorkspaceWritable }: OpenWorkItemResponseDto,
  viewerId: string,
): "Pass it on" | "Pass it on again" | null {
  if (!isWorkspaceWritable || item.conversation.archived) return null;
  if (isInHandsOf(item, viewerId)) return "Pass it on";
  return item.kind === "handoff" &&
    item.starter.participantId === viewerId &&
    PASSED_ON_AND_BACK.includes(item.status)
    ? "Pass it on again"
    : null;
}
