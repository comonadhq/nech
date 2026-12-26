import type {
  CreateMemoryInputDto,
  GetKnowledgeRequestResponseDto,
  KnowledgeRequestSummaryDto,
} from "@nech/contracts";
import { waitingItemHref } from "../../lib/agent-reports-model";
import { UUID_PATTERN } from "../../lib/return-url";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";

export type Source = NonNullable<CreateMemoryInputDto["sources"]>[number];

export const KNOWLEDGE_OUTCOMES = [
  "answered",
  "partial",
  "unknown",
  "restricted",
  "declined",
] as const;

export type KnowledgeAnswerOutcome = (typeof KNOWLEDGE_OUTCOMES)[number];

export const OUTCOME_WORDS: Readonly<Record<KnowledgeAnswerOutcome, string>> = {
  answered: "I know the answer",
  partial: "I know a part of it",
  unknown: "I do not know",
  restricted: "I cannot share this",
  declined: "I do not want to answer",
};

export const KNOWLEDGE_ROLES = ["requester", "recipient", "any"] as const;
export type KnowledgeRoleFilter = (typeof KNOWLEDGE_ROLES)[number];

export const KNOWLEDGE_STATUSES = [
  "all",
  "open",
  "responded",
  "cancelled",
  "expired",
  "terminal",
] as const;
export type KnowledgeStatusFilter = (typeof KNOWLEDGE_STATUSES)[number];

export function isKnowledgeAnswerOutcome(
  value: string,
): value is KnowledgeAnswerOutcome {
  return KNOWLEDGE_OUTCOMES.some((item) => item === value);
}

export function outcomeCarriesContent(
  outcome: KnowledgeAnswerOutcome,
): outcome is "answered" | "partial" {
  return outcome === "answered" || outcome === "partial";
}

export interface KnowledgeAnswerFormInput {
  readonly outcome: KnowledgeAnswerOutcome;
  readonly answer: string;
  readonly note: string;
  readonly asOfDate: string;
  readonly sources: readonly Source[];
  readonly uncertaintiesText: string;
}

export type KnowledgeAnswerPayload =
  | {
      readonly action: "answer";
      readonly outcome: "answered" | "partial";
      readonly answer: string;
      readonly note?: string;
      readonly asOfAt?: string;
      readonly sources: readonly Source[];
      readonly uncertainties: readonly string[];
    }
  | {
      readonly action: "answer";
      readonly outcome: "unknown" | "restricted" | "declined";
    };

export function buildKnowledgeAnswerPayload(
  input: KnowledgeAnswerFormInput,
): KnowledgeAnswerPayload {
  if (!outcomeCarriesContent(input.outcome)) {
    return { action: "answer", outcome: input.outcome };
  }
  return {
    action: "answer",
    outcome: input.outcome,
    answer: input.answer,
    ...(input.note ? { note: input.note } : {}),
    ...(input.asOfDate ? { asOfAt: `${input.asOfDate}T00:00:00.000Z` } : {}),
    sources: input.sources,
    uncertainties: input.uncertaintiesText
      .split("\n")
      .filter((line) => line.trim() !== ""),
  };
}

type StoredAnswer = NonNullable<GetKnowledgeRequestResponseDto["response"]>;

function isStoredAs(
  source: Source,
  stored: StoredAnswer["sources"][number] | undefined,
): boolean {
  if (stored === undefined || stored.redacted) return false;
  switch (source.kind) {
    case "url":
      return stored.kind === "url" && stored.url === source.url;
    case "message":
      return (
        stored.kind === "message" &&
        stored.messageId === source.messageId.toLowerCase()
      );
    case "artefact_version":
      return (
        stored.kind === "artefact_version" &&
        stored.artefactVersionId === source.artefactVersionId.toLowerCase()
      );
    case "knowledge_request":
      return false;
    default: {
      const unhandled: never = source;
      return unhandled;
    }
  }
}

export function didAnswerArrive(
  input: KnowledgeAnswerFormInput,
  response: StoredAnswer | null | undefined,
): boolean {
  if (response === undefined || response === null) return false;
  const sent = buildKnowledgeAnswerPayload(input);
  if (sent.outcome !== response.outcome) return false;
  if (!("answer" in sent)) return true;
  return (
    sent.answer.trim() === (response.answer ?? "").trim() &&
    (sent.note ?? "").trim() === (response.note ?? "").trim() &&
    (sent.asOfAt === undefined ||
      Date.parse(sent.asOfAt) === Date.parse(response.asOfAt ?? "")) &&
    sent.uncertainties.length === response.uncertainties.length &&
    sent.uncertainties.every(
      (line, index) => line.trim() === response.uncertainties[index],
    ) &&
    sent.sources.length === response.sources.length &&
    sent.sources.every((source, index) =>
      isStoredAs(source, response.sources[index]),
    )
  );
}

const MAX_ANSWER = 12_000;
const MAX_NOTE = 2_000;
const MAX_UNCERTAINTIES = 10;
const MAX_UNCERTAINTY = 500;

export function findAnswerProblem(
  input: KnowledgeAnswerFormInput,
  today: string,
): string | null {
  if (!outcomeCarriesContent(input.outcome)) return null;
  const lines = input.uncertaintiesText
    .split("\n")
    .filter((line) => line.trim() !== "");
  for (const [name, text, limit] of [
    ["Your answer", input.answer, MAX_ANSWER],
    ["Your note", input.note, MAX_NOTE],
    ...lines.map((line) => ["One uncertainty", line, MAX_UNCERTAINTY] as const),
  ] as const) {
    const length = Array.from(text).length;
    if (length > limit)
      return `${name} has ${length.toLocaleString("en-GB")} characters. The limit is ${limit.toLocaleString("en-GB")}.`;
  }
  if (lines.length > MAX_UNCERTAINTIES)
    return `Write at most ${MAX_UNCERTAINTIES} uncertainties.`;
  return input.asOfDate > today
    ? "Select a date that is not later than today."
    : null;
}

export function shouldSyncStandaloneKnowledgeUrl(
  conversationId: string | undefined,
): boolean {
  return conversationId === undefined;
}

export function isValidSourceInput(kind: string, raw: string): boolean {
  const trimmed = raw.trim();
  if (kind === "url") {
    return trimmed.startsWith("https://") && URL.canParse(trimmed);
  }
  return UUID_PATTERN.test(trimmed);
}

export function canAnswerKnowledgeRequest(
  request: GetKnowledgeRequestResponseDto["request"] | undefined,
  viewerParticipantId: string,
): boolean {
  return (
    request !== undefined &&
    request.status === "open" &&
    request.recipientParticipantId === viewerParticipantId
  );
}

export function canCancelKnowledgeRequest(
  request: GetKnowledgeRequestResponseDto["request"] | undefined,
  viewerParticipantId: string,
): boolean {
  return (
    request !== undefined &&
    request.status === "open" &&
    request.requesterParticipantId === viewerParticipantId
  );
}

export interface ChatNames {
  readonly channels: readonly Pick<
    WorkspaceShellView["channels"][number],
    "conversationId" | "slug"
  >[];
}

export const questionThreadHref = (
  workspaceSlug: string,
  {
    conversationId,
    originMessageId,
  }: Pick<KnowledgeRequestSummaryDto, "conversationId" | "originMessageId">,
  { channels }: ChatNames,
): string =>
  waitingItemHref(workspaceSlug, {
    conversation: {
      conversationId,
      channelSlug:
        channels.find((channel) => channel.conversationId === conversationId)
          ?.slug ?? null,
    },
    originMessageId,
  });
