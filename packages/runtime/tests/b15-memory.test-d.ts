import type {
  MemoryConflictId,
  MemoryId,
  ParticipantPrincipal,
  Result,
} from "@nech/auth";
import {
  type AiOutcome,
  type CompleteHandoffExportCommand,
  type DetectMemoryConflictsInput,
  type ExtractMemoryCandidatesInput,
  type InternalAiPortService,
  type MemoryServiceShape,
  type ParticipantInvocation,
  type SemanticSearchPortService,
  type SemanticSearchQuery,
} from "@nech/application";
import type {
  ApiErrorDto,
  HandoffManifestDto,
  MemoryWriteResponseDto,
} from "@nech/contracts";
import {
  createMemory,
  getMemory,
  listMemories,
  listMemoryConflicts,
  listMemoryVersions,
  recordMemoryExtraction,
  searchMemories,
  transitionMemory,
  type CompleteHandoffExportInputRecord,
  type CreateMemoryDbInput,
  type MemoryDbFailure,
  type MemoryExtractionReceiptDbRecord,
  type MemoryWriteDbResult,
  type RecordMemoryExtractionDbInput,
  type RlsDb,
  type SearchMemoriesDbQuery,
  type SearchMemoriesDbResult,
  type TransitionMemoryDbInput,
} from "@nech/db";
import {
  countHandoffRedactions,
  decodeMemorySearchCursor,
  encodeMemorySearchCursor,
  memoryCreateStatus,
  nextMemoryState,
  parseCreateMemoryCommand,
  parseExtractMemoriesCommand,
  parseMemoryCandidates,
  parseMemoryConflictFindings,
  resolveMemoryAuthority,
  toMemoryWriteWireRecord,
  type AiOutputError,
  type CreateMemoryCommand,
  type CreateMemoryInput,
  type ExtractMemoriesCommand,
  type ExtractMemoriesInput,
  type ExtractMemoriesResult,
  type HandoffManifest,
  type InvalidInput,
  type MemoryAuthority,
  type MemoryAuthorityInput,
  type MemoryCandidate,
  type MemoryConflictFinding,
  type MemoryCreateCheck,
  type MemoryCreateVerdict,
  type MemoryKind,
  type MemoryOperationFailure,
  type MemoryRecordAggregate,
  type MemorySearchCursor,
  type MemorySearchPage,
  type MemoryTransitionCheck,
  type MemoryTransitionVerdict,
  type MemoryWriteResult,
} from "@nech/domain";
import type { Effect } from "effect";

type AssertAssignable<T, U extends T> = [T, U];
type AssertNotAssignable<Target, Source> = [Source] extends [Target]
  ? never
  : true;

export type ResolveMemoryAuthorityWitness = AssertAssignable<
  (input: MemoryAuthorityInput) => MemoryAuthority,
  typeof resolveMemoryAuthority
>;

export type MemoryCreateStatusWitness = AssertAssignable<
  (check: MemoryCreateCheck) => MemoryCreateVerdict,
  typeof memoryCreateStatus
>;

export type NextMemoryStateWitness = AssertAssignable<
  (check: MemoryTransitionCheck) => MemoryTransitionVerdict,
  typeof nextMemoryState
>;

export type ParseCreateMemoryWitness = AssertAssignable<
  (
    input: CreateMemoryInput,
  ) => Effect.Effect<CreateMemoryCommand, InvalidInput>,
  typeof parseCreateMemoryCommand
>;

export type ParseExtractMemoriesWitness = AssertAssignable<
  (
    input: ExtractMemoriesInput,
  ) => Effect.Effect<ExtractMemoriesCommand, InvalidInput>,
  typeof parseExtractMemoriesCommand
>;

export type EncodeMemorySearchCursorWitness = AssertAssignable<
  (cursor: MemorySearchCursor) => string,
  typeof encodeMemorySearchCursor
>;

export type DecodeMemorySearchCursorWitness = AssertAssignable<
  (
    raw: string,
    expectedQueryHash: string,
  ) => Result<MemorySearchCursor, string>,
  typeof decodeMemorySearchCursor
>;

export type ParseMemoryCandidatesWitness = AssertAssignable<
  (
    raw: unknown,
    allowedMessageIds: ReadonlySet<string>,
    maxCandidates: number,
  ) => Result<readonly MemoryCandidate[], AiOutputError>,
  typeof parseMemoryCandidates
>;

export type ParseMemoryConflictFindingsWitness = AssertAssignable<
  (
    raw: unknown,
    candidateKinds: readonly MemoryKind[],
    neighbourKindsById: ReadonlyMap<string, MemoryKind>,
    maxFindings?: number,
  ) => Result<readonly MemoryConflictFinding[], AiOutputError>,
  typeof parseMemoryConflictFindings
>;

export type ToMemoryWriteWireWitness = AssertAssignable<
  (result: MemoryWriteResult) => MemoryWriteResponseDto,
  typeof toMemoryWriteWireRecord
>;

export type CountHandoffRedactionsWitness = AssertAssignable<
  (manifest: Pick<HandoffManifest, "items" | "memories">) => number,
  typeof countHandoffRedactions
>;

export type InternalAiExtractWitness = AssertAssignable<
  (
    input: ExtractMemoryCandidatesInput,
  ) => Effect.Effect<AiOutcome<readonly MemoryCandidate[]>, never, never>,
  InternalAiPortService["extractMemoryCandidates"]
>;

export type InternalAiDetectWitness = AssertAssignable<
  (
    input: DetectMemoryConflictsInput,
  ) => Effect.Effect<AiOutcome<readonly MemoryConflictFinding[]>, never, never>,
  InternalAiPortService["detectMemoryConflicts"]
>;

export type SemanticSearchCapabilitiesWitness = AssertAssignable<
  { readonly modes: readonly ["fts"]; readonly vectorEnabled: false },
  SemanticSearchPortService["capabilities"]
>;

export type SemanticSearchCallWitness = AssertAssignable<
  (
    principal: ParticipantPrincipal,
    query: SemanticSearchQuery,
  ) => Effect.Effect<MemorySearchPage, unknown, never>,
  SemanticSearchPortService["searchMemories"]
>;

export type MemoryServiceCreateWitness = AssertAssignable<
  (
    command: CreateMemoryCommand,
  ) => Effect.Effect<
    MemoryWriteResult,
    MemoryOperationFailure,
    ParticipantInvocation
  >,
  MemoryServiceShape["create"]
>;

export type MemoryServiceExtractWitness = AssertAssignable<
  (
    command: ExtractMemoriesCommand,
  ) => Effect.Effect<
    ExtractMemoriesResult,
    MemoryOperationFailure,
    ParticipantInvocation
  >,
  MemoryServiceShape["extract"]
>;

export type DbCreateMemoryWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: CreateMemoryDbInput,
  ) => Promise<Result<MemoryWriteDbResult, MemoryDbFailure>>,
  typeof createMemory
>;

export type DbTransitionMemoryWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: TransitionMemoryDbInput,
  ) => Promise<Result<MemoryWriteDbResult, MemoryDbFailure>>,
  typeof transitionMemory
>;

export type DbSearchMemoriesWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    query: SearchMemoriesDbQuery,
  ) => Promise<Result<SearchMemoriesDbResult, MemoryDbFailure>>,
  typeof searchMemories
>;

export type DbRecordExtractionWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: RecordMemoryExtractionDbInput,
  ) => Promise<Result<MemoryExtractionReceiptDbRecord, MemoryDbFailure>>,
  typeof recordMemoryExtraction
>;

export type DbGetListWitness = [
  typeof getMemory,
  typeof listMemories,
  typeof listMemoryVersions,
  typeof listMemoryConflicts,
];

export type MemoryAggregateIdWitness = AssertAssignable<
  MemoryId,
  MemoryRecordAggregate["id"]
>;

export type MemoryConflictIdNotMemoryId = AssertNotAssignable<
  MemoryId,
  MemoryConflictId
>;

export type ConflictErrorRequiresDetails = AssertNotAssignable<
  ApiErrorDto,
  { readonly code: "MEMORY_VERSION_CONFLICT"; readonly message: string }
>;

export type NonConflictErrorForbidsDetails = AssertNotAssignable<
  ApiErrorDto,
  {
    readonly code: "MEMORY_UNAVAILABLE";
    readonly message: string;
    readonly details: {
      readonly memoryId: string;
      readonly currentVersion: number;
    };
  }
>;

export type ReadyExportRequiresVisibleMemories = AssertNotAssignable<
  CompleteHandoffExportCommand,
  Omit<
    Extract<CompleteHandoffExportCommand, { readonly resultStatus: "ready" }>,
    "visibleMemoryItemIds"
  >
>;

export type ReadyDbExportRequiresVisibleMemories = AssertNotAssignable<
  CompleteHandoffExportInputRecord,
  Omit<
    Extract<
      CompleteHandoffExportInputRecord,
      { readonly resultStatus: "ready" }
    >,
    "visibleMemoryItemIds"
  >
>;

export type RedactedManifestMemoryForbidsMemoryId = AssertNotAssignable<
  NonNullable<HandoffManifestDto["memories"]>[number],
  {
    readonly memoryItemId: string;
    readonly position: number;
    readonly redacted: true;
    readonly reason: "access_lost";
    readonly id: string;
  }
>;
