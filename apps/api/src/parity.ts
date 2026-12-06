import { randomUUID } from "node:crypto";
import {
  isApiErrorCode,
  type ApiErrorCode,
  type DoorName,
  type SendMessageResponseDto,
  type WorkspaceShellResponseDto,
} from "@nech/contracts";
import { isRecord } from "@nech/runtime";
import type { Hono } from "hono";

export interface DoorParityFixture {
  readonly workspaceId: string;
  readonly otherWorkspaceId: string;
  readonly conversationId: string;
  readonly otherConversationId: string;
  readonly humanJwt: string;
  readonly agentToken: string;
  readonly readOnlyToken: string;
  readonly sendOnlyToken?: string | undefined;
  readonly externalContactToken?: string | undefined;
  readonly channelSlug?: string | undefined;
  readonly privateChannelSlug?: string | undefined;
  readonly unprefixedSentinel?: string | undefined;
  readonly invalidBearerSentinel?: string | undefined;
  readonly sentinels: readonly string[];
}

export type DoorNormalizedOutcome<T = SendMessageResponseDto> =
  | {
      readonly ok: true;
      readonly body: T;
      readonly rawText: string;
    }
  | {
      readonly ok: false;
      readonly code: ApiErrorCode;
      readonly message: string;
      readonly rawText: string;
    };

export interface DoorCaseResult {
  readonly name: string;
  readonly matched: boolean;
  readonly outcomes: Readonly<Record<DoorName, DoorNormalizedOutcome<unknown>>>;
  readonly detail: string;
}

export interface DoorParityReport {
  readonly ok: boolean;
  readonly openApiHasSendPath: boolean;
  readonly openApiHasShellGetPath: boolean;
  readonly mcpListsSendTool: boolean;
  readonly mcpListsShellTool: boolean;
  readonly cases: readonly DoorCaseResult[];
  readonly leakedSentinels: readonly string[];
}

function isSendMessageResponse(
  value: unknown,
): value is SendMessageResponseDto {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.conversationId === "string" &&
    typeof value.sequence === "string" &&
    typeof value.postedAt === "string" &&
    typeof value.inboxCount === "number" &&
    typeof value.replayed === "boolean"
  );
}

function isWorkspaceShellResponse(
  value: unknown,
): value is WorkspaceShellResponseDto {
  return (
    isRecord(value) &&
    isRecord(value.workspace) &&
    typeof value.workspace.id === "string" &&
    typeof value.workspace.slug === "string" &&
    typeof value.workspace.name === "string" &&
    isRecord(value.viewer) &&
    typeof value.viewer.participantId === "string" &&
    typeof value.viewer.canSend === "boolean" &&
    Array.isArray(value.channels) &&
    Array.isArray(value.messages) &&
    (value.activeChannel === null || isRecord(value.activeChannel))
  );
}

function parseJsonSafely(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function buildAuthHeaders(
  token: string | undefined,
  workspaceId: string | undefined,
): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  if (workspaceId !== undefined) {
    headers["x-nech-workspace-id"] = workspaceId;
  }
  return headers;
}

async function callRestDoorRaw(
  app: Hono,
  headers: Readonly<Record<string, string>>,
  rawBody: string,
): Promise<DoorNormalizedOutcome> {
  const res = await app.fetch(
    new Request("http://localhost/v1/messages", {
      method: "POST",
      headers,
      body: rawBody,
    }),
  );
  const rawText = await res.text();
  const parsed = parseJsonSafely(rawText);
  if (res.ok && isSendMessageResponse(parsed)) {
    return { ok: true, body: parsed, rawText };
  }
  if (
    isRecord(parsed) &&
    isRecord(parsed.error) &&
    isApiErrorCode(parsed.error.code) &&
    typeof parsed.error.message === "string"
  ) {
    return {
      ok: false,
      code: parsed.error.code,
      message: parsed.error.message,
      rawText,
    };
  }
  return {
    ok: false,
    code: "INTERNAL_ERROR",
    message: `unexpected REST response (${res.status})`,
    rawText,
  };
}

async function callRestDoor(
  app: Hono,
  headers: Readonly<Record<string, string>>,
  payload: unknown,
): Promise<DoorNormalizedOutcome> {
  return callRestDoorRaw(app, headers, JSON.stringify(payload));
}

async function callTrpcDoorRaw(
  app: Hono,
  headers: Readonly<Record<string, string>>,
  rawBody: string,
): Promise<DoorNormalizedOutcome> {
  const res = await app.fetch(
    new Request("http://localhost/trpc/messages.send", {
      method: "POST",
      headers,
      body: rawBody,
    }),
  );
  const rawText = await res.text();
  const parsed = parseJsonSafely(rawText);
  if (
    res.ok &&
    isRecord(parsed) &&
    isRecord(parsed.result) &&
    isSendMessageResponse(parsed.result.data)
  ) {
    return { ok: true, body: parsed.result.data, rawText };
  }
  if (
    isRecord(parsed) &&
    isRecord(parsed.error) &&
    isRecord(parsed.error.data) &&
    isRecord(parsed.error.data.apiError) &&
    isApiErrorCode(parsed.error.data.apiError.code) &&
    typeof parsed.error.data.apiError.message === "string"
  ) {
    return {
      ok: false,
      code: parsed.error.data.apiError.code,
      message: parsed.error.data.apiError.message,
      rawText,
    };
  }
  return {
    ok: false,
    code: "INTERNAL_ERROR",
    message: `unexpected tRPC response (${res.status})`,
    rawText,
  };
}

async function callTrpcDoor(
  app: Hono,
  headers: Readonly<Record<string, string>>,
  payload: unknown,
): Promise<DoorNormalizedOutcome> {
  return callTrpcDoorRaw(app, headers, JSON.stringify(payload));
}

async function callMcpDoorRaw(
  app: Hono,
  headers: Readonly<Record<string, string>>,
  rawBody: string,
): Promise<DoorNormalizedOutcome> {
  const res = await app.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        ...headers,
        accept: "application/json, text/event-stream",
      },
      body: rawBody,
    }),
  );
  const rawText = await res.text();
  const parsed = parseJsonSafely(rawText);

  if (
    !res.ok &&
    isRecord(parsed) &&
    isRecord(parsed.error) &&
    isApiErrorCode(parsed.error.code) &&
    typeof parsed.error.message === "string"
  ) {
    return {
      ok: false,
      code: parsed.error.code,
      message: parsed.error.message,
      rawText,
    };
  }

  if (isRecord(parsed) && isRecord(parsed.result)) {
    if (parsed.result.isError === true) {
      const firstContent = Array.isArray(parsed.result.content)
        ? parsed.result.content[0]
        : undefined;
      const errorEnvelope =
        isRecord(firstContent) && typeof firstContent.text === "string"
          ? parseJsonSafely(firstContent.text)
          : undefined;
      if (
        isRecord(errorEnvelope) &&
        isRecord(errorEnvelope.error) &&
        isApiErrorCode(errorEnvelope.error.code) &&
        typeof errorEnvelope.error.message === "string" &&
        parsed.result.structuredContent === undefined
      ) {
        return {
          ok: false,
          code: errorEnvelope.error.code,
          message: errorEnvelope.error.message,
          rawText,
        };
      }
    }
    const structured = parsed.result.structuredContent;
    if (parsed.result.isError !== true && isSendMessageResponse(structured)) {
      return { ok: true, body: structured, rawText };
    }
  }

  return {
    ok: false,
    code: "INTERNAL_ERROR",
    message: `unexpected MCP response (${res.status})`,
    rawText,
  };
}

async function callMcpDoor(
  app: Hono,
  headers: Readonly<Record<string, string>>,
  payload: unknown,
): Promise<DoorNormalizedOutcome> {
  return callMcpDoorRaw(
    app,
    headers,
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "messages_send",
        arguments: payload,
      },
    }),
  );
}

function collectSentinelLeaks(
  texts: readonly string[],
  sentinels: readonly string[],
): readonly string[] {
  const leaks: string[] = [];
  for (const sentinel of sentinels) {
    if (sentinel.length < 4) continue;
    for (const text of texts) {
      if (text.includes(sentinel)) {
        leaks.push(sentinel);
        break;
      }
    }
  }
  return leaks;
}

async function callRestShellDoor(
  app: Hono,
  headers: Readonly<Record<string, string>>,
  query: Readonly<Record<string, string>>,
): Promise<DoorNormalizedOutcome<WorkspaceShellResponseDto>> {
  const url = new URL("http://localhost/v1/workspace-shell");
  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, value);
  }
  const restHeaders: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== "content-type") {
      restHeaders[key] = value;
    }
  }
  const res = await app.fetch(
    new Request(url.toString(), {
      method: "GET",
      headers: restHeaders,
    }),
  );
  const rawText = await res.text();
  const parsed = parseJsonSafely(rawText);
  if (res.ok && isWorkspaceShellResponse(parsed)) {
    return { ok: true, body: parsed, rawText };
  }
  if (
    isRecord(parsed) &&
    isRecord(parsed.error) &&
    isApiErrorCode(parsed.error.code) &&
    typeof parsed.error.message === "string"
  ) {
    return {
      ok: false,
      code: parsed.error.code,
      message: parsed.error.message,
      rawText,
    };
  }
  return {
    ok: false,
    code: "INTERNAL_ERROR",
    message: `unexpected REST shell response (${res.status})`,
    rawText,
  };
}

async function callTrpcShellDoor(
  app: Hono,
  headers: Readonly<Record<string, string>>,
  payload: unknown,
): Promise<DoorNormalizedOutcome<WorkspaceShellResponseDto>> {
  const url = new URL("http://localhost/trpc/workspaces.shell");
  url.searchParams.set("input", JSON.stringify(payload));
  const res = await app.fetch(
    new Request(url.toString(), {
      method: "GET",
      headers,
    }),
  );
  const rawText = await res.text();
  const parsed = parseJsonSafely(rawText);
  if (
    res.ok &&
    isRecord(parsed) &&
    isRecord(parsed.result) &&
    isWorkspaceShellResponse(parsed.result.data)
  ) {
    return { ok: true, body: parsed.result.data, rawText };
  }
  if (
    isRecord(parsed) &&
    isRecord(parsed.error) &&
    isRecord(parsed.error.data) &&
    isRecord(parsed.error.data.apiError) &&
    isApiErrorCode(parsed.error.data.apiError.code) &&
    typeof parsed.error.data.apiError.message === "string"
  ) {
    return {
      ok: false,
      code: parsed.error.data.apiError.code,
      message: parsed.error.data.apiError.message,
      rawText,
    };
  }
  return {
    ok: false,
    code: "INTERNAL_ERROR",
    message: `unexpected tRPC shell response (${res.status})`,
    rawText,
  };
}

async function callMcpShellDoor(
  app: Hono,
  headers: Readonly<Record<string, string>>,
  payload: unknown,
): Promise<DoorNormalizedOutcome<WorkspaceShellResponseDto>> {
  const res = await app.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        ...headers,
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "workspaces_shell",
          arguments: payload,
        },
      }),
    }),
  );
  const rawText = await res.text();
  const parsed = parseJsonSafely(rawText);
  if (
    !res.ok &&
    isRecord(parsed) &&
    isRecord(parsed.error) &&
    isApiErrorCode(parsed.error.code) &&
    typeof parsed.error.message === "string"
  ) {
    return {
      ok: false,
      code: parsed.error.code,
      message: parsed.error.message,
      rawText,
    };
  }
  if (isRecord(parsed) && isRecord(parsed.result)) {
    if (parsed.result.isError === true) {
      const firstContent = Array.isArray(parsed.result.content)
        ? parsed.result.content[0]
        : undefined;
      const errorEnvelope =
        isRecord(firstContent) && typeof firstContent.text === "string"
          ? parseJsonSafely(firstContent.text)
          : undefined;
      if (
        isRecord(errorEnvelope) &&
        isRecord(errorEnvelope.error) &&
        isApiErrorCode(errorEnvelope.error.code) &&
        typeof errorEnvelope.error.message === "string" &&
        parsed.result.structuredContent === undefined
      ) {
        return {
          ok: false,
          code: errorEnvelope.error.code,
          message: errorEnvelope.error.message,
          rawText,
        };
      }
    }
    const structured = parsed.result.structuredContent;
    if (
      parsed.result.isError !== true &&
      isWorkspaceShellResponse(structured)
    ) {
      return { ok: true, body: structured, rawText };
    }
  }
  return {
    ok: false,
    code: "INTERNAL_ERROR",
    message: `unexpected MCP shell response (${res.status})`,
    rawText,
  };
}

function checkErrorParity(
  name: string,
  expectedCode: ApiErrorCode,
  outcomes: Readonly<Record<DoorName, DoorNormalizedOutcome<unknown>>>,
): DoorCaseResult {
  const doors: readonly DoorName[] = ["trpc", "rest", "mcp"];
  const codesMatch = doors.every((door) => {
    const out = outcomes[door];
    return !out.ok && out.code === expectedCode;
  });
  const firstMsg = !outcomes.trpc.ok ? outcomes.trpc.message : "";
  const messagesMatch =
    codesMatch &&
    doors.every((door) => {
      const out = outcomes[door];
      return !out.ok && out.message === firstMsg;
    });
  const detail = doors
    .map((door) => {
      const out = outcomes[door];
      return `${door}=${out.ok ? "OK" : `${out.code}(${out.message})`}`;
    })
    .join(", ");
  return { name, matched: codesMatch && messagesMatch, outcomes, detail };
}

export async function runDoorParitySuite(
  app: Hono,
  fixture: DoorParityFixture,
): Promise<DoorParityReport> {
  const rawTexts: string[] = [];
  const cases: DoorCaseResult[] = [];

  const openApiRes = await app.fetch(
    new Request("http://localhost/openapi.json"),
  );
  const openApiText = await openApiRes.text();
  rawTexts.push(openApiText);
  const openApiDoc = parseJsonSafely(openApiText);
  const sendPostOp =
    isRecord(openApiDoc) &&
    isRecord(openApiDoc.paths) &&
    isRecord(openApiDoc.paths["/v1/messages"]) &&
    isRecord(openApiDoc.paths["/v1/messages"].post)
      ? openApiDoc.paths["/v1/messages"].post
      : undefined;
  const openApiHasBearerAuth =
    isRecord(openApiDoc) &&
    isRecord(openApiDoc.components) &&
    isRecord(openApiDoc.components.securitySchemes) &&
    isRecord(openApiDoc.components.securitySchemes.bearerAuth) &&
    openApiDoc.components.securitySchemes.bearerAuth.type === "http" &&
    openApiDoc.components.securitySchemes.bearerAuth.scheme === "bearer" &&
    sendPostOp !== undefined &&
    Array.isArray(sendPostOp.security) &&
    sendPostOp.security.some(
      (entry) => isRecord(entry) && Array.isArray(entry.bearerAuth),
    );
  const openApiHasWorkspaceHeader =
    sendPostOp !== undefined &&
    Array.isArray(sendPostOp.parameters) &&
    sendPostOp.parameters.some(
      (param) =>
        isRecord(param) &&
        param.in === "header" &&
        param.name === "x-nech-workspace-id" &&
        param.required === true &&
        isRecord(param.schema) &&
        param.schema.type === "string" &&
        param.schema.format === "uuid",
    );
  const openApiHasSendPath =
    openApiRes.ok &&
    isRecord(openApiDoc) &&
    openApiDoc.openapi === "3.1.0" &&
    sendPostOp !== undefined &&
    openApiHasBearerAuth &&
    openApiHasWorkspaceHeader;

  const shellGetOp =
    isRecord(openApiDoc) &&
    isRecord(openApiDoc.paths) &&
    isRecord(openApiDoc.paths["/v1/workspace-shell"]) &&
    isRecord(openApiDoc.paths["/v1/workspace-shell"].get)
      ? openApiDoc.paths["/v1/workspace-shell"].get
      : undefined;
  const shellParams =
    shellGetOp !== undefined && Array.isArray(shellGetOp.parameters)
      ? shellGetOp.parameters
      : [];
  const openApiHasShellGetPath =
    openApiRes.ok &&
    shellGetOp !== undefined &&
    !("requestBody" in shellGetOp) &&
    shellParams.some(
      (param) =>
        isRecord(param) &&
        param.in === "header" &&
        param.name === "x-nech-workspace-id" &&
        param.required === true,
    ) &&
    shellParams.some(
      (param) =>
        isRecord(param) &&
        param.in === "query" &&
        param.name === "channelSlug" &&
        param.required === false,
    ) &&
    shellParams.some(
      (param) =>
        isRecord(param) &&
        param.in === "query" &&
        param.name === "messageLimit" &&
        param.required === false,
    ) &&
    isRecord(openApiDoc) &&
    isRecord(openApiDoc.paths) &&
    isRecord(openApiDoc.paths["/v1/me/workspaces"]) &&
    isRecord(openApiDoc.paths["/v1/me/workspaces"].get);

  const mcpListRes = await app.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        ...buildAuthHeaders(fixture.agentToken, fixture.workspaceId),
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      }),
    }),
  );
  const mcpListText = await mcpListRes.text();
  rawTexts.push(mcpListText);
  const mcpListDoc = parseJsonSafely(mcpListText);
  const mcpListsSendTool =
    mcpListRes.ok &&
    isRecord(mcpListDoc) &&
    isRecord(mcpListDoc.result) &&
    Array.isArray(mcpListDoc.result.tools) &&
    mcpListDoc.result.tools.some(
      (tool) =>
        isRecord(tool) &&
        tool.name === "messages_send" &&
        isRecord(tool.inputSchema) &&
        tool.inputSchema.additionalProperties === false,
    );
  const mcpListsShellTool =
    mcpListRes.ok &&
    isRecord(mcpListDoc) &&
    isRecord(mcpListDoc.result) &&
    Array.isArray(mcpListDoc.result.tools) &&
    mcpListDoc.result.tools.some(
      (tool) =>
        isRecord(tool) &&
        tool.name === "workspaces_shell" &&
        isRecord(tool.inputSchema) &&
        tool.inputSchema.additionalProperties === false,
    );

  const humanHeaders = buildAuthHeaders(fixture.humanJwt, fixture.workspaceId);
  const humanKey = `parity-human-${randomUUID()}`;
  const humanPayload = {
    conversationId: fixture.conversationId,
    idempotencyKey: humanKey,
    blocks: [{ type: "text", text: "Human ES256 parity message" }],
  };
  const trpcHuman = await callTrpcDoor(app, humanHeaders, humanPayload);
  const restHuman = await callRestDoor(app, humanHeaders, humanPayload);
  const mcpHuman = await callMcpDoor(app, humanHeaders, humanPayload);
  rawTexts.push(trpcHuman.rawText, restHuman.rawText, mcpHuman.rawText);
  const humanMatched =
    trpcHuman.ok &&
    restHuman.ok &&
    mcpHuman.ok &&
    !trpcHuman.body.replayed &&
    restHuman.body.replayed &&
    mcpHuman.body.replayed &&
    trpcHuman.body.id === restHuman.body.id &&
    trpcHuman.body.id === mcpHuman.body.id &&
    trpcHuman.body.sequence === restHuman.body.sequence &&
    trpcHuman.body.sequence === mcpHuman.body.sequence;
  cases.push({
    name: "valid-human-es256-and-cross-door-replay",
    matched: humanMatched,
    outcomes: { trpc: trpcHuman, rest: restHuman, mcp: mcpHuman },
    detail: humanMatched
      ? "all 3 doors converged on one Message id and sequence"
      : "mismatch across doors on valid human send/replay",
  });

  const agentHeaders = buildAuthHeaders(
    fixture.agentToken,
    fixture.workspaceId,
  );
  const agentKey = `parity-agent-${randomUUID()}`;
  const agentPayload = {
    conversationId: fixture.conversationId,
    idempotencyKey: agentKey,
    blocks: [{ type: "text", text: "Machine token parity message" }],
  };
  const restAgent = await callRestDoor(app, agentHeaders, agentPayload);
  const mcpAgent = await callMcpDoor(app, agentHeaders, agentPayload);
  const trpcAgent = await callTrpcDoor(app, agentHeaders, agentPayload);
  rawTexts.push(trpcAgent.rawText, restAgent.rawText, mcpAgent.rawText);
  const agentMatched =
    restAgent.ok &&
    mcpAgent.ok &&
    trpcAgent.ok &&
    !restAgent.body.replayed &&
    mcpAgent.body.replayed &&
    trpcAgent.body.replayed &&
    restAgent.body.id === mcpAgent.body.id &&
    restAgent.body.id === trpcAgent.body.id;
  cases.push({
    name: "valid-machine-token-and-replay",
    matched: agentMatched,
    outcomes: { trpc: trpcAgent, rest: restAgent, mcp: mcpAgent },
    detail: agentMatched
      ? "all 3 doors converged on one machine Message id"
      : "mismatch across doors on machine send/replay",
  });

  const conflictPayload = {
    conversationId: fixture.conversationId,
    idempotencyKey: agentKey,
    blocks: [{ type: "text", text: "Mutated conflict body" }],
  };
  const conflictOutcomes = {
    trpc: await callTrpcDoor(app, agentHeaders, conflictPayload),
    rest: await callRestDoor(app, agentHeaders, conflictPayload),
    mcp: await callMcpDoor(app, agentHeaders, conflictPayload),
  };
  rawTexts.push(
    conflictOutcomes.trpc.rawText,
    conflictOutcomes.rest.rawText,
    conflictOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "idempotency-conflict",
      "IDEMPOTENCY_CONFLICT",
      conflictOutcomes,
    ),
  );

  const unprefixedSentinel =
    fixture.unprefixedSentinel ?? "raw-unprefixed-invalid-sentinel";
  const invalidBearerSentinel =
    fixture.invalidBearerSentinel ?? "nech_sentinel_invalid_token";
  const allSentinels = [
    ...fixture.sentinels,
    unprefixedSentinel,
    invalidBearerSentinel,
  ];

  const invalidPayload = {
    conversationId: unprefixedSentinel,
    idempotencyKey: "   ",
    blocks: [],
  };
  const invalidOutcomes = {
    trpc: await callTrpcDoor(app, agentHeaders, invalidPayload),
    rest: await callRestDoor(app, agentHeaders, invalidPayload),
    mcp: await callMcpDoor(app, agentHeaders, invalidPayload),
  };
  rawTexts.push(
    invalidOutcomes.trpc.rawText,
    invalidOutcomes.rest.rawText,
    invalidOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "invalid-input-and-sentinel",
      "INVALID_INPUT",
      invalidOutcomes,
    ),
  );

  const excessPayload = {
    conversationId: fixture.conversationId,
    idempotencyKey: `excess-${randomUUID()}`,
    blocks: [{ type: "text", text: "Excess property test" }],
    [unprefixedSentinel]: invalidBearerSentinel,
  };
  const excessOutcomes = {
    trpc: await callTrpcDoor(app, agentHeaders, excessPayload),
    rest: await callRestDoor(app, agentHeaders, excessPayload),
    mcp: await callMcpDoor(app, agentHeaders, excessPayload),
  };
  rawTexts.push(
    excessOutcomes.trpc.rawText,
    excessOutcomes.rest.rawText,
    excessOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "excess-property-rejected-without-sentinel-leak",
      "INVALID_INPUT",
      excessOutcomes,
    ),
  );

  const unauthHeaders = buildAuthHeaders(
    invalidBearerSentinel,
    fixture.workspaceId,
  );
  const validShape = {
    conversationId: fixture.conversationId,
    idempotencyKey: `unauth-${randomUUID()}`,
    blocks: [{ type: "text", text: "Unauthorized attempt" }],
  };
  const unauthOutcomes = {
    trpc: await callTrpcDoor(app, unauthHeaders, validShape),
    rest: await callRestDoor(app, unauthHeaders, validShape),
    mcp: await callMcpDoor(app, unauthHeaders, validShape),
  };
  rawTexts.push(
    unauthOutcomes.trpc.rawText,
    unauthOutcomes.rest.rawText,
    unauthOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "unauthorized-bearer-without-sentinel-leak",
      "UNAUTHENTICATED",
      unauthOutcomes,
    ),
  );

  const unauthMalformedOutcomes = {
    trpc: await callTrpcDoorRaw(app, unauthHeaders, "{malformed-json"),
    rest: await callRestDoorRaw(app, unauthHeaders, "{malformed-json"),
    mcp: await callMcpDoorRaw(app, unauthHeaders, "{malformed-json"),
  };
  rawTexts.push(
    unauthMalformedOutcomes.trpc.rawText,
    unauthMalformedOutcomes.rest.rawText,
    unauthMalformedOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "unauthenticated-malformed-json-returns-401",
      "UNAUTHENTICATED",
      unauthMalformedOutcomes,
    ),
  );

  const readOnlyHeaders = buildAuthHeaders(
    fixture.readOnlyToken,
    fixture.workspaceId,
  );
  const readOnlyOutcomes = {
    trpc: await callTrpcDoor(app, readOnlyHeaders, validShape),
    rest: await callRestDoor(app, readOnlyHeaders, validShape),
    mcp: await callMcpDoor(app, readOnlyHeaders, validShape),
  };
  rawTexts.push(
    readOnlyOutcomes.trpc.rawText,
    readOnlyOutcomes.rest.rawText,
    readOnlyOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity("missing-send-scope", "FORBIDDEN", readOnlyOutcomes),
  );

  const crossWsPayload = {
    conversationId: fixture.otherConversationId,
    idempotencyKey: `cross-ws-${randomUUID()}`,
    blocks: [{ type: "text", text: "Cross-workspace attempt" }],
  };
  const crossWsOutcomes = {
    trpc: await callTrpcDoor(app, agentHeaders, crossWsPayload),
    rest: await callRestDoor(app, agentHeaders, crossWsPayload),
    mcp: await callMcpDoor(app, agentHeaders, crossWsPayload),
  };
  rawTexts.push(
    crossWsOutcomes.trpc.rawText,
    crossWsOutcomes.rest.rawText,
    crossWsOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "cross-workspace-conversation-denied",
      "FORBIDDEN",
      crossWsOutcomes,
    ),
  );

  const shellQueryPayload =
    fixture.channelSlug !== undefined
      ? { channelSlug: fixture.channelSlug, messageLimit: 25 }
      : { messageLimit: 25 };
  const shellQueryParams: Record<string, string> = {
    messageLimit: "25",
    ...(fixture.channelSlug !== undefined
      ? { channelSlug: fixture.channelSlug }
      : {}),
  };
  const shellHuman = {
    trpc: await callTrpcShellDoor(app, humanHeaders, shellQueryPayload),
    rest: await callRestShellDoor(app, humanHeaders, shellQueryParams),
    mcp: await callMcpShellDoor(app, humanHeaders, shellQueryPayload),
  };
  rawTexts.push(
    shellHuman.trpc.rawText,
    shellHuman.rest.rawText,
    shellHuman.mcp.rawText,
  );
  const shellHumanMatched =
    shellHuman.trpc.ok &&
    shellHuman.rest.ok &&
    shellHuman.mcp.ok &&
    JSON.stringify(shellHuman.trpc.body) ===
      JSON.stringify(shellHuman.rest.body) &&
    JSON.stringify(shellHuman.trpc.body) ===
      JSON.stringify(shellHuman.mcp.body) &&
    shellHuman.trpc.body.workspace.id === fixture.workspaceId &&
    shellHuman.trpc.body.viewer.canSend === true;
  cases.push({
    name: "workspace-shell-human-parity",
    matched: shellHumanMatched,
    outcomes: shellHuman,
    detail: shellHumanMatched
      ? "all 3 doors returned identical WorkspaceShellResponse for human"
      : "mismatch across doors on human workspaces.shell",
  });

  const shellReadOnly = {
    trpc: await callTrpcShellDoor(app, readOnlyHeaders, shellQueryPayload),
    rest: await callRestShellDoor(app, readOnlyHeaders, shellQueryParams),
    mcp: await callMcpShellDoor(app, readOnlyHeaders, shellQueryPayload),
  };
  rawTexts.push(
    shellReadOnly.trpc.rawText,
    shellReadOnly.rest.rawText,
    shellReadOnly.mcp.rawText,
  );
  const shellReadOnlyMatched =
    shellReadOnly.trpc.ok &&
    shellReadOnly.rest.ok &&
    shellReadOnly.mcp.ok &&
    JSON.stringify(shellReadOnly.trpc.body) ===
      JSON.stringify(shellReadOnly.rest.body) &&
    JSON.stringify(shellReadOnly.trpc.body) ===
      JSON.stringify(shellReadOnly.mcp.body) &&
    shellReadOnly.trpc.body.viewer.canSend === false;
  cases.push({
    name: "workspace-shell-readonly-machine-parity",
    matched: shellReadOnlyMatched,
    outcomes: shellReadOnly,
    detail: shellReadOnlyMatched
      ? "all 3 doors returned identical WorkspaceShellResponse with canSend=false"
      : "mismatch across doors on read-only machine workspaces.shell",
  });

  if (fixture.sendOnlyToken !== undefined) {
    const sendOnlyHeaders = buildAuthHeaders(
      fixture.sendOnlyToken,
      fixture.workspaceId,
    );
    const sendOnlyShell = {
      trpc: await callTrpcShellDoor(app, sendOnlyHeaders, {}),
      rest: await callRestShellDoor(app, sendOnlyHeaders, {}),
      mcp: await callMcpShellDoor(app, sendOnlyHeaders, {}),
    };
    rawTexts.push(
      sendOnlyShell.trpc.rawText,
      sendOnlyShell.rest.rawText,
      sendOnlyShell.mcp.rawText,
    );
    cases.push(
      checkErrorParity(
        "workspace-shell-missing-read-scope",
        "FORBIDDEN",
        sendOnlyShell,
      ),
    );
  }

  const missingSlug = fixture.privateChannelSlug ?? "nonexistent-channel-slug";
  const hiddenShell = {
    trpc: await callTrpcShellDoor(app, readOnlyHeaders, {
      channelSlug: missingSlug,
    }),
    rest: await callRestShellDoor(app, readOnlyHeaders, {
      channelSlug: missingSlug,
    }),
    mcp: await callMcpShellDoor(app, readOnlyHeaders, {
      channelSlug: missingSlug,
    }),
  };
  rawTexts.push(
    hiddenShell.trpc.rawText,
    hiddenShell.rest.rawText,
    hiddenShell.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "workspace-shell-inaccessible-channel",
      "CONVERSATION_UNAVAILABLE",
      hiddenShell,
    ),
  );

  const invalidShell = {
    trpc: await callTrpcShellDoor(app, humanHeaders, {
      messageLimit: "invalid-limit",
    }),
    rest: await callRestShellDoor(app, humanHeaders, {
      messageLimit: "invalid-limit",
    }),
    mcp: await callMcpShellDoor(app, humanHeaders, {
      messageLimit: "invalid-limit",
    }),
  };
  rawTexts.push(
    invalidShell.trpc.rawText,
    invalidShell.rest.rawText,
    invalidShell.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "workspace-shell-invalid-query",
      "INVALID_INPUT",
      invalidShell,
    ),
  );

  const leakedSentinels = collectSentinelLeaks(rawTexts, allSentinels);
  const ok =
    openApiHasSendPath &&
    openApiHasShellGetPath &&
    mcpListsSendTool &&
    mcpListsShellTool &&
    leakedSentinels.length === 0 &&
    cases.every((item) => item.matched);

  return {
    ok,
    openApiHasSendPath,
    openApiHasShellGetPath,
    mcpListsSendTool,
    mcpListsShellTool,
    cases,
    leakedSentinels,
  };
}
