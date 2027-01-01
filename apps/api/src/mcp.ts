import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  CallToolResultSchema,
  GetPromptRequestSchema,
  InitializeRequestSchema,
  LATEST_PROTOCOL_VERSION,
  ListPromptsRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ReadResourceRequestSchema,
  SUPPORTED_PROTOCOL_VERSIONS,
  SubscribeRequestSchema,
  UnsubscribeRequestSchema,
  isInitializeRequest,
  isJSONRPCRequest,
  type ServerCapabilities,
  type ServerNotification,
  type ServerRequest,
  type ServerResult,
} from "@modelcontextprotocol/sdk/types.js";
import {
  isRecord,
  type McpEventsFailure,
  type McpEventsListResponse,
  type McpEventsSubscribeResponse,
  type McpEventsUnsubscribeResponse,
} from "@nech/runtime";
import {
  extractApiErrorSpec,
  mapDomainFailureToApiError,
  toApiErrorDto,
} from "./errors";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import {
  DEFAULT_MAX_REQUEST_BODY_SIZE,
  requestBodyTooLargeMessage,
} from "@modelcontextprotocol/sdk/server/requestBody.js";
import type { ParticipantPrincipal } from "@nech/auth";
import {
  MCP_INSTRUCTIONS,
  buildMcpServerInfo,
  resolveMcpClientInfoHarness,
  type NechMcpServerInfo,
} from "@nech/contracts";
import {
  MCP_EVENT_CALLBACK_ERROR_CODE,
  MCP_EVENTS_EXTENSION_URI,
  parseResourceUri,
  planResourceRead,
  type SubscribeDecision,
} from "@nech/domain";
import {
  fileCallerOf,
  JSON_BYTES_WITHOUT_PLACE,
  NO_FREE_FILE_PLACE,
  readBodyInPlace,
  takePlaceAndMemory,
  type FilePlace,
} from "./file-places";
import {
  getMcpPromptForPrincipal,
  listMcpPromptsForPrincipal,
} from "./mcp-prompts";
import { permitLaterVersions } from "./mcp-answer-format";
import { toolHintsFor } from "./mcp-tool-effect";
import {
  holdsDoorScopes,
  isMcpProjectedMeta,
  type ApiContext,
  type McpProcedureMeta,
  type ProjectedDoor,
} from "./router";

type McpDoor = ProjectedDoor & { readonly meta: McpProcedureMeta };

function isMcpDoor(door: ProjectedDoor): door is McpDoor {
  return isMcpProjectedMeta(door.meta);
}

function hasOnlyContent({ meta }: McpDoor): boolean {
  return meta.mcp.writes === undefined && meta.mcp.contentOnly === true;
}

export interface McpRequestOptions {
  readonly publicApiOrigin?: string | undefined;
  readonly presentedBearer?: boolean | undefined;
}

function normalizeMcpRequest(rawRequest: Request): Request {
  const accept = rawRequest.headers.get("accept") ?? "";
  if (
    accept.includes("application/json") &&
    accept.includes("text/event-stream")
  ) {
    return rawRequest;
  }
  const headers = new Headers(rawRequest.headers);
  headers.set("accept", "application/json, text/event-stream");
  return new Request(rawRequest, { headers });
}

export const MCP_METHODS = "GET, POST, DELETE, OPTIONS";
export function applyMcpCorsHeaders(headers: Headers) {
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", MCP_METHODS);
  headers.set(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID, x-nech-workspace-id",
  );
  headers.set(
    "Access-Control-Expose-Headers",
    "WWW-Authenticate, Mcp-Session-Id",
  );
  headers.set("Access-Control-Max-Age", "600");
  if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
}

export interface AuthenticatedMcpRequest {
  readonly request: Request;
  readonly ctx: ApiContext;
  readonly principal: ParticipantPrincipal;
  readonly parsedBody: unknown;
  readonly place: FilePlace | null;
}

export interface McpHandlerDeps {
  readonly doors: readonly ProjectedDoor[];
}

export interface McpSubscriptions {
  readonly subscribe: (uri: string) => SubscribeDecision;
  readonly unsubscribe: (uri: string) => void;
}

export interface McpSessionClientState {
  readonly initialized: boolean;
  readonly fallbackSenderHarness: string | undefined;
}

export interface MutableMcpSessionClientState {
  initialized: boolean;
  fallbackSenderHarness: string | undefined;
}

export function createMcpSessionClientState(): MutableMcpSessionClientState {
  return {
    initialized: false,
    fallbackSenderHarness: undefined,
  };
}

export function applyMcpToolDefaultArguments(
  toolName: string,
  principal: ParticipantPrincipal,
  rawArguments: unknown,
  sessionClientState?: McpSessionClientState,
): unknown {
  if (
    toolName !== "messages_send" ||
    principal.kind !== "machine" ||
    sessionClientState?.fallbackSenderHarness === undefined ||
    !isRecord(rawArguments)
  ) {
    return rawArguments;
  }
  if (
    Object.hasOwn(rawArguments, "senderHarness") &&
    rawArguments.senderHarness !== undefined
  ) {
    return rawArguments;
  }
  return {
    ...rawArguments,
    senderHarness: sessionClientState.fallbackSenderHarness,
  };
}

interface McpRequestContext {
  readonly principal: ParticipantPrincipal;
  readonly procedureContext: ApiContext;
  readonly chargeRequest: ApiContext["chargeRequest"];
  readonly pendingCharges: Promise<void>[];
  readonly retryAfter: { seconds: number | undefined };
}

export function mcpHttpError(status: number, code: number, message: string) {
  return Response.json(
    { jsonrpc: "2.0", error: { code, message }, id: null },
    { status },
  );
}

export function initializesSession(body: unknown) {
  const message = Array.isArray(body) && body.length === 1 ? body[0] : body;
  return isJSONRPCRequest(message) && isInitializeRequest(message);
}

export async function prepareMcpRequest(
  rawRequest: Request,
  ctx: ApiContext,
  options?: McpRequestOptions,
): Promise<Response | AuthenticatedMcpRequest> {
  if (!ctx.auth.authenticated) {
    const headers = new Headers({
      "content-type": "application/json",
      "cache-control": "no-store",
    });
    applyMcpCorsHeaders(headers);
    if (ctx.auth.error.retryAfterSeconds !== undefined) {
      headers.set("Retry-After", String(ctx.auth.error.retryAfterSeconds));
    }
    if (
      ctx.auth.error.httpStatus === 401 &&
      options?.publicApiOrigin !== undefined
    ) {
      const resourceMetadata = `${options.publicApiOrigin}/.well-known/oauth-protected-resource/mcp`;
      const challenge =
        options.presentedBearer === true
          ? `Bearer resource_metadata="${resourceMetadata}", error="invalid_token"`
          : `Bearer resource_metadata="${resourceMetadata}"`;
      headers.set("www-authenticate", challenge);
    }
    return new Response(
      JSON.stringify({ error: toApiErrorDto(ctx.auth.error) }),
      {
        status: ctx.auth.error.httpStatus,
        headers,
      },
    );
  }

  const principal = ctx.auth.principal;
  if (rawRequest.method !== "POST")
    return {
      request: rawRequest,
      ctx,
      principal,
      parsedBody: undefined,
      place: null,
    };
  const request = normalizeMcpRequest(rawRequest);
  const body = await readBodyInPlace(request, {
    maxBytes: DEFAULT_MAX_REQUEST_BODY_SIZE,
    bytesWithoutPlace: JSON_BYTES_WITHOUT_PLACE,
    takePlace: (bytes) =>
      takePlaceAndMemory(fileCallerOf(principal), bytes, request.signal),
  });
  if (body.kind === "too_large")
    return mcpHttpError(
      413,
      -32000,
      requestBodyTooLargeMessage(DEFAULT_MAX_REQUEST_BODY_SIZE),
    );
  if (body.kind === "no_place")
    return mcpHttpError(503, -32000, NO_FREE_FILE_PLACE.message);
  if (body.kind === "broken" || body.kind === "too_slow")
    return mcpHttpError(400, -32700, "unable to read request body");
  const text = new TextDecoder().decode(body.bytes);
  const { place } = body;
  try {
    const parsedBody: unknown = JSON.parse(text);
    return { request, ctx, principal, parsedBody, place };
  } catch {
    return {
      request: new Request(request.url, {
        method: "POST",
        headers: request.headers,
        body: text,
        signal: request.signal,
      }),
      ctx,
      principal,
      parsedBody: undefined,
      place,
    };
  }
}

type NechMcpCapabilities = ServerCapabilities & {
  readonly events: Readonly<Record<string, never>>;
};

type NechInitializeResult = {
  readonly protocolVersion: string;
  readonly capabilities: NechMcpCapabilities;
  readonly serverInfo: NechMcpServerInfo;
  readonly instructions: string;
};

type NechServerResult =
  | ServerResult
  | NechInitializeResult
  | McpEventsListResponse
  | McpEventsSubscribeResponse
  | McpEventsUnsubscribeResponse;

type NechMcpServer = Server<
  ServerRequest,
  ServerNotification,
  NechServerResult
>;

function rpcError(code: number, message: string, data?: unknown) {
  return Object.assign(new Error(message), { code, data });
}

function throwMcpEventsFailure(
  context: McpRequestContext,
  error: McpEventsFailure,
): never {
  switch (error._tag) {
    case "InvalidInput":
      throw rpcError(-32602, error.reason);
    case "CallbackEndpointError":
      throw rpcError(MCP_EVENT_CALLBACK_ERROR_CODE, error.reason, {
        code: "CALLBACK_ENDPOINT_ERROR",
        reason: error.reason,
      });
    case "ConversationUnavailable":
      throw rpcError(-32002, "Conversation not found", {
        code: "CONVERSATION_UNAVAILABLE",
      });
    case "RateLimited": {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil(error.retryAfterMs / 1000),
      );
      context.retryAfter.seconds ??= retryAfterSeconds;
      throw rpcError(-32000, "rate limit exceeded", {
        code: "RATE_LIMITED",
        message: "rate limit exceeded",
        retryAfterSeconds,
      });
    }
    case "McpSubscriptionCapReached":
      throw rpcError(-32000, error.reason, {
        code: "QUOTA_EXCEEDED",
        message: error.reason,
      });
    case "QuotaExceeded": {
      const spec = mapDomainFailureToApiError(error);
      throw rpcError(-32000, spec.message, toApiErrorDto(spec));
    }
    case "Forbidden":
      throw rpcError(-32000, error.reason, {
        code: "FORBIDDEN",
        message: error.reason,
      });
    case "Unauthenticated":
      throw rpcError(-32000, error.reason, {
        code: "UNAUTHENTICATED",
        message: error.reason,
      });
    case "StorageUnavailable": {
      const spec = mapDomainFailureToApiError(error);
      throw rpcError(-32603, spec.message, toApiErrorDto(spec));
    }
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

async function readResource(
  context: McpRequestContext,
  uri: string,
  subscribe: boolean,
) {
  const parsed = parseResourceUri(uri);
  const plan = planResourceRead(parsed);
  if (plan.door === "none") throw rpcError(-32602, "Invalid resource URI");
  if (subscribe && parsed.ok && parsed.hasQuery)
    throw rpcError(-32602, "Subscribe takes a URI without a query");
  const {
    principal,
    procedureContext: { runtime, signal },
  } = context;
  if (
    subscribe &&
    principal.kind === "machine" &&
    principal.sandbox &&
    plan.door === "inbox.poll"
  )
    throw rpcError(-32002, "Choose a conversation resource");
  const input = subscribe ? { ...plan.input, limit: 1 } : plan.input;
  const result = await (() => {
    switch (plan.door) {
      case "inbox.poll":
        return runtime.runPollInbox(principal, input, { signal });
      case "messages.list":
        return runtime.runListMessages(principal, input, { signal });
      case "messages.listThread":
        return runtime.runListThreadMessages(principal, input, { signal });
      default:
        return plan satisfies never;
    }
  })();
  if (result.ok) return result.value;
  const spec = mapDomainFailureToApiError(result.error);
  if (spec.code === "INVALID_INPUT")
    throw rpcError(-32602, "Invalid resource URI");
  if (
    [
      "CONVERSATION_UNAVAILABLE",
      "MESSAGE_UNAVAILABLE",
      "PARTICIPANT_UNAVAILABLE",
      "FORBIDDEN",
    ].includes(spec.code)
  )
    throw rpcError(-32002, "Resource not found", { uri });
  context.retryAfter.seconds ??= spec.retryAfterSeconds;
  throw rpcError(
    spec.code === "RATE_LIMITED" ? -32000 : -32603,
    spec.message,
    toApiErrorDto(spec),
  );
}

function registerNechMcpHandlers(
  server: NechMcpServer,
  serverInfo: NechMcpServerInfo,
  baseCapabilities: ServerCapabilities,
  { doors }: McpHandlerDeps,
  context: (info: AuthInfo | undefined) => McpRequestContext,
  subscriptions?: McpSubscriptions,
  clientState?: MutableMcpSessionClientState,
) {
  server.setRequestHandler(InitializeRequestSchema, async (request, extra) => {
    const { principal } = context(extra.authInfo);
    if (clientState !== undefined && !clientState.initialized) {
      clientState.initialized = true;
      clientState.fallbackSenderHarness = resolveMcpClientInfoHarness(
        request.params.clientInfo,
      );
    }
    const requestedVersion = request.params.protocolVersion;
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(
      requestedVersion,
    )
      ? requestedVersion
      : LATEST_PROTOCOL_VERSION;
    return {
      protocolVersion,
      capabilities: {
        ...baseCapabilities,
        events: {},
      },
      serverInfo,
      instructions:
        MCP_INSTRUCTIONS[
          principal.kind === "external-contact" ? "external_contact" : "member"
        ],
    };
  });
  server.fallbackRequestHandler = async (request, extra) => {
    const current = context(extra.authInfo);
    const {
      principal,
      procedureContext: { runtime, signal: requestSignal },
    } = current;
    const signal =
      requestSignal !== undefined
        ? AbortSignal.any([requestSignal, extra.signal])
        : extra.signal;
    switch (request.method) {
      case "events/list": {
        const res = await runtime.runMcpEventsList(principal, request.params, {
          signal,
        });
        if (!res.ok) throwMcpEventsFailure(current, res.error);
        return res.value;
      }
      case "events/subscribe": {
        const res = await runtime.runMcpEventsSubscribe(
          principal,
          request.params,
          { signal },
        );
        if (!res.ok) throwMcpEventsFailure(current, res.error);
        return res.value;
      }
      case "events/unsubscribe": {
        const res = await runtime.runMcpEventsUnsubscribe(
          principal,
          request.params,
          { signal },
        );
        if (!res.ok) throwMcpEventsFailure(current, res.error);
        return res.value;
      }
      default:
        throw rpcError(-32601, "Method not found");
    }
  };
  const mcpDoors = doors.filter(isMcpDoor);
  const doorsByToolName = new Map<string, McpDoor>();
  for (const door of mcpDoors) {
    doorsByToolName.set(door.meta.mcp.name, door);
  }
  server.setRequestHandler(ListToolsRequestSchema, async (_, extra) => {
    const { principal } = context(extra.authInfo);
    const visibleDoors = mcpDoors.filter(({ meta }) => {
      switch (meta.access) {
        case "self":
          return (
            meta.mcp.name === "whoami" ||
            principal.kind === "human" ||
            (principal.kind === "machine" && !principal.sandbox)
          );
        case "contact":
          return principal.kind === "external-contact";
        case "participant":
          return holdsDoorScopes(principal, meta);
        default: {
          const unhandled: never = meta;
          return unhandled;
        }
      }
    });

    return {
      tools: visibleDoors.map((door) => ({
        name: door.meta.mcp.name,
        title: door.meta.mcp.title,
        description: door.meta.mcp.description,
        annotations: toolHintsFor(door.meta.mcp.writes, {
          isGuest: principal.kind === "external-contact",
        }),
        inputSchema: {
          type: "object" as const,
          ...(door.meta.mcp.inputJsonSchema ??
            door.meta.contract.inputJsonSchema),
        },
        ...(hasOnlyContent(door)
          ? {}
          : {
              outputSchema: {
                type: "object" as const,
                ...permitLaterVersions(door.meta.contract.outputJsonSchema),
              },
            }),
      })),
    };
  });
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { principal, procedureContext, retryAfter } = context(extra.authInfo);
    const door = doorsByToolName.get(request.params.name);
    if (door === undefined) {
      const errorPayload = {
        error: {
          code: "INVALID_INPUT",
          message: "unknown tool",
        },
      };
      return {
        isError: true,
        content: [{ type: "text", text: JSON.stringify(errorPayload) }],
      };
    }

    try {
      const effectiveArguments = applyMcpToolDefaultArguments(
        request.params.name,
        principal,
        request.params.arguments ?? {},
        clientState,
      );
      const output = await door.invoke(
        {
          ...procedureContext,
          doorTransport: "mcp",
          signal:
            door.procedurePath !== "inbox.wait"
              ? procedureContext.signal
              : procedureContext.signal
                ? AbortSignal.any([procedureContext.signal, extra.signal])
                : extra.signal,
        },
        effectiveArguments,
      );
      if (hasOnlyContent(door)) return CallToolResultSchema.parse(output);
      const structured = isRecord(output) ? { ...output } : { result: output };
      return {
        content: [{ type: "text", text: JSON.stringify(output) }],
        structuredContent: structured,
      };
    } catch (error) {
      const spec = extractApiErrorSpec(error);
      if (spec.retryAfterSeconds !== undefined) {
        retryAfter.seconds ??= spec.retryAfterSeconds;
      }
      const errorPayload = { error: toApiErrorDto(spec) };
      return {
        isError: true,
        content: [{ type: "text", text: JSON.stringify(errorPayload) }],
      };
    }
  });

  server.setRequestHandler(ListPromptsRequestSchema, async (_, extra) => {
    const { principal } = context(extra.authInfo);
    const listed = listMcpPromptsForPrincipal(principal);
    if (!listed.ok) {
      throw rpcError(-32000, listed.error.reason, {
        code: "FORBIDDEN",
        message: listed.error.reason,
      });
    }
    return {
      prompts: listed.value.map((prompt) => ({
        name: prompt.name,
        title: prompt.title,
        description: prompt.description,
        arguments: prompt.arguments.map((arg) => ({
          name: arg.name,
          description: arg.description,
          required: arg.required,
        })),
      })),
    };
  });
  server.setRequestHandler(GetPromptRequestSchema, async (request, extra) => {
    const { principal } = context(extra.authInfo);
    const resolved = getMcpPromptForPrincipal(
      principal,
      request.params.name,
      request.params.arguments,
    );
    if (!resolved.ok) {
      switch (resolved.error.code) {
        case "forbidden":
          throw rpcError(-32000, resolved.error.reason, {
            code: "FORBIDDEN",
            message: resolved.error.reason,
          });
        case "invalid_params":
          throw rpcError(-32602, resolved.error.reason);
        default: {
          const unhandled: never = resolved.error.code;
          return unhandled;
        }
      }
    }
    return {
      description: resolved.value.description,
      messages: resolved.value.messages.map((message) => ({
        role: message.role,
        content: {
          type: message.content.type,
          text: message.content.text,
        },
      })),
    };
  });

  const mimeType = "application/json";
  server.setRequestHandler(ListResourcesRequestSchema, async (_, extra) => {
    context(extra.authInfo);
    return {
      resources: [
        { uri: "nech://inbox", name: "inbox", title: "Inbox", mimeType },
      ],
    };
  });
  server.setRequestHandler(
    ListResourceTemplatesRequestSchema,
    async (_, extra) => {
      context(extra.authInfo);
      return {
        resourceTemplates: [
          {
            name: "conversation-messages",
            title: "Conversation messages",
            uriTemplate:
              "nech://conversations/{conversationId}/messages{?beforeSequence,limit}",
            mimeType,
          },
          {
            name: "thread-messages",
            title: "Thread messages",
            uriTemplate:
              "nech://conversations/{conversationId}/threads/{rootMessageId}{?afterSequence,limit}",
            mimeType,
          },
        ],
      };
    },
  );
  server.setRequestHandler(
    ReadResourceRequestSchema,
    async ({ params: { uri } }, extra) => {
      const output = await readResource(context(extra.authInfo), uri, false);
      return { contents: [{ uri, mimeType, text: JSON.stringify(output) }] };
    },
  );
  if (!subscriptions) return;
  server.setRequestHandler(
    SubscribeRequestSchema,
    async ({ params: { uri } }, extra) => {
      await readResource(context(extra.authInfo), uri, true);
      const decision = subscriptions.subscribe(uri);
      switch (decision.kind) {
        case "ok":
          return {};
        case "invalid":
          throw rpcError(-32602, "Invalid resource URI");
        case "query":
          throw rpcError(-32602, "Subscribe takes a URI without a query");
        case "not_found":
          throw rpcError(-32002, "Resource not found", { uri });
        case "cap": {
          const message = "maximum subscriptions reached for session";
          throw rpcError(-32000, message, { code: "QUOTA_EXCEEDED", message });
        }
        default:
          return decision satisfies never;
      }
    },
  );
  server.setRequestHandler(
    UnsubscribeRequestSchema,
    async ({ params: { uri } }, extra) => {
      context(extra.authInfo);
      const parsed = parseResourceUri(uri);
      if (!parsed.ok || parsed.hasQuery)
        throw rpcError(-32602, "Invalid resource URI");
      subscriptions.unsubscribe(parsed.canonicalUri);
      return {};
    },
  );
}

export function createMcpEndpoint(
  transport: WebStandardStreamableHTTPServerTransport,
  handlers: McpHandlerDeps,
  subscriptions?: McpSubscriptions,
  clientState?: MutableMcpSessionClientState,
) {
  const contexts = new WeakMap<AuthInfo, McpRequestContext>();
  function context(info: AuthInfo | undefined) {
    const current = info && contexts.get(info);
    if (!current) throw rpcError(-32603, "Missing request context");
    return current;
  }
  const baseCapabilities: ServerCapabilities = {
    tools: {},
    prompts: {},
    resources: subscriptions ? { subscribe: true } : {},
    extensions: {
      [MCP_EVENTS_EXTENSION_URI]: {},
    },
  };
  const serverInfo = buildMcpServerInfo();
  const server: NechMcpServer = new Server<
    ServerRequest,
    ServerNotification,
    NechServerResult
  >(serverInfo, {
    capabilities: baseCapabilities,
  });
  registerNechMcpHandlers(
    server,
    serverInfo,
    baseCapabilities,
    handlers,
    context,
    subscriptions,
    clientState,
  );
  async function connect() {
    await server.connect(transport);
    const dispatch = transport.onmessage;
    if (!dispatch) throw new Error("Missing MCP dispatcher");
    transport.onmessage = (message, extra) => {
      if (!("method" in message)) return dispatch(message, extra);
      const { chargeRequest, pendingCharges, retryAfter } = context(
        extra?.authInfo,
      );
      if (!chargeRequest) return dispatch(message, extra);
      pendingCharges.push(
        chargeRequest().then(async (denied) => {
          if (!denied) return dispatch(message, extra);
          retryAfter.seconds ??= denied.retryAfterSeconds;
          if ("id" in message)
            await transport.send({
              jsonrpc: "2.0",
              id: message.id,
              error: {
                code: -32000,
                message: denied.message,
                data: toApiErrorDto(denied),
              },
            });
        }),
      );
    };
  }

  async function post({
    request,
    ctx,
    principal,
    parsedBody,
  }: AuthenticatedMcpRequest) {
    const authInfo: AuthInfo = {
      token: "",
      clientId: principal.participantId,
      scopes: [...principal.scopes],
    };
    const { chargeRequest, ...procedureContext } = ctx;
    const current: McpRequestContext = {
      principal,
      procedureContext,
      chargeRequest,
      pendingCharges: [],
      retryAfter: { seconds: undefined },
    };
    contexts.set(authInfo, current);
    try {
      const res = await transport.handleRequest(request, {
        authInfo,
        parsedBody,
      });
      await Promise.all(current.pendingCharges);
      const retryAfter = current.retryAfter.seconds;
      if (retryAfter === undefined) return res;
      const headers = new Headers(res.headers);
      headers.set("Retry-After", String(retryAfter));
      return new Response(res.body, {
        status: 429,
        statusText: "Too Many Requests",
        headers,
      });
    } finally {
      contexts.delete(authInfo);
    }
  }
  return { server, connect, post };
}

export async function runRequestTransport(
  input: AuthenticatedMcpRequest,
  handlers: McpHandlerDeps,
  subscriptions?: McpSubscriptions,
  closed?: Promise<Response>,
  clientState?: MutableMcpSessionClientState,
) {
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });
  const endpoint = createMcpEndpoint(
    transport,
    handlers,
    subscriptions,
    clientState,
  );
  try {
    await endpoint.connect();
    const response = endpoint.post(input);
    return await (closed ? Promise.race([response, closed]) : response);
  } finally {
    await endpoint.server.close();
  }
}

export async function handleStatelessMcpRequest(
  rawRequest: Request,
  ctx: ApiContext,
  doors: readonly ProjectedDoor[],
  options?: McpRequestOptions,
): Promise<Response> {
  const input = await prepareMcpRequest(rawRequest, ctx, options);
  if (input instanceof Response) {
    applyMcpCorsHeaders(input.headers);
    return input;
  }
  try {
    const response = await runRequestTransport(input, { doors });
    applyMcpCorsHeaders(response.headers);
    return response;
  } finally {
    input.place?.release();
  }
}
