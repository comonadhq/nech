import { describeDependencies } from "./work-dependencies";
import type {
  GetHandoffResponseDto,
  GetRequestStatusResponseDto,
} from "@nech/contracts";
import {
  writeData,
  writeList,
  writeText,
  type ItemSection,
} from "./item-content";

export interface WorkStep {
  readonly id: string;
  readonly at: string;
  readonly text: string;
  readonly note: string | null;
}

export interface WorkContent {
  readonly dependency: ReturnType<typeof describeDependencies>;
  readonly waiting: readonly string[];
  readonly editHeld: boolean;
  readonly version: string;
  readonly leaseToken: number | null;
  readonly deadlineMs: number | null;
  readonly task: readonly ItemSection[];
  readonly earlier: readonly ItemSection[];
  readonly newest: readonly ItemSection[];
  readonly steps: readonly WorkStep[];
  readonly isHistoryCut: boolean;
}

export type NameOf = (participantId: string | null) => string;

type RequestStep = GetRequestStatusResponseDto["transitions"][number];
type HandoffStep = GetHandoffResponseDto["transitions"][number];

const EDIT_HOLD = "Held because another participant edited the task message.";
function describeRequestStep(step: RequestStep, nameOf: NameOf): string {
  const actor = nameOf(step.actorParticipantId);
  switch (step.action) {
    case "create":
      return `${actor} asked for this`;
    case "accept":
      return `${actor} accepted`;
    case "claim":
      return `${actor} took it`;
    case "release":
      return `${actor} gave it back`;
    case "lease_expire":
      return "The time to do it ended, and it was free again";
    case "ask_input":
      return step.note === EDIT_HOLD
        ? `${actor} edited the message`
        : `${actor} asked a question`;
    case "provide_input":
      return `${actor} answered`;
    case "respond":
      return `${actor} sent a result`;
    case "return":
      return `${actor} sent it back`;
    case "complete":
      return `${actor} accepted the result`;
    case "decline":
      return `${actor} declined`;
    case "fail":
      return `${actor} said that it failed`;
    case "cancel":
      return step.viaAdmin ? `${actor} ended it` : `${actor} cancelled it`;
    case "expire":
      return "Nobody finished it in time";
    default: {
      const unhandled: never = step.action;
      return unhandled;
    }
  }
}

function describeHandoffStep(step: HandoffStep, nameOf: NameOf): string {
  const actor = nameOf(step.actorParticipantId);
  switch (step.action) {
    case "create":
      return `${actor} passed it on`;
    case "accept":
      return `${actor} accepted`;
    case "ask_clarification":
      return step.note === EDIT_HOLD
        ? `${actor} edited the message`
        : `${actor} asked a question`;
    case "provide_clarification":
      return `${actor} answered`;
    case "return_result":
      return `${actor} sent a result`;
    case "complete":
      return `${actor} accepted the result`;
    case "decline":
      return `${actor} declined`;
    case "cancel":
      return step.viaAdmin ? `${actor} ended it` : `${actor} cancelled it`;
    default: {
      const unhandled: never = step.action;
      return unhandled;
    }
  }
}

const REASON_ACTIONS: readonly string[] = [
  "decline",
  "fail",
  "cancel",
  "release",
];

const ANSWERS: Readonly<Record<string, string>> = {
  provide_input: "ask_input",
  provide_clarification: "ask_clarification",
};

interface StoredStep {
  readonly action: string;
  readonly note: string | null;
}

const findNote =
  (steps: readonly StoredStep[]) =>
  (...actions: readonly string[]) =>
    steps.findLast(({ action }) => actions.includes(action))?.note;

function writeAnswer(steps: readonly StoredStep[]): readonly ItemSection[] {
  const newest = steps.at(-1);
  const question = ANSWERS[newest?.action ?? ""];
  if (question === undefined) return [];
  const note = findNote(steps)(question);
  return [
    ...writeText(
      "Question",
      question === "ask_input" && note === EDIT_HOLD ? null : note,
    ),
    ...writeText("Answer", newest?.note),
  ];
}

const readOtherNote = (
  { note }: StoredStep,
  shown: readonly ItemSection[],
): string | null =>
  note === null ||
  note.trim() === "" ||
  shown.some(
    (section) => section.kind === "text" && section.text.startsWith(note),
  )
    ? null
    : note;

export function readRequestContent(
  {
    request,
    responses,
    transitions,
    historyTruncated,
  }: GetRequestStatusResponseDto,
  nameOf: NameOf,
): WorkContent {
  const steps = transitions.toSorted((a, b) => a.seq - b.seq);
  const lastNote = findNote(steps);
  const results = responses.toSorted((a, b) => a.attempt - b.attempt);
  const result = results.at(-1);
  const isClosed = request.terminalAt !== null;
  const latest = steps.at(-1);
  const editHeld =
    request.status === "needs_input" &&
    request.awaiting === "requester" &&
    latest?.action === "ask_input" &&
    latest.note === EDIT_HOLD;
  const hasQuestion = request.awaiting === "requester" && !editHeld;
  const hasChanges = request.awaiting === "assignee";
  const newest: readonly ItemSection[] = [
    ...(result === undefined
      ? []
      : [
          ...writeText("Result", result.text),
          ...writeData("Data of the result", result.data),
        ]),
    ...writeText("Question", hasQuestion ? lastNote("ask_input") : null),
    ...writeAnswer(steps),
    ...writeText("What must change", hasChanges ? lastNote("return") : null),
    ...writeText("Reason", isClosed ? lastNote(...REASON_ACTIONS) : null),
  ];
  return {
    editHeld,
    dependency: describeDependencies(request),
    waiting: request.waitingOnRequestIds,
    version: `${request.status}.${request.awaiting}.${request.transitionCount}`,
    leaseToken: request.lease?.token ?? null,
    deadlineMs: Date.parse(request.expiresAt),
    task: [
      ...writeText(
        `${nameOf(request.requesterParticipantId)} asked`,
        request.body,
      ),
      ...writeData("Data", request.input),
    ],
    earlier: results
      .slice(0, -1)
      .flatMap(({ attempt, text }) => writeText(`Result ${attempt}`, text)),
    newest,
    steps: steps.map((step) => ({
      id: step.id,
      at: step.occurredAt,
      text: describeRequestStep(step, nameOf),
      note:
        step.action === "ask_input" && step.note === EDIT_HOLD
          ? null
          : readOtherNote(step, newest),
    })),
    isHistoryCut: historyTruncated,
  };
}

export function readHandoffContent(
  { handoff, transitions }: GetHandoffResponseDto,
  nameOf: NameOf,
): WorkContent {
  const steps = transitions.toSorted(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
  );
  const lastNote = findNote(steps);
  const newest: readonly ItemSection[] = [
    ...writeText("Result", handoff.resultSummary),
    ...writeAnswer(steps),
    ...writeText(
      "Question",
      handoff.status === "needs_clarification"
        ? lastNote("ask_clarification")
        : null,
    ),
    ...writeText(
      "Reason",
      handoff.status === "declined" || handoff.status === "cancelled"
        ? lastNote(...REASON_ACTIONS)
        : null,
    ),
  ];
  return {
    editHeld: false,
    dependency: null,
    waiting: [],
    version: `${handoff.status}.${handoff.updatedAt}`,
    leaseToken: null,
    deadlineMs: null,
    task: [
      ...writeText("Goal", handoff.objective),
      ...writeText("Done, and still open", handoff.summary),
      ...writeText("What comes back", handoff.expectedResult),
      ...writeList("Limits", handoff.constraints),
      ...writeList("Decisions", handoff.decisions),
      ...writeList("Open questions", handoff.openQuestions),
    ],
    earlier: [],
    newest,
    steps: steps.map((step) => ({
      id: step.id,
      at: step.createdAt,
      text: describeHandoffStep(step, nameOf),
      note: readOtherNote(step, newest),
    })),
    isHistoryCut: false,
  };
}
