import {
  PARTICIPANT_SCOPES,
  type ParticipantPrincipal,
  type ParticipantScope,
} from "@nech/auth";
import {
  isRecord,
  sendMessageContract,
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

export interface ProcedureRestMeta {
  readonly method: "GET" | "POST";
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

export function createAppRouter() {
  return t.router({
    messages: t.router({
      send: authorizedProcedure
        .meta({
          rest: {
            method: "POST",
            path: "/v1/messages",
            status: 201,
          },
          mcp: {
            name: "messages_send",
            description: "Append a message atomically to a Nech Conversation",
          },
          scope: "messages:send",
          contract: {
            inputJsonSchema: sendMessageContract.inputJsonSchema,
            outputJsonSchema: sendMessageContract.outputJsonSchema,
          },
        })
        .input(sendMessageContract.inputStandardSchema)
        .output(sendMessageContract.outputStandardSchema)
        .mutation(async ({ ctx, input }) => {
          const result = await ctx.runtime.runPostMessage(
            ctx.principal,
            input,
            { signal: ctx.signal },
          );
          if (result.ok) {
            return result.value;
          }
          throw toTrpcError(mapDomainFailureToApiError(result.error));
        }),
    }),
    workspaces: t.router({
      shell: authorizedProcedure
        .meta({
          rest: {
            method: "GET",
            path: "/v1/workspace-shell",
            status: 200,
          },
          mcp: {
            name: "workspaces_shell",
            description:
              "Load the active Nech Workspace shell, accessible channels, and recent channel messages",
          },
          scope: "messages:read",
          contract: {
            inputJsonSchema: workspaceShellContract.inputJsonSchema,
            outputJsonSchema: workspaceShellContract.outputJsonSchema,
          },
        })
        .input(workspaceShellContract.inputStandardSchema)
        .output(workspaceShellContract.outputStandardSchema)
        .query(async ({ ctx, input }) => {
          const result = await ctx.runtime.runLoadWorkspaceShell(
            ctx.principal,
            input,
            { signal: ctx.signal },
          );
          if (result.ok) {
            return result.value;
          }
          throw toTrpcError(mapDomainFailureToApiError(result.error));
        }),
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
    (value.rest.method === "GET" || value.rest.method === "POST") &&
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
  const procedures: Readonly<Record<string, unknown>> = router._def.procedures;
  for (const [procedurePath, rawProc] of Object.entries(procedures)) {
    const meta = readProcedureMeta(rawProc);
    if (meta === undefined) continue;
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
