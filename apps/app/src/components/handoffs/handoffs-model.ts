import type { ArtefactListItemDto, MemoryRecordDto } from "@nech/contracts";
import { parseNewlineItems } from "../../lib/m4-client-model";

export interface HandoffPinReviewInput {
  readonly pinCount: number;
  readonly availableReviewCount: number;
  readonly reviewActive: boolean;
}

export function canSubmitHandoffPinReview(
  input: HandoffPinReviewInput,
): boolean {
  if (!input.reviewActive) return false;
  return input.availableReviewCount === input.pinCount;
}

export function isHandoffCreateLocked(
  creating: boolean,
  pinReviewPending: boolean,
): boolean {
  return creating || pinReviewPending;
}

export type HandoffRoleFilter = "any" | "sender" | "recipient";

export type HandoffStatusFilter =
  | "all"
  | "active"
  | "terminal"
  | "open"
  | "accepted"
  | "needs_clarification"
  | "returned"
  | "completed"
  | "declined"
  | "cancelled";

export type HandoffDetailTab = "overview" | "markdown" | "manifest" | "exports";

export interface HandoffListFilter {
  readonly role: HandoffRoleFilter;
  readonly status: HandoffStatusFilter;
}

export const INITIAL_HANDOFF_FILTER: HandoffListFilter = {
  role: "any",
  status: "all",
};

export function isHandoffRoleFilter(
  value: unknown,
): value is HandoffRoleFilter {
  return value === "any" || value === "sender" || value === "recipient";
}

export function isHandoffStatusFilter(
  value: unknown,
): value is HandoffStatusFilter {
  return (
    value === "all" ||
    value === "active" ||
    value === "terminal" ||
    value === "open" ||
    value === "accepted" ||
    value === "needs_clarification" ||
    value === "returned" ||
    value === "completed" ||
    value === "declined" ||
    value === "cancelled"
  );
}

export function isHandoffDetailTab(value: unknown): value is HandoffDetailTab {
  return (
    value === "overview" ||
    value === "markdown" ||
    value === "manifest" ||
    value === "exports"
  );
}

export function memoryLiveStatusLabel(
  status: "proposed" | "disputed" | "superseded" | "archived",
): string {
  switch (status) {
    case "disputed":
      return "disputed";
    case "superseded":
      return "superseded since";
    case "archived":
      return "archived since";
    case "proposed":
      return "proposed";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function filterCleanHandoffArtefacts(
  artefacts: readonly ArtefactListItemDto[],
): readonly ArtefactListItemDto[] {
  return artefacts.filter(
    (item) =>
      item.revokedAt === null &&
      !item.isRestricted &&
      item.latestVersion !== null &&
      item.latestVersion.revokedAt === null &&
      item.latestVersion.scanStatus === "clean",
  );
}

export interface CreateHandoffSubmission {
  readonly conversationId: string;
  readonly recipientId: string;
  readonly linkedRequestId: string;
  readonly title: string;
  readonly objective: string;
  readonly summary: string;
  readonly expectedResult: string;
  readonly decisionsText: string;
  readonly constraintsText: string;
  readonly selectedArtefactIds: readonly string[];
  readonly cleanArtefacts: readonly ArtefactListItemDto[];
  readonly pins: readonly MemoryRecordDto[];
}

export function buildCreateHandoffPayload(
  input: CreateHandoffSubmission,
): Readonly<Record<string, unknown>> {
  const items: {
    readonly itemKind: "artefact_version";
    readonly sourceConversationId: string;
    readonly artefactId: string;
    readonly artefactVersionId: string;
  }[] = [];
  for (const artId of input.selectedArtefactIds) {
    const found = input.cleanArtefacts.find((a) => a.id === artId);
    if (found !== undefined && found.latestVersion !== null) {
      items.push({
        itemKind: "artefact_version",
        sourceConversationId: found.conversationId,
        artefactId: found.id,
        artefactVersionId: found.latestVersion.id,
      });
    }
  }
  return {
    conversationId: input.conversationId,
    recipientParticipantId: input.recipientId,
    ...(input.linkedRequestId !== "none"
      ? { requestId: input.linkedRequestId }
      : {}),
    title: input.title.trim(),
    objective: input.objective.trim(),
    summary: input.summary.trim(),
    expectedResult: input.expectedResult.trim(),
    decisions: parseNewlineItems(input.decisionsText),
    constraints: parseNewlineItems(input.constraintsText),
    ...(input.pins.length > 0
      ? {
          memories: input.pins.map((pin) => ({
            memoryId: pin.id,
            expectedVersion: pin.currentVersion,
          })),
        }
      : {}),
    items,
  };
}

export function reconcilePinReviewAfterChange(
  previousPins: readonly MemoryRecordDto[],
  nextPins: readonly MemoryRecordDto[],
  pinReview: readonly MemoryRecordDto[],
): readonly MemoryRecordDto[] {
  return nextPins
    .map((pin) => pinReview.find((record) => record.id === pin.id) ?? pin)
    .filter(
      (pin) =>
        pinReview.some((record) => record.id === pin.id) ||
        !previousPins.some((old) => old.id === pin.id),
    );
}
