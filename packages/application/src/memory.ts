import type {
  ConversationId,
  IdempotencyKey,
  MemoryId,
  MessageId,
  ParticipantPrincipal,
} from "@nech/auth";
import {
  computeMemorySearchQueryHash,
  countUnicodeCodePoints,
  Forbidden,
  HumanConfirmationRequired,
  InvalidInput,
  MAX_MEMORY_EXTRACT_TOTAL_CODE_POINTS,
  truncateUnicodeCodePoints,
  type AiFailureCode,
  type Conflict,
  type ConversationUnavailable,
  type CreateMemoryCommand,
  type ExtractMemoriesCommand,
  type ExtractMemoriesResult,
  type GetMemoryQuery,
  type IdempotencyConflict,
  type InvalidTransition,
  type ListMemoriesQuery,
  type ListMemoriesSnapshot,
  type ListMemoryConflictsQuery,
  type ListMemoryConflictsSnapshot,
  type ListMemoryVersionsQuery,
  type ListMemoryVersionsSnapshot,
  type MemoryContent,
  type MemoryDetailSnapshot,
  type MemoryExtractScope,
  type MemoryKind,
  type MemorySearchCursor,
  type MemorySearchFilters,
  type MemorySearchPage,
  type MemoryUnavailable,
  type MemoryVersionConflict,
  type MemoryWriteResult,
  type MessageUnavailable,
  type ParticipantKind,
  type SearchMemoriesQuery,
  type StorageUnavailable,
  type TransitionMemoryCommand,
  type Unauthenticated,
} from "@nech/domain";
import { Context, Effect, Layer } from "effect";
import { InternalAiPort } from "./ai";
import { ParticipantInvocation } from "./messaging";

export type MemoryMutationTxFailure =
  | InvalidInput
  | Forbidden
  | ConversationUnavailable
  | MessageUnavailable
  | MemoryUnavailable
  | MemoryVersionConflict
  | HumanConfirmationRequired
  | InvalidTransition
  | IdempotencyConflict
  | Conflict
  | StorageUnavailable;

export type MemoryQueryTxFailure =
  InvalidInput | Forbidden | MemoryUnavailable | StorageUnavailable;

export interface SemanticSearchQuery {
  readonly mode: "fts";
  readonly text: string;
  readonly filters: MemorySearchFilters;
  readonly limit: number;
  readonly cursor: MemorySearchCursor | null;
  readonly queryHash: string;
}

export interface SemanticSearchPortService {
  readonly capabilities: {
    readonly modes: readonly ["fts"];
    readonly vectorEnabled: false;
  };
  readonly searchMemories: (
    principal: ParticipantPrincipal,
    query: SemanticSearchQuery,
  ) => Effect.Effect<MemorySearchPage, MemoryQueryTxFailure>;
}

export class SemanticSearchPort extends Context.Service<
  SemanticSearchPort,
  SemanticSearchPortService
>()("@nech/application/SemanticSearchPort") {}

export interface CapturedExtractionMessage {
  readonly messageId: MessageId;
  readonly revision: number;
}

export interface LoadedExtractionMessage {
  readonly id: MessageId;
  readonly authorKind: ParticipantKind;
  readonly postedAt: string;
  readonly text: string;
}

export type FindMemoryExtractionOutcome =
  | { readonly kind: "replayed"; readonly receipt: ExtractMemoriesResult }
  | {
      readonly kind: "loaded";
      readonly captured: readonly CapturedExtractionMessage[];
      readonly messages: readonly LoadedExtractionMessage[];
    };

export interface RecordMemoryExtractionUsageInput {
  readonly promptVersion: number;
  readonly promptSha256: string;
  readonly provider: string;
  readonly model: string;
  readonly status: "ok" | "failed";
  readonly errorCode: AiFailureCode | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly latencyMs: number;
  readonly outputItemCount?: number | undefined;
}

export interface RecordMemoryExtractionCandidateInput {
  readonly kind: MemoryKind;
  readonly title: string;
  readonly summary: string | null;
  readonly body: string | null;
  readonly tags: readonly string[];
  readonly knowledgeDomains: readonly string[];
  readonly sourceMessageIds: readonly [MessageId, ...MessageId[]];
  readonly replacesMemoryId: MemoryId | null;
}

export interface RecordMemoryExtractionInput {
  readonly conversationId: ConversationId;
  readonly scope: MemoryExtractScope;
  readonly captured: readonly CapturedExtractionMessage[];
  readonly extractionUsage: RecordMemoryExtractionUsageInput;
  readonly detectionUsage: RecordMemoryExtractionUsageInput | null;
  readonly candidates: readonly RecordMemoryExtractionCandidateInput[];
  readonly idempotencyKey: IdempotencyKey;
}

export interface MemoryRepository {
  readonly createMemory: (
    command: CreateMemoryCommand,
  ) => Effect.Effect<MemoryWriteResult, MemoryMutationTxFailure>;
  readonly transitionMemory: (
    command: TransitionMemoryCommand,
  ) => Effect.Effect<MemoryWriteResult, MemoryMutationTxFailure>;
  readonly getMemory: (
    query: GetMemoryQuery,
  ) => Effect.Effect<MemoryDetailSnapshot, MemoryQueryTxFailure>;
  readonly listMemories: (
    query: ListMemoriesQuery,
  ) => Effect.Effect<ListMemoriesSnapshot, MemoryQueryTxFailure>;
  readonly listMemoryVersions: (
    query: ListMemoryVersionsQuery,
  ) => Effect.Effect<ListMemoryVersionsSnapshot, MemoryQueryTxFailure>;
  readonly listMemoryConflicts: (
    query: ListMemoryConflictsQuery,
  ) => Effect.Effect<ListMemoryConflictsSnapshot, MemoryQueryTxFailure>;
  readonly findMemoryExtraction: (
    command: ExtractMemoriesCommand,
  ) => Effect.Effect<FindMemoryExtractionOutcome, MemoryMutationTxFailure>;
  readonly recordMemoryExtraction: (
    input: RecordMemoryExtractionInput,
  ) => Effect.Effect<ExtractMemoriesResult, MemoryMutationTxFailure>;
}

export interface MemoryUnitOfWorkService {
  readonly transaction: <A, E, R>(
    principal: ParticipantPrincipal,
    run: (repo: MemoryRepository) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | StorageUnavailable, R>;
}

export class MemoryUnitOfWork extends Context.Service<
  MemoryUnitOfWork,
  MemoryUnitOfWorkService
>()("@nech/application/MemoryUnitOfWork") {}

export interface MemoryServiceShape {
  readonly create: (
    command: CreateMemoryCommand,
  ) => Effect.Effect<
    MemoryWriteResult,
    Unauthenticated | MemoryMutationTxFailure,
    ParticipantInvocation
  >;
  readonly transition: (
    command: TransitionMemoryCommand,
  ) => Effect.Effect<
    MemoryWriteResult,
    Unauthenticated | MemoryMutationTxFailure,
    ParticipantInvocation
  >;
  readonly get: (
    query: GetMemoryQuery,
  ) => Effect.Effect<
    MemoryDetailSnapshot,
    Unauthenticated | MemoryQueryTxFailure,
    ParticipantInvocation
  >;
  readonly list: (
    query: ListMemoriesQuery,
  ) => Effect.Effect<
    ListMemoriesSnapshot,
    Unauthenticated | MemoryQueryTxFailure,
    ParticipantInvocation
  >;
  readonly search: (
    query: SearchMemoriesQuery,
  ) => Effect.Effect<
    MemorySearchPage,
    Unauthenticated | MemoryQueryTxFailure,
    ParticipantInvocation
  >;
  readonly listVersions: (
    query: ListMemoryVersionsQuery,
  ) => Effect.Effect<
    ListMemoryVersionsSnapshot,
    Unauthenticated | MemoryQueryTxFailure,
    ParticipantInvocation
  >;
  readonly listConflicts: (
    query: ListMemoryConflictsQuery,
  ) => Effect.Effect<
    ListMemoryConflictsSnapshot,
    Unauthenticated | MemoryQueryTxFailure,
    ParticipantInvocation
  >;
  readonly extract: (
    command: ExtractMemoriesCommand,
  ) => Effect.Effect<
    ExtractMemoriesResult,
    Unauthenticated | MemoryMutationTxFailure,
    ParticipantInvocation
  >;
}

export class MemoryService extends Context.Service<
  MemoryService,
  MemoryServiceShape
>()("@nech/application/MemoryService") {}

function assertCanReadMemory(
  principal: ParticipantPrincipal,
): Effect.Effect<void, Forbidden> {
  if (principal.kind === "external-contact") {
    return Effect.fail(
      new Forbidden({
        reason: "external contacts cannot access memory records",
      }),
    );
  }
  if (!principal.scopes.includes("memory:read")) {
    return Effect.fail(new Forbidden({ reason: "missing memory:read scope" }));
  }
  return Effect.void;
}

function assertCanWriteMemory(
  principal: ParticipantPrincipal,
): Effect.Effect<void, Forbidden> {
  if (principal.kind === "external-contact") {
    return Effect.fail(
      new Forbidden({
        reason: "external contacts cannot write memory records",
      }),
    );
  }
  if (
    !principal.scopes.includes("memory:write") ||
    !principal.scopes.includes("memory:read")
  ) {
    return Effect.fail(
      new Forbidden({
        reason: "memory writes require memory:write and memory:read scopes",
      }),
    );
  }
  return Effect.void;
}

function expandCaseFoldVariants(cleaned: string): readonly string[] {
  const variants: string[] = [cleaned];
  const pushUnique = (candidate: string) => {
    if (candidate.length > 0 && !variants.includes(candidate)) {
      variants.push(candidate);
    }
  };
  if (cleaned.includes("ς")) {
    pushUnique(cleaned.replace(/ς/g, "σ"));
  }
  const lower = cleaned.toLowerCase();
  if (lower.includes("ς")) {
    const cleanedFinalCount = cleaned.split("ς").length - 1;
    const lowerFinalCount = lower.split("ς").length - 1;
    if (lowerFinalCount > cleanedFinalCount) {
      pushUnique(lower);
    }
  }
  if (cleaned.includes("\u0130")) {
    pushUnique(cleaned.replace(/\u0130/g, "i\u0307"));
  }
  if (/[Ii]\u0307/.test(cleaned)) {
    pushUnique(cleaned.replace(/[Ii]\u0307/g, "\u0130"));
  }
  return variants;
}

function buildNeighbourSearchText(title: string): string {
  const seen = new Set<string>();
  const quotedWords: string[] = [];
  let totalChars = 0;
  for (const token of title.split(/\s+/)) {
    const cleaned = token.replace(/[^\p{L}\p{M}\p{N}_-]/gu, "");
    if (cleaned.length === 0 || !/[\p{L}\p{N}]/u.test(cleaned)) continue;
    const dedupeKey = cleaned.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    for (const variant of expandCaseFoldVariants(cleaned)) {
      const bounded = truncateUnicodeCodePoints(variant, 254);
      const quoted = `"${bounded}"`;
      const separatorLen = quotedWords.length === 0 ? 0 : 4;
      const nextLen =
        totalChars + separatorLen + countUnicodeCodePoints(quoted);
      if (nextLen > 256) return quotedWords.join(" or ");
      quotedWords.push(quoted);
      totalChars = nextLen;
    }
  }
  return quotedWords.join(" or ");
}

export function createMemory(
  uow: MemoryUnitOfWorkService,
  command: CreateMemoryCommand,
): Effect.Effect<
  MemoryWriteResult,
  Unauthenticated | MemoryMutationTxFailure,
  ParticipantInvocation
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    yield* assertCanWriteMemory(principal);
    return yield* uow.transaction(principal, (repo) =>
      repo.createMemory(command),
    );
  });
}

export function transitionMemory(
  uow: MemoryUnitOfWorkService,
  command: TransitionMemoryCommand,
): Effect.Effect<
  MemoryWriteResult,
  Unauthenticated | MemoryMutationTxFailure,
  ParticipantInvocation
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    if (
      command._tag === "ConfirmMemoryCommand" ||
      command._tag === "RejectMemoryCommand"
    ) {
      if (principal.kind !== "human") {
        return yield* Effect.fail(
          new HumanConfirmationRequired({
            reason: "human session required to confirm or reject memory",
          }),
        );
      }
    }
    yield* assertCanWriteMemory(principal);
    return yield* uow.transaction(principal, (repo) =>
      repo.transitionMemory(command),
    );
  });
}

export const MemoryServiceLive: Layer.Layer<
  MemoryService,
  never,
  MemoryUnitOfWork | SemanticSearchPort | InternalAiPort
> = Layer.effect(
  MemoryService,
  Effect.gen(function* () {
    const uow = yield* MemoryUnitOfWork;
    const semanticSearch = yield* SemanticSearchPort;
    const internalAi = yield* InternalAiPort;

    return {
      create: (command) => createMemory(uow, command),
      transition: (command) => transitionMemory(uow, command),

      get: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          yield* assertCanReadMemory(principal);
          return yield* uow.transaction(principal, (repo) =>
            repo.getMemory(query),
          );
        }),

      list: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          yield* assertCanReadMemory(principal);
          return yield* uow.transaction(principal, (repo) =>
            repo.listMemories(query),
          );
        }),

      search: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          yield* assertCanReadMemory(principal);
          return yield* semanticSearch.searchMemories(principal, {
            mode: query.mode,
            text: query.text,
            filters: query.filters,
            limit: query.limit,
            cursor: query.cursor,
            queryHash: query.queryHash,
          });
        }),

      listVersions: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          yield* assertCanReadMemory(principal);
          return yield* uow.transaction(principal, (repo) =>
            repo.listMemoryVersions(query),
          );
        }),

      listConflicts: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          yield* assertCanReadMemory(principal);
          return yield* uow.transaction(principal, (repo) =>
            repo.listMemoryConflicts(query),
          );
        }),

      extract: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          yield* assertCanWriteMemory(principal);
          if (!principal.scopes.includes("messages:read")) {
            return yield* Effect.fail(
              new Forbidden({
                reason: "memory extraction requires messages:read scope",
              }),
            );
          }
          if (command.scope === "personal" && principal.kind !== "human") {
            return yield* Effect.fail(
              new HumanConfirmationRequired({
                reason: "personal memory extraction requires a human principal",
              }),
            );
          }

          const preflight = yield* uow.transaction(principal, (repo) =>
            repo.findMemoryExtraction(command),
          );
          if (preflight.kind === "replayed") {
            return preflight.receipt;
          }

          let totalExtractCodePoints = 0;
          for (const msg of preflight.messages) {
            totalExtractCodePoints += countUnicodeCodePoints(msg.text);
            if (totalExtractCodePoints > MAX_MEMORY_EXTRACT_TOTAL_CODE_POINTS) {
              const reason = `selected messages exceed maximum extraction size of ${MAX_MEMORY_EXTRACT_TOTAL_CODE_POINTS} code points`;
              return yield* Effect.fail(
                new InvalidInput({
                  reason,
                  issues: [reason],
                }),
              );
            }
          }

          const extractionOutcome = yield* internalAi.extractMemoryCandidates({
            scope: command.scope,
            messages: preflight.messages,
          });

          const extractionUsage: RecordMemoryExtractionUsageInput = {
            promptVersion: extractionOutcome.usage.promptVersion,
            promptSha256: extractionOutcome.usage.promptSha256,
            provider: extractionOutcome.usage.provider,
            model: extractionOutcome.usage.model,
            status: extractionOutcome._tag === "Completed" ? "ok" : "failed",
            errorCode:
              extractionOutcome._tag === "FellBack"
                ? extractionOutcome.errorCode
                : null,
            inputTokens: extractionOutcome.usage.inputTokens,
            outputTokens: extractionOutcome.usage.outputTokens,
            latencyMs: extractionOutcome.usage.latencyMs,
          };

          if (
            extractionOutcome._tag === "FellBack" ||
            extractionOutcome.output.length === 0
          ) {
            return yield* uow.transaction(principal, (repo) =>
              repo.recordMemoryExtraction({
                conversationId: command.conversationId,
                scope: command.scope,
                captured: preflight.captured,
                extractionUsage,
                detectionUsage: null,
                candidates: [],
                idempotencyKey: command.idempotencyKey,
              }),
            );
          }

          const candidates = extractionOutcome.output;
          const neighbourById = new Map<
            MemoryId,
            {
              readonly memoryId: MemoryId;
              readonly kind: MemoryKind;
              readonly version: number;
              readonly content: MemoryContent;
            }
          >();
          let searchFailed = false;

          for (const candidate of candidates) {
            const text = buildNeighbourSearchText(candidate.content.title);
            if (text.length === 0) continue;
            const filters: MemorySearchFilters = {
              scope: command.scope,
              conversationId:
                command.scope === "conversation"
                  ? command.conversationId
                  : null,
              kinds: [candidate.kind],
              statuses: ["active"],
              tags: null,
              knowledgeDomains: null,
            };
            const searchRes = yield* Effect.result(
              semanticSearch.searchMemories(principal, {
                mode: "fts",
                text,
                filters,
                limit: 10,
                cursor: null,
                queryHash: computeMemorySearchQueryHash({ text, filters }),
              }),
            );
            if (searchRes._tag === "Failure") {
              searchFailed = true;
              break;
            }
            for (const hit of searchRes.success.hits) {
              if (!neighbourById.has(hit.record.id)) {
                neighbourById.set(hit.record.id, {
                  memoryId: hit.record.id,
                  kind: hit.record.kind,
                  version: hit.record.currentVersion,
                  content: hit.record.content,
                });
              }
            }
          }

          const detectionOutcome = yield* internalAi.detectMemoryConflicts({
            candidates,
            neighbours: searchFailed
              ? { _tag: "SearchFailed" }
              : {
                  _tag: "Found",
                  rows: [...neighbourById.values()].sort((a, b) =>
                    a.memoryId < b.memoryId
                      ? -1
                      : a.memoryId > b.memoryId
                        ? 1
                        : 0,
                  ),
                },
          });

          const detectionUsage: RecordMemoryExtractionUsageInput = {
            promptVersion: detectionOutcome.usage.promptVersion,
            promptSha256: detectionOutcome.usage.promptSha256,
            provider: detectionOutcome.usage.provider,
            model: detectionOutcome.usage.model,
            status: detectionOutcome._tag === "Completed" ? "ok" : "failed",
            errorCode:
              detectionOutcome._tag === "FellBack"
                ? detectionOutcome.errorCode
                : null,
            inputTokens: detectionOutcome.usage.inputTokens,
            outputTokens: detectionOutcome.usage.outputTokens,
            latencyMs: detectionOutcome.usage.latencyMs,
            outputItemCount:
              detectionOutcome._tag === "Completed"
                ? detectionOutcome.output.length
                : 0,
          };

          const hintByCandidate = new Map<number, MemoryId | null>();
          if (detectionOutcome._tag === "Completed") {
            const matchesByIdx = new Map<number, Set<MemoryId>>();
            for (const finding of detectionOutcome.output) {
              if (
                finding.verdict === "contradicts" ||
                finding.verdict === "refines"
              ) {
                const set =
                  matchesByIdx.get(finding.candidateIndex) ??
                  new Set<MemoryId>();
                set.add(finding.memoryId);
                matchesByIdx.set(finding.candidateIndex, set);
              }
            }
            for (const [idx, memIds] of matchesByIdx.entries()) {
              if (memIds.size === 1) {
                const [onlyId] = [...memIds];
                if (onlyId !== undefined) {
                  hintByCandidate.set(idx, onlyId);
                }
              }
            }
          }

          const txCandidates: RecordMemoryExtractionCandidateInput[] =
            candidates.map((cand, idx) => ({
              kind: cand.kind,
              title: cand.content.title,
              summary: cand.content.summary,
              body: cand.content.body,
              tags: cand.content.tags,
              knowledgeDomains: cand.content.knowledgeDomains,
              sourceMessageIds: cand.sourceMessageIds,
              replacesMemoryId:
                detectionOutcome._tag === "Completed"
                  ? (hintByCandidate.get(idx) ?? null)
                  : null,
            }));

          return yield* uow.transaction(principal, (repo) =>
            repo.recordMemoryExtraction({
              conversationId: command.conversationId,
              scope: command.scope,
              captured: preflight.captured,
              extractionUsage,
              detectionUsage,
              candidates: txCandidates,
              idempotencyKey: command.idempotencyKey,
            }),
          );
        }),
    };
  }),
);
