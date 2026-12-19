import {
  computeSha256Hex,
  type ArtefactId,
  type ArtefactVersionId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  encodeOversightConversationCursor,
  Forbidden,
  MAX_ARTEFACT_STORAGE_BYTES,
  OversightGetConversationResponseSchema,
  OversightListConversationsResponseSchema,
  OversightListEntitiesResponseSchema,
  OversightListMessagesResponseSchema,
  OversightListRevisionsResponseSchema,
  OversightListThreadResponseSchema,
  OversightSearchMessagesResponseSchema,
  StorageUnavailable,
  type ArtefactNotReady,
  type ArtefactQuarantined,
  type ArtefactRevoked,
  type ArtefactScanFailed,
  type ArtefactUnavailable,
  type ConversationUnavailable,
  type InvalidInput,
  type MessageUnavailable,
  type OversightConversationCursor,
  type OversightConversationView,
  type OversightListConversationsQuery,
  type OversightListConversationsResponse,
  type OversightListEntitiesQuery,
  type OversightListEntitiesResponse,
  type OversightListMessagesQuery,
  type OversightListMessagesResponse,
  type OversightListRevisionsQuery,
  type OversightListRevisionsResponse,
  type OversightListThreadQuery,
  type OversightListThreadResponse,
  type OversightOpenCommand,
  type OversightSearchMessagesQuery,
  type OversightSearchMessagesResponse,
  type Unauthenticated,
} from "@nech/domain";
import { Context, Effect, Layer, Schema } from "effect";
import {
  ArtefactObjectStore,
  type DownloadedArtefactPayload,
} from "./artefacts";
import { ParticipantInvocation } from "./messaging";

export type OversightTxFailure =
  | Forbidden
  | InvalidInput
  | ConversationUnavailable
  | MessageUnavailable
  | StorageUnavailable;

export type OversightDownloadTxFailure =
  | Forbidden
  | InvalidInput
  | ArtefactUnavailable
  | ArtefactRevoked
  | ArtefactNotReady
  | ArtefactQuarantined
  | ArtefactScanFailed
  | StorageUnavailable;

export interface OversightResolvedDownloadSnapshot {
  readonly artefactId: ArtefactId;
  readonly versionId: ArtefactVersionId;
  readonly versionNumber: number;
  readonly storageBucket: string;
  readonly storageObjectKey: string;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface OversightRepository {
  readonly listConversations: (
    query: OversightListConversationsQuery,
  ) => Effect.Effect<
    {
      readonly conversations: readonly unknown[];
      readonly hasMore: boolean;
      readonly nextCursor: OversightConversationCursor | null;
    },
    OversightTxFailure
  >;
  readonly openConversation: (command: OversightOpenCommand) => Effect.Effect<
    {
      readonly conversation: Readonly<Record<string, unknown>>;
      readonly instructions: Readonly<Record<string, unknown>> | null;
    },
    OversightTxFailure
  >;
  readonly listMessages: (query: OversightListMessagesQuery) => Effect.Effect<
    {
      readonly conversationId: string;
      readonly accessScope: "member" | "agent_owner";
      readonly messages: readonly unknown[];
      readonly hasMore: boolean;
      readonly nextBeforeSequence: string | null;
    },
    OversightTxFailure
  >;
  readonly listThread: (query: OversightListThreadQuery) => Effect.Effect<
    {
      readonly conversationId: string;
      readonly accessScope: "member" | "agent_owner";
      readonly root: Readonly<Record<string, unknown>>;
      readonly replies: readonly unknown[];
      readonly hasMore: boolean;
      readonly nextAfterSequence: string | null;
    },
    OversightTxFailure
  >;
  readonly listRevisions: (query: OversightListRevisionsQuery) => Effect.Effect<
    {
      readonly messageId: string;
      readonly conversationId: string;
      readonly accessScope: "member" | "agent_owner";
      readonly revisionCount: number;
      readonly currentBlocks: readonly unknown[];
      readonly editedAt: string | null;
      readonly revisions: readonly unknown[];
    },
    OversightTxFailure
  >;
  readonly listEntities: (query: OversightListEntitiesQuery) => Effect.Effect<
    {
      readonly conversationId: string;
      readonly accessScope: "member" | "agent_owner";
      readonly requests: readonly unknown[];
      readonly handoffs: readonly unknown[];
      readonly approvals: readonly unknown[];
      readonly knowledgeRequests: readonly unknown[];
      readonly memories: readonly unknown[];
      readonly artefacts: readonly unknown[];
    },
    OversightTxFailure
  >;
  readonly searchMessages: (
    query: OversightSearchMessagesQuery,
  ) => Effect.Effect<
    {
      readonly query: string;
      readonly hits: readonly unknown[];
    },
    OversightTxFailure
  >;
  readonly resolveDownload: (input: {
    readonly artefactId: ArtefactId;
    readonly versionNumber: number | null;
  }) => Effect.Effect<
    OversightResolvedDownloadSnapshot,
    OversightDownloadTxFailure
  >;
}

export interface OversightUnitOfWorkService {
  readonly transaction: <A, E, R>(
    principal: ParticipantPrincipal,
    run: (repo: OversightRepository) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | StorageUnavailable, R>;
}

export class OversightUnitOfWork extends Context.Service<
  OversightUnitOfWork,
  OversightUnitOfWorkService
>()("@nech/application/OversightUnitOfWork") {}

export interface OversightServiceShape {
  readonly listConversations: (
    query: OversightListConversationsQuery,
  ) => Effect.Effect<
    OversightListConversationsResponse,
    Unauthenticated | OversightTxFailure,
    ParticipantInvocation
  >;
  readonly getConversation: (
    command: OversightOpenCommand,
  ) => Effect.Effect<
    OversightConversationView,
    Unauthenticated | OversightTxFailure,
    ParticipantInvocation
  >;
  readonly listMessages: (
    query: OversightListMessagesQuery,
  ) => Effect.Effect<
    OversightListMessagesResponse,
    Unauthenticated | OversightTxFailure,
    ParticipantInvocation
  >;
  readonly listThread: (
    query: OversightListThreadQuery,
  ) => Effect.Effect<
    OversightListThreadResponse,
    Unauthenticated | OversightTxFailure,
    ParticipantInvocation
  >;
  readonly listRevisions: (
    query: OversightListRevisionsQuery,
  ) => Effect.Effect<
    OversightListRevisionsResponse,
    Unauthenticated | OversightTxFailure,
    ParticipantInvocation
  >;
  readonly listEntities: (
    query: OversightListEntitiesQuery,
  ) => Effect.Effect<
    OversightListEntitiesResponse,
    Unauthenticated | OversightTxFailure,
    ParticipantInvocation
  >;
  readonly searchMessages: (
    query: OversightSearchMessagesQuery,
  ) => Effect.Effect<
    OversightSearchMessagesResponse,
    Unauthenticated | OversightTxFailure,
    ParticipantInvocation
  >;
  readonly downloadArtefact: (input: {
    readonly artefactId: ArtefactId;
    readonly versionNumber: number | null;
  }) => Effect.Effect<
    DownloadedArtefactPayload,
    Unauthenticated | OversightDownloadTxFailure,
    ParticipantInvocation
  >;
}

export class OversightService extends Context.Service<
  OversightService,
  OversightServiceShape
>()("@nech/application/OversightService") {}

function requireHumanJwtPrincipal(
  principal: ParticipantPrincipal,
): Effect.Effect<ParticipantPrincipal, Forbidden> {
  if (principal.kind !== "human" || principal.authMode !== "jwt") {
    return Effect.fail(
      new Forbidden({
        reason: "active human JWT principal is required for agent oversight",
      }),
    );
  }
  return Effect.succeed(principal);
}

function decodeWirePayload<A>(
  schema: Schema.Codec<A, unknown, never, never>,
  raw: unknown,
  label: string,
): Effect.Effect<A, StorageUnavailable> {
  return Schema.decodeUnknownEffect(schema)(raw).pipe(
    Effect.mapError(
      (err) =>
        new StorageUnavailable({
          reason: `corrupt ${label} payload: ${err.message}`,
        }),
    ),
  );
}

export const OversightServiceLive: Layer.Layer<
  OversightService,
  never,
  OversightUnitOfWork | ArtefactObjectStore
> = Layer.effect(
  OversightService,
  Effect.gen(function* () {
    const uow = yield* OversightUnitOfWork;
    const objectStore = yield* ArtefactObjectStore;

    const runOversight = <A, E>(
      run: (repo: OversightRepository) => Effect.Effect<A, E>,
    ): Effect.Effect<
      A,
      Unauthenticated | Forbidden | E | StorageUnavailable,
      ParticipantInvocation
    > =>
      Effect.gen(function* () {
        const invocation = yield* ParticipantInvocation;
        const principal = yield* invocation.currentPrincipal;
        yield* requireHumanJwtPrincipal(principal);
        return yield* uow.transaction(principal, run);
      });

    return {
      listConversations: (query) =>
        runOversight((repo) => repo.listConversations(query)).pipe(
          Effect.flatMap((raw) =>
            decodeWirePayload(
              OversightListConversationsResponseSchema,
              {
                conversations: raw.conversations,
                hasMore: raw.hasMore,
                nextCursor:
                  raw.nextCursor === null
                    ? null
                    : encodeOversightConversationCursor(raw.nextCursor),
              },
              "oversight.listConversations",
            ),
          ),
        ),

      getConversation: (command) =>
        runOversight((repo) => repo.openConversation(command)).pipe(
          Effect.flatMap((raw) =>
            decodeWirePayload(
              OversightGetConversationResponseSchema,
              raw,
              "oversight.getConversation",
            ),
          ),
        ),

      listMessages: (query) =>
        runOversight((repo) => repo.listMessages(query)).pipe(
          Effect.flatMap((raw) =>
            decodeWirePayload(
              OversightListMessagesResponseSchema,
              raw,
              "oversight.listMessages",
            ),
          ),
        ),

      listThread: (query) =>
        runOversight((repo) => repo.listThread(query)).pipe(
          Effect.flatMap((raw) =>
            decodeWirePayload(
              OversightListThreadResponseSchema,
              raw,
              "oversight.listThread",
            ),
          ),
        ),

      listRevisions: (query) =>
        runOversight((repo) => repo.listRevisions(query)).pipe(
          Effect.flatMap((raw) =>
            decodeWirePayload(
              OversightListRevisionsResponseSchema,
              raw,
              "oversight.listRevisions",
            ),
          ),
        ),

      listEntities: (query) =>
        runOversight((repo) => repo.listEntities(query)).pipe(
          Effect.flatMap((raw) =>
            decodeWirePayload(
              OversightListEntitiesResponseSchema,
              raw,
              "oversight.listEntities",
            ),
          ),
        ),

      searchMessages: (query) =>
        runOversight((repo) => repo.searchMessages(query)).pipe(
          Effect.flatMap((raw) =>
            decodeWirePayload(
              OversightSearchMessagesResponseSchema,
              raw,
              "oversight.searchMessages",
            ),
          ),
        ),

      downloadArtefact: (input) =>
        Effect.gen(function* () {
          const resolved = yield* runOversight((repo) =>
            repo.resolveDownload(input),
          );
          const fetched = yield* objectStore
            .getObject(
              resolved.storageBucket,
              resolved.storageObjectKey,
              MAX_ARTEFACT_STORAGE_BYTES,
            )
            .pipe(
              Effect.mapError((error) => {
                switch (error._tag) {
                  case "ObjectNotFound":
                    return new StorageUnavailable({
                      reason: "stored artefact blob is missing",
                    });
                  case "ObjectTooLarge":
                    return new StorageUnavailable({
                      reason: "stored artefact blob exceeds download cap",
                    });
                  case "ObjectAlreadyExists":
                  case "StorageUnavailable":
                    return new StorageUnavailable({
                      reason: "stored artefact blob is unavailable",
                    });
                  default: {
                    const unhandled: never = error;
                    return unhandled;
                  }
                }
              }),
            );

          if (
            fetched.bytes.length !== resolved.sizeBytes ||
            computeSha256Hex(fetched.bytes) !== resolved.sha256
          ) {
            return yield* Effect.fail(
              new StorageUnavailable({
                reason: "stored artefact integrity verification failed",
              }),
            );
          }

          return {
            artefactId: resolved.artefactId,
            versionId: resolved.versionId,
            versionNumber: resolved.versionNumber,
            filename: resolved.filename,
            detectedMimeType: resolved.detectedMimeType,
            sizeBytes: resolved.sizeBytes,
            sha256: resolved.sha256,
            bytes: fetched.bytes,
          };
        }),
    };
  }),
);
