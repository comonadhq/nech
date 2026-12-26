import type {
  GetHandoffResponseDto,
  GetRequestStatusResponseDto,
} from "@nech/contracts";
import { findLimitProblem } from "./item-actions";
import { parseNewlineItems } from "./m4-client-model";
import {
  buildMessage,
  findFirst,
  findTextRule,
  MAX_LONG_TEXT,
  MAX_TITLE,
  type ChatChoice,
  type FieldProblem,
  type NewWorkMessage,
} from "./new-work";

const MAX_GOAL = 2_000;
const MAX_EXPECTED = 4_000;
const MAX_LINE = 500;
const MAX_LINES = 50;

export interface PickedFile {
  readonly id: string;
  readonly name: string;
  readonly versionId: string;
  readonly conversationId: string;
}

export type FactCheck =
  | {
      readonly kind: "changed";
      readonly title: string;
      readonly version: number;
    }
  | { readonly kind: "gone" }
  | { readonly kind: "unread" };

export interface PickedFact {
  readonly id: string;
  readonly title: string;
  readonly version: number;
  readonly chatId: string | null;
  readonly check: FactCheck | null;
}

export interface LinkedWork {
  readonly id: string;
  readonly title: string;
  readonly chat: ChatChoice;
}

export interface NewHandoffDraft {
  readonly work: LinkedWork | null;
  readonly title: string;
  readonly personId: string | null;
  readonly chatId: string | null;
  readonly summary: string;
  readonly objective: string;
  readonly expectedResult: string;
  readonly decisions: string;
  readonly constraints: string;
  readonly files: readonly PickedFile[];
  readonly facts: readonly PickedFact[];
}

export const EMPTY_HANDOFF: NewHandoffDraft = {
  work: null,
  title: "",
  personId: null,
  chatId: null,
  summary: "",
  objective: "",
  expectedResult: "",
  decisions: "",
  constraints: "",
  files: [],
  facts: [],
};

export function buildHandoffMessage(
  draft: NewHandoffDraft,
  chat: ChatChoice,
): NewWorkMessage {
  return buildMessage(draft.personId, chat, {
    recipientParticipantId: draft.personId,
    ...(draft.work === null ? {} : { requestId: draft.work.id }),
    title: draft.title.trim(),
    objective: draft.objective.trim(),
    summary: draft.summary.trim(),
    expectedResult: draft.expectedResult.trim(),
    decisions: parseNewlineItems(draft.decisions),
    constraints: parseNewlineItems(draft.constraints),
    ...(draft.facts.length === 0
      ? {}
      : {
          memories: draft.facts.map(({ id, version }) => ({
            memoryId: id,
            expectedVersion: version,
          })),
        }),
    items: draft.files.map(({ id, versionId, conversationId }) => ({
      itemKind: "artefact_version",
      sourceConversationId: conversationId,
      artefactId: id,
      artefactVersionId: versionId,
    })),
  });
}

function findLinesRule(text: string): string | null {
  const lines = parseNewlineItems(text);
  if (lines.length > MAX_LINES)
    return `You have ${lines.length} lines. The limit is ${MAX_LINES}.`;
  const longest = Math.max(0, ...lines.map((line) => Array.from(line).length));
  return longest > MAX_LINE
    ? `A line has ${longest} characters. The limit is ${MAX_LINE}.`
    : null;
}

export type HandoffField =
  | "title"
  | "person"
  | "chat"
  | "summary"
  | "objective"
  | "expectedResult"
  | "facts"
  | "decisions"
  | "constraints";

const keepShort = (text: string, limit: number): string =>
  findLimitProblem(text, limit) === null ? text.trim() : "";

export function startFromRequest(
  { request, responses }: GetRequestStatusResponseDto,
  chat: ChatChoice,
): NewHandoffDraft {
  const { id, title, body } = request;
  const newest = responses.toSorted((a, b) => a.attempt - b.attempt).at(-1);
  return {
    ...EMPTY_HANDOFF,
    work: { id, title, chat },
    title,
    chatId: chat.id,
    summary: keepShort(newest?.text ?? "", MAX_LONG_TEXT),
    objective: body.trim() === title ? "" : keepShort(body, MAX_GOAL),
  };
}

export function startFromHandoff(
  { handoff }: GetHandoffResponseDto,
  chat: ChatChoice,
): NewHandoffDraft {
  const { requestId, title, summary, resultSummary } = handoff;
  return {
    ...EMPTY_HANDOFF,
    work: requestId === null ? null : { id: requestId, title, chat },
    title,
    chatId: chat.id,
    summary: keepShort(
      [summary, resultSummary ?? ""].join("\n\n"),
      MAX_LONG_TEXT,
    ),
    objective: handoff.objective,
    expectedResult: handoff.expectedResult,
    decisions: handoff.decisions.join("\n"),
    constraints: handoff.constraints.join("\n"),
  };
}

export function findFactRule(facts: readonly PickedFact[]): string | null {
  const kinds = facts.map(({ check }) => check?.kind);
  if (kinds.includes("gone")) return "A fact is not there any more. Remove it.";
  if (kinds.includes("changed")) return "A fact changed. Look at it first.";
  return kinds.includes("unread") ? "Nech could not check a fact." : null;
}

export function findHandoffProblem(
  draft: NewHandoffDraft,
  chat: ChatChoice | null,
): FieldProblem<HandoffField> | null {
  return findFirst<HandoffField>([
    [
      "title",
      findTextRule(draft.title, "Write a name for this work.", MAX_TITLE),
    ],
    ["person", draft.personId === null ? "Choose who continues." : null],
    ["chat", chat === null ? "Choose a chat." : null],
    [
      "summary",
      findTextRule(
        draft.summary,
        "Write what is done and what is open.",
        MAX_LONG_TEXT,
      ),
    ],
    ["objective", findTextRule(draft.objective, "Write the goal.", MAX_GOAL)],
    [
      "expectedResult",
      findTextRule(
        draft.expectedResult,
        "Write what must come back to you.",
        MAX_EXPECTED,
      ),
    ],
    ["facts", findFactRule(draft.facts)],
    ["decisions", findLinesRule(draft.decisions)],
    ["constraints", findLinesRule(draft.constraints)],
  ]);
}

export function listFactsFor(
  facts: readonly PickedFact[],
  chat: ChatChoice | null,
): readonly PickedFact[] {
  return facts.filter(({ chatId }) => chatId === null || chatId === chat?.id);
}
