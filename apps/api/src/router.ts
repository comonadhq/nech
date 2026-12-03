import type { ParticipantPrincipal, ParticipantScope } from "@nech/auth";
import {
  postMessage,
  sendMessageContract,
  type JsonSchemaObject,
  type NechProcessRuntime,
} from "@nech/runtime";
import { initTRPC } from "@trpc/server";
import { Cause, Exit } from "effect";
import {
  extractApiErrorSpec,
  mapDomainFailureToApiError,
  toApiErrorDto,
  toTrpcError,
} from "./errors";

export interface ProcedureRestMeta {
  readonly method: "POST";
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

export interface ApiContext {
  readonly runtime: NechProcessRuntime;
  readonly principal: ParticipantPrincipal | undefined;
  readonly authErrorSpec?: ReturnType<typeof extractApiErrorSpec> | undefined;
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
  if (ctx.principal === undefined) {
    throw toTrpcError(
      ctx.authErrorSpec ?? {
        code: "UNAUTHENTICATED",
        message: "authentication required",
        httpStatus: 401,
        trpcCode: "UNAUTHORIZED",
      },
    );
  }
  if (meta !== undefined && !ctx.principal.scopes.includes(meta.scope)) {
    throw toTrpcError({
      code: "FORBIDDEN",
      message: `missing ${meta.scope} scope`,
      httpStatus: 403,
      trpcCode: "FORBIDDEN",
    });
  }
  return ctx.principal;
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
          const exit = await ctx.runtime.runWithPrincipal(
            ctx.principal,
            postMessage(input),
            { signal: ctx.signal },
          );
          if (Exit.isSuccess(exit)) {
            return exit.value;
          }
          const failure = Cause.findFail(exit.cause);
          if (failure._tag === "Success") {
            throw toTrpcError(
              mapDomainFailureToApiError(failure.success.error),
            );
          }
          throw toTrpcError({
            code: "INTERNAL_ERROR",
            message: "internal server error",
            httpStatus: 500,
            trpcCode: "INTERNAL_SERVER_ERROR",
          });
        }),
    }),
  });
}

export type AppRouter = ReturnType<typeof createAppRouter>;

export interface ProjectedDoor {
  readonly procedurePath: "messages.send";
  readonly meta: ProcedureMeta;
  readonly invoke: (ctx: ApiContext, rawInput: unknown) => Promise<unknown>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProcedureMeta(value: unknown): value is ProcedureMeta {
  if (!isRecord(value)) return false;
  return (
    isRecord(value.rest) &&
    value.rest.method === "POST" &&
    typeof value.rest.path === "string" &&
    (value.rest.status === 200 || value.rest.status === 201) &&
    isRecord(value.mcp) &&
    typeof value.mcp.name === "string" &&
    typeof value.mcp.description === "string" &&
    (value.scope === "messages:send" || value.scope === "messages:read") &&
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

export function listProjectedDoors(
  router: AppRouter,
): readonly ProjectedDoor[] {
  const doors: ProjectedDoor[] = [];
  const procedures: Readonly<Record<string, unknown>> = router._def.procedures;
  for (const [procedurePath, rawProc] of Object.entries(procedures)) {
    const meta = readProcedureMeta(rawProc);
    if (meta === undefined) continue;
    if (procedurePath === "messages.send") {
      doors.push({
        procedurePath,
        meta,
        invoke: async (ctx: ApiContext, rawInput: unknown) => {
          assertAuthorized(ctx, meta);
          const caller = router.createCaller(ctx);
          const validated =
            await sendMessageContract.inputStandardSchema["~standard"].validate(
              rawInput,
            );
          if (validated.issues !== undefined) {
            throw toTrpcError({
              code: "INVALID_INPUT",
              message:
                validated.issues[0]?.message ?? "invalid request payload",
              httpStatus: 400,
              trpcCode: "BAD_REQUEST",
            });
          }
          return caller.messages.send(validated.value);
        },
      });
    }
  }
  return doors;
}
