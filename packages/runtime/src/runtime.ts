import {
  MessagingService,
  MessagingServiceLive,
  ParticipantInvocation,
  RealtimeService,
  RealtimeServiceLive,
  UnitOfWork,
  WorkspaceBootstrap,
  WorkspaceService,
  WorkspaceServiceLive,
  type ParticipantInvocationService,
} from "@nech/application";
import {
  isVerifiedPrincipal,
  type ParticipantPrincipal,
  type Result,
  type UserId,
} from "@nech/auth";
import type { RlsDb } from "@nech/db";
import {
  StorageUnavailable,
  Unauthenticated,
  type ConversationLifecycleDomainFailure,
  type ConversationMembershipResponse,
  type CreateWorkspaceResponse,
  type DeleteMessageResponse,
  type EditMessageResponse,
  type GetChannelInstructionsResponse,
  type InviteManageDomainFailure,
  type InvitePreviewDomainFailure,
  type InviteRedeemDomainFailure,
  type IssueStreamTicketFailure,
  type IssueStreamTicketResponse,
  type IssueWorkspaceInviteResponse,
  type LeaveConversationResponse,
  type ListMessageRevisionsResponse,
  type ListThreadMessagesResponse,
  type ListWorkspaceInvitesResponse,
  type LoadWorkspaceShellFailure,
  type MarkConversationReadResponse,
  type MessageOperationFailure,
  type PostMessageFailure,
  type PreviewWorkspaceInviteResponse,
  type PublishChannelInstructionsResponse,
  type RedeemWorkspaceInviteResponse,
  type RevokeWorkspaceInviteResponse,
  type SearchMessagesResponse,
  type SendMessage,
  type SendMessageResponse,
  type WebhookEventClaim,
  type WorkspaceCreateDomainFailure,
  type WorkspaceShellResponse,
} from "@nech/domain";
import { Cause, Effect, Exit, Fiber, Layer, ManagedRuntime } from "effect";
import {
  decodeAddConversationMemberInput,
  decodeArchiveChannelInput,
  decodeCreateChannelInput,
  decodeCreateDirectMessageInput,
  decodeCreateWorkspaceInput,
  decodeDeleteMessageInput,
  decodeEditMessageInput,
  decodeGetChannelInstructionsInput,
  decodeIssueStreamTicketInput,
  decodeIssueWorkspaceInviteInput,
  decodeJoinChannelInput,
  decodeLeaveConversationInput,
  decodeListMessageRevisionsInput,
  decodeListThreadMessagesInput,
  decodeMarkConversationReadInput,
  decodePreviewWorkspaceInviteInput,
  decodePublishChannelInstructionsInput,
  decodeRedeemWorkspaceInviteInput,
  decodeRemoveConversationMemberInput,
  decodeRevokeWorkspaceInviteInput,
  decodeSearchMessagesInput,
  decodeSend,
  decodeUpdateChannelInput,
  decodeUpdateChannelMemberRoleInput,
  decodeWorkspaceShellInput,
  encodeChannelInstructions,
  encodeConversationMembership,
  encodeCreatedWorkspace,
  encodeDeletedMessage,
  encodeEditedMessage,
  encodeIssuedStreamTicket,
  encodeIssuedWorkspaceInvite,
  encodeLeftConversation,
  encodeListMessageRevisions,
  encodeListThreadMessages,
  encodeMarkConversationRead,
  encodePosted,
  encodePreviewWorkspaceInvite,
  encodePublishedChannelInstruction,
  encodeRedeemWorkspaceInvite,
  encodeRevokedWorkspaceInvite,
  encodeSearchMessages,
  encodeWorkspaceInvitesList,
  encodeWorkspaceShell,
  listWorkspaceInvitesContract,
} from "./contracts";
import { makeUnitOfWorkLayer, makeWorkspaceBootstrapLayer } from "./rls";

export { ParticipantInvocation, type ParticipantInvocationService };

export function makeParticipantInvocation(
  principal: ParticipantPrincipal,
): ParticipantInvocationService {
  return {
    currentPrincipal: Effect.suspend(() =>
      isVerifiedPrincipal(principal)
        ? Effect.succeed(principal)
        : Effect.fail(
            new Unauthenticated({
              reason: "unverified principal rejected at runtime boundary",
            }),
          ),
    ),
  };
}

export const currentPrincipal: Effect.Effect<
  ParticipantPrincipal,
  Unauthenticated,
  ParticipantInvocation
> = Effect.gen(function* () {
  const invocation = yield* ParticipantInvocation;
  return yield* invocation.currentPrincipal;
});

export type ProcessRuntimeServices =
  | UnitOfWork
  | WorkspaceBootstrap
  | MessagingService
  | WorkspaceService
  | RealtimeService;

const unavailableBootstrapLayer: Layer.Layer<WorkspaceBootstrap> =
  Layer.succeed(WorkspaceBootstrap, {
    createWorkspace: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "workspace bootstrap service unavailable",
        }),
      ),
    previewWorkspaceInvite: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "workspace bootstrap service unavailable",
        }),
      ),
    redeemWorkspaceInvite: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "workspace bootstrap service unavailable",
        }),
      ),
  });

export function createProcessLayer(
  unitOfWorkLayer: Layer.Layer<UnitOfWork>,
  bootstrapLayer: Layer.Layer<WorkspaceBootstrap> = unavailableBootstrapLayer,
): Layer.Layer<ProcessRuntimeServices> {
  const tenantServices = Layer.mergeAll(
    MessagingServiceLive,
    WorkspaceServiceLive,
    RealtimeServiceLive,
  );
  return Layer.merge(
    Layer.provideMerge(tenantServices, unitOfWorkLayer),
    bootstrapLayer,
  );
}

export function createRlsProcessLayer(
  rlsDb: RlsDb,
): Layer.Layer<ProcessRuntimeServices> {
  return createProcessLayer(
    makeUnitOfWorkLayer(rlsDb),
    makeWorkspaceBootstrapLayer(rlsDb),
  );
}

export interface RunInvocationOptions {
  readonly signal?: AbortSignal | undefined;
}

export interface RunPostMessageOptions extends RunInvocationOptions {
  readonly webhookEvent?: WebhookEventClaim | undefined;
}

export interface RunCreateWorkspaceOptions extends RunInvocationOptions {
  readonly maxOwned?: number | undefined;
}

export interface NechProcessRuntime {
  readonly runWithPrincipal: <A, E>(
    principal: ParticipantPrincipal,
    effect: Effect.Effect<A, E, ProcessRuntimeServices | ParticipantInvocation>,
    options?: RunInvocationOptions,
  ) => Promise<Exit.Exit<A, E | Unauthenticated>>;
  readonly forkWithPrincipal: <A, E>(
    principal: ParticipantPrincipal,
    effect: Effect.Effect<A, E, ProcessRuntimeServices | ParticipantInvocation>,
  ) => Fiber.Fiber<A, E | Unauthenticated>;
  readonly runPostMessage: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunPostMessageOptions,
  ) => Promise<Result<SendMessageResponse, PostMessageFailure>>;
  readonly runEditMessage: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<EditMessageResponse, MessageOperationFailure>>;
  readonly runDeleteMessage: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<DeleteMessageResponse, MessageOperationFailure>>;
  readonly runListThreadMessages: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListThreadMessagesResponse, MessageOperationFailure>>;
  readonly runListMessageRevisions: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListMessageRevisionsResponse, MessageOperationFailure>>;
  readonly runSearchMessages: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<SearchMessagesResponse, MessageOperationFailure>>;
  readonly runMarkConversationRead: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<MarkConversationReadResponse, MessageOperationFailure>>;
  readonly runLoadWorkspaceShell: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<WorkspaceShellResponse, LoadWorkspaceShellFailure>>;
  readonly runCreateWorkspace: (
    userId: UserId,
    rawInput: unknown,
    options?: RunCreateWorkspaceOptions,
  ) => Promise<Result<CreateWorkspaceResponse, WorkspaceCreateDomainFailure>>;
  readonly runPreviewWorkspaceInvite: (
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<PreviewWorkspaceInviteResponse, InvitePreviewDomainFailure>
  >;
  readonly runRedeemWorkspaceInvite: (
    userId: UserId,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<RedeemWorkspaceInviteResponse, InviteRedeemDomainFailure>
  >;
  readonly runIssueWorkspaceInvite: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<IssueWorkspaceInviteResponse, InviteManageDomainFailure>>;
  readonly runListWorkspaceInvites: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListWorkspaceInvitesResponse, InviteManageDomainFailure>>;
  readonly runRevokeWorkspaceInvite: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<RevokeWorkspaceInviteResponse, InviteManageDomainFailure>
  >;
  readonly runCreateChannel: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runUpdateChannel: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runArchiveChannel: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runJoinChannel: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runLeaveConversation: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<LeaveConversationResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runAddConversationMember: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runRemoveConversationMember: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runUpdateChannelMemberRole: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runGetChannelInstructions: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<GetChannelInstructionsResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runPublishChannelInstructions: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<
      PublishChannelInstructionsResponse,
      ConversationLifecycleDomainFailure
    >
  >;
  readonly runCreateDirectMessage: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runIssueStreamTicket: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<IssueStreamTicketResponse, IssueStreamTicketFailure>>;
  readonly dispose: () => Promise<void>;
}

function exitToResult<A, E>(
  exit: Exit.Exit<A, E>,
  fallbackMessage: string,
): Result<A, E | StorageUnavailable> {
  if (Exit.isSuccess(exit)) {
    return { ok: true, value: exit.value };
  }
  const failure = Cause.findFail(exit.cause);
  if (failure._tag === "Success") {
    return { ok: false, error: failure.success.error };
  }
  return {
    ok: false,
    error: new StorageUnavailable({ reason: fallbackMessage }),
  };
}

export function createProcessRuntime(
  layer: Layer.Layer<ProcessRuntimeServices>,
): NechProcessRuntime {
  const managed = ManagedRuntime.make(layer);

  const runEffect = async <A, E>(
    effect: Effect.Effect<A, E, ProcessRuntimeServices>,
    options?: RunInvocationOptions,
  ): Promise<Exit.Exit<A, E>> => {
    const signal = options?.signal;
    if (signal?.aborted) {
      return Exit.interrupt();
    }
    if (signal === undefined) {
      return managed.runPromiseExit(effect);
    }
    const fiber = managed.runFork(effect);
    const onAbort = () => {
      void managed.runPromise(Fiber.interrupt(fiber));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      if (signal.aborted) {
        await managed.runPromise(Fiber.interrupt(fiber));
      }
      return await managed.runPromise(Fiber.await(fiber));
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  };

  const runWithPrincipal = async <A, E>(
    principal: ParticipantPrincipal,
    effect: Effect.Effect<A, E, ProcessRuntimeServices | ParticipantInvocation>,
    options?: RunInvocationOptions,
  ): Promise<Exit.Exit<A, E | Unauthenticated>> => {
    const scoped = effect.pipe(
      Effect.provideService(
        ParticipantInvocation,
        makeParticipantInvocation(principal),
      ),
    );
    return runEffect(scoped, options);
  };

  const runTenant = async <A, E>(
    principal: ParticipantPrincipal,
    program: Effect.Effect<
      A,
      E,
      ProcessRuntimeServices | ParticipantInvocation
    >,
    fallbackMessage: string,
    options?: RunInvocationOptions,
  ): Promise<Result<A, E | Unauthenticated | StorageUnavailable>> => {
    const exit = await runWithPrincipal(principal, program, options);
    return exitToResult(exit, fallbackMessage);
  };

  return {
    runWithPrincipal,

    forkWithPrincipal: <A, E>(
      principal: ParticipantPrincipal,
      effect: Effect.Effect<
        A,
        E,
        ProcessRuntimeServices | ParticipantInvocation
      >,
    ): Fiber.Fiber<A, E | Unauthenticated> =>
      managed.runFork(
        effect.pipe(
          Effect.provideService(
            ParticipantInvocation,
            makeParticipantInvocation(principal),
          ),
        ),
      ),

    runPostMessage: (principal, rawInput, options) => {
      const webhookEvent = options?.webhookEvent;
      const program = decodeSend(rawInput).pipe(
        Effect.flatMap((command) => {
          const sendCommand: SendMessage =
            webhookEvent === undefined ? command : { ...command, webhookEvent };
          return Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.send(sendCommand);
          });
        }),
        Effect.flatMap(encodePosted),
      );
      return runTenant(
        principal,
        program,
        "message execution interrupted or failed",
        options,
      );
    },

    runEditMessage: (principal, rawInput, options) => {
      const program = decodeEditMessageInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.edit(command);
          }),
        ),
        Effect.flatMap(encodeEditedMessage),
      );
      return runTenant(
        principal,
        program,
        "message edit interrupted or failed",
        options,
      );
    },

    runDeleteMessage: (principal, rawInput, options) => {
      const program = decodeDeleteMessageInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.delete(command);
          }),
        ),
        Effect.flatMap(encodeDeletedMessage),
      );
      return runTenant(
        principal,
        program,
        "message delete interrupted or failed",
        options,
      );
    },

    runListThreadMessages: (principal, rawInput, options) => {
      const program = decodeListThreadMessagesInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.listThread(query);
          }),
        ),
        Effect.flatMap(encodeListThreadMessages),
      );
      return runTenant(
        principal,
        program,
        "thread listing interrupted or failed",
        options,
      );
    },

    runListMessageRevisions: (principal, rawInput, options) => {
      const program = decodeListMessageRevisionsInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.listRevisions(query);
          }),
        ),
        Effect.flatMap(encodeListMessageRevisions),
      );
      return runTenant(
        principal,
        program,
        "message revision listing interrupted or failed",
        options,
      );
    },

    runSearchMessages: (principal, rawInput, options) => {
      const program = decodeSearchMessagesInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.search(query);
          }),
        ),
        Effect.flatMap(encodeSearchMessages),
      );
      return runTenant(
        principal,
        program,
        "message search interrupted or failed",
        options,
      );
    },

    runMarkConversationRead: (principal, rawInput, options) => {
      const program = decodeMarkConversationReadInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.markRead(command);
          }),
        ),
        Effect.flatMap(encodeMarkConversationRead),
      );
      return runTenant(
        principal,
        program,
        "mark conversation read interrupted or failed",
        options,
      );
    },

    runLoadWorkspaceShell: (principal, rawInput, options) => {
      const program = decodeWorkspaceShellInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.loadShell(query);
          }),
        ),
        Effect.flatMap(encodeWorkspaceShell),
      );
      return runTenant(
        principal,
        program,
        "workspace shell execution interrupted or failed",
        options,
      );
    },

    runCreateWorkspace: async (userId, rawInput, options) => {
      const program = decodeCreateWorkspaceInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const bootstrap = yield* WorkspaceBootstrap;
            return yield* bootstrap.createWorkspace(
              userId,
              command,
              options?.maxOwned,
            );
          }),
        ),
        Effect.flatMap(encodeCreatedWorkspace),
      );
      const exit = await runEffect(program, options);
      return exitToResult(exit, "workspace creation interrupted or failed");
    },

    runPreviewWorkspaceInvite: async (rawInput, options) => {
      const program = decodePreviewWorkspaceInviteInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const bootstrap = yield* WorkspaceBootstrap;
            return yield* bootstrap.previewWorkspaceInvite(command);
          }),
        ),
        Effect.flatMap(encodePreviewWorkspaceInvite),
      );
      const exit = await runEffect(program, options);
      return exitToResult(exit, "invite preview interrupted or failed");
    },

    runRedeemWorkspaceInvite: async (userId, rawInput, options) => {
      const program = decodeRedeemWorkspaceInviteInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const bootstrap = yield* WorkspaceBootstrap;
            return yield* bootstrap.redeemWorkspaceInvite(userId, command);
          }),
        ),
        Effect.flatMap(encodeRedeemWorkspaceInvite),
      );
      const exit = await runEffect(program, options);
      return exitToResult(exit, "invite redemption interrupted or failed");
    },

    runIssueWorkspaceInvite: (principal, rawInput, options) => {
      const program = decodeIssueWorkspaceInviteInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.issueInvite(command);
          }),
        ),
        Effect.flatMap(encodeIssuedWorkspaceInvite),
      );
      return runTenant(
        principal,
        program,
        "invite issuance interrupted or failed",
        options,
      );
    },

    runListWorkspaceInvites: (principal, rawInput, options) => {
      const program = listWorkspaceInvitesContract.decodeInput(rawInput).pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.listInvites();
          }),
        ),
        Effect.flatMap(encodeWorkspaceInvitesList),
      );
      return runTenant(
        principal,
        program,
        "invite listing interrupted or failed",
        options,
      );
    },

    runRevokeWorkspaceInvite: (principal, rawInput, options) => {
      const program = decodeRevokeWorkspaceInviteInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.revokeInvite(command);
          }),
        ),
        Effect.flatMap(encodeRevokedWorkspaceInvite),
      );
      return runTenant(
        principal,
        program,
        "invite revocation interrupted or failed",
        options,
      );
    },

    runCreateChannel: (principal, rawInput, options) => {
      const program = decodeCreateChannelInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.createChannel(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "channel creation interrupted or failed",
        options,
      );
    },

    runUpdateChannel: (principal, rawInput, options) => {
      const program = decodeUpdateChannelInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.updateChannel(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "channel update interrupted or failed",
        options,
      );
    },

    runArchiveChannel: (principal, rawInput, options) => {
      const program = decodeArchiveChannelInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.archiveChannel(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "channel archive interrupted or failed",
        options,
      );
    },

    runJoinChannel: (principal, rawInput, options) => {
      const program = decodeJoinChannelInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.joinChannel(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "channel join interrupted or failed",
        options,
      );
    },

    runLeaveConversation: (principal, rawInput, options) => {
      const program = decodeLeaveConversationInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.leaveConversation(command);
          }),
        ),
        Effect.flatMap(encodeLeftConversation),
      );
      return runTenant(
        principal,
        program,
        "conversation leave interrupted or failed",
        options,
      );
    },

    runAddConversationMember: (principal, rawInput, options) => {
      const program = decodeAddConversationMemberInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.addConversationMember(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "member addition interrupted or failed",
        options,
      );
    },

    runRemoveConversationMember: (principal, rawInput, options) => {
      const program = decodeRemoveConversationMemberInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.removeConversationMember(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "member removal interrupted or failed",
        options,
      );
    },

    runUpdateChannelMemberRole: (principal, rawInput, options) => {
      const program = decodeUpdateChannelMemberRoleInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.updateChannelMemberRole(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "member role update interrupted or failed",
        options,
      );
    },

    runGetChannelInstructions: (principal, rawInput, options) => {
      const program = decodeGetChannelInstructionsInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.getChannelInstructions(command);
          }),
        ),
        Effect.flatMap(encodeChannelInstructions),
      );
      return runTenant(
        principal,
        program,
        "channel instructions lookup interrupted or failed",
        options,
      );
    },

    runPublishChannelInstructions: (principal, rawInput, options) => {
      const program = decodePublishChannelInstructionsInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.publishChannelInstructions(command);
          }),
        ),
        Effect.flatMap(encodePublishedChannelInstruction),
      );
      return runTenant(
        principal,
        program,
        "channel instructions publish interrupted or failed",
        options,
      );
    },

    runCreateDirectMessage: (principal, rawInput, options) => {
      const program = decodeCreateDirectMessageInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.createDirectMessage(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "direct message creation interrupted or failed",
        options,
      );
    },

    runIssueStreamTicket: (principal, rawInput, options) => {
      const program = decodeIssueStreamTicketInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const realtime = yield* RealtimeService;
            return yield* realtime.issueStreamTicket(command);
          }),
        ),
        Effect.flatMap(encodeIssuedStreamTicket),
      );
      return runTenant(
        principal,
        program,
        "stream ticket issuance interrupted or failed",
        options,
      );
    },

    dispose: () => managed.dispose(),
  };
}
