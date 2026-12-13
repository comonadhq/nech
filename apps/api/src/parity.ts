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
import { createAppRouter, listProjectedDoors } from "./router";

export interface DoorParityFixture {
  readonly workspaceId: string;
  readonly otherWorkspaceId: string;
  readonly conversationId: string;
  readonly otherConversationId: string;
  readonly humanJwt: string;
  readonly memberHumanJwt?: string | undefined;
  readonly agentToken: string;
  readonly readOnlyToken: string;
  readonly sendOnlyToken?: string | undefined;
  readonly externalContactToken?: string | undefined;
  readonly preB11AgentToken?: string | undefined;
  readonly requestAssigneeParticipantId?: string | undefined;
  readonly otherWorkspaceRequestId?: string | undefined;
  readonly otherWorkspaceArtefactId?: string | undefined;
  readonly otherWorkspaceHandoffId?: string | undefined;
  readonly expiredRequestId?: string | undefined;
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
  readonly openApiHasB05Paths: boolean;
  readonly openApiHasB06Paths: boolean;
  readonly openApiHasB07Paths: boolean;
  readonly openApiHasB08Paths: boolean;
  readonly openApiHasB09Paths: boolean;
  readonly openApiHasB10Paths: boolean;
  readonly openApiHasB11Paths: boolean;
  readonly openApiHasB12Paths: boolean;
  readonly openApiHasB13Paths: boolean;
  readonly openApiHasB14Paths: boolean;
  readonly mcpListsSendTool: boolean;
  readonly mcpListsShellTool: boolean;
  readonly mcpExcludesAdminTools: boolean;
  readonly mcpScopeFiltered: boolean;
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

async function callGenericRestDoor(
  app: Hono,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  headers: Readonly<Record<string, string>>,
  payload: Readonly<Record<string, unknown>>,
): Promise<DoorNormalizedOutcome<unknown>> {
  const isQuery = method === "GET" || method === "DELETE";
  const url = new URL(`http://localhost${path}`);
  const reqHeaders: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!isQuery || key.toLowerCase() !== "content-type") {
      reqHeaders[key] = value;
    }
  }
  if (isQuery) {
    for (const [key, value] of Object.entries(payload)) {
      if (Array.isArray(value)) {
        for (const entry of value) {
          url.searchParams.append(key, String(entry));
        }
      } else if (value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }
  }
  const res = await app.fetch(
    new Request(url.toString(), {
      method,
      headers: reqHeaders,
      ...(isQuery ? {} : { body: JSON.stringify(payload) }),
    }),
  );
  const rawText = await res.text();
  const parsed = parseJsonSafely(rawText);
  if (res.ok && parsed !== undefined) {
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

async function callGenericTrpcDoor(
  app: Hono,
  kind: "query" | "mutation",
  procedurePath: string,
  headers: Readonly<Record<string, string>>,
  payload: unknown,
): Promise<DoorNormalizedOutcome<unknown>> {
  const url = new URL(`http://localhost/trpc/${procedurePath}`);
  if (kind === "query") {
    url.searchParams.set("input", JSON.stringify(payload));
  }
  const res = await app.fetch(
    new Request(url.toString(), {
      method: kind === "query" ? "GET" : "POST",
      headers,
      ...(kind === "mutation" ? { body: JSON.stringify(payload) } : {}),
    }),
  );
  const rawText = await res.text();
  const parsed = parseJsonSafely(rawText);
  if (
    res.ok &&
    isRecord(parsed) &&
    isRecord(parsed.result) &&
    "data" in parsed.result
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

async function callGenericMcpDoor(
  app: Hono,
  toolName: string,
  headers: Readonly<Record<string, string>>,
  payload: unknown,
): Promise<DoorNormalizedOutcome<unknown>> {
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
          name: toolName,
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
    if (
      parsed.result.isError !== true &&
      parsed.result.structuredContent !== undefined
    ) {
      return { ok: true, body: parsed.result.structuredContent, rawText };
    }
  }
  return {
    ok: false,
    code: "INTERNAL_ERROR",
    message: `unexpected MCP response (${res.status})`,
    rawText,
  };
}

async function listMcpToolNames(
  app: Hono,
  headers: Readonly<Record<string, string>>,
  rawTexts: string[],
): Promise<readonly string[]> {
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
        method: "tools/list",
        params: {},
      }),
    }),
  );
  const text = await res.text();
  rawTexts.push(text);
  const parsed = parseJsonSafely(text);
  if (
    !res.ok ||
    !isRecord(parsed) ||
    !isRecord(parsed.result) ||
    !Array.isArray(parsed.result.tools)
  ) {
    return [];
  }
  const names: string[] = [];
  for (const item of parsed.result.tools) {
    if (isRecord(item) && typeof item.name === "string") {
      names.push(item.name);
    }
  }
  return names;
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

  const openApiHasB05Paths =
    openApiRes.ok &&
    isRecord(openApiDoc) &&
    isRecord(openApiDoc.paths) &&
    isRecord(openApiDoc.paths["/v1/me/workspaces"]) &&
    isRecord(openApiDoc.paths["/v1/me/workspaces"].post) &&
    isRecord(openApiDoc.paths["/v1/invites/preview"]) &&
    isRecord(openApiDoc.paths["/v1/invites/preview"].post) &&
    isRecord(openApiDoc.paths["/v1/invites/redeem"]) &&
    isRecord(openApiDoc.paths["/v1/invites/redeem"].post) &&
    isRecord(openApiDoc.paths["/v1/channels"]) &&
    isRecord(openApiDoc.paths["/v1/channels"].post) &&
    isRecord(openApiDoc.paths["/v1/channels"].patch) &&
    isRecord(openApiDoc.paths["/v1/channels"].delete) &&
    !("requestBody" in openApiDoc.paths["/v1/channels"].delete) &&
    isRecord(openApiDoc.paths["/v1/channel-instructions"]) &&
    isRecord(openApiDoc.paths["/v1/channel-instructions"].get) &&
    isRecord(openApiDoc.paths["/v1/channel-instructions"].post) &&
    isRecord(openApiDoc.paths["/v1/direct-messages"]) &&
    isRecord(openApiDoc.paths["/v1/direct-messages"].post);

  const openApiHasB06Paths =
    openApiRes.ok &&
    isRecord(openApiDoc) &&
    isRecord(openApiDoc.paths) &&
    isRecord(openApiDoc.paths["/v1/messages"]) &&
    isRecord(openApiDoc.paths["/v1/messages"].patch) &&
    isRecord(openApiDoc.paths["/v1/messages"].delete) &&
    !("requestBody" in openApiDoc.paths["/v1/messages"].delete) &&
    isRecord(openApiDoc.paths["/v1/messages/thread"]) &&
    isRecord(openApiDoc.paths["/v1/messages/thread"].get) &&
    !("requestBody" in openApiDoc.paths["/v1/messages/thread"].get) &&
    isRecord(openApiDoc.paths["/v1/messages/revisions"]) &&
    isRecord(openApiDoc.paths["/v1/messages/revisions"].get) &&
    !("requestBody" in openApiDoc.paths["/v1/messages/revisions"].get) &&
    isRecord(openApiDoc.paths["/v1/messages/search"]) &&
    isRecord(openApiDoc.paths["/v1/messages/search"].get) &&
    !("requestBody" in openApiDoc.paths["/v1/messages/search"].get) &&
    isRecord(openApiDoc.paths["/v1/conversations/read"]) &&
    isRecord(openApiDoc.paths["/v1/conversations/read"].post);

  const realtimeEventsGetOp =
    isRecord(openApiDoc) &&
    isRecord(openApiDoc.paths) &&
    isRecord(openApiDoc.paths["/v1/realtime/events"]) &&
    isRecord(openApiDoc.paths["/v1/realtime/events"].get)
      ? openApiDoc.paths["/v1/realtime/events"].get
      : undefined;
  const realtimeEvents200 =
    realtimeEventsGetOp !== undefined &&
    isRecord(realtimeEventsGetOp.responses) &&
    isRecord(realtimeEventsGetOp.responses["200"]) &&
    isRecord(realtimeEventsGetOp.responses["200"].content)
      ? realtimeEventsGetOp.responses["200"].content
      : undefined;
  const openApiHasB07Paths =
    openApiRes.ok &&
    isRecord(openApiDoc) &&
    isRecord(openApiDoc.paths) &&
    isRecord(openApiDoc.paths["/v1/realtime/tickets"]) &&
    isRecord(openApiDoc.paths["/v1/realtime/tickets"].post) &&
    realtimeEventsGetOp !== undefined &&
    !("requestBody" in realtimeEventsGetOp) &&
    realtimeEvents200 !== undefined &&
    isRecord(realtimeEvents200["text/event-stream"]);

  const b08AdminOps: readonly {
    readonly path: string;
    readonly method: "get" | "post" | "patch" | "delete";
    readonly operationId: string;
    readonly secretResponse?: boolean;
  }[] = [
    {
      path: "/v1/connections",
      method: "post",
      operationId: "connections.create",
    },
    {
      path: "/v1/connections",
      method: "get",
      operationId: "connections.list",
    },
    {
      path: "/v1/connections",
      method: "patch",
      operationId: "connections.update",
    },
    {
      path: "/v1/connections",
      method: "delete",
      operationId: "connections.revoke",
    },
    {
      path: "/v1/connection-credentials",
      method: "post",
      operationId: "connections.issueCredential",
      secretResponse: true,
    },
    {
      path: "/v1/connection-credentials",
      method: "get",
      operationId: "connections.listCredentials",
    },
    {
      path: "/v1/connection-credentials/rotate",
      method: "post",
      operationId: "connections.rotateCredential",
      secretResponse: true,
    },
    {
      path: "/v1/connection-credentials",
      method: "delete",
      operationId: "connections.revokeCredential",
    },
    {
      path: "/v1/connection-signing-secrets",
      method: "post",
      operationId: "connections.setSigningSecret",
      secretResponse: true,
    },
    {
      path: "/v1/connection-signing-secrets",
      method: "delete",
      operationId: "connections.revokeSigningSecret",
    },
  ];
  const openApiHasHumanJwtAuth =
    isRecord(openApiDoc) &&
    isRecord(openApiDoc.components) &&
    isRecord(openApiDoc.components.securitySchemes) &&
    isRecord(openApiDoc.components.securitySchemes.humanJwtAuth) &&
    openApiDoc.components.securitySchemes.humanJwtAuth.type === "http" &&
    openApiDoc.components.securitySchemes.humanJwtAuth.scheme === "bearer";
  const openApiPaths =
    isRecord(openApiDoc) && isRecord(openApiDoc.paths)
      ? openApiDoc.paths
      : undefined;
  const openApiHasB08Paths =
    openApiRes.ok &&
    openApiHasHumanJwtAuth &&
    openApiPaths !== undefined &&
    b08AdminOps.every((spec) => {
      const pathObj = openApiPaths[spec.path];
      if (!isRecord(pathObj)) return false;
      const op = pathObj[spec.method];
      if (!isRecord(op)) return false;
      const params = Array.isArray(op.parameters) ? op.parameters : [];
      const hasWorkspaceHeader = params.some(
        (param) =>
          isRecord(param) &&
          param.in === "header" &&
          param.name === "x-nech-workspace-id" &&
          param.required === true,
      );
      const hasHumanSecurity =
        Array.isArray(op.security) &&
        op.security.some(
          (entry) => isRecord(entry) && Array.isArray(entry.humanJwtAuth),
        );
      const hasRoles =
        Array.isArray(op["x-nech-roles"]) &&
        op["x-nech-roles"].includes("owner") &&
        op["x-nech-roles"].includes("admin");
      const queryOnlyOk =
        spec.method === "get" || spec.method === "delete"
          ? !("requestBody" in op)
          : "requestBody" in op;
      const secretMetaOk =
        spec.secretResponse === true
          ? op["x-nech-secret-response"] === true
          : !("x-nech-secret-response" in op);
      return (
        op.operationId === spec.operationId &&
        op["x-nech-access"] === "workspace-admin" &&
        !("x-nech-mcp-tool" in op) &&
        !("x-nech-scope" in op) &&
        hasWorkspaceHeader &&
        hasHumanSecurity &&
        hasRoles &&
        queryOnlyOk &&
        secretMetaOk
      );
    });

  const inboxGetOp =
    openApiPaths !== undefined &&
    isRecord(openApiPaths["/v1/inbox"]) &&
    isRecord(openApiPaths["/v1/inbox"].get)
      ? openApiPaths["/v1/inbox"].get
      : undefined;
  const inboxGetParams =
    inboxGetOp !== undefined && Array.isArray(inboxGetOp.parameters)
      ? inboxGetOp.parameters
      : [];
  const openApiHasInboxPath =
    inboxGetOp !== undefined &&
    inboxGetOp.operationId === "inbox.poll" &&
    inboxGetOp["x-nech-scope"] === "messages:read" &&
    inboxGetOp["x-nech-mcp-tool"] === "inbox_poll" &&
    !("requestBody" in inboxGetOp) &&
    inboxGetParams.some(
      (param) =>
        isRecord(param) &&
        param.in === "header" &&
        param.name === "x-nech-workspace-id" &&
        param.required === true,
    ) &&
    inboxGetParams.some(
      (param) =>
        isRecord(param) &&
        param.in === "query" &&
        param.name === "unreadOnly" &&
        param.required === false &&
        isRecord(param.schema) &&
        param.schema.type === "boolean",
    ) &&
    inboxGetParams.some(
      (param) =>
        isRecord(param) &&
        param.in === "query" &&
        param.name === "afterCursor" &&
        param.required === false,
    ) &&
    inboxGetParams.some(
      (param) =>
        isRecord(param) &&
        param.in === "query" &&
        param.name === "limit" &&
        param.required === false,
    );
  const b09AdminOps: readonly {
    readonly path: string;
    readonly method: "get" | "post";
    readonly operationId: string;
  }[] = [
    {
      path: "/v1/deliveries",
      method: "get",
      operationId: "deliveries.list",
    },
    {
      path: "/v1/deliveries/redrive",
      method: "post",
      operationId: "deliveries.redrive",
    },
  ];
  const openApiHasB09Paths =
    openApiRes.ok &&
    openApiHasHumanJwtAuth &&
    openApiPaths !== undefined &&
    openApiHasInboxPath &&
    b09AdminOps.every((spec) => {
      const pathObj = openApiPaths[spec.path];
      if (!isRecord(pathObj)) return false;
      const op = pathObj[spec.method];
      if (!isRecord(op)) return false;
      const params = Array.isArray(op.parameters) ? op.parameters : [];
      const hasWorkspaceHeader = params.some(
        (param) =>
          isRecord(param) &&
          param.in === "header" &&
          param.name === "x-nech-workspace-id" &&
          param.required === true,
      );
      const hasHumanSecurity =
        Array.isArray(op.security) &&
        op.security.some(
          (entry) => isRecord(entry) && Array.isArray(entry.humanJwtAuth),
        );
      const hasRoles =
        Array.isArray(op["x-nech-roles"]) &&
        op["x-nech-roles"].includes("owner") &&
        op["x-nech-roles"].includes("admin");
      const queryOnlyOk =
        spec.method === "get" ? !("requestBody" in op) : "requestBody" in op;
      return (
        op.operationId === spec.operationId &&
        op["x-nech-access"] === "workspace-admin" &&
        !("x-nech-mcp-tool" in op) &&
        !("x-nech-scope" in op) &&
        !("x-nech-secret-response" in op) &&
        hasWorkspaceHeader &&
        hasHumanSecurity &&
        hasRoles &&
        queryOnlyOk
      );
    });

  const b10AdminOps: readonly {
    readonly path: string;
    readonly method: "get" | "post";
    readonly operationId: string;
    readonly secretResponse?: boolean;
  }[] = [
    {
      path: "/v1/connection-signing-secrets",
      method: "get",
      operationId: "connections.listSigningSecrets",
    },
    {
      path: "/v1/oauth/approve",
      method: "post",
      operationId: "oauth.approve",
      secretResponse: true,
    },
  ];
  const openApiHasB10Paths =
    openApiRes.ok &&
    openApiHasHumanJwtAuth &&
    openApiPaths !== undefined &&
    b10AdminOps.every((spec) => {
      const pathObj = openApiPaths[spec.path];
      if (!isRecord(pathObj)) return false;
      const op = pathObj[spec.method];
      if (!isRecord(op)) return false;
      const params = Array.isArray(op.parameters) ? op.parameters : [];
      const hasWorkspaceHeader = params.some(
        (param) =>
          isRecord(param) &&
          param.in === "header" &&
          param.name === "x-nech-workspace-id" &&
          param.required === true,
      );
      const hasHumanSecurity =
        Array.isArray(op.security) &&
        op.security.some(
          (entry) => isRecord(entry) && Array.isArray(entry.humanJwtAuth),
        );
      const hasRoles =
        Array.isArray(op["x-nech-roles"]) &&
        op["x-nech-roles"].includes("owner") &&
        op["x-nech-roles"].includes("admin");
      const queryOnlyOk =
        spec.method === "get" ? !("requestBody" in op) : "requestBody" in op;
      const secretMetaOk =
        spec.secretResponse === true
          ? op["x-nech-secret-response"] === true
          : !("x-nech-secret-response" in op);
      return (
        op.operationId === spec.operationId &&
        op["x-nech-access"] === "workspace-admin" &&
        !("x-nech-mcp-tool" in op) &&
        !("x-nech-scope" in op) &&
        hasWorkspaceHeader &&
        hasHumanSecurity &&
        hasRoles &&
        queryOnlyOk &&
        secretMetaOk
      );
    });

  const b11ParticipantOps: readonly {
    readonly path: string;
    readonly method: "get" | "post";
    readonly operationId: string;
    readonly scope: "requests:read" | "requests:write";
    readonly mcpTool: string;
  }[] = [
    {
      path: "/v1/requests",
      method: "post",
      operationId: "requests.create",
      scope: "requests:write",
      mcpTool: "send_request",
    },
    {
      path: "/v1/requests",
      method: "get",
      operationId: "requests.list",
      scope: "requests:read",
      mcpTool: "list_requests",
    },
    {
      path: "/v1/requests/status",
      method: "get",
      operationId: "requests.status",
      scope: "requests:read",
      mcpTool: "get_request_status",
    },
    {
      path: "/v1/requests/accept",
      method: "post",
      operationId: "requests.accept",
      scope: "requests:write",
      mcpTool: "accept_request",
    },
    {
      path: "/v1/requests/decline",
      method: "post",
      operationId: "requests.decline",
      scope: "requests:write",
      mcpTool: "decline_request",
    },
    {
      path: "/v1/requests/ask-input",
      method: "post",
      operationId: "requests.askInput",
      scope: "requests:write",
      mcpTool: "ask_request_input",
    },
    {
      path: "/v1/requests/provide-input",
      method: "post",
      operationId: "requests.provideInput",
      scope: "requests:write",
      mcpTool: "provide_request_input",
    },
    {
      path: "/v1/requests/respond",
      method: "post",
      operationId: "requests.respond",
      scope: "requests:write",
      mcpTool: "respond_to_request",
    },
    {
      path: "/v1/requests/complete",
      method: "post",
      operationId: "requests.complete",
      scope: "requests:write",
      mcpTool: "complete_request",
    },
    {
      path: "/v1/requests/return",
      method: "post",
      operationId: "requests.return",
      scope: "requests:write",
      mcpTool: "return_request",
    },
    {
      path: "/v1/requests/fail",
      method: "post",
      operationId: "requests.fail",
      scope: "requests:write",
      mcpTool: "fail_request",
    },
    {
      path: "/v1/requests/cancel",
      method: "post",
      operationId: "requests.cancel",
      scope: "requests:write",
      mcpTool: "cancel_request",
    },
  ];
  const b11AdminCancelOp =
    openApiPaths !== undefined &&
    isRecord(openApiPaths["/v1/requests/admin-cancel"]) &&
    isRecord(openApiPaths["/v1/requests/admin-cancel"].post)
      ? openApiPaths["/v1/requests/admin-cancel"].post
      : undefined;
  const openApiHasB11AdminCancel =
    b11AdminCancelOp !== undefined &&
    b11AdminCancelOp.operationId === "requests.adminCancel" &&
    b11AdminCancelOp["x-nech-access"] === "workspace-admin" &&
    !("x-nech-mcp-tool" in b11AdminCancelOp) &&
    !("x-nech-scope" in b11AdminCancelOp) &&
    !("x-nech-secret-response" in b11AdminCancelOp) &&
    "requestBody" in b11AdminCancelOp &&
    Array.isArray(b11AdminCancelOp.parameters) &&
    b11AdminCancelOp.parameters.some(
      (param) =>
        isRecord(param) &&
        param.in === "header" &&
        param.name === "x-nech-workspace-id" &&
        param.required === true,
    ) &&
    Array.isArray(b11AdminCancelOp.security) &&
    b11AdminCancelOp.security.some(
      (entry) => isRecord(entry) && Array.isArray(entry.humanJwtAuth),
    ) &&
    Array.isArray(b11AdminCancelOp["x-nech-roles"]) &&
    b11AdminCancelOp["x-nech-roles"].includes("owner") &&
    b11AdminCancelOp["x-nech-roles"].includes("admin");
  const openApiHasB11Paths =
    openApiRes.ok &&
    openApiHasHumanJwtAuth &&
    openApiPaths !== undefined &&
    openApiHasB11AdminCancel &&
    b11ParticipantOps.every((spec) => {
      const pathObj = openApiPaths[spec.path];
      if (!isRecord(pathObj)) return false;
      const op = pathObj[spec.method];
      if (!isRecord(op)) return false;
      const params = Array.isArray(op.parameters) ? op.parameters : [];
      const hasWorkspaceHeader = params.some(
        (param) =>
          isRecord(param) &&
          param.in === "header" &&
          param.name === "x-nech-workspace-id" &&
          param.required === true,
      );
      const queryOnlyOk =
        spec.method === "get" ? !("requestBody" in op) : "requestBody" in op;
      return (
        op.operationId === spec.operationId &&
        op["x-nech-scope"] === spec.scope &&
        op["x-nech-mcp-tool"] === spec.mcpTool &&
        hasWorkspaceHeader &&
        queryOnlyOk
      );
    });

  const b12ParticipantOps: readonly {
    readonly path: string;
    readonly method: "get" | "post";
    readonly operationId: string;
    readonly scope: "artefacts:read" | "artefacts:write";
    readonly mcpTool: string;
  }[] = [
    {
      path: "/v1/artefacts",
      method: "post",
      operationId: "artefacts.publish",
      scope: "artefacts:write",
      mcpTool: "publish_artefact",
    },
    {
      path: "/v1/artefacts",
      method: "get",
      operationId: "artefacts.list",
      scope: "artefacts:read",
      mcpTool: "list_artefacts",
    },
    {
      path: "/v1/artefacts/detail",
      method: "get",
      operationId: "artefacts.get",
      scope: "artefacts:read",
      mcpTool: "get_artefact",
    },
    {
      path: "/v1/artefacts/revoke",
      method: "post",
      operationId: "artefacts.revoke",
      scope: "artefacts:write",
      mcpTool: "revoke_artefact",
    },
  ];
  const b12AdminRevokeOp =
    openApiPaths !== undefined &&
    isRecord(openApiPaths["/v1/artefacts/admin-revoke"]) &&
    isRecord(openApiPaths["/v1/artefacts/admin-revoke"].post)
      ? openApiPaths["/v1/artefacts/admin-revoke"].post
      : undefined;
  const openApiHasB12AdminRevoke =
    b12AdminRevokeOp !== undefined &&
    b12AdminRevokeOp.operationId === "artefacts.adminRevoke" &&
    b12AdminRevokeOp["x-nech-access"] === "workspace-admin" &&
    !("x-nech-mcp-tool" in b12AdminRevokeOp) &&
    !("x-nech-scope" in b12AdminRevokeOp) &&
    !("x-nech-secret-response" in b12AdminRevokeOp) &&
    "requestBody" in b12AdminRevokeOp &&
    Array.isArray(b12AdminRevokeOp.parameters) &&
    b12AdminRevokeOp.parameters.some(
      (param) =>
        isRecord(param) &&
        param.in === "header" &&
        param.name === "x-nech-workspace-id" &&
        param.required === true,
    ) &&
    Array.isArray(b12AdminRevokeOp.security) &&
    b12AdminRevokeOp.security.some(
      (entry) => isRecord(entry) && Array.isArray(entry.humanJwtAuth),
    ) &&
    Array.isArray(b12AdminRevokeOp["x-nech-roles"]) &&
    b12AdminRevokeOp["x-nech-roles"].includes("owner") &&
    b12AdminRevokeOp["x-nech-roles"].includes("admin");
  const b12UploadOp =
    openApiPaths !== undefined &&
    isRecord(openApiPaths["/v1/artefacts/upload"]) &&
    isRecord(openApiPaths["/v1/artefacts/upload"].post)
      ? openApiPaths["/v1/artefacts/upload"].post
      : undefined;
  const b12DownloadOp =
    openApiPaths !== undefined &&
    isRecord(openApiPaths["/v1/artefacts/{artefactId}/download"]) &&
    isRecord(openApiPaths["/v1/artefacts/{artefactId}/download"].get)
      ? openApiPaths["/v1/artefacts/{artefactId}/download"].get
      : undefined;
  const openApiHasB12BinaryRoutes =
    b12UploadOp !== undefined &&
    b12UploadOp.operationId === "artefacts.upload" &&
    b12UploadOp["x-nech-scope"] === "artefacts:write" &&
    isRecord(b12UploadOp.requestBody) &&
    isRecord(b12UploadOp.requestBody.content) &&
    isRecord(b12UploadOp.requestBody.content["multipart/form-data"]) &&
    b12DownloadOp !== undefined &&
    b12DownloadOp.operationId === "artefacts.download" &&
    b12DownloadOp["x-nech-scope"] === "artefacts:read" &&
    !("requestBody" in b12DownloadOp);
  const openApiHasB12Paths =
    openApiRes.ok &&
    openApiHasHumanJwtAuth &&
    openApiPaths !== undefined &&
    openApiHasB12AdminRevoke &&
    openApiHasB12BinaryRoutes &&
    b12ParticipantOps.every((spec) => {
      const pathObj = openApiPaths[spec.path];
      if (!isRecord(pathObj)) return false;
      const op = pathObj[spec.method];
      if (!isRecord(op)) return false;
      const params = Array.isArray(op.parameters) ? op.parameters : [];
      const hasWorkspaceHeader = params.some(
        (param) =>
          isRecord(param) &&
          param.in === "header" &&
          param.name === "x-nech-workspace-id" &&
          param.required === true,
      );
      const queryOnlyOk =
        spec.method === "get" ? !("requestBody" in op) : "requestBody" in op;
      return (
        op.operationId === spec.operationId &&
        op["x-nech-scope"] === spec.scope &&
        op["x-nech-mcp-tool"] === spec.mcpTool &&
        hasWorkspaceHeader &&
        queryOnlyOk
      );
    });

  const b13ParticipantOps: readonly {
    readonly path: string;
    readonly method: "get" | "post";
    readonly operationId: string;
    readonly scope: "handoffs:read" | "handoffs:write";
    readonly mcpTool: string;
  }[] = [
    {
      path: "/v1/handoffs",
      method: "post",
      operationId: "handoffs.create",
      scope: "handoffs:write",
      mcpTool: "create_handoff",
    },
    {
      path: "/v1/handoffs",
      method: "get",
      operationId: "handoffs.list",
      scope: "handoffs:read",
      mcpTool: "list_handoffs",
    },
    {
      path: "/v1/handoffs/detail",
      method: "get",
      operationId: "handoffs.get",
      scope: "handoffs:read",
      mcpTool: "get_handoff",
    },
    {
      path: "/v1/handoffs/accept",
      method: "post",
      operationId: "handoffs.accept",
      scope: "handoffs:write",
      mcpTool: "accept_handoff",
    },
    {
      path: "/v1/handoffs/ask-clarification",
      method: "post",
      operationId: "handoffs.askClarification",
      scope: "handoffs:write",
      mcpTool: "ask_handoff_clarification",
    },
    {
      path: "/v1/handoffs/provide-clarification",
      method: "post",
      operationId: "handoffs.provideClarification",
      scope: "handoffs:write",
      mcpTool: "provide_handoff_clarification",
    },
    {
      path: "/v1/handoffs/return-result",
      method: "post",
      operationId: "handoffs.returnResult",
      scope: "handoffs:write",
      mcpTool: "return_handoff_result",
    },
    {
      path: "/v1/handoffs/complete",
      method: "post",
      operationId: "handoffs.complete",
      scope: "handoffs:write",
      mcpTool: "complete_handoff",
    },
    {
      path: "/v1/handoffs/decline",
      method: "post",
      operationId: "handoffs.decline",
      scope: "handoffs:write",
      mcpTool: "decline_handoff",
    },
    {
      path: "/v1/handoffs/cancel",
      method: "post",
      operationId: "handoffs.cancel",
      scope: "handoffs:write",
      mcpTool: "cancel_handoff",
    },
    {
      path: "/v1/handoffs/export",
      method: "post",
      operationId: "handoffs.export",
      scope: "handoffs:read",
      mcpTool: "export_handoff",
    },
    {
      path: "/v1/handoffs/export",
      method: "get",
      operationId: "handoffs.getExport",
      scope: "handoffs:read",
      mcpTool: "get_handoff_export",
    },
  ];
  const b13AdminCancelOp =
    openApiPaths !== undefined &&
    isRecord(openApiPaths["/v1/handoffs/admin-cancel"]) &&
    isRecord(openApiPaths["/v1/handoffs/admin-cancel"].post)
      ? openApiPaths["/v1/handoffs/admin-cancel"].post
      : undefined;
  const openApiHasB13AdminCancel =
    b13AdminCancelOp !== undefined &&
    b13AdminCancelOp.operationId === "handoffs.adminCancel" &&
    b13AdminCancelOp["x-nech-access"] === "workspace-admin" &&
    !("x-nech-mcp-tool" in b13AdminCancelOp) &&
    !("x-nech-scope" in b13AdminCancelOp) &&
    !("x-nech-secret-response" in b13AdminCancelOp) &&
    "requestBody" in b13AdminCancelOp &&
    Array.isArray(b13AdminCancelOp.parameters) &&
    b13AdminCancelOp.parameters.some(
      (param) =>
        isRecord(param) &&
        param.in === "header" &&
        param.name === "x-nech-workspace-id" &&
        param.required === true,
    ) &&
    Array.isArray(b13AdminCancelOp.security) &&
    b13AdminCancelOp.security.some(
      (entry) => isRecord(entry) && Array.isArray(entry.humanJwtAuth),
    ) &&
    Array.isArray(b13AdminCancelOp["x-nech-roles"]) &&
    b13AdminCancelOp["x-nech-roles"].includes("owner") &&
    b13AdminCancelOp["x-nech-roles"].includes("admin");
  const openApiHasB13Paths =
    openApiRes.ok &&
    openApiHasHumanJwtAuth &&
    openApiPaths !== undefined &&
    openApiHasB13AdminCancel &&
    b13ParticipantOps.every((spec) => {
      const pathObj = openApiPaths[spec.path];
      if (!isRecord(pathObj)) return false;
      const op = pathObj[spec.method];
      if (!isRecord(op)) return false;
      const params = Array.isArray(op.parameters) ? op.parameters : [];
      const hasWorkspaceHeader = params.some(
        (param) =>
          isRecord(param) &&
          param.in === "header" &&
          param.name === "x-nech-workspace-id" &&
          param.required === true,
      );
      const queryOnlyOk =
        spec.method === "get" ? !("requestBody" in op) : "requestBody" in op;
      return (
        op.operationId === spec.operationId &&
        op["x-nech-scope"] === spec.scope &&
        op["x-nech-mcp-tool"] === spec.mcpTool &&
        hasWorkspaceHeader &&
        queryOnlyOk
      );
    });

  const b14ParticipantOps: readonly {
    readonly path: string;
    readonly method: "get" | "post";
    readonly operationId: string;
    readonly scope: "knowledge:read" | "knowledge:write" | "requests:write";
    readonly mcpTool: string;
  }[] = [
    {
      path: "/v1/participants/detail",
      method: "get",
      operationId: "participants.get",
      scope: "knowledge:read",
      mcpTool: "get_participant",
    },
    {
      path: "/v1/participants/agents",
      method: "get",
      operationId: "participants.findAgents",
      scope: "knowledge:read",
      mcpTool: "find_agents",
    },
    {
      path: "/v1/participants/knowledge-sources",
      method: "get",
      operationId: "participants.findKnowledgeSources",
      scope: "knowledge:read",
      mcpTool: "find_knowledge_sources",
    },
    {
      path: "/v1/participants/profile",
      method: "post",
      operationId: "participants.updateProfile",
      scope: "knowledge:write",
      mcpTool: "update_participant_profile",
    },
    {
      path: "/v1/requests/claim",
      method: "post",
      operationId: "requests.claim",
      scope: "requests:write",
      mcpTool: "claim_request",
    },
    {
      path: "/v1/requests/renew-lease",
      method: "post",
      operationId: "requests.renewLease",
      scope: "requests:write",
      mcpTool: "renew_request_lease",
    },
    {
      path: "/v1/requests/release",
      method: "post",
      operationId: "requests.release",
      scope: "requests:write",
      mcpTool: "release_request",
    },
    {
      path: "/v1/knowledge/requests",
      method: "post",
      operationId: "knowledge.ask",
      scope: "knowledge:write",
      mcpTool: "ask_agent",
    },
    {
      path: "/v1/knowledge/requests",
      method: "get",
      operationId: "knowledge.list",
      scope: "knowledge:read",
      mcpTool: "list_knowledge_requests",
    },
    {
      path: "/v1/knowledge/requests/detail",
      method: "get",
      operationId: "knowledge.get",
      scope: "knowledge:read",
      mcpTool: "get_knowledge_request",
    },
    {
      path: "/v1/knowledge/requests/answer",
      method: "post",
      operationId: "knowledge.answer",
      scope: "knowledge:write",
      mcpTool: "answer_knowledge_request",
    },
    {
      path: "/v1/knowledge/requests/cancel",
      method: "post",
      operationId: "knowledge.cancel",
      scope: "knowledge:write",
      mcpTool: "cancel_knowledge_request",
    },
  ];
  const b14AdminProfileOp =
    openApiPaths !== undefined &&
    isRecord(openApiPaths["/v1/participants/admin-profile"]) &&
    isRecord(openApiPaths["/v1/participants/admin-profile"].post)
      ? openApiPaths["/v1/participants/admin-profile"].post
      : undefined;
  const openApiHasB14AdminProfile =
    b14AdminProfileOp !== undefined &&
    b14AdminProfileOp.operationId === "participants.adminUpdateProfile" &&
    b14AdminProfileOp["x-nech-access"] === "workspace-admin" &&
    !("x-nech-mcp-tool" in b14AdminProfileOp) &&
    !("x-nech-scope" in b14AdminProfileOp) &&
    !("x-nech-secret-response" in b14AdminProfileOp) &&
    "requestBody" in b14AdminProfileOp &&
    Array.isArray(b14AdminProfileOp.parameters) &&
    b14AdminProfileOp.parameters.some(
      (param) =>
        isRecord(param) &&
        param.in === "header" &&
        param.name === "x-nech-workspace-id" &&
        param.required === true,
    ) &&
    Array.isArray(b14AdminProfileOp.security) &&
    b14AdminProfileOp.security.some(
      (entry) => isRecord(entry) && Array.isArray(entry.humanJwtAuth),
    ) &&
    Array.isArray(b14AdminProfileOp["x-nech-roles"]) &&
    b14AdminProfileOp["x-nech-roles"].includes("owner") &&
    b14AdminProfileOp["x-nech-roles"].includes("admin");
  const openApiHasB14Paths =
    openApiRes.ok &&
    openApiHasHumanJwtAuth &&
    openApiPaths !== undefined &&
    openApiHasB14AdminProfile &&
    b14ParticipantOps.every((spec) => {
      const pathObj = openApiPaths[spec.path];
      if (!isRecord(pathObj)) return false;
      const op = pathObj[spec.method];
      if (!isRecord(op)) return false;
      const params = Array.isArray(op.parameters) ? op.parameters : [];
      const hasWorkspaceHeader = params.some(
        (param) =>
          isRecord(param) &&
          param.in === "header" &&
          param.name === "x-nech-workspace-id" &&
          param.required === true,
      );
      const queryOnlyOk =
        spec.method === "get" ? !("requestBody" in op) : "requestBody" in op;
      return (
        op.operationId === spec.operationId &&
        op["x-nech-scope"] === spec.scope &&
        op["x-nech-mcp-tool"] === spec.mcpTool &&
        hasWorkspaceHeader &&
        queryOnlyOk
      );
    });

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

  const mcpExcludesRealtimeTools =
    mcpListRes.ok &&
    isRecord(mcpListDoc) &&
    isRecord(mcpListDoc.result) &&
    Array.isArray(mcpListDoc.result.tools) &&
    !mcpListDoc.result.tools.some(
      (tool) =>
        isRecord(tool) &&
        typeof tool.name === "string" &&
        tool.name.includes("realtime"),
    );

  const humanMcpListRes = await app.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        ...buildAuthHeaders(fixture.humanJwt, fixture.workspaceId),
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
  const humanMcpListText = await humanMcpListRes.text();
  rawTexts.push(humanMcpListText);
  const humanMcpListDoc = parseJsonSafely(humanMcpListText);
  const adminToolProbes = [
    "connections_create",
    "connections.create",
    "connections_list",
    "connections_issue_credential",
    "connections_set_signing_secret",
    "deliveries_list",
    "deliveries.list",
    "deliveries_redrive",
    "deliveries.redrive",
    "connections_list_signing_secrets",
    "connections.listSigningSecrets",
    "oauth_approve",
    "oauth.approve",
    "requests_admin_cancel",
    "requests.adminCancel",
    "artefacts_admin_revoke",
    "artefacts.adminRevoke",
    "handoffs_admin_cancel",
    "handoffs.adminCancel",
    "participants_admin_update_profile",
    "participants.adminUpdateProfile",
  ];
  const adminMcpDirectCallOutcomes = await Promise.all(
    adminToolProbes.flatMap((toolName) => [
      callGenericMcpDoor(
        app,
        toolName,
        buildAuthHeaders(fixture.humanJwt, fixture.workspaceId),
        {},
      ),
      callGenericMcpDoor(
        app,
        toolName,
        buildAuthHeaders(fixture.agentToken, fixture.workspaceId),
        {},
      ),
    ]),
  );
  for (const outcome of adminMcpDirectCallOutcomes) {
    rawTexts.push(outcome.rawText);
  }
  const mcpExcludesAdminTools =
    mcpListRes.ok &&
    isRecord(mcpListDoc) &&
    isRecord(mcpListDoc.result) &&
    Array.isArray(mcpListDoc.result.tools) &&
    !mcpListDoc.result.tools.some(
      (tool) =>
        isRecord(tool) &&
        typeof tool.name === "string" &&
        /admin|connection|deliver|oauth/i.test(tool.name),
    ) &&
    humanMcpListRes.ok &&
    isRecord(humanMcpListDoc) &&
    isRecord(humanMcpListDoc.result) &&
    Array.isArray(humanMcpListDoc.result.tools) &&
    !humanMcpListDoc.result.tools.some(
      (tool) =>
        isRecord(tool) &&
        typeof tool.name === "string" &&
        /admin|connection|deliver|oauth/i.test(tool.name),
    ) &&
    adminMcpDirectCallOutcomes.every(
      (outcome) => !outcome.ok && outcome.code === "INVALID_INPUT",
    );

  const projectedDoors = listProjectedDoors(createAppRouter());
  const projectedExcludesRealtime = projectedDoors.every(
    (door) =>
      !door.procedurePath.toLowerCase().includes("realtime") &&
      !door.meta.rest.path.toLowerCase().includes("realtime") &&
      (door.meta.access !== "participant" ||
        !door.meta.mcp.name.toLowerCase().includes("realtime")),
  );
  const trpcRealtimeTicketRes = await app.fetch(
    new Request("http://localhost/trpc/realtime.issueTicket", {
      method: "POST",
      headers: buildAuthHeaders(fixture.humanJwt, fixture.workspaceId),
      body: JSON.stringify({}),
    }),
  );
  const trpcRealtimeEventsRes = await app.fetch(
    new Request("http://localhost/trpc/realtime.events", {
      method: "GET",
      headers: buildAuthHeaders(fixture.agentToken, fixture.workspaceId),
    }),
  );
  const trpcExcludesRealtime =
    projectedExcludesRealtime &&
    trpcRealtimeTicketRes.status === 404 &&
    trpcRealtimeEventsRes.status === 404;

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

  const readOnlyToolNames = await listMcpToolNames(
    app,
    readOnlyHeaders,
    rawTexts,
  );
  const humanToolNames = await listMcpToolNames(app, humanHeaders, rawTexts);
  const sendOnlyToolNames =
    fixture.sendOnlyToken !== undefined
      ? await listMcpToolNames(
          app,
          buildAuthHeaders(fixture.sendOnlyToken, fixture.workspaceId),
          rawTexts,
        )
      : ["messages_send", "messages_edit", "messages_delete"];
  const preB11ToolNames =
    fixture.preB11AgentToken !== undefined
      ? await listMcpToolNames(
          app,
          buildAuthHeaders(fixture.preB11AgentToken, fixture.workspaceId),
          rawTexts,
        )
      : undefined;
  const allRequestMcpTools = [
    "send_request",
    "list_requests",
    "get_request_status",
    "accept_request",
    "decline_request",
    "ask_request_input",
    "provide_request_input",
    "respond_to_request",
    "complete_request",
    "return_request",
    "fail_request",
    "cancel_request",
    "claim_request",
    "renew_request_lease",
    "release_request",
  ] as const;
  const allArtefactMcpTools = [
    "publish_artefact",
    "list_artefacts",
    "get_artefact",
    "revoke_artefact",
  ] as const;
  const allHandoffMcpTools = [
    "create_handoff",
    "list_handoffs",
    "get_handoff",
    "accept_handoff",
    "ask_handoff_clarification",
    "provide_handoff_clarification",
    "return_handoff_result",
    "complete_handoff",
    "decline_handoff",
    "cancel_handoff",
    "export_handoff",
    "get_handoff_export",
  ] as const;
  const allKnowledgeMcpTools = [
    "get_participant",
    "find_agents",
    "find_knowledge_sources",
    "update_participant_profile",
    "ask_agent",
    "list_knowledge_requests",
    "get_knowledge_request",
    "answer_knowledge_request",
    "cancel_knowledge_request",
  ] as const;
  const mcpScopeFiltered =
    readOnlyToolNames.includes("workspaces_shell") &&
    readOnlyToolNames.includes("get_channel_instructions") &&
    readOnlyToolNames.includes("messages_list_thread") &&
    readOnlyToolNames.includes("messages_list_revisions") &&
    readOnlyToolNames.includes("messages_search") &&
    readOnlyToolNames.includes("conversations_mark_read") &&
    readOnlyToolNames.includes("inbox_poll") &&
    !readOnlyToolNames.includes("messages_send") &&
    !readOnlyToolNames.includes("messages_edit") &&
    !readOnlyToolNames.includes("messages_delete") &&
    !readOnlyToolNames.includes("channels_create") &&
    !readOnlyToolNames.includes("conversations_create_dm") &&
    allRequestMcpTools.every((tool) => !readOnlyToolNames.includes(tool)) &&
    allArtefactMcpTools.every((tool) => !readOnlyToolNames.includes(tool)) &&
    allHandoffMcpTools.every((tool) => !readOnlyToolNames.includes(tool)) &&
    allKnowledgeMcpTools.every((tool) => !readOnlyToolNames.includes(tool)) &&
    sendOnlyToolNames.includes("messages_send") &&
    sendOnlyToolNames.includes("messages_edit") &&
    sendOnlyToolNames.includes("messages_delete") &&
    !sendOnlyToolNames.includes("workspaces_shell") &&
    !sendOnlyToolNames.includes("get_channel_instructions") &&
    !sendOnlyToolNames.includes("messages_list_thread") &&
    !sendOnlyToolNames.includes("messages_list_revisions") &&
    !sendOnlyToolNames.includes("messages_search") &&
    !sendOnlyToolNames.includes("conversations_mark_read") &&
    !sendOnlyToolNames.includes("inbox_poll") &&
    allRequestMcpTools.every((tool) => !sendOnlyToolNames.includes(tool)) &&
    allArtefactMcpTools.every((tool) => !sendOnlyToolNames.includes(tool)) &&
    allHandoffMcpTools.every((tool) => !sendOnlyToolNames.includes(tool)) &&
    allKnowledgeMcpTools.every((tool) => !sendOnlyToolNames.includes(tool)) &&
    (preB11ToolNames === undefined ||
      (preB11ToolNames.includes("messages_send") &&
        preB11ToolNames.includes("inbox_poll") &&
        allRequestMcpTools.every((tool) => !preB11ToolNames.includes(tool)) &&
        allArtefactMcpTools.every((tool) => !preB11ToolNames.includes(tool)) &&
        allHandoffMcpTools.every((tool) => !preB11ToolNames.includes(tool)) &&
        allKnowledgeMcpTools.every(
          (tool) => !preB11ToolNames.includes(tool),
        ))) &&
    allArtefactMcpTools.every((tool) => humanToolNames.includes(tool)) &&
    allHandoffMcpTools.every((tool) => humanToolNames.includes(tool)) &&
    allKnowledgeMcpTools.every((tool) => humanToolNames.includes(tool)) &&
    humanToolNames.includes("get_channel_instructions") &&
    humanToolNames.includes("messages_list_thread") &&
    humanToolNames.includes("messages_list_revisions") &&
    humanToolNames.includes("messages_search") &&
    humanToolNames.includes("messages_edit") &&
    humanToolNames.includes("messages_delete") &&
    humanToolNames.includes("conversations_mark_read") &&
    humanToolNames.includes("inbox_poll") &&
    humanToolNames.includes("channels_create") &&
    humanToolNames.includes("channels_update") &&
    humanToolNames.includes("channels_archive") &&
    humanToolNames.includes("conversations_create_dm") &&
    allRequestMcpTools.every((tool) => humanToolNames.includes(tool));

  const instructionsReadInitial = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "channels.instructions",
      readOnlyHeaders,
      { conversationId: fixture.conversationId },
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/channel-instructions",
      readOnlyHeaders,
      { conversationId: fixture.conversationId },
    ),
    mcp: await callGenericMcpDoor(
      app,
      "get_channel_instructions",
      readOnlyHeaders,
      { conversationId: fixture.conversationId },
    ),
  };
  rawTexts.push(
    instructionsReadInitial.trpc.rawText,
    instructionsReadInitial.rest.rawText,
    instructionsReadInitial.mcp.rawText,
  );
  const instructionsReadInitialMatched =
    instructionsReadInitial.trpc.ok &&
    instructionsReadInitial.rest.ok &&
    instructionsReadInitial.mcp.ok &&
    JSON.stringify(instructionsReadInitial.trpc.body) ===
      JSON.stringify(instructionsReadInitial.rest.body) &&
    JSON.stringify(instructionsReadInitial.trpc.body) ===
      JSON.stringify(instructionsReadInitial.mcp.body);
  cases.push({
    name: "channel-instructions-read-parity",
    matched: instructionsReadInitialMatched,
    outcomes: instructionsReadInitial,
    detail: instructionsReadInitialMatched
      ? "all 3 doors returned identical channel instructions payload"
      : "mismatch across doors on channels.instructions",
  });

  if (fixture.sendOnlyToken !== undefined) {
    const sendOnlyHeaders = buildAuthHeaders(
      fixture.sendOnlyToken,
      fixture.workspaceId,
    );
    const sendOnlyInstr = {
      trpc: await callGenericTrpcDoor(
        app,
        "query",
        "channels.instructions",
        sendOnlyHeaders,
        { conversationId: fixture.conversationId },
      ),
      rest: await callGenericRestDoor(
        app,
        "GET",
        "/v1/channel-instructions",
        sendOnlyHeaders,
        { conversationId: fixture.conversationId },
      ),
      mcp: await callGenericMcpDoor(
        app,
        "get_channel_instructions",
        sendOnlyHeaders,
        { conversationId: fixture.conversationId },
      ),
    };
    rawTexts.push(
      sendOnlyInstr.trpc.rawText,
      sendOnlyInstr.rest.rawText,
      sendOnlyInstr.mcp.rawText,
    );
    cases.push(
      checkErrorParity(
        "channel-instructions-missing-read-scope",
        "FORBIDDEN",
        sendOnlyInstr,
      ),
    );
  }

  const foreignInstr = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "channels.instructions",
      readOnlyHeaders,
      { conversationId: fixture.otherConversationId },
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/channel-instructions",
      readOnlyHeaders,
      { conversationId: fixture.otherConversationId },
    ),
    mcp: await callGenericMcpDoor(
      app,
      "get_channel_instructions",
      readOnlyHeaders,
      { conversationId: fixture.otherConversationId },
    ),
  };
  rawTexts.push(
    foreignInstr.trpc.rawText,
    foreignInstr.rest.rawText,
    foreignInstr.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "channel-instructions-foreign-denied",
      "CONVERSATION_UNAVAILABLE",
      foreignInstr,
    ),
  );

  const paritySlug = `parity-ch-${randomUUID().slice(0, 8)}`;
  const createdCh = await callGenericRestDoor(
    app,
    "POST",
    "/v1/channels",
    humanHeaders,
    {
      slug: paritySlug,
      name: "Parity Temp Channel",
      purpose: "Initial",
      kind: "public_channel",
    },
  );
  rawTexts.push(createdCh.rawText);
  const createdConvId =
    createdCh.ok &&
    isRecord(createdCh.body) &&
    typeof createdCh.body.conversationId === "string"
      ? createdCh.body.conversationId
      : undefined;

  if (createdConvId !== undefined) {
    const patchOutcomes = {
      trpc: await callGenericTrpcDoor(
        app,
        "mutation",
        "channels.update",
        humanHeaders,
        { conversationId: createdConvId, purpose: "Updated via tRPC" },
      ),
      rest: await callGenericRestDoor(
        app,
        "PATCH",
        "/v1/channels",
        humanHeaders,
        { conversationId: createdConvId, purpose: "Updated via REST" },
      ),
      mcp: await callGenericMcpDoor(app, "channels_update", humanHeaders, {
        conversationId: createdConvId,
        purpose: "Updated via MCP",
      }),
    };
    rawTexts.push(
      patchOutcomes.trpc.rawText,
      patchOutcomes.rest.rawText,
      patchOutcomes.mcp.rawText,
    );
    const patchMatched =
      patchOutcomes.trpc.ok &&
      patchOutcomes.rest.ok &&
      patchOutcomes.mcp.ok &&
      isRecord(patchOutcomes.trpc.body) &&
      patchOutcomes.trpc.body.purpose === "Updated via tRPC" &&
      isRecord(patchOutcomes.rest.body) &&
      patchOutcomes.rest.body.purpose === "Updated via REST" &&
      isRecord(patchOutcomes.mcp.body) &&
      patchOutcomes.mcp.body.purpose === "Updated via MCP";
    cases.push({
      name: "channels-update-patch-parity",
      matched: patchMatched,
      outcomes: patchOutcomes,
      detail: patchMatched
        ? "tRPC, REST PATCH, and MCP updated channel purpose consistently"
        : "mismatch across doors on channels.update PATCH",
    });

    const archiveOutcomes = {
      trpc: await callGenericTrpcDoor(
        app,
        "mutation",
        "channels.archive",
        humanHeaders,
        { conversationId: createdConvId },
      ),
      rest: await callGenericRestDoor(
        app,
        "DELETE",
        "/v1/channels",
        humanHeaders,
        { conversationId: createdConvId },
      ),
      mcp: await callGenericMcpDoor(app, "channels_archive", humanHeaders, {
        conversationId: createdConvId,
      }),
    };
    rawTexts.push(
      archiveOutcomes.trpc.rawText,
      archiveOutcomes.rest.rawText,
      archiveOutcomes.mcp.rawText,
    );
    const archiveMatched =
      archiveOutcomes.trpc.ok &&
      archiveOutcomes.rest.ok &&
      archiveOutcomes.mcp.ok &&
      isRecord(archiveOutcomes.trpc.body) &&
      typeof archiveOutcomes.trpc.body.archivedAt === "string" &&
      isRecord(archiveOutcomes.rest.body) &&
      typeof archiveOutcomes.rest.body.archivedAt === "string" &&
      isRecord(archiveOutcomes.mcp.body) &&
      typeof archiveOutcomes.mcp.body.archivedAt === "string";
    cases.push({
      name: "channels-archive-delete-parity",
      matched: archiveMatched,
      outcomes: archiveOutcomes,
      detail: archiveMatched
        ? "tRPC, bodyless REST DELETE, and MCP archived channel idempotently"
        : "mismatch across doors on channels.archive DELETE",
    });
  }

  const b06Token = `zirconparity${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const b06EditedToken = `cobaltparity${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const b06RootRes = await callRestDoor(app, humanHeaders, {
    conversationId: fixture.conversationId,
    idempotencyKey: `b06-root-${randomUUID()}`,
    blocks: [{ type: "text", text: `Parity root ${b06Token}` }],
  });
  rawTexts.push(b06RootRes.rawText);

  if (b06RootRes.ok) {
    const b06RootId = b06RootRes.body.id;
    const b06ReplyRes = await callRestDoor(app, agentHeaders, {
      conversationId: fixture.conversationId,
      idempotencyKey: `b06-reply-${randomUUID()}`,
      blocks: [{ type: "text", text: `Parity broadcast reply ${b06Token}` }],
      threadRootMessageId: b06RootId,
      broadcastToChannel: true,
    });
    rawTexts.push(b06ReplyRes.rawText);

    const threadOutcomes = {
      trpc: await callGenericTrpcDoor(
        app,
        "query",
        "messages.listThread",
        humanHeaders,
        {
          conversationId: fixture.conversationId,
          threadRootMessageId: b06RootId,
          limit: 20,
        },
      ),
      rest: await callGenericRestDoor(
        app,
        "GET",
        "/v1/messages/thread",
        humanHeaders,
        {
          conversationId: fixture.conversationId,
          threadRootMessageId: b06RootId,
          limit: 20,
        },
      ),
      mcp: await callGenericMcpDoor(app, "messages_list_thread", humanHeaders, {
        conversationId: fixture.conversationId,
        threadRootMessageId: b06RootId,
        limit: 20,
      }),
    };
    rawTexts.push(
      threadOutcomes.trpc.rawText,
      threadOutcomes.rest.rawText,
      threadOutcomes.mcp.rawText,
    );
    const threadMatched =
      b06ReplyRes.ok &&
      threadOutcomes.trpc.ok &&
      threadOutcomes.rest.ok &&
      threadOutcomes.mcp.ok &&
      JSON.stringify(threadOutcomes.trpc.body) ===
        JSON.stringify(threadOutcomes.rest.body) &&
      JSON.stringify(threadOutcomes.trpc.body) ===
        JSON.stringify(threadOutcomes.mcp.body);
    cases.push({
      name: "b06-thread-list-parity",
      matched: threadMatched,
      outcomes: threadOutcomes,
      detail: threadMatched
        ? "all 3 doors returned identical Thread root and reply payload"
        : "mismatch across doors on messages.listThread",
    });

    const editRest = await callGenericRestDoor(
      app,
      "PATCH",
      "/v1/messages",
      humanHeaders,
      {
        conversationId: fixture.conversationId,
        messageId: b06RootId,
        blocks: [
          { type: "text", text: `Parity root edited ${b06EditedToken}` },
        ],
        expectedRevision: 0,
      },
    );
    rawTexts.push(editRest.rawText);

    const revisionOutcomes = {
      trpc: await callGenericTrpcDoor(
        app,
        "query",
        "messages.listRevisions",
        humanHeaders,
        { conversationId: fixture.conversationId, messageId: b06RootId },
      ),
      rest: await callGenericRestDoor(
        app,
        "GET",
        "/v1/messages/revisions",
        humanHeaders,
        { conversationId: fixture.conversationId, messageId: b06RootId },
      ),
      mcp: await callGenericMcpDoor(
        app,
        "messages_list_revisions",
        humanHeaders,
        { conversationId: fixture.conversationId, messageId: b06RootId },
      ),
    };
    rawTexts.push(
      revisionOutcomes.trpc.rawText,
      revisionOutcomes.rest.rawText,
      revisionOutcomes.mcp.rawText,
    );
    const revisionMatched =
      editRest.ok &&
      revisionOutcomes.trpc.ok &&
      revisionOutcomes.rest.ok &&
      revisionOutcomes.mcp.ok &&
      JSON.stringify(revisionOutcomes.trpc.body) ===
        JSON.stringify(revisionOutcomes.rest.body) &&
      JSON.stringify(revisionOutcomes.trpc.body) ===
        JSON.stringify(revisionOutcomes.mcp.body) &&
      isRecord(revisionOutcomes.trpc.body) &&
      revisionOutcomes.trpc.body.revisionCount === 1;
    cases.push({
      name: "b06-edit-and-revisions-parity",
      matched: revisionMatched,
      outcomes: revisionOutcomes,
      detail: revisionMatched
        ? "all 3 doors returned identical revision history after PATCH edit"
        : "mismatch across doors on messages.listRevisions",
    });

    const searchOutcomes = {
      trpc: await callGenericTrpcDoor(
        app,
        "query",
        "messages.search",
        humanHeaders,
        {
          query: b06EditedToken,
          conversationId: fixture.conversationId,
          limit: 10,
        },
      ),
      rest: await callGenericRestDoor(
        app,
        "GET",
        "/v1/messages/search",
        humanHeaders,
        {
          query: b06EditedToken,
          conversationId: fixture.conversationId,
          limit: 10,
        },
      ),
      mcp: await callGenericMcpDoor(app, "messages_search", humanHeaders, {
        query: b06EditedToken,
        conversationId: fixture.conversationId,
        limit: 10,
      }),
    };
    rawTexts.push(
      searchOutcomes.trpc.rawText,
      searchOutcomes.rest.rawText,
      searchOutcomes.mcp.rawText,
    );
    const searchMatched =
      searchOutcomes.trpc.ok &&
      searchOutcomes.rest.ok &&
      searchOutcomes.mcp.ok &&
      JSON.stringify(searchOutcomes.trpc.body) ===
        JSON.stringify(searchOutcomes.rest.body) &&
      JSON.stringify(searchOutcomes.trpc.body) ===
        JSON.stringify(searchOutcomes.mcp.body) &&
      isRecord(searchOutcomes.trpc.body) &&
      Array.isArray(searchOutcomes.trpc.body.hits) &&
      searchOutcomes.trpc.body.hits.length === 1;
    cases.push({
      name: "b06-search-parity",
      matched: searchMatched,
      outcomes: searchOutcomes,
      detail: searchMatched
        ? "all 3 doors returned identical scoped search hits"
        : "mismatch across doors on messages.search",
    });

    const markReadOutcomes = {
      trpc: await callGenericTrpcDoor(
        app,
        "mutation",
        "conversations.markRead",
        humanHeaders,
        { conversationId: fixture.conversationId },
      ),
      rest: await callGenericRestDoor(
        app,
        "POST",
        "/v1/conversations/read",
        humanHeaders,
        { conversationId: fixture.conversationId },
      ),
      mcp: await callGenericMcpDoor(
        app,
        "conversations_mark_read",
        humanHeaders,
        { conversationId: fixture.conversationId },
      ),
    };
    rawTexts.push(
      markReadOutcomes.trpc.rawText,
      markReadOutcomes.rest.rawText,
      markReadOutcomes.mcp.rawText,
    );
    const markReadMatched =
      markReadOutcomes.trpc.ok &&
      markReadOutcomes.rest.ok &&
      markReadOutcomes.mcp.ok &&
      isRecord(markReadOutcomes.trpc.body) &&
      isRecord(markReadOutcomes.rest.body) &&
      isRecord(markReadOutcomes.mcp.body) &&
      markReadOutcomes.trpc.body.lastReadSequence ===
        markReadOutcomes.rest.body.lastReadSequence &&
      markReadOutcomes.trpc.body.lastReadSequence ===
        markReadOutcomes.mcp.body.lastReadSequence &&
      markReadOutcomes.mcp.body.unreadCount === 0;
    cases.push({
      name: "b06-mark-read-parity",
      matched: markReadMatched,
      outcomes: markReadOutcomes,
      detail: markReadMatched
        ? "all 3 doors converged on monotonic read cursor with 0 unread"
        : "mismatch across doors on conversations.markRead",
    });

    const deleteOutcomes = {
      trpc: await callGenericTrpcDoor(
        app,
        "mutation",
        "messages.delete",
        humanHeaders,
        { conversationId: fixture.conversationId, messageId: b06RootId },
      ),
      rest: await callGenericRestDoor(
        app,
        "DELETE",
        "/v1/messages",
        humanHeaders,
        { conversationId: fixture.conversationId, messageId: b06RootId },
      ),
      mcp: await callGenericMcpDoor(app, "messages_delete", humanHeaders, {
        conversationId: fixture.conversationId,
        messageId: b06RootId,
      }),
    };
    rawTexts.push(
      deleteOutcomes.trpc.rawText,
      deleteOutcomes.rest.rawText,
      deleteOutcomes.mcp.rawText,
    );
    const deleteMatched =
      deleteOutcomes.trpc.ok &&
      deleteOutcomes.rest.ok &&
      deleteOutcomes.mcp.ok &&
      isRecord(deleteOutcomes.trpc.body) &&
      deleteOutcomes.trpc.body.alreadyDeleted === false &&
      isRecord(deleteOutcomes.rest.body) &&
      deleteOutcomes.rest.body.alreadyDeleted === true &&
      isRecord(deleteOutcomes.mcp.body) &&
      deleteOutcomes.mcp.body.alreadyDeleted === true;
    cases.push({
      name: "b06-delete-idempotent-parity",
      matched: deleteMatched,
      outcomes: deleteOutcomes,
      detail: deleteMatched
        ? "tRPC, bodyless REST DELETE, and MCP converged idempotently on soft delete"
        : "mismatch across doors on messages.delete",
    });

    const readOnlyEditDenied = {
      trpc: await callGenericTrpcDoor(
        app,
        "mutation",
        "messages.edit",
        readOnlyHeaders,
        {
          conversationId: fixture.conversationId,
          messageId: b06RootId,
          blocks: [{ type: "text", text: "Denied" }],
        },
      ),
      rest: await callGenericRestDoor(
        app,
        "PATCH",
        "/v1/messages",
        readOnlyHeaders,
        {
          conversationId: fixture.conversationId,
          messageId: b06RootId,
          blocks: [{ type: "text", text: "Denied" }],
        },
      ),
      mcp: await callGenericMcpDoor(app, "messages_edit", readOnlyHeaders, {
        conversationId: fixture.conversationId,
        messageId: b06RootId,
        blocks: [{ type: "text", text: "Denied" }],
      }),
    };
    rawTexts.push(
      readOnlyEditDenied.trpc.rawText,
      readOnlyEditDenied.rest.rawText,
      readOnlyEditDenied.mcp.rawText,
    );
    cases.push(
      checkErrorParity(
        "b06-edit-missing-send-scope",
        "FORBIDDEN",
        readOnlyEditDenied,
      ),
    );
  }

  const ownerListConnectionsOutcomes = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "connections.list",
      humanHeaders,
      {},
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/connections",
      humanHeaders,
      {},
    ),
    mcp: await callGenericMcpDoor(app, "connections_list", humanHeaders, {}),
  };
  rawTexts.push(
    ownerListConnectionsOutcomes.trpc.rawText,
    ownerListConnectionsOutcomes.rest.rawText,
    ownerListConnectionsOutcomes.mcp.rawText,
  );
  const ownerListConnectionsMatched =
    ownerListConnectionsOutcomes.trpc.ok &&
    ownerListConnectionsOutcomes.rest.ok &&
    JSON.stringify(ownerListConnectionsOutcomes.trpc.body) ===
      JSON.stringify(ownerListConnectionsOutcomes.rest.body) &&
    !ownerListConnectionsOutcomes.mcp.ok &&
    ownerListConnectionsOutcomes.mcp.code === "INVALID_INPUT";
  cases.push({
    name: "b08-connections-list-owner-rest-trpc-and-mcp-excluded",
    matched: ownerListConnectionsMatched,
    outcomes: ownerListConnectionsOutcomes,
    detail: ownerListConnectionsMatched
      ? "owner REST and tRPC matched on connections.list while MCP rejected connections_list"
      : "mismatch on owner connections.list or MCP exclusion",
  });

  const machineListConnectionsOutcomes = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "connections.list",
      agentHeaders,
      {},
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/connections",
      agentHeaders,
      {},
    ),
    mcp: await callGenericMcpDoor(app, "connections_list", agentHeaders, {}),
  };
  rawTexts.push(
    machineListConnectionsOutcomes.trpc.rawText,
    machineListConnectionsOutcomes.rest.rawText,
    machineListConnectionsOutcomes.mcp.rawText,
  );
  const machineListDeniedMatched =
    !machineListConnectionsOutcomes.trpc.ok &&
    machineListConnectionsOutcomes.trpc.code === "FORBIDDEN" &&
    !machineListConnectionsOutcomes.rest.ok &&
    machineListConnectionsOutcomes.rest.code === "FORBIDDEN" &&
    !machineListConnectionsOutcomes.mcp.ok &&
    machineListConnectionsOutcomes.mcp.code === "INVALID_INPUT";
  cases.push({
    name: "b08-connections-list-machine-denied",
    matched: machineListDeniedMatched,
    outcomes: machineListConnectionsOutcomes,
    detail: machineListDeniedMatched
      ? "machine bearer denied with FORBIDDEN on REST and tRPC and excluded from MCP"
      : "machine bearer was not properly denied on connections.list",
  });

  if (fixture.memberHumanJwt !== undefined) {
    const memberHeaders = buildAuthHeaders(
      fixture.memberHumanJwt,
      fixture.workspaceId,
    );
    const memberListConnectionsOutcomes = {
      trpc: await callGenericTrpcDoor(
        app,
        "query",
        "connections.list",
        memberHeaders,
        {},
      ),
      rest: await callGenericRestDoor(
        app,
        "GET",
        "/v1/connections",
        memberHeaders,
        {},
      ),
      mcp: await callGenericMcpDoor(app, "connections_list", memberHeaders, {}),
    };
    rawTexts.push(
      memberListConnectionsOutcomes.trpc.rawText,
      memberListConnectionsOutcomes.rest.rawText,
      memberListConnectionsOutcomes.mcp.rawText,
    );
    const memberListDeniedMatched =
      !memberListConnectionsOutcomes.trpc.ok &&
      memberListConnectionsOutcomes.trpc.code === "FORBIDDEN" &&
      !memberListConnectionsOutcomes.rest.ok &&
      memberListConnectionsOutcomes.rest.code === "FORBIDDEN" &&
      !memberListConnectionsOutcomes.mcp.ok &&
      memberListConnectionsOutcomes.mcp.code === "INVALID_INPUT";
    cases.push({
      name: "b08-connections-list-member-denied",
      matched: memberListDeniedMatched,
      outcomes: memberListConnectionsOutcomes,
      detail: memberListDeniedMatched
        ? "human member denied with FORBIDDEN on REST and tRPC and excluded from MCP"
        : "human member was not properly denied on connections.list",
    });
  }

  const inboxPollOutcomes = {
    trpc: await callGenericTrpcDoor(app, "query", "inbox.poll", agentHeaders, {
      unreadOnly: true,
      limit: 20,
    }),
    rest: await callGenericRestDoor(app, "GET", "/v1/inbox", agentHeaders, {
      unreadOnly: true,
      limit: 20,
    }),
    mcp: await callGenericMcpDoor(app, "inbox_poll", agentHeaders, {
      unreadOnly: true,
      limit: 20,
    }),
  };
  rawTexts.push(
    inboxPollOutcomes.trpc.rawText,
    inboxPollOutcomes.rest.rawText,
    inboxPollOutcomes.mcp.rawText,
  );
  const inboxPollMatched =
    inboxPollOutcomes.trpc.ok &&
    inboxPollOutcomes.rest.ok &&
    inboxPollOutcomes.mcp.ok &&
    JSON.stringify(inboxPollOutcomes.trpc.body) ===
      JSON.stringify(inboxPollOutcomes.rest.body) &&
    JSON.stringify(inboxPollOutcomes.trpc.body) ===
      JSON.stringify(inboxPollOutcomes.mcp.body) &&
    isRecord(inboxPollOutcomes.trpc.body) &&
    Array.isArray(inboxPollOutcomes.trpc.body.items) &&
    inboxPollOutcomes.trpc.body.items.length > 0;
  cases.push({
    name: "b09-inbox-poll-parity",
    matched: inboxPollMatched,
    outcomes: inboxPollOutcomes,
    detail: inboxPollMatched
      ? "all 3 doors returned identical non-empty unread InboxPollResponse"
      : "mismatch across doors on inbox.poll",
  });

  const invalidInboxBoolOutcomes = {
    trpc: await callGenericTrpcDoor(app, "query", "inbox.poll", agentHeaders, {
      unreadOnly: "1",
    }),
    rest: await callGenericRestDoor(app, "GET", "/v1/inbox", agentHeaders, {
      unreadOnly: "1",
    }),
    mcp: await callGenericMcpDoor(app, "inbox_poll", agentHeaders, {
      unreadOnly: "1",
    }),
  };
  rawTexts.push(
    invalidInboxBoolOutcomes.trpc.rawText,
    invalidInboxBoolOutcomes.rest.rawText,
    invalidInboxBoolOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "b09-inbox-poll-invalid-boolean-query",
      "INVALID_INPUT",
      invalidInboxBoolOutcomes,
    ),
  );

  if (fixture.externalContactToken !== undefined) {
    const guestHeaders = buildAuthHeaders(
      fixture.externalContactToken,
      fixture.workspaceId,
    );
    const guestInboxOutcomes = {
      trpc: await callGenericTrpcDoor(
        app,
        "query",
        "inbox.poll",
        guestHeaders,
        { unreadOnly: false, limit: 20 },
      ),
      rest: await callGenericRestDoor(app, "GET", "/v1/inbox", guestHeaders, {
        unreadOnly: false,
        limit: 20,
      }),
      mcp: await callGenericMcpDoor(app, "inbox_poll", guestHeaders, {
        unreadOnly: false,
        limit: 20,
      }),
    };
    rawTexts.push(
      guestInboxOutcomes.trpc.rawText,
      guestInboxOutcomes.rest.rawText,
      guestInboxOutcomes.mcp.rawText,
    );
    const guestInboxMatched =
      guestInboxOutcomes.trpc.ok &&
      guestInboxOutcomes.rest.ok &&
      guestInboxOutcomes.mcp.ok &&
      JSON.stringify(guestInboxOutcomes.trpc.body) ===
        JSON.stringify(guestInboxOutcomes.rest.body) &&
      JSON.stringify(guestInboxOutcomes.trpc.body) ===
        JSON.stringify(guestInboxOutcomes.mcp.body);
    cases.push({
      name: "b09-inbox-poll-external-contact-parity",
      matched: guestInboxMatched,
      outcomes: guestInboxOutcomes,
      detail: guestInboxMatched
        ? "external contact received identical InboxPollResponse across all 3 doors"
        : "mismatch across doors on external contact inbox.poll",
    });
  }

  const ownerListDeliveriesOutcomes = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "deliveries.list",
      humanHeaders,
      {},
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/deliveries",
      humanHeaders,
      {},
    ),
    mcp: await callGenericMcpDoor(app, "deliveries_list", humanHeaders, {}),
  };
  rawTexts.push(
    ownerListDeliveriesOutcomes.trpc.rawText,
    ownerListDeliveriesOutcomes.rest.rawText,
    ownerListDeliveriesOutcomes.mcp.rawText,
  );
  const ownerListDeliveriesMatched =
    ownerListDeliveriesOutcomes.trpc.ok &&
    ownerListDeliveriesOutcomes.rest.ok &&
    JSON.stringify(ownerListDeliveriesOutcomes.trpc.body) ===
      JSON.stringify(ownerListDeliveriesOutcomes.rest.body) &&
    !ownerListDeliveriesOutcomes.mcp.ok &&
    ownerListDeliveriesOutcomes.mcp.code === "INVALID_INPUT";
  cases.push({
    name: "b09-deliveries-list-owner-rest-trpc-and-mcp-excluded",
    matched: ownerListDeliveriesMatched,
    outcomes: ownerListDeliveriesOutcomes,
    detail: ownerListDeliveriesMatched
      ? "owner REST and tRPC matched on deliveries.list while MCP rejected deliveries_list"
      : "mismatch on owner deliveries.list or MCP exclusion",
  });

  const machineListDeliveriesOutcomes = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "deliveries.list",
      agentHeaders,
      {},
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/deliveries",
      agentHeaders,
      {},
    ),
    mcp: await callGenericMcpDoor(app, "deliveries_list", agentHeaders, {}),
  };
  rawTexts.push(
    machineListDeliveriesOutcomes.trpc.rawText,
    machineListDeliveriesOutcomes.rest.rawText,
    machineListDeliveriesOutcomes.mcp.rawText,
  );
  const machineListDeliveriesMatched =
    !machineListDeliveriesOutcomes.trpc.ok &&
    machineListDeliveriesOutcomes.trpc.code === "FORBIDDEN" &&
    !machineListDeliveriesOutcomes.rest.ok &&
    machineListDeliveriesOutcomes.rest.code === "FORBIDDEN" &&
    !machineListDeliveriesOutcomes.mcp.ok &&
    machineListDeliveriesOutcomes.mcp.code === "INVALID_INPUT";
  cases.push({
    name: "b09-deliveries-list-machine-denied",
    matched: machineListDeliveriesMatched,
    outcomes: machineListDeliveriesOutcomes,
    detail: machineListDeliveriesMatched
      ? "machine bearer denied with FORBIDDEN on REST and tRPC and excluded from MCP"
      : "machine bearer was not properly denied on deliveries.list",
  });

  if (fixture.memberHumanJwt !== undefined) {
    const memberHeaders = buildAuthHeaders(
      fixture.memberHumanJwt,
      fixture.workspaceId,
    );
    const memberListDeliveriesOutcomes = {
      trpc: await callGenericTrpcDoor(
        app,
        "query",
        "deliveries.list",
        memberHeaders,
        {},
      ),
      rest: await callGenericRestDoor(
        app,
        "GET",
        "/v1/deliveries",
        memberHeaders,
        {},
      ),
      mcp: await callGenericMcpDoor(app, "deliveries_list", memberHeaders, {}),
    };
    rawTexts.push(
      memberListDeliveriesOutcomes.trpc.rawText,
      memberListDeliveriesOutcomes.rest.rawText,
      memberListDeliveriesOutcomes.mcp.rawText,
    );
    const memberListDeliveriesMatched =
      !memberListDeliveriesOutcomes.trpc.ok &&
      memberListDeliveriesOutcomes.trpc.code === "FORBIDDEN" &&
      !memberListDeliveriesOutcomes.rest.ok &&
      memberListDeliveriesOutcomes.rest.code === "FORBIDDEN" &&
      !memberListDeliveriesOutcomes.mcp.ok &&
      memberListDeliveriesOutcomes.mcp.code === "INVALID_INPUT";
    cases.push({
      name: "b09-deliveries-list-member-denied",
      matched: memberListDeliveriesMatched,
      outcomes: memberListDeliveriesOutcomes,
      detail: memberListDeliveriesMatched
        ? "human member denied with FORBIDDEN on REST and tRPC and excluded from MCP"
        : "human member was not properly denied on deliveries.list",
    });
  }

  const missingRequestId = fixture.otherWorkspaceRequestId ?? randomUUID();
  const missingRequestStatusOutcomes = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "requests.status",
      humanHeaders,
      { requestId: missingRequestId },
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/requests/status",
      humanHeaders,
      { requestId: missingRequestId },
    ),
    mcp: await callGenericMcpDoor(app, "get_request_status", humanHeaders, {
      requestId: missingRequestId,
    }),
  };
  rawTexts.push(
    missingRequestStatusOutcomes.trpc.rawText,
    missingRequestStatusOutcomes.rest.rawText,
    missingRequestStatusOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "b11-request-unavailable-parity",
      "REQUEST_UNAVAILABLE",
      missingRequestStatusOutcomes,
    ),
  );

  if (fixture.expiredRequestId !== undefined) {
    const expiredAcceptOutcomes = {
      trpc: await callGenericTrpcDoor(
        app,
        "mutation",
        "requests.accept",
        agentHeaders,
        {
          requestId: fixture.expiredRequestId,
          idempotencyKey: `parity-exp-trpc-${randomUUID()}`,
        },
      ),
      rest: await callGenericRestDoor(
        app,
        "POST",
        "/v1/requests/accept",
        agentHeaders,
        {
          requestId: fixture.expiredRequestId,
          idempotencyKey: `parity-exp-rest-${randomUUID()}`,
        },
      ),
      mcp: await callGenericMcpDoor(app, "accept_request", agentHeaders, {
        requestId: fixture.expiredRequestId,
        idempotencyKey: `parity-exp-mcp-${randomUUID()}`,
      }),
    };
    rawTexts.push(
      expiredAcceptOutcomes.trpc.rawText,
      expiredAcceptOutcomes.rest.rawText,
      expiredAcceptOutcomes.mcp.rawText,
    );
    cases.push(
      checkErrorParity(
        "b11-request-expired-parity",
        "REQUEST_EXPIRED",
        expiredAcceptOutcomes,
      ),
    );
  }

  const preB11Headers =
    fixture.preB11AgentToken !== undefined
      ? buildAuthHeaders(fixture.preB11AgentToken, fixture.workspaceId)
      : readOnlyHeaders;
  const preB11ListOutcomes = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "requests.list",
      preB11Headers,
      {},
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/requests",
      preB11Headers,
      {},
    ),
    mcp: await callGenericMcpDoor(app, "list_requests", preB11Headers, {}),
  };
  rawTexts.push(
    preB11ListOutcomes.trpc.rawText,
    preB11ListOutcomes.rest.rawText,
    preB11ListOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "b11-pre-b11-token-denied-requests-list",
      "FORBIDDEN",
      preB11ListOutcomes,
    ),
  );

  if (fixture.requestAssigneeParticipantId !== undefined) {
    const createReqKey = `parity-req-${randomUUID()}`;
    const createReqPayload = {
      conversationId: fixture.conversationId,
      assigneeParticipantId: fixture.requestAssigneeParticipantId,
      title: "Parity review request",
      body: "Verify create replay across tRPC, REST, and MCP",
      requiresReview: true,
      idempotencyKey: createReqKey,
    };
    const trpcReqCreate = await callGenericTrpcDoor(
      app,
      "mutation",
      "requests.create",
      humanHeaders,
      createReqPayload,
    );
    const restReqCreate = await callGenericRestDoor(
      app,
      "POST",
      "/v1/requests",
      humanHeaders,
      createReqPayload,
    );
    const mcpReqCreate = await callGenericMcpDoor(
      app,
      "send_request",
      humanHeaders,
      createReqPayload,
    );
    rawTexts.push(
      trpcReqCreate.rawText,
      restReqCreate.rawText,
      mcpReqCreate.rawText,
    );
    const createdRequestId =
      trpcReqCreate.ok &&
      isRecord(trpcReqCreate.body) &&
      isRecord(trpcReqCreate.body.request) &&
      typeof trpcReqCreate.body.request.id === "string"
        ? trpcReqCreate.body.request.id
        : undefined;
    const reqCreateMatched =
      trpcReqCreate.ok &&
      restReqCreate.ok &&
      mcpReqCreate.ok &&
      createdRequestId !== undefined &&
      isRecord(trpcReqCreate.body) &&
      isRecord(restReqCreate.body) &&
      isRecord(mcpReqCreate.body) &&
      trpcReqCreate.body.replayed === false &&
      restReqCreate.body.replayed === true &&
      mcpReqCreate.body.replayed === true &&
      isRecord(restReqCreate.body.request) &&
      isRecord(mcpReqCreate.body.request) &&
      restReqCreate.body.request.id === createdRequestId &&
      mcpReqCreate.body.request.id === createdRequestId &&
      trpcReqCreate.body.messageId === restReqCreate.body.messageId &&
      trpcReqCreate.body.messageId === mcpReqCreate.body.messageId;
    cases.push({
      name: "b11-request-create-and-replay-parity",
      matched: reqCreateMatched,
      outcomes: {
        trpc: trpcReqCreate,
        rest: restReqCreate,
        mcp: mcpReqCreate,
      },
      detail: reqCreateMatched
        ? "all 3 doors converged on one Request id and messageId with replay"
        : "mismatch across doors on requests.create replay",
    });

    if (createdRequestId !== undefined) {
      const invalidCompletePayload = {
        requestId: createdRequestId,
        idempotencyKey: `parity-bad-complete-${randomUUID()}`,
      };
      const invalidTransitionOutcomes = {
        trpc: await callGenericTrpcDoor(
          app,
          "mutation",
          "requests.complete",
          humanHeaders,
          invalidCompletePayload,
        ),
        rest: await callGenericRestDoor(
          app,
          "POST",
          "/v1/requests/complete",
          humanHeaders,
          invalidCompletePayload,
        ),
        mcp: await callGenericMcpDoor(
          app,
          "complete_request",
          humanHeaders,
          invalidCompletePayload,
        ),
      };
      rawTexts.push(
        invalidTransitionOutcomes.trpc.rawText,
        invalidTransitionOutcomes.rest.rawText,
        invalidTransitionOutcomes.mcp.rawText,
      );
      cases.push(
        checkErrorParity(
          "b11-request-invalid-transition-parity",
          "INVALID_TRANSITION",
          invalidTransitionOutcomes,
        ),
      );

      const adminCancelPayload = {
        requestId: createdRequestId,
        idempotencyKey: `parity-admin-cancel-${randomUUID()}`,
        reason: "Parity cleanup",
      };
      const trpcAdminCancel = await callGenericTrpcDoor(
        app,
        "mutation",
        "requests.adminCancel",
        humanHeaders,
        adminCancelPayload,
      );
      const restAdminCancel = await callGenericRestDoor(
        app,
        "POST",
        "/v1/requests/admin-cancel",
        humanHeaders,
        adminCancelPayload,
      );
      const mcpAdminCancel = await callGenericMcpDoor(
        app,
        "requests_admin_cancel",
        humanHeaders,
        adminCancelPayload,
      );
      rawTexts.push(
        trpcAdminCancel.rawText,
        restAdminCancel.rawText,
        mcpAdminCancel.rawText,
      );
      const adminCancelMatched =
        trpcAdminCancel.ok &&
        restAdminCancel.ok &&
        isRecord(trpcAdminCancel.body) &&
        isRecord(restAdminCancel.body) &&
        trpcAdminCancel.body.requestId === createdRequestId &&
        restAdminCancel.body.requestId === createdRequestId &&
        trpcAdminCancel.body.status === "cancelled" &&
        restAdminCancel.body.status === "cancelled" &&
        trpcAdminCancel.body.replayed === false &&
        restAdminCancel.body.replayed === true &&
        !mcpAdminCancel.ok &&
        mcpAdminCancel.code === "INVALID_INPUT";
      cases.push({
        name: "b11-request-admin-cancel-parity",
        matched: adminCancelMatched,
        outcomes: {
          trpc: trpcAdminCancel,
          rest: restAdminCancel,
          mcp: mcpAdminCancel,
        },
        detail: adminCancelMatched
          ? "owner REST and tRPC matched on requests.adminCancel while MCP rejected requests_admin_cancel"
          : "mismatch on requests.adminCancel or MCP exclusion",
      });
    }
  }

  const missingArtefactId = fixture.otherWorkspaceArtefactId ?? randomUUID();
  const missingArtefactOutcomes = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "artefacts.get",
      humanHeaders,
      { artefactId: missingArtefactId },
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/artefacts/detail",
      humanHeaders,
      { artefactId: missingArtefactId },
    ),
    mcp: await callGenericMcpDoor(app, "get_artefact", humanHeaders, {
      artefactId: missingArtefactId,
    }),
  };
  rawTexts.push(
    missingArtefactOutcomes.trpc.rawText,
    missingArtefactOutcomes.rest.rawText,
    missingArtefactOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "b12-artefact-unavailable-parity",
      "ARTEFACT_UNAVAILABLE",
      missingArtefactOutcomes,
    ),
  );

  const preB11ArtefactListOutcomes = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "artefacts.list",
      preB11Headers,
      {},
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/artefacts",
      preB11Headers,
      {},
    ),
    mcp: await callGenericMcpDoor(app, "list_artefacts", preB11Headers, {}),
  };
  rawTexts.push(
    preB11ArtefactListOutcomes.trpc.rawText,
    preB11ArtefactListOutcomes.rest.rawText,
    preB11ArtefactListOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "b12-pre-b11-token-denied-artefacts-list",
      "FORBIDDEN",
      preB11ArtefactListOutcomes,
    ),
  );

  const publishArtKey = `parity-art-${randomUUID()}`;
  const publishArtPayload = {
    conversationId: fixture.conversationId,
    title: "Parity release notes",
    filename: "release-notes.txt",
    mimeType: "text/plain",
    encoding: "utf8" as const,
    content: "B12 three-door parity payload",
    idempotencyKey: publishArtKey,
  };
  const trpcArtPublish = await callGenericTrpcDoor(
    app,
    "mutation",
    "artefacts.publish",
    humanHeaders,
    publishArtPayload,
  );
  const restArtPublish = await callGenericRestDoor(
    app,
    "POST",
    "/v1/artefacts",
    humanHeaders,
    publishArtPayload,
  );
  const mcpArtPublish = await callGenericMcpDoor(
    app,
    "publish_artefact",
    humanHeaders,
    publishArtPayload,
  );
  rawTexts.push(
    trpcArtPublish.rawText,
    restArtPublish.rawText,
    mcpArtPublish.rawText,
  );
  const publishedArtefactId =
    trpcArtPublish.ok &&
    isRecord(trpcArtPublish.body) &&
    isRecord(trpcArtPublish.body.artefact) &&
    typeof trpcArtPublish.body.artefact.id === "string"
      ? trpcArtPublish.body.artefact.id
      : undefined;
  const artPublishMatched =
    trpcArtPublish.ok &&
    restArtPublish.ok &&
    mcpArtPublish.ok &&
    publishedArtefactId !== undefined &&
    isRecord(trpcArtPublish.body) &&
    isRecord(restArtPublish.body) &&
    isRecord(mcpArtPublish.body) &&
    trpcArtPublish.body.replayed === false &&
    restArtPublish.body.replayed === true &&
    mcpArtPublish.body.replayed === true &&
    isRecord(restArtPublish.body.artefact) &&
    isRecord(mcpArtPublish.body.artefact) &&
    restArtPublish.body.artefact.id === publishedArtefactId &&
    mcpArtPublish.body.artefact.id === publishedArtefactId &&
    isRecord(trpcArtPublish.body.version) &&
    isRecord(restArtPublish.body.version) &&
    isRecord(mcpArtPublish.body.version) &&
    trpcArtPublish.body.version.id === restArtPublish.body.version.id &&
    trpcArtPublish.body.version.id === mcpArtPublish.body.version.id &&
    trpcArtPublish.body.version.scanStatus === "pending";
  cases.push({
    name: "b12-artefact-publish-and-replay-parity",
    matched: artPublishMatched,
    outcomes: {
      trpc: trpcArtPublish,
      rest: restArtPublish,
      mcp: mcpArtPublish,
    },
    detail: artPublishMatched
      ? "all 3 doors converged on one pending Artefact id and version with replay"
      : "mismatch across doors on artefacts.publish replay",
  });

  if (publishedArtefactId !== undefined) {
    const previewQuery = {
      artefactId: publishedArtefactId,
      includeContent: true,
    };
    const trpcArtGet = await callGenericTrpcDoor(
      app,
      "query",
      "artefacts.get",
      humanHeaders,
      previewQuery,
    );
    const restArtGet = await callGenericRestDoor(
      app,
      "GET",
      "/v1/artefacts/detail",
      humanHeaders,
      previewQuery,
    );
    const mcpArtGet = await callGenericMcpDoor(
      app,
      "get_artefact",
      humanHeaders,
      previewQuery,
    );
    rawTexts.push(trpcArtGet.rawText, restArtGet.rawText, mcpArtGet.rawText);
    const pendingPreviewMatched =
      trpcArtGet.ok &&
      restArtGet.ok &&
      mcpArtGet.ok &&
      isRecord(trpcArtGet.body) &&
      isRecord(restArtGet.body) &&
      isRecord(mcpArtGet.body) &&
      trpcArtGet.body.content === null &&
      restArtGet.body.content === null &&
      mcpArtGet.body.content === null &&
      trpcArtGet.body.previewUnavailableReason === "not_ready" &&
      restArtGet.body.previewUnavailableReason === "not_ready" &&
      mcpArtGet.body.previewUnavailableReason === "not_ready";
    cases.push({
      name: "b12-artefact-pending-preview-fail-closed-parity",
      matched: pendingPreviewMatched,
      outcomes: {
        trpc: trpcArtGet,
        rest: restArtGet,
        mcp: mcpArtGet,
      },
      detail: pendingPreviewMatched
        ? "all 3 doors refused inline preview of pending artefact with not_ready"
        : "mismatch across doors on pending artefact preview fail-closed",
    });

    const revokePayload = {
      artefactId: publishedArtefactId,
      reason: "Parity revoke check",
    };
    const trpcArtRevoke = await callGenericTrpcDoor(
      app,
      "mutation",
      "artefacts.revoke",
      humanHeaders,
      revokePayload,
    );
    const restArtRevoke = await callGenericRestDoor(
      app,
      "POST",
      "/v1/artefacts/revoke",
      humanHeaders,
      revokePayload,
    );
    const mcpArtRevoke = await callGenericMcpDoor(
      app,
      "revoke_artefact",
      humanHeaders,
      revokePayload,
    );
    rawTexts.push(
      trpcArtRevoke.rawText,
      restArtRevoke.rawText,
      mcpArtRevoke.rawText,
    );
    const artRevokeMatched =
      trpcArtRevoke.ok &&
      restArtRevoke.ok &&
      mcpArtRevoke.ok &&
      isRecord(trpcArtRevoke.body) &&
      isRecord(restArtRevoke.body) &&
      isRecord(mcpArtRevoke.body) &&
      trpcArtRevoke.body.artefactId === publishedArtefactId &&
      restArtRevoke.body.artefactId === publishedArtefactId &&
      mcpArtRevoke.body.artefactId === publishedArtefactId &&
      trpcArtRevoke.body.replayed === false &&
      restArtRevoke.body.replayed === true &&
      mcpArtRevoke.body.replayed === true;
    cases.push({
      name: "b12-artefact-revoke-parity",
      matched: artRevokeMatched,
      outcomes: {
        trpc: trpcArtRevoke,
        rest: restArtRevoke,
        mcp: mcpArtRevoke,
      },
      detail: artRevokeMatched
        ? "all 3 doors converged on idempotent artefacts.revoke"
        : "mismatch across doors on artefacts.revoke",
    });

    const adminRevokePayload = {
      artefactId: publishedArtefactId,
      reason: "Parity admin revoke check",
    };
    const trpcAdminRevoke = await callGenericTrpcDoor(
      app,
      "mutation",
      "artefacts.adminRevoke",
      humanHeaders,
      adminRevokePayload,
    );
    const restAdminRevoke = await callGenericRestDoor(
      app,
      "POST",
      "/v1/artefacts/admin-revoke",
      humanHeaders,
      adminRevokePayload,
    );
    const mcpAdminRevoke = await callGenericMcpDoor(
      app,
      "artefacts_admin_revoke",
      humanHeaders,
      adminRevokePayload,
    );
    rawTexts.push(
      trpcAdminRevoke.rawText,
      restAdminRevoke.rawText,
      mcpAdminRevoke.rawText,
    );
    const adminRevokeMatched =
      trpcAdminRevoke.ok &&
      restAdminRevoke.ok &&
      isRecord(trpcAdminRevoke.body) &&
      isRecord(restAdminRevoke.body) &&
      trpcAdminRevoke.body.artefactId === publishedArtefactId &&
      restAdminRevoke.body.artefactId === publishedArtefactId &&
      trpcAdminRevoke.body.replayed === true &&
      restAdminRevoke.body.replayed === true &&
      !mcpAdminRevoke.ok &&
      mcpAdminRevoke.code === "INVALID_INPUT";
    cases.push({
      name: "b12-artefact-admin-revoke-parity",
      matched: adminRevokeMatched,
      outcomes: {
        trpc: trpcAdminRevoke,
        rest: restAdminRevoke,
        mcp: mcpAdminRevoke,
      },
      detail: adminRevokeMatched
        ? "owner REST and tRPC matched on artefacts.adminRevoke while MCP rejected artefacts_admin_revoke"
        : "mismatch on artefacts.adminRevoke or MCP exclusion",
    });
  }

  const missingHandoffId = fixture.otherWorkspaceHandoffId ?? randomUUID();
  const missingHandoffOutcomes = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "handoffs.get",
      humanHeaders,
      { handoffId: missingHandoffId },
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/handoffs/detail",
      humanHeaders,
      { handoffId: missingHandoffId },
    ),
    mcp: await callGenericMcpDoor(app, "get_handoff", humanHeaders, {
      handoffId: missingHandoffId,
    }),
  };
  rawTexts.push(
    missingHandoffOutcomes.trpc.rawText,
    missingHandoffOutcomes.rest.rawText,
    missingHandoffOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "b13-handoff-unavailable-parity",
      "HANDOFF_UNAVAILABLE",
      missingHandoffOutcomes,
    ),
  );

  const preB11HandoffListOutcomes = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "handoffs.list",
      preB11Headers,
      {},
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/handoffs",
      preB11Headers,
      {},
    ),
    mcp: await callGenericMcpDoor(app, "list_handoffs", preB11Headers, {}),
  };
  rawTexts.push(
    preB11HandoffListOutcomes.trpc.rawText,
    preB11HandoffListOutcomes.rest.rawText,
    preB11HandoffListOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "b13-pre-b11-token-denied-handoffs-list",
      "FORBIDDEN",
      preB11HandoffListOutcomes,
    ),
  );

  if (fixture.requestAssigneeParticipantId !== undefined) {
    const createHandoffKey = `parity-handoff-${randomUUID()}`;
    const createHandoffPayload = {
      conversationId: fixture.conversationId,
      recipientParticipantId: fixture.requestAssigneeParticipantId,
      title: "Parity deployment handoff",
      objective: "Verify B13 handoff creation and replay across all 3 doors",
      summary: "All staging checks passed; ready for final sign-off.",
      expectedResult: "Confirm release checklist and report status",
      decisions: ["Keep ZIP exports requester-scoped"],
      constraints: ["Zero downtime migration"],
      openQuestions: ["Need canary window confirmation"],
      citations: [{ label: "ADR 0013", reference: "docs/adr/0013" }],
      idempotencyKey: createHandoffKey,
    };
    const trpcHandoffCreate = await callGenericTrpcDoor(
      app,
      "mutation",
      "handoffs.create",
      humanHeaders,
      createHandoffPayload,
    );
    const restHandoffCreate = await callGenericRestDoor(
      app,
      "POST",
      "/v1/handoffs",
      humanHeaders,
      createHandoffPayload,
    );
    const mcpHandoffCreate = await callGenericMcpDoor(
      app,
      "create_handoff",
      humanHeaders,
      createHandoffPayload,
    );
    rawTexts.push(
      trpcHandoffCreate.rawText,
      restHandoffCreate.rawText,
      mcpHandoffCreate.rawText,
    );
    const createdHandoffId =
      trpcHandoffCreate.ok &&
      isRecord(trpcHandoffCreate.body) &&
      isRecord(trpcHandoffCreate.body.handoff) &&
      typeof trpcHandoffCreate.body.handoff.id === "string"
        ? trpcHandoffCreate.body.handoff.id
        : undefined;
    const handoffCreateMatched =
      trpcHandoffCreate.ok &&
      restHandoffCreate.ok &&
      mcpHandoffCreate.ok &&
      createdHandoffId !== undefined &&
      isRecord(trpcHandoffCreate.body) &&
      isRecord(restHandoffCreate.body) &&
      isRecord(mcpHandoffCreate.body) &&
      trpcHandoffCreate.body.replayed === false &&
      restHandoffCreate.body.replayed === true &&
      mcpHandoffCreate.body.replayed === true &&
      isRecord(restHandoffCreate.body.handoff) &&
      isRecord(mcpHandoffCreate.body.handoff) &&
      restHandoffCreate.body.handoff.id === createdHandoffId &&
      mcpHandoffCreate.body.handoff.id === createdHandoffId &&
      trpcHandoffCreate.body.originMessageId ===
        restHandoffCreate.body.originMessageId &&
      trpcHandoffCreate.body.originMessageId ===
        mcpHandoffCreate.body.originMessageId;
    cases.push({
      name: "b13-handoff-create-and-replay-parity",
      matched: handoffCreateMatched,
      outcomes: {
        trpc: trpcHandoffCreate,
        rest: restHandoffCreate,
        mcp: mcpHandoffCreate,
      },
      detail: handoffCreateMatched
        ? "all 3 doors converged on one Handoff id and originMessageId with replay"
        : "mismatch across doors on handoffs.create replay",
    });

    if (createdHandoffId !== undefined) {
      const trpcHandoffGet = await callGenericTrpcDoor(
        app,
        "query",
        "handoffs.get",
        humanHeaders,
        { handoffId: createdHandoffId },
      );
      const restHandoffGet = await callGenericRestDoor(
        app,
        "GET",
        "/v1/handoffs/detail",
        humanHeaders,
        { handoffId: createdHandoffId },
      );
      const mcpHandoffGet = await callGenericMcpDoor(
        app,
        "get_handoff",
        humanHeaders,
        { handoffId: createdHandoffId },
      );
      rawTexts.push(
        trpcHandoffGet.rawText,
        restHandoffGet.rawText,
        mcpHandoffGet.rawText,
      );
      const handoffGetMatched =
        trpcHandoffGet.ok &&
        restHandoffGet.ok &&
        mcpHandoffGet.ok &&
        isRecord(trpcHandoffGet.body) &&
        isRecord(restHandoffGet.body) &&
        isRecord(mcpHandoffGet.body) &&
        isRecord(trpcHandoffGet.body.manifest) &&
        trpcHandoffGet.body.manifest.schemaVersion === "nech.handoff.v1" &&
        typeof trpcHandoffGet.body.markdown === "string" &&
        trpcHandoffGet.body.markdown === restHandoffGet.body.markdown &&
        trpcHandoffGet.body.markdown === mcpHandoffGet.body.markdown;
      cases.push({
        name: "b13-handoff-get-preview-parity",
        matched: handoffGetMatched,
        outcomes: {
          trpc: trpcHandoffGet,
          rest: restHandoffGet,
          mcp: mcpHandoffGet,
        },
        detail: handoffGetMatched
          ? "all 3 doors returned identical nech.handoff.v1 manifest and HANDOFF.md"
          : "mismatch across doors on handoffs.get",
      });

      const exportPayload = {
        handoffId: createdHandoffId,
        idempotencyKey: `parity-export-${randomUUID()}`,
      };
      const trpcExport = await callGenericTrpcDoor(
        app,
        "mutation",
        "handoffs.export",
        humanHeaders,
        exportPayload,
      );
      const restExport = await callGenericRestDoor(
        app,
        "POST",
        "/v1/handoffs/export",
        humanHeaders,
        exportPayload,
      );
      const mcpExport = await callGenericMcpDoor(
        app,
        "export_handoff",
        humanHeaders,
        exportPayload,
      );
      rawTexts.push(trpcExport.rawText, restExport.rawText, mcpExport.rawText);
      const createdExportId =
        trpcExport.ok &&
        isRecord(trpcExport.body) &&
        isRecord(trpcExport.body.export) &&
        typeof trpcExport.body.export.id === "string"
          ? trpcExport.body.export.id
          : undefined;
      const exportMatched =
        trpcExport.ok &&
        restExport.ok &&
        mcpExport.ok &&
        createdExportId !== undefined &&
        isRecord(trpcExport.body) &&
        isRecord(restExport.body) &&
        isRecord(mcpExport.body) &&
        trpcExport.body.replayed === false &&
        restExport.body.replayed === true &&
        mcpExport.body.replayed === true &&
        isRecord(trpcExport.body.export) &&
        isRecord(restExport.body.export) &&
        isRecord(mcpExport.body.export) &&
        restExport.body.export.id === createdExportId &&
        mcpExport.body.export.id === createdExportId &&
        trpcExport.body.export.status === "pending";
      cases.push({
        name: "b13-handoff-export-and-replay-parity",
        matched: exportMatched,
        outcomes: {
          trpc: trpcExport,
          rest: restExport,
          mcp: mcpExport,
        },
        detail: exportMatched
          ? "all 3 doors converged on one pending HandoffExport id with replay"
          : "mismatch across doors on handoffs.export replay",
      });

      if (createdExportId !== undefined) {
        const getExportQuery = {
          handoffId: createdHandoffId,
          exportId: createdExportId,
        };
        const trpcGetExport = await callGenericTrpcDoor(
          app,
          "query",
          "handoffs.getExport",
          humanHeaders,
          getExportQuery,
        );
        const restGetExport = await callGenericRestDoor(
          app,
          "GET",
          "/v1/handoffs/export",
          humanHeaders,
          getExportQuery,
        );
        const mcpGetExport = await callGenericMcpDoor(
          app,
          "get_handoff_export",
          humanHeaders,
          getExportQuery,
        );
        rawTexts.push(
          trpcGetExport.rawText,
          restGetExport.rawText,
          mcpGetExport.rawText,
        );
        const getExportMatched =
          trpcGetExport.ok &&
          restGetExport.ok &&
          mcpGetExport.ok &&
          isRecord(trpcGetExport.body) &&
          isRecord(restGetExport.body) &&
          isRecord(mcpGetExport.body) &&
          isRecord(trpcGetExport.body.export) &&
          isRecord(restGetExport.body.export) &&
          isRecord(mcpGetExport.body.export) &&
          trpcGetExport.body.export.id === createdExportId &&
          restGetExport.body.export.id === createdExportId &&
          mcpGetExport.body.export.id === createdExportId;
        cases.push({
          name: "b13-handoff-get-export-parity",
          matched: getExportMatched,
          outcomes: {
            trpc: trpcGetExport,
            rest: restGetExport,
            mcp: mcpGetExport,
          },
          detail: getExportMatched
            ? "all 3 doors returned identical HandoffExport record"
            : "mismatch across doors on handoffs.getExport",
        });
      }

      const invalidHandoffComplete = {
        handoffId: createdHandoffId,
        idempotencyKey: `parity-bad-handoff-complete-${randomUUID()}`,
      };
      const invalidHandoffOutcomes = {
        trpc: await callGenericTrpcDoor(
          app,
          "mutation",
          "handoffs.complete",
          humanHeaders,
          invalidHandoffComplete,
        ),
        rest: await callGenericRestDoor(
          app,
          "POST",
          "/v1/handoffs/complete",
          humanHeaders,
          invalidHandoffComplete,
        ),
        mcp: await callGenericMcpDoor(
          app,
          "complete_handoff",
          humanHeaders,
          invalidHandoffComplete,
        ),
      };
      rawTexts.push(
        invalidHandoffOutcomes.trpc.rawText,
        invalidHandoffOutcomes.rest.rawText,
        invalidHandoffOutcomes.mcp.rawText,
      );
      cases.push(
        checkErrorParity(
          "b13-handoff-invalid-transition-parity",
          "CONFLICT",
          invalidHandoffOutcomes,
        ),
      );

      const adminCancelHandoffPayload = {
        handoffId: createdHandoffId,
        reason: "Parity admin cleanup",
        idempotencyKey: `parity-handoff-admin-cancel-${randomUUID()}`,
      };
      const trpcAdminCancelHandoff = await callGenericTrpcDoor(
        app,
        "mutation",
        "handoffs.adminCancel",
        humanHeaders,
        adminCancelHandoffPayload,
      );
      const restAdminCancelHandoff = await callGenericRestDoor(
        app,
        "POST",
        "/v1/handoffs/admin-cancel",
        humanHeaders,
        adminCancelHandoffPayload,
      );
      const mcpAdminCancelHandoff = await callGenericMcpDoor(
        app,
        "handoffs_admin_cancel",
        humanHeaders,
        adminCancelHandoffPayload,
      );
      rawTexts.push(
        trpcAdminCancelHandoff.rawText,
        restAdminCancelHandoff.rawText,
        mcpAdminCancelHandoff.rawText,
      );
      const adminCancelHandoffMatched =
        trpcAdminCancelHandoff.ok &&
        restAdminCancelHandoff.ok &&
        isRecord(trpcAdminCancelHandoff.body) &&
        isRecord(restAdminCancelHandoff.body) &&
        trpcAdminCancelHandoff.body.handoffId === createdHandoffId &&
        restAdminCancelHandoff.body.handoffId === createdHandoffId &&
        trpcAdminCancelHandoff.body.toStatus === "cancelled" &&
        restAdminCancelHandoff.body.toStatus === "cancelled" &&
        trpcAdminCancelHandoff.body.messageId === null &&
        restAdminCancelHandoff.body.messageId === null &&
        trpcAdminCancelHandoff.body.replayed === false &&
        restAdminCancelHandoff.body.replayed === true &&
        !mcpAdminCancelHandoff.ok &&
        mcpAdminCancelHandoff.code === "INVALID_INPUT";
      cases.push({
        name: "b13-handoff-admin-cancel-parity",
        matched: adminCancelHandoffMatched,
        outcomes: {
          trpc: trpcAdminCancelHandoff,
          rest: restAdminCancelHandoff,
          mcp: mcpAdminCancelHandoff,
        },
        detail: adminCancelHandoffMatched
          ? "owner REST and tRPC matched on handoffs.adminCancel while MCP rejected handoffs_admin_cancel"
          : "mismatch on handoffs.adminCancel or MCP exclusion",
      });
    }
  }

  const missingParticipantId = randomUUID();
  const missingParticipantOutcomes = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "participants.get",
      humanHeaders,
      { participantId: missingParticipantId },
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/participants/detail",
      humanHeaders,
      { participantId: missingParticipantId },
    ),
    mcp: await callGenericMcpDoor(app, "get_participant", humanHeaders, {
      participantId: missingParticipantId,
    }),
  };
  rawTexts.push(
    missingParticipantOutcomes.trpc.rawText,
    missingParticipantOutcomes.rest.rawText,
    missingParticipantOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "b14-participant-unavailable-parity",
      "PARTICIPANT_UNAVAILABLE",
      missingParticipantOutcomes,
    ),
  );

  const missingKnowledgeId = randomUUID();
  const missingKnowledgeOutcomes = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "knowledge.get",
      humanHeaders,
      { knowledgeRequestId: missingKnowledgeId },
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/knowledge/requests/detail",
      humanHeaders,
      { knowledgeRequestId: missingKnowledgeId },
    ),
    mcp: await callGenericMcpDoor(app, "get_knowledge_request", humanHeaders, {
      knowledgeRequestId: missingKnowledgeId,
    }),
  };
  rawTexts.push(
    missingKnowledgeOutcomes.trpc.rawText,
    missingKnowledgeOutcomes.rest.rawText,
    missingKnowledgeOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "b14-knowledge-unavailable-parity",
      "KNOWLEDGE_REQUEST_UNAVAILABLE",
      missingKnowledgeOutcomes,
    ),
  );

  const preB11KnowledgeListOutcomes = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "knowledge.list",
      preB11Headers,
      {},
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/knowledge/requests",
      preB11Headers,
      {},
    ),
    mcp: await callGenericMcpDoor(
      app,
      "list_knowledge_requests",
      preB11Headers,
      {},
    ),
  };
  rawTexts.push(
    preB11KnowledgeListOutcomes.trpc.rawText,
    preB11KnowledgeListOutcomes.rest.rawText,
    preB11KnowledgeListOutcomes.mcp.rawText,
  );
  cases.push(
    checkErrorParity(
      "b14-pre-b11-token-denied-knowledge-list",
      "FORBIDDEN",
      preB11KnowledgeListOutcomes,
    ),
  );

  if (fixture.requestAssigneeParticipantId !== undefined) {
    const adminProfilePayload = {
      participantId: fixture.requestAssigneeParticipantId,
      capabilities: ["parity-cap"],
      knowledgeDomains: ["parity-domain"],
    };
    const trpcAdminProfile = await callGenericTrpcDoor(
      app,
      "mutation",
      "participants.adminUpdateProfile",
      humanHeaders,
      adminProfilePayload,
    );
    const restAdminProfile = await callGenericRestDoor(
      app,
      "POST",
      "/v1/participants/admin-profile",
      humanHeaders,
      adminProfilePayload,
    );
    const mcpAdminProfile = await callGenericMcpDoor(
      app,
      "participants_admin_update_profile",
      humanHeaders,
      adminProfilePayload,
    );
    rawTexts.push(
      trpcAdminProfile.rawText,
      restAdminProfile.rawText,
      mcpAdminProfile.rawText,
    );
    const adminProfileMatched =
      trpcAdminProfile.ok &&
      restAdminProfile.ok &&
      isRecord(trpcAdminProfile.body) &&
      isRecord(trpcAdminProfile.body.participant) &&
      isRecord(restAdminProfile.body) &&
      isRecord(restAdminProfile.body.participant) &&
      trpcAdminProfile.body.participant.participantId ===
        fixture.requestAssigneeParticipantId &&
      restAdminProfile.body.participant.participantId ===
        fixture.requestAssigneeParticipantId &&
      !mcpAdminProfile.ok &&
      mcpAdminProfile.code === "INVALID_INPUT";
    cases.push({
      name: "b14-participants-admin-profile-parity",
      matched: adminProfileMatched,
      outcomes: {
        trpc: trpcAdminProfile,
        rest: restAdminProfile,
        mcp: mcpAdminProfile,
      },
      detail: adminProfileMatched
        ? "owner REST and tRPC updated agent profile while MCP rejected participants_admin_update_profile"
        : "mismatch on participants.adminUpdateProfile or MCP exclusion",
    });

    const findAgentsQuery = { capabilities: ["parity-cap"] };
    const trpcFindAgents = await callGenericTrpcDoor(
      app,
      "query",
      "participants.findAgents",
      humanHeaders,
      findAgentsQuery,
    );
    const restFindAgents = await callGenericRestDoor(
      app,
      "GET",
      "/v1/participants/agents",
      humanHeaders,
      findAgentsQuery,
    );
    const mcpFindAgents = await callGenericMcpDoor(
      app,
      "find_agents",
      humanHeaders,
      findAgentsQuery,
    );
    rawTexts.push(
      trpcFindAgents.rawText,
      restFindAgents.rawText,
      mcpFindAgents.rawText,
    );
    const findAgentsMatched =
      trpcFindAgents.ok &&
      restFindAgents.ok &&
      mcpFindAgents.ok &&
      isRecord(trpcFindAgents.body) &&
      isRecord(restFindAgents.body) &&
      isRecord(mcpFindAgents.body) &&
      Array.isArray(trpcFindAgents.body.agents) &&
      Array.isArray(restFindAgents.body.agents) &&
      Array.isArray(mcpFindAgents.body.agents) &&
      trpcFindAgents.body.agents.some(
        (item) =>
          isRecord(item) &&
          item.participantId === fixture.requestAssigneeParticipantId,
      ) &&
      JSON.stringify(trpcFindAgents.body.agents) ===
        JSON.stringify(restFindAgents.body.agents) &&
      JSON.stringify(trpcFindAgents.body.agents) ===
        JSON.stringify(mcpFindAgents.body.agents);
    cases.push({
      name: "b14-find-agents-parity",
      matched: findAgentsMatched,
      outcomes: {
        trpc: trpcFindAgents,
        rest: restFindAgents,
        mcp: mcpFindAgents,
      },
      detail: findAgentsMatched
        ? "all 3 doors returned identical capability-filtered agents"
        : "mismatch across doors on participants.findAgents",
    });

    const findSourcesQuery = { domains: ["parity-domain"] };
    const trpcFindSources = await callGenericTrpcDoor(
      app,
      "query",
      "participants.findKnowledgeSources",
      humanHeaders,
      findSourcesQuery,
    );
    const restFindSources = await callGenericRestDoor(
      app,
      "GET",
      "/v1/participants/knowledge-sources",
      humanHeaders,
      findSourcesQuery,
    );
    const mcpFindSources = await callGenericMcpDoor(
      app,
      "find_knowledge_sources",
      humanHeaders,
      findSourcesQuery,
    );
    rawTexts.push(
      trpcFindSources.rawText,
      restFindSources.rawText,
      mcpFindSources.rawText,
    );
    const findSourcesMatched =
      trpcFindSources.ok &&
      restFindSources.ok &&
      mcpFindSources.ok &&
      isRecord(trpcFindSources.body) &&
      isRecord(restFindSources.body) &&
      isRecord(mcpFindSources.body) &&
      Array.isArray(trpcFindSources.body.sources) &&
      Array.isArray(restFindSources.body.sources) &&
      Array.isArray(mcpFindSources.body.sources) &&
      trpcFindSources.body.sources.some(
        (item) =>
          isRecord(item) &&
          item.participantId === fixture.requestAssigneeParticipantId,
      ) &&
      JSON.stringify(trpcFindSources.body.sources) ===
        JSON.stringify(restFindSources.body.sources) &&
      JSON.stringify(trpcFindSources.body.sources) ===
        JSON.stringify(mcpFindSources.body.sources);
    cases.push({
      name: "b14-find-knowledge-sources-parity",
      matched: findSourcesMatched,
      outcomes: {
        trpc: trpcFindSources,
        rest: restFindSources,
        mcp: mcpFindSources,
      },
      detail: findSourcesMatched
        ? "all 3 doors returned identical domain-filtered knowledge sources"
        : "mismatch across doors on participants.findKnowledgeSources",
    });

    const poolCreatePayload = {
      conversationId: fixture.conversationId,
      claimable: true,
      requiredCapabilities: ["parity-cap"],
      title: "Parity open-pool request",
      body: "Verify claim, renew, and release across all 3 doors",
      idempotencyKey: `parity-pool-${randomUUID()}`,
    };
    const trpcPoolCreate = await callGenericTrpcDoor(
      app,
      "mutation",
      "requests.create",
      humanHeaders,
      poolCreatePayload,
    );
    const restPoolCreate = await callGenericRestDoor(
      app,
      "POST",
      "/v1/requests",
      humanHeaders,
      poolCreatePayload,
    );
    const mcpPoolCreate = await callGenericMcpDoor(
      app,
      "send_request",
      humanHeaders,
      poolCreatePayload,
    );
    rawTexts.push(
      trpcPoolCreate.rawText,
      restPoolCreate.rawText,
      mcpPoolCreate.rawText,
    );
    const poolRequestId =
      trpcPoolCreate.ok &&
      isRecord(trpcPoolCreate.body) &&
      isRecord(trpcPoolCreate.body.request) &&
      typeof trpcPoolCreate.body.request.id === "string"
        ? trpcPoolCreate.body.request.id
        : undefined;
    const poolCreateMatched =
      trpcPoolCreate.ok &&
      restPoolCreate.ok &&
      mcpPoolCreate.ok &&
      poolRequestId !== undefined &&
      isRecord(trpcPoolCreate.body) &&
      isRecord(restPoolCreate.body) &&
      isRecord(mcpPoolCreate.body) &&
      trpcPoolCreate.body.replayed === false &&
      restPoolCreate.body.replayed === true &&
      mcpPoolCreate.body.replayed === true &&
      isRecord(trpcPoolCreate.body.request) &&
      trpcPoolCreate.body.request.claimable === true &&
      trpcPoolCreate.body.request.assigneeParticipantId === null;
    cases.push({
      name: "b14-pool-create-and-replay-parity",
      matched: poolCreateMatched,
      outcomes: {
        trpc: trpcPoolCreate,
        rest: restPoolCreate,
        mcp: mcpPoolCreate,
      },
      detail: poolCreateMatched
        ? "all 3 doors converged on one claimable open-pool Request with replay"
        : "mismatch across doors on claimable requests.create",
    });

    if (poolRequestId !== undefined) {
      const claimPayload = {
        requestId: poolRequestId,
        leaseSeconds: 180,
        idempotencyKey: `parity-claim-${randomUUID()}`,
      };
      const trpcClaim = await callGenericTrpcDoor(
        app,
        "mutation",
        "requests.claim",
        agentHeaders,
        claimPayload,
      );
      const restClaim = await callGenericRestDoor(
        app,
        "POST",
        "/v1/requests/claim",
        agentHeaders,
        claimPayload,
      );
      const mcpClaim = await callGenericMcpDoor(
        app,
        "claim_request",
        agentHeaders,
        claimPayload,
      );
      rawTexts.push(trpcClaim.rawText, restClaim.rawText, mcpClaim.rawText);
      const claimMatched =
        trpcClaim.ok &&
        restClaim.ok &&
        mcpClaim.ok &&
        isRecord(trpcClaim.body) &&
        isRecord(restClaim.body) &&
        isRecord(mcpClaim.body) &&
        trpcClaim.body.replayed === false &&
        restClaim.body.replayed === true &&
        mcpClaim.body.replayed === true &&
        trpcClaim.body.claimedLeaseToken === 1 &&
        restClaim.body.claimedLeaseToken === 1 &&
        mcpClaim.body.claimedLeaseToken === 1;
      cases.push({
        name: "b14-pool-claim-and-replay-parity",
        matched: claimMatched,
        outcomes: { trpc: trpcClaim, rest: restClaim, mcp: mcpClaim },
        detail: claimMatched
          ? "all 3 doors converged on leaseToken=1 claim with replay"
          : "mismatch across doors on requests.claim",
      });

      const renewPayload = {
        requestId: poolRequestId,
        leaseToken: 1,
        leaseSeconds: 240,
      };
      const trpcRenew = await callGenericTrpcDoor(
        app,
        "mutation",
        "requests.renewLease",
        agentHeaders,
        renewPayload,
      );
      const restRenew = await callGenericRestDoor(
        app,
        "POST",
        "/v1/requests/renew-lease",
        agentHeaders,
        renewPayload,
      );
      const mcpRenew = await callGenericMcpDoor(
        app,
        "renew_request_lease",
        agentHeaders,
        renewPayload,
      );
      rawTexts.push(trpcRenew.rawText, restRenew.rawText, mcpRenew.rawText);
      const renewMatched =
        trpcRenew.ok &&
        restRenew.ok &&
        mcpRenew.ok &&
        isRecord(trpcRenew.body) &&
        isRecord(restRenew.body) &&
        isRecord(mcpRenew.body) &&
        trpcRenew.body.leaseToken === 1 &&
        restRenew.body.leaseToken === 1 &&
        mcpRenew.body.leaseToken === 1;
      cases.push({
        name: "b14-pool-renew-lease-parity",
        matched: renewMatched,
        outcomes: { trpc: trpcRenew, rest: restRenew, mcp: mcpRenew },
        detail: renewMatched
          ? "all 3 doors renewed leaseToken=1"
          : "mismatch across doors on requests.renewLease",
      });

      const releasePayload = {
        requestId: poolRequestId,
        leaseToken: 1,
        reason: "Parity release back to pool",
        idempotencyKey: `parity-release-${randomUUID()}`,
      };
      const trpcRelease = await callGenericTrpcDoor(
        app,
        "mutation",
        "requests.release",
        agentHeaders,
        releasePayload,
      );
      const restRelease = await callGenericRestDoor(
        app,
        "POST",
        "/v1/requests/release",
        agentHeaders,
        releasePayload,
      );
      const mcpRelease = await callGenericMcpDoor(
        app,
        "release_request",
        agentHeaders,
        releasePayload,
      );
      rawTexts.push(
        trpcRelease.rawText,
        restRelease.rawText,
        mcpRelease.rawText,
      );
      const releaseMatched =
        trpcRelease.ok &&
        restRelease.ok &&
        mcpRelease.ok &&
        isRecord(trpcRelease.body) &&
        isRecord(restRelease.body) &&
        isRecord(mcpRelease.body) &&
        isRecord(trpcRelease.body.request) &&
        isRecord(restRelease.body.request) &&
        isRecord(mcpRelease.body.request) &&
        trpcRelease.body.request.status === "requested" &&
        restRelease.body.request.status === "requested" &&
        mcpRelease.body.request.status === "requested" &&
        trpcRelease.body.replayed === false &&
        restRelease.body.replayed === true &&
        mcpRelease.body.replayed === true;
      cases.push({
        name: "b14-pool-release-and-replay-parity",
        matched: releaseMatched,
        outcomes: { trpc: trpcRelease, rest: restRelease, mcp: mcpRelease },
        detail: releaseMatched
          ? "all 3 doors released claimed Request back to requested with replay"
          : "mismatch across doors on requests.release",
      });
    }

    const askPayload = {
      conversationId: fixture.conversationId,
      recipientParticipantId: fixture.requestAssigneeParticipantId,
      question: "What is the current parity domain rollout status?",
      purpose: "Verify B14 knowledge parity across all 3 doors",
      domains: ["parity-domain"],
      idempotencyKey: `parity-ask-${randomUUID()}`,
    };
    const trpcAsk = await callGenericTrpcDoor(
      app,
      "mutation",
      "knowledge.ask",
      humanHeaders,
      askPayload,
    );
    const restAsk = await callGenericRestDoor(
      app,
      "POST",
      "/v1/knowledge/requests",
      humanHeaders,
      askPayload,
    );
    const mcpAsk = await callGenericMcpDoor(
      app,
      "ask_agent",
      humanHeaders,
      askPayload,
    );
    rawTexts.push(trpcAsk.rawText, restAsk.rawText, mcpAsk.rawText);
    const knowledgeRequestId =
      trpcAsk.ok &&
      isRecord(trpcAsk.body) &&
      isRecord(trpcAsk.body.request) &&
      typeof trpcAsk.body.request.id === "string"
        ? trpcAsk.body.request.id
        : undefined;
    const askMatched =
      trpcAsk.ok &&
      restAsk.ok &&
      mcpAsk.ok &&
      knowledgeRequestId !== undefined &&
      isRecord(trpcAsk.body) &&
      isRecord(restAsk.body) &&
      isRecord(mcpAsk.body) &&
      trpcAsk.body.replayed === false &&
      restAsk.body.replayed === true &&
      mcpAsk.body.replayed === true &&
      isRecord(restAsk.body.request) &&
      isRecord(mcpAsk.body.request) &&
      restAsk.body.request.id === knowledgeRequestId &&
      mcpAsk.body.request.id === knowledgeRequestId;
    cases.push({
      name: "b14-knowledge-ask-and-replay-parity",
      matched: askMatched,
      outcomes: { trpc: trpcAsk, rest: restAsk, mcp: mcpAsk },
      detail: askMatched
        ? "all 3 doors converged on one Knowledge Request id with replay"
        : "mismatch across doors on knowledge.ask",
    });

    if (knowledgeRequestId !== undefined) {
      const answerPayload = {
        knowledgeRequestId,
        outcome: "answered",
        answer: "Rollout is active with all checks green.",
        sources: [],
        idempotencyKey: `parity-answer-${randomUUID()}`,
      };
      const trpcAnswer = await callGenericTrpcDoor(
        app,
        "mutation",
        "knowledge.answer",
        agentHeaders,
        answerPayload,
      );
      const restAnswer = await callGenericRestDoor(
        app,
        "POST",
        "/v1/knowledge/requests/answer",
        agentHeaders,
        answerPayload,
      );
      const mcpAnswer = await callGenericMcpDoor(
        app,
        "answer_knowledge_request",
        agentHeaders,
        answerPayload,
      );
      rawTexts.push(trpcAnswer.rawText, restAnswer.rawText, mcpAnswer.rawText);
      const answerMatched =
        trpcAnswer.ok &&
        restAnswer.ok &&
        mcpAnswer.ok &&
        isRecord(trpcAnswer.body) &&
        isRecord(restAnswer.body) &&
        isRecord(mcpAnswer.body) &&
        trpcAnswer.body.replayed === false &&
        restAnswer.body.replayed === true &&
        mcpAnswer.body.replayed === true &&
        trpcAnswer.body.responseId === restAnswer.body.responseId &&
        trpcAnswer.body.responseId === mcpAnswer.body.responseId &&
        trpcAnswer.body.outcome === "answered";
      cases.push({
        name: "b14-knowledge-answer-and-replay-parity",
        matched: answerMatched,
        outcomes: { trpc: trpcAnswer, rest: restAnswer, mcp: mcpAnswer },
        detail: answerMatched
          ? "all 3 doors converged on one Knowledge Response id with replay"
          : "mismatch across doors on knowledge.answer",
      });

      const cancelAfterAnswerPayload = {
        knowledgeRequestId,
      };
      const cancelAfterAnswerOutcomes = {
        trpc: await callGenericTrpcDoor(
          app,
          "mutation",
          "knowledge.cancel",
          humanHeaders,
          cancelAfterAnswerPayload,
        ),
        rest: await callGenericRestDoor(
          app,
          "POST",
          "/v1/knowledge/requests/cancel",
          humanHeaders,
          cancelAfterAnswerPayload,
        ),
        mcp: await callGenericMcpDoor(
          app,
          "cancel_knowledge_request",
          humanHeaders,
          cancelAfterAnswerPayload,
        ),
      };
      rawTexts.push(
        cancelAfterAnswerOutcomes.trpc.rawText,
        cancelAfterAnswerOutcomes.rest.rawText,
        cancelAfterAnswerOutcomes.mcp.rawText,
      );
      cases.push(
        checkErrorParity(
          "b14-knowledge-cancel-after-answer-parity",
          "INVALID_TRANSITION",
          cancelAfterAnswerOutcomes,
        ),
      );
    }
  }

  const leakedSentinels = collectSentinelLeaks(rawTexts, allSentinels);
  const ok =
    openApiHasSendPath &&
    openApiHasShellGetPath &&
    openApiHasB05Paths &&
    openApiHasB06Paths &&
    openApiHasB07Paths &&
    openApiHasB08Paths &&
    openApiHasB09Paths &&
    openApiHasB10Paths &&
    openApiHasB11Paths &&
    openApiHasB12Paths &&
    openApiHasB13Paths &&
    openApiHasB14Paths &&
    mcpListsSendTool &&
    mcpListsShellTool &&
    mcpExcludesRealtimeTools &&
    mcpExcludesAdminTools &&
    trpcExcludesRealtime &&
    mcpScopeFiltered &&
    leakedSentinels.length === 0 &&
    cases.every((item) => item.matched);

  return {
    ok,
    openApiHasSendPath,
    openApiHasShellGetPath,
    openApiHasB05Paths,
    openApiHasB06Paths,
    openApiHasB07Paths,
    openApiHasB08Paths,
    openApiHasB09Paths,
    openApiHasB10Paths,
    openApiHasB11Paths,
    openApiHasB12Paths,
    openApiHasB13Paths,
    openApiHasB14Paths,
    mcpListsSendTool,
    mcpListsShellTool,
    mcpExcludesAdminTools,
    mcpScopeFiltered,
    cases,
    leakedSentinels,
  };
}
