import type {
  GetHandoffResponseDto,
  GetRequestStatusResponseDto,
  ListArtefactsResponseDto,
} from "@nech/contracts";
import { readStoredText } from "./approval-text";
import { findLimitProblem } from "./item-actions";
import { parseNewlineItems } from "./m4-client-model";
import {
  buildMessage,
  findAll,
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
export const USUAL_RESULT = "Say when it is finished, and what the result is.";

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
  readonly goal: string | null;
  readonly chat: ChatChoice;
}

export interface NewHandoffDraft {
  readonly work: LinkedWork | null;
  readonly title: string;
  readonly personId: string | null;
  readonly chatId: string | null;
  readonly summary: string;
  readonly objective: string | null;
  readonly expectedResult: string | null;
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
  objective: null,
  expectedResult: null,
  decisions: "",
  constraints: "",
  files: [],
  facts: [],
};

export const readGoal = ({ objective, work, title }: NewHandoffDraft): string =>
  objective ?? work?.goal ?? title;

export const readExpectedResult = ({
  expectedResult,
}: NewHandoffDraft): string => expectedResult ?? USUAL_RESULT;

const describePlace = ({ kind, label }: ChatChoice): string =>
  kind === "public_channel" || kind === "private_channel"
    ? label
    : `your chat with ${label}`;

export function describeLink(
  { chat }: LinkedWork,
  isLinked: boolean,
  personName: string,
): string {
  const result = "stays with you, and the result comes back to you.";
  return isLinked
    ? `This is your task in ${describePlace(chat)}. It ${result}`
    : `${personName} is not in ${describePlace(chat)}, so the new task has no link to your task. Your task ${result}`;
}

export const withoutLink = (draft: NewHandoffDraft): NewHandoffDraft => ({
  ...draft,
  objective: readGoal(draft),
  work: null,
});

export function hasMoreThanNeeded(draft: NewHandoffDraft): boolean {
  return (
    draft.objective !== null ||
    draft.expectedResult !== null ||
    draft.decisions !== "" ||
    draft.constraints !== "" ||
    draft.files.length > 0 ||
    draft.facts.length > 0
  );
}

export function buildHandoffMessage(
  draft: NewHandoffDraft,
  chat: ChatChoice,
): NewWorkMessage {
  return buildMessage(draft.personId, chat, {
    recipientParticipantId: draft.personId,
    ...(draft.work === null ? {} : { requestId: draft.work.id }),
    title: draft.title.trim(),
    objective: readGoal(draft).trim(),
    summary: draft.summary.trim(),
    expectedResult: readExpectedResult(draft).trim(),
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

const FIELDS_IN_MORE: readonly HandoffField[] = [
  "objective",
  "expectedResult",
  "facts",
  "decisions",
  "constraints",
];
export const isInMore = (field: HandoffField): boolean =>
  FIELDS_IN_MORE.includes(field);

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

const isShort = (text: string, limit: number): boolean =>
  findLimitProblem(text, limit) === null;

export function startFromRequest(
  { request, responses, transitions }: GetRequestStatusResponseDto,
  chat: ChatChoice,
): NewHandoffDraft {
  const { id } = request;
  const title = readStoredText(request.title);
  const body = readStoredText(request.body);
  const newest = responses.toSorted((a, b) => a.attempt - b.attempt).at(-1);
  const wish =
    request.awaiting === "assignee"
      ? transitions
          .toSorted((a, b) => a.seq - b.seq)
          .findLast(({ action }) => action === "return")?.note
      : null;
  const summary = [
    readStoredText(newest?.text?.trim() ?? ""),
    wish === null || wish === undefined ? "" : `What must change:\n${wish}`,
  ]
    .filter((part) => part !== "")
    .join("\n\n");
  return {
    ...EMPTY_HANDOFF,
    work: {
      id,
      title,
      goal: body !== "" && isShort(body, MAX_GOAL) ? body : null,
      chat,
    },
    title,
    chatId: chat.id,
    summary: isShort(summary, MAX_LONG_TEXT) ? summary : "",
  };
}

export function startFromHandoff(
  { handoff }: GetHandoffResponseDto,
  chat: ChatChoice,
): NewHandoffDraft {
  const { requestId } = handoff;
  const title = readStoredText(handoff.title);
  const oldSummary = readStoredText(handoff.summary);
  const summary = [oldSummary, readStoredText(handoff.resultSummary ?? "")]
    .join("\n\n")
    .trim();
  return {
    ...EMPTY_HANDOFF,
    work:
      requestId === null ? null : { id: requestId, title, goal: null, chat },
    title,
    chatId: chat.id,
    summary: isShort(summary, MAX_LONG_TEXT) ? summary : oldSummary,
    objective: readStoredText(handoff.objective),
    expectedResult: readStoredText(handoff.expectedResult),
    decisions: handoff.decisions.map(readStoredText).join("\n"),
    constraints: handoff.constraints.map(readStoredText).join("\n"),
  };
}

export function findFactRule(facts: readonly PickedFact[]): string | null {
  const kinds = facts.map(({ check }) => check?.kind);
  if (kinds.includes("gone")) return "A fact is not there any more. Remove it.";
  if (kinds.includes("changed")) return "A fact changed. Look at it first.";
  return kinds.includes("unread") ? "Nech could not check a fact." : null;
}

export const listCleanFiles = (
  artefacts: ListArtefactsResponseDto["artefacts"],
): readonly PickedFile[] =>
  artefacts.flatMap(
    ({ id, conversationId, isRestricted, revokedAt, latestVersion }) =>
      isRestricted ||
      revokedAt !== null ||
      latestVersion === null ||
      latestVersion.revokedAt !== null ||
      latestVersion.scanStatus !== "clean"
        ? []
        : [
            {
              id,
              name: latestVersion.filename,
              versionId: latestVersion.id,
              conversationId,
            },
          ],
  );

export function listChatsWithout(
  open: readonly { readonly conversationId: string }[],
  shared: readonly { readonly conversationId: string }[] | undefined,
): ReadonlySet<string> {
  if (shared === undefined) return new Set();
  const both = new Set(shared.map(({ conversationId }) => conversationId));
  return new Set(
    open
      .map(({ conversationId }) => conversationId)
      .filter((conversationId) => !both.has(conversationId)),
  );
}

export function findHandoffProblems(
  draft: NewHandoffDraft,
  chat: ChatChoice | null,
  chatsWithoutPerson: ReadonlySet<string>,
): readonly FieldProblem<HandoffField>[] {
  return findAll<HandoffField>([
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
    ["objective", findTextRule(readGoal(draft), "Write the goal.", MAX_GOAL)],
    [
      "expectedResult",
      findTextRule(
        readExpectedResult(draft),
        "Write what must come back to you.",
        MAX_EXPECTED,
      ),
    ],
    ["facts", findFactRule(draft.facts)],
    [
      "facts",
      draft.files.some((file) => chatsWithoutPerson.has(file.conversationId))
        ? "A file cannot go to this person or AI. Remove it."
        : null,
    ],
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
