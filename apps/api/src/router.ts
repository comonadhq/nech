import {
  PARTICIPANT_SCOPES,
  type ParticipantPrincipal,
  type ParticipantScope,
} from "@nech/auth";
import {
  addConversationMemberContract,
  archiveChannelContract,
  createChannelContract,
  createDirectMessageContract,
  deleteMessageContract,
  editMessageContract,
  getChannelInstructionsContract,
  isRecord,
  issueWorkspaceInviteContract,
  joinChannelContract,
  leaveConversationContract,
  listMessageRevisionsContract,
  listThreadMessagesContract,
  listWorkspaceInvitesContract,
  markConversationReadContract,
  publishChannelInstructionsContract,
  removeConversationMemberContract,
  revokeWorkspaceInviteContract,
  searchMessagesContract,
  sendMessageContract,
  updateChannelContract,
  updateChannelMemberRoleContract,
  workspaceShellContract,
  type JsonSchemaObject,
  type NechProcessRuntime,
} from "@nech/runtime";
import { initTRPC } from "@trpc/server";
import {
  extractApiErrorSpec,
  mapDomainFailureToApiError,
  toApiErrorDto,
  toTrpcError,
  type ApiErrorSpec,
} from "./errors";

export const REST_METHODS = ["GET", "POST", "PATCH", "DELETE"] as const;
export type RestMethod = (typeof REST_METHODS)[number];

export function usesQueryInput(method: RestMethod): boolean {
  return method === "GET" || method === "DELETE";
}

function isRestMethod(value: unknown): value is RestMethod {
  return (
    typeof value === "string" && REST_METHODS.some((method) => method === value)
  );
}

export interface ProcedureRestMeta {
  readonly method: RestMethod;
  readonly path: string;
  readonly status: 200 | 201;
}

export interface ProcedureMcpMeta {
  readonly name: string;
  readonly description: string;
}

export interface ProcedureMeta {
  readonly rest: ProcedureRestMeta;
  readonly mcp: ProcedureMcpMeta;
  readonly scope: ParticipantScope;
  readonly contract: {
    readonly inputJsonSchema: JsonSchemaObject;
    readonly outputJsonSchema: JsonSchemaObject;
  };
}

export type ApiAuthState =
  | {
      readonly authenticated: true;
      readonly principal: ParticipantPrincipal;
    }
  | {
      readonly authenticated: false;
      readonly error: ApiErrorSpec;
    };

export interface ApiContext {
  readonly runtime: NechProcessRuntime;
  readonly auth: ApiAuthState;
  readonly signal?: AbortSignal | undefined;
}

const t = initTRPC
  .context<ApiContext>()
  .meta<ProcedureMeta>()
  .create({
    errorFormatter({ shape, error }) {
      const spec = extractApiErrorSpec(error);
      const dto = toApiErrorDto(spec);
      return {
        ...shape,
        message: dto.message,
        data: {
          code: shape.data.code,
          httpStatus: spec.httpStatus,
          apiError: dto,
        },
      };
    },
  });

function assertAuthorized(
  ctx: ApiContext,
  meta: ProcedureMeta | undefined,
): ParticipantPrincipal {
  if (!ctx.auth.authenticated) {
    throw toTrpcError(ctx.auth.error);
  }
  if (meta !== undefined && !ctx.auth.principal.scopes.includes(meta.scope)) {
    throw toTrpcError({
      code: "FORBIDDEN",
      message: `missing ${meta.scope} scope`,
      httpStatus: 403,
      trpcCode: "FORBIDDEN",
    });
  }
  return ctx.auth.principal;
}

const authorizedProcedure = t.procedure.use(({ ctx, meta, next }) => {
  const principal = assertAuthorized(ctx, meta);
  return next({
    ctx: {
      ...ctx,
      principal,
    },
  });
});

function unwrapResult<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | {
        readonly ok: false;
        readonly error: Parameters<typeof mapDomainFailureToApiError>[0];
      },
): T {
  if (result.ok) {
    return result.value;
  }
  throw toTrpcError(mapDomainFailureToApiError(result.error));
}

export function createAppRouter() {
  return t.router({
    messages: t.router({
      send: authorizedProcedure
        .meta({
          rest: { method: "POST", path: "/v1/messages", status: 201 },
          mcp: {
            name: "messages_send",
            description:
              "Append a message or single-level thread reply with validated mentions atomically to a Nech Conversation",
          },
          scope: "messages:send",
          contract: {
            inputJsonSchema: sendMessageContract.inputJsonSchema,
            outputJsonSchema: sendMessageContract.outputJsonSchema,
          },
        })
        .input(sendMessageContract.inputStandardSchema)
        .output(sendMessageContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runPostMessage(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      edit: authorizedProcedure
        .meta({
          rest: { method: "PATCH", path: "/v1/messages", status: 200 },
          mcp: {
            name: "messages_edit",
            description:
              "Edit your own live Message body and optional mentions while snapshotting the prior revision",
          },
          scope: "messages:send",
          contract: {
            inputJsonSchema: editMessageContract.inputJsonSchema,
            outputJsonSchema: editMessageContract.outputJsonSchema,
          },
        })
        .input(editMessageContract.inputStandardSchema)
        .output(editMessageContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runEditMessage(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      delete: authorizedProcedure
        .meta({
          rest: { method: "DELETE", path: "/v1/messages", status: 200 },
          mcp: {
            name: "messages_delete",
            description:
              "Soft-delete a Message as its author, a Workspace owner or admin, or a Channel owner",
          },
          scope: "messages:send",
          contract: {
            inputJsonSchema: deleteMessageContract.inputJsonSchema,
            outputJsonSchema: deleteMessageContract.outputJsonSchema,
          },
        })
        .input(deleteMessageContract.inputStandardSchema)
        .output(deleteMessageContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runDeleteMessage(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      listThread: authorizedProcedure
        .meta({
          rest: { method: "GET", path: "/v1/messages/thread", status: 200 },
          mcp: {
            name: "messages_list_thread",
            description:
              "Read a Thread root Message (or tombstone) and its ordered single-level replies",
          },
          scope: "messages:read",
          contract: {
            inputJsonSchema: listThreadMessagesContract.inputJsonSchema,
            outputJsonSchema: listThreadMessagesContract.outputJsonSchema,
          },
        })
        .input(listThreadMessagesContract.inputStandardSchema)
        .output(listThreadMessagesContract.outputStandardSchema)
        .query(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runListThreadMessages(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      listRevisions: authorizedProcedure
        .meta({
          rest: { method: "GET", path: "/v1/messages/revisions", status: 200 },
          mcp: {
            name: "messages_list_revisions",
            description:
              "Read the append-only revision history of a live Message in an accessible Conversation",
          },
          scope: "messages:read",
          contract: {
            inputJsonSchema: listMessageRevisionsContract.inputJsonSchema,
            outputJsonSchema: listMessageRevisionsContract.outputJsonSchema,
          },
        })
        .input(listMessageRevisionsContract.inputStandardSchema)
        .output(listMessageRevisionsContract.outputStandardSchema)
        .query(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runListMessageRevisions(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      search: authorizedProcedure
        .meta({
          rest: { method: "GET", path: "/v1/messages/search", status: 200 },
          mcp: {
            name: "messages_search",
            description:
              "Search live Messages across accessible Conversations using scoped PostgreSQL full-text search",
          },
          scope: "messages:read",
          contract: {
            inputJsonSchema: searchMessagesContract.inputJsonSchema,
            outputJsonSchema: searchMessagesContract.outputJsonSchema,
          },
        })
        .input(searchMessagesContract.inputStandardSchema)
        .output(searchMessagesContract.outputStandardSchema)
        .query(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runSearchMessages(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),
    }),

    workspaces: t.router({
      shell: authorizedProcedure
        .meta({
          rest: { method: "GET", path: "/v1/workspace-shell", status: 200 },
          mcp: {
            name: "workspaces_shell",
            description:
              "Load the active Nech Workspace shell, accessible channels, DMs, members, and recent messages",
          },
          scope: "messages:read",
          contract: {
            inputJsonSchema: workspaceShellContract.inputJsonSchema,
            outputJsonSchema: workspaceShellContract.outputJsonSchema,
          },
        })
        .input(workspaceShellContract.inputStandardSchema)
        .output(workspaceShellContract.outputStandardSchema)
        .query(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runLoadWorkspaceShell(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      createInvite: authorizedProcedure
        .meta({
          rest: {
            method: "POST",
            path: "/v1/workspace-invites",
            status: 201,
          },
          mcp: {
            name: "workspaces_create_invite",
            description:
              "Issue a single-use Workspace Invite link for a member or admin",
          },
          scope: "channels:write",
          contract: {
            inputJsonSchema: issueWorkspaceInviteContract.inputJsonSchema,
            outputJsonSchema: issueWorkspaceInviteContract.outputJsonSchema,
          },
        })
        .input(issueWorkspaceInviteContract.inputStandardSchema)
        .output(issueWorkspaceInviteContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runIssueWorkspaceInvite(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      listInvites: authorizedProcedure
        .meta({
          rest: {
            method: "GET",
            path: "/v1/workspace-invites",
            status: 200,
          },
          mcp: {
            name: "workspaces_list_invites",
            description:
              "List Workspace Invite metadata and status without exposing raw tokens",
          },
          scope: "channels:write",
          contract: {
            inputJsonSchema: listWorkspaceInvitesContract.inputJsonSchema,
            outputJsonSchema: listWorkspaceInvitesContract.outputJsonSchema,
          },
        })
        .input(listWorkspaceInvitesContract.inputStandardSchema)
        .output(listWorkspaceInvitesContract.outputStandardSchema)
        .query(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runListWorkspaceInvites(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      revokeInvite: authorizedProcedure
        .meta({
          rest: {
            method: "DELETE",
            path: "/v1/workspace-invites",
            status: 200,
          },
          mcp: {
            name: "workspaces_revoke_invite",
            description: "Revoke an unused Workspace Invite by invite ID",
          },
          scope: "channels:write",
          contract: {
            inputJsonSchema: revokeWorkspaceInviteContract.inputJsonSchema,
            outputJsonSchema: revokeWorkspaceInviteContract.outputJsonSchema,
          },
        })
        .input(revokeWorkspaceInviteContract.inputStandardSchema)
        .output(revokeWorkspaceInviteContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runRevokeWorkspaceInvite(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),
    }),

    channels: t.router({
      create: authorizedProcedure
        .meta({
          rest: { method: "POST", path: "/v1/channels", status: 201 },
          mcp: {
            name: "channels_create",
            description: "Create a public or private Channel in the Workspace",
          },
          scope: "channels:write",
          contract: {
            inputJsonSchema: createChannelContract.inputJsonSchema,
            outputJsonSchema: createChannelContract.outputJsonSchema,
          },
        })
        .input(createChannelContract.inputStandardSchema)
        .output(createChannelContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runCreateChannel(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      update: authorizedProcedure
        .meta({
          rest: { method: "PATCH", path: "/v1/channels", status: 200 },
          mcp: {
            name: "channels_update",
            description: "Update a Channel slug, name, or purpose",
          },
          scope: "channels:write",
          contract: {
            inputJsonSchema: updateChannelContract.inputJsonSchema,
            outputJsonSchema: updateChannelContract.outputJsonSchema,
          },
        })
        .input(updateChannelContract.inputStandardSchema)
        .output(updateChannelContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runUpdateChannel(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      archive: authorizedProcedure
        .meta({
          rest: { method: "DELETE", path: "/v1/channels", status: 200 },
          mcp: {
            name: "channels_archive",
            description:
              "Archive a non-general Channel while preserving its message and instruction history",
          },
          scope: "channels:write",
          contract: {
            inputJsonSchema: archiveChannelContract.inputJsonSchema,
            outputJsonSchema: archiveChannelContract.outputJsonSchema,
          },
        })
        .input(archiveChannelContract.inputStandardSchema)
        .output(archiveChannelContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runArchiveChannel(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      join: authorizedProcedure
        .meta({
          rest: { method: "POST", path: "/v1/channels/join", status: 200 },
          mcp: {
            name: "channels_join",
            description: "Join a discoverable public Channel",
          },
          scope: "channels:write",
          contract: {
            inputJsonSchema: joinChannelContract.inputJsonSchema,
            outputJsonSchema: joinChannelContract.outputJsonSchema,
          },
        })
        .input(joinChannelContract.inputStandardSchema)
        .output(joinChannelContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runJoinChannel(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      leave: authorizedProcedure
        .meta({
          rest: { method: "POST", path: "/v1/channels/leave", status: 200 },
          mcp: {
            name: "channels_leave",
            description: "Leave a Channel membership",
          },
          scope: "channels:write",
          contract: {
            inputJsonSchema: leaveConversationContract.inputJsonSchema,
            outputJsonSchema: leaveConversationContract.outputJsonSchema,
          },
        })
        .input(leaveConversationContract.inputStandardSchema)
        .output(leaveConversationContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runLeaveConversation(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      addMember: authorizedProcedure
        .meta({
          rest: { method: "POST", path: "/v1/channel-members", status: 200 },
          mcp: {
            name: "channels_add_member",
            description: "Add an active Workspace Participant to a Channel",
          },
          scope: "channels:write",
          contract: {
            inputJsonSchema: addConversationMemberContract.inputJsonSchema,
            outputJsonSchema: addConversationMemberContract.outputJsonSchema,
          },
        })
        .input(addConversationMemberContract.inputStandardSchema)
        .output(addConversationMemberContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runAddConversationMember(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      removeMember: authorizedProcedure
        .meta({
          rest: { method: "DELETE", path: "/v1/channel-members", status: 200 },
          mcp: {
            name: "channels_remove_member",
            description: "Remove a Participant from a Channel",
          },
          scope: "channels:write",
          contract: {
            inputJsonSchema: removeConversationMemberContract.inputJsonSchema,
            outputJsonSchema: removeConversationMemberContract.outputJsonSchema,
          },
        })
        .input(removeConversationMemberContract.inputStandardSchema)
        .output(removeConversationMemberContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runRemoveConversationMember(
              ctx.principal,
              input,
              { signal: ctx.signal },
            ),
          ),
        ),

      updateMemberRole: authorizedProcedure
        .meta({
          rest: { method: "PATCH", path: "/v1/channel-members", status: 200 },
          mcp: {
            name: "channels_update_member_role",
            description: "Promote or demote an active Channel member role",
          },
          scope: "channels:write",
          contract: {
            inputJsonSchema: updateChannelMemberRoleContract.inputJsonSchema,
            outputJsonSchema: updateChannelMemberRoleContract.outputJsonSchema,
          },
        })
        .input(updateChannelMemberRoleContract.inputStandardSchema)
        .output(updateChannelMemberRoleContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runUpdateChannelMemberRole(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      instructions: authorizedProcedure
        .meta({
          rest: {
            method: "GET",
            path: "/v1/channel-instructions",
            status: 200,
          },
          mcp: {
            name: "get_channel_instructions",
            description:
              "Read the latest version and immutable history of Channel Instructions for a Channel",
          },
          scope: "messages:read",
          contract: {
            inputJsonSchema: getChannelInstructionsContract.inputJsonSchema,
            outputJsonSchema: getChannelInstructionsContract.outputJsonSchema,
          },
        })
        .input(getChannelInstructionsContract.inputStandardSchema)
        .output(getChannelInstructionsContract.outputStandardSchema)
        .query(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runGetChannelInstructions(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      publishInstructions: authorizedProcedure
        .meta({
          rest: {
            method: "POST",
            path: "/v1/channel-instructions",
            status: 201,
          },
          mcp: {
            name: "publish_channel_instructions",
            description:
              "Append a new immutable Channel Instruction version as a Workspace owner or admin",
          },
          scope: "channels:write",
          contract: {
            inputJsonSchema: publishChannelInstructionsContract.inputJsonSchema,
            outputJsonSchema:
              publishChannelInstructionsContract.outputJsonSchema,
          },
        })
        .input(publishChannelInstructionsContract.inputStandardSchema)
        .output(publishChannelInstructionsContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runPublishChannelInstructions(
              ctx.principal,
              input,
              { signal: ctx.signal },
            ),
          ),
        ),
    }),

    conversations: t.router({
      createDm: authorizedProcedure
        .meta({
          rest: { method: "POST", path: "/v1/direct-messages", status: 200 },
          mcp: {
            name: "conversations_create_dm",
            description:
              "Open or reuse a deduplicated 1-to-1 DM or create a group DM between active internal Workspace participants",
          },
          scope: "conversations:write",
          contract: {
            inputJsonSchema: createDirectMessageContract.inputJsonSchema,
            outputJsonSchema: createDirectMessageContract.outputJsonSchema,
          },
        })
        .input(createDirectMessageContract.inputStandardSchema)
        .output(createDirectMessageContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runCreateDirectMessage(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      addMember: authorizedProcedure
        .meta({
          rest: {
            method: "POST",
            path: "/v1/direct-message-members",
            status: 200,
          },
          mcp: {
            name: "conversations_add_member",
            description: "Add an active internal Participant to a group DM",
          },
          scope: "conversations:write",
          contract: {
            inputJsonSchema: addConversationMemberContract.inputJsonSchema,
            outputJsonSchema: addConversationMemberContract.outputJsonSchema,
          },
        })
        .input(addConversationMemberContract.inputStandardSchema)
        .output(addConversationMemberContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runAddConversationMember(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      leave: authorizedProcedure
        .meta({
          rest: {
            method: "POST",
            path: "/v1/direct-messages/leave",
            status: 200,
          },
          mcp: {
            name: "conversations_leave",
            description: "Leave a group DM conversation",
          },
          scope: "conversations:write",
          contract: {
            inputJsonSchema: leaveConversationContract.inputJsonSchema,
            outputJsonSchema: leaveConversationContract.outputJsonSchema,
          },
        })
        .input(leaveConversationContract.inputStandardSchema)
        .output(leaveConversationContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runLeaveConversation(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),

      markRead: authorizedProcedure
        .meta({
          rest: {
            method: "POST",
            path: "/v1/conversations/read",
            status: 200,
          },
          mcp: {
            name: "conversations_mark_read",
            description:
              "Advance the caller's read cursor monotonically for an accessible Conversation and mark inbox items read",
          },
          scope: "messages:read",
          contract: {
            inputJsonSchema: markConversationReadContract.inputJsonSchema,
            outputJsonSchema: markConversationReadContract.outputJsonSchema,
          },
        })
        .input(markConversationReadContract.inputStandardSchema)
        .output(markConversationReadContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) =>
          unwrapResult(
            await ctx.runtime.runMarkConversationRead(ctx.principal, input, {
              signal: ctx.signal,
            }),
          ),
        ),
    }),
  });
}

export type AppRouter = ReturnType<typeof createAppRouter>;

export interface ProjectedDoor {
  readonly procedurePath: string;
  readonly meta: ProcedureMeta;
  readonly invoke: (ctx: ApiContext, rawInput: unknown) => Promise<unknown>;
}

function isParticipantScope(value: unknown): value is ParticipantScope {
  return (
    typeof value === "string" &&
    PARTICIPANT_SCOPES.some((scope) => scope === value)
  );
}

function isProcedureMeta(value: unknown): value is ProcedureMeta {
  if (!isRecord(value)) return false;
  return (
    isRecord(value.rest) &&
    isRestMethod(value.rest.method) &&
    typeof value.rest.path === "string" &&
    (value.rest.status === 200 || value.rest.status === 201) &&
    isRecord(value.mcp) &&
    typeof value.mcp.name === "string" &&
    typeof value.mcp.description === "string" &&
    isParticipantScope(value.scope) &&
    isRecord(value.contract) &&
    isRecord(value.contract.inputJsonSchema) &&
    isRecord(value.contract.outputJsonSchema)
  );
}

function readProcedureMeta(rawProc: unknown): ProcedureMeta | undefined {
  if (
    (typeof rawProc !== "function" && typeof rawProc !== "object") ||
    rawProc === null ||
    !("_def" in rawProc)
  ) {
    return undefined;
  }
  const def = rawProc._def;
  if (!isRecord(def)) return undefined;
  return isProcedureMeta(def.meta) ? def.meta : undefined;
}

function resolveCallerProcedure(
  caller: unknown,
  procedurePath: string,
): ((input: unknown) => Promise<unknown>) | undefined {
  let current: unknown = caller;
  for (const segment of procedurePath.split(".")) {
    if (
      (typeof current !== "object" && typeof current !== "function") ||
      current === null
    ) {
      return undefined;
    }
    current = Reflect.get(current, segment);
  }
  if (typeof current !== "function") return undefined;
  return (input: unknown) =>
    Promise.resolve(Reflect.apply(current, undefined, [input]));
}

export function listProjectedDoors(
  router: AppRouter,
): readonly ProjectedDoor[] {
  const doors: ProjectedDoor[] = [];
  const seenRestRoutes = new Set<string>();
  const seenMcpNames = new Set<string>();
  const procedures: Readonly<Record<string, unknown>> = router._def.procedures;
  for (const [procedurePath, rawProc] of Object.entries(procedures)) {
    const meta = readProcedureMeta(rawProc);
    if (meta === undefined) continue;
    const restKey = `${meta.rest.method} ${meta.rest.path}`;
    if (seenRestRoutes.has(restKey)) {
      throw new Error(`duplicate projected REST route: ${restKey}`);
    }
    seenRestRoutes.add(restKey);
    if (seenMcpNames.has(meta.mcp.name)) {
      throw new Error(`duplicate projected MCP tool: ${meta.mcp.name}`);
    }
    seenMcpNames.add(meta.mcp.name);
    doors.push({
      procedurePath,
      meta,
      invoke: async (ctx: ApiContext, rawInput: unknown) => {
        const caller = router.createCaller(ctx);
        const target = resolveCallerProcedure(caller, procedurePath);
        if (target === undefined) {
          throw toTrpcError({
            code: "INTERNAL_ERROR",
            message: `projected procedure ${procedurePath} not callable`,
            httpStatus: 500,
            trpcCode: "INTERNAL_SERVER_ERROR",
          });
        }
        return target(rawInput);
      },
    });
  }
  return doors;
}
