import {
  nameMessageFiles,
  type GetMemoryResponseDto,
  type MemoryRecordDto,
} from "@nech/contracts";
import * as model from "../../lib/m5-client-model";
import { addTypedTags, describeWrongWord } from "../../lib/tag-list";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import type { Source } from "../knowledge/knowledge-model";

export const MEMORY_STATUSES = [
  "proposed",
  "active",
  "disputed",
  "superseded",
  "archived",
] as const;

export const MEMORY_KINDS = [
  "fact",
  "decision",
  "instruction",
  "preference",
  "procedure",
] as const;

export const MEMORY_SCOPES = ["personal", "conversation", "workspace"] as const;

export type MemoryScope = MemoryRecordDto["scope"];
export type MemoryAction = model.MemoryActionBody["action"];

export interface MemoryDestination {
  readonly scope: MemoryScope;
  readonly conversationId?: string;
}

export interface MemoryHeadDraft extends Pick<
  MemoryRecordDto,
  "title" | "summary" | "body" | "tags" | "knowledgeDomains"
> {
  readonly sources: readonly Source[];
  readonly sourcesEdited: boolean;
  readonly typed: { readonly tags: string; readonly knowledgeDomains: string };
}

export const EMPTY_MEMORY_HEAD: MemoryHeadDraft = {
  title: "",
  summary: null,
  body: null,
  tags: [],
  knowledgeDomains: [],
  sources: [],
  sourcesEdited: false,
  typed: { tags: "", knowledgeDomains: "" },
};

export const TAG_LIMITS = { tags: 16, knowledgeDomains: 8 } as const;

export function takeTypedTags({ typed, ...head }: MemoryHeadDraft): {
  readonly head: Omit<MemoryHeadDraft, "typed">;
  readonly problem: string | null;
} {
  const add = (field: keyof typeof TAG_LIMITS) =>
    addTypedTags({ tags: head[field], typed: typed[field] }, TAG_LIMITS[field]);
  const tags = add("tags");
  const domains = add("knowledgeDomains");
  return {
    head: { ...head, tags: tags.tags, knowledgeDomains: domains.tags },
    problem:
      tags.problem !== null
        ? describeWrongWord("Tags")
        : domains.problem !== null
          ? describeWrongWord("Knowledge domains")
          : null,
  };
}

export function describeThreadMessage({
  blocks,
}: Pick<WebConversationMessage, "blocks">): {
  readonly name: string;
  readonly text: string;
} {
  const text = blocks
    .map((block) => (block.type === "text" ? block.text : ""))
    .join(" ")
    .trim();
  return { name: text || nameMessageFiles(blocks), text };
}

export interface KnowledgeMemoryAgentsSurfaceState {
  readonly memoryVersionDrift: boolean;
  readonly memoryHiddenSourcesCount: number;
  readonly memoryAmbiguousPending: boolean;
  readonly knowledgeAnswerCarriesContent: boolean;
  readonly embeddedMode: boolean;
  readonly agentDirectoryTab: "agents" | "sources";
  readonly agentDomainFilterCount: number;
  readonly conversationOneToOneDm: boolean;
  readonly conversationArchived: boolean;
}

export interface MemoryVersionGuardInput {
  readonly conflictVersion: number | null;
  readonly observedVersion: number;
  readonly currentVersion: number;
  readonly replacing: boolean;
  readonly observedTargetVersion: number | undefined;
  readonly currentTargetVersion: number | undefined;
  readonly hasTarget: boolean;
  readonly busy: boolean;
  readonly recovering: boolean;
  readonly unavailable: boolean;
}

export interface MemoryVersionGuardState {
  readonly targetChanged: boolean;
  readonly changed: boolean;
  readonly blocked: boolean;
}

export function evaluateMemoryVersionGuard(
  input: MemoryVersionGuardInput,
): MemoryVersionGuardState {
  const targetChanged =
    input.replacing &&
    input.observedTargetVersion !== input.currentTargetVersion;
  const changed =
    input.conflictVersion !== null ||
    input.observedVersion !== input.currentVersion ||
    targetChanged;
  const blocked =
    input.busy ||
    input.recovering ||
    changed ||
    input.unavailable ||
    (input.replacing && !input.hasTarget);
  return { targetChanged, changed, blocked };
}

export function editableMemoryHead({
  record,
  latestSources,
}: GetMemoryResponseDto): MemoryHeadDraft {
  const { title, body, summary, tags, knowledgeDomains } = record;
  return {
    title,
    body,
    summary,
    tags,
    knowledgeDomains,
    sources: model.extractVisibleMemorySources(latestSources),
    sourcesEdited: false,
    typed: EMPTY_MEMORY_HEAD.typed,
  };
}

export function shouldSyncStandaloneMemoryUrl(
  conversationId: string | undefined,
): boolean {
  return conversationId === undefined;
}

export function parseMemoryScopeParam(raw: string | null): MemoryScope {
  return MEMORY_SCOPES.find((item) => item === raw) ?? "personal";
}

export function availableMemoryActions(
  status: MemoryRecordDto["status"] | undefined,
  isHuman: boolean,
): readonly MemoryAction[] {
  if (status === "proposed") {
    return isHuman ? ["update", "confirm", "reject"] : ["update"];
  }
  if (status === "active") {
    return ["update", "dispute", "supersede", "archive"];
  }
  if (status === "disputed") {
    return ["resolve", "supersede", "archive"];
  }
  return [];
}

export function memoryVisibilitySummary(
  scope: MemoryScope,
  kind: MemoryRecordDto["kind"],
): string {
  if (scope === "personal") return "Owner only";
  if (kind === "decision" || kind === "instruction") {
    return scope === "workspace"
      ? "Owner or admin approval"
      : "Human member approval";
  }
  return "Shared with members";
}
