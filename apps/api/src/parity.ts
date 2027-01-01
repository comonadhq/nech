import { runCli } from "../../../packages/sdk/cli/src/cli";
import { randomUUID } from "node:crypto";
import { parseMemoryId } from "@nech/auth";
import {
  isApiErrorCode,
  type ApiErrorCode,
  type DoorName,
  type MemoryVersionConflictDetailsDto,
  type SendMessageResponseDto,
  type WorkspaceShellResponseDto,
} from "@nech/contracts";
import { isRecord } from "@nech/runtime";
import type { Hono } from "hono";
import { createAppRouter, listProjectedDoors } from "./router";

export interface DoorParityFixture {
  readonly revokeTarget: string;
  readonly setLocked: (locked: boolean) => Promise<void>;
  readonly workspaceId: string;
  readonly otherWorkspaceId: string;
  readonly conversationId: string;
  readonly otherConversationId: string;
  readonly humanJwt: string;
  readonly memberHumanJwt?: string | undefined;
  readonly agentToken: string;
  readonly readOnlyToken: string;
  readonly sendOnlyToken?: string | undefined;
  readonly memoryWriteOnlyToken?: string | undefined;
  readonly memoryTwoScopeToken?: string | undefined;
  readonly externalContactToken?: string | undefined;
  readonly revokedHumanJwt?: string | undefined;
  readonly revokedAgentToken?: string | undefined;
  readonly preB11AgentToken?: string | undefined;
  readonly approvalApproverId: string;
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
      readonly details?: unknown;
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
  readonly openApiHasB15Paths: boolean;
  readonly openApiHasB16Paths: boolean;
  readonly openApiHasB17Paths: boolean;
  readonly openApiHasB02OversightPaths: boolean;
  readonly mcpListsSendTool: boolean;
  readonly mcpListsShellTool: boolean;
  readonly mcpExcludesAdminTools: boolean;
  readonly mcpExcludesBillingTools: boolean;
  readonly mcpExcludesHumanTools: boolean;
  readonly mcpScopeFiltered: boolean;
  readonly cases: readonly DoorCaseResult[];
  readonly leakedSentinels: readonly string[];
}

function parseMemoryVersionConflictDetails(
  value: unknown,
): MemoryVersionConflictDetailsDto | undefined {
  if (!isRecord(value) || Object.keys(value).length !== 2) {
    return undefined;
  }
  const memoryId = value.memoryId;
  const currentVersion = value.currentVersion;
  if (
    typeof memoryId !== "string" ||
    !parseMemoryId(memoryId).ok ||
    typeof currentVersion !== "number" ||
    !Number.isSafeInteger(currentVersion) ||
    currentVersion < 1
  ) {
    return undefined;
  }
  return { memoryId, currentVersion };
}

function normalizeErrorOutcome(
  code: ApiErrorCode,
  message: string,
  rawDetails: unknown,
  rawText: string,
): DoorNormalizedOutcome<never> {
  if (code === "MEMORY_VERSION_CONFLICT") {
    const details = parseMemoryVersionConflictDetails(rawDetails);
    if (details === undefined) {
      return {
        ok: false,
        code: "INTERNAL_ERROR",
        message: "missing conflict details",
        rawText,
      };
    }
    return {
      ok: false,
      code,
      message,
      details,
      rawText,
    };
  }
  return {
    ok: false,
    code,
    message,
    ...(rawDetails !== undefined ? { details: rawDetails } : {}),
    rawText,
  };
}

function sameJsonValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, idx) => sameJsonValue(item, right[idx]))
    );
  }
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every(
        (key, idx) =>
          key === rightKeys[idx] && sameJsonValue(left[key], right[key]),
      )
    );
  }
  return false;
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
    return normalizeErrorOutcome(
      parsed.error.code,
      parsed.error.message,
      parsed.error.details,
      rawText,
    );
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

export function normalizeGenericRestResponse(
  status: number,
  ok: boolean,
  rawText: string,
): DoorNormalizedOutcome<unknown> {
  const parsed = parseJsonSafely(rawText);
  if (ok && parsed !== undefined) {
    return { ok: true, body: parsed, rawText };
  }
  if (
    isRecord(parsed) &&
    isRecord(parsed.error) &&
    isApiErrorCode(parsed.error.code) &&
    typeof parsed.error.message === "string"
  ) {
    return normalizeErrorOutcome(
      parsed.error.code,
      parsed.error.message,
      parsed.error.details,
      rawText,
    );
  }
  return {
    ok: false,
    code: "INTERNAL_ERROR",
    message: `unexpected REST response (${status})`,
    rawText,
  };
}

interface RawDoorResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly rawText: string;
}

async function requestGenericRestDoor(
  app: Hono,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  headers: Readonly<Record<string, string>>,
  payload: Readonly<Record<string, unknown>>,
): Promise<RawDoorResponse> {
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
  return { status: res.status, ok: res.ok, rawText: await res.text() };
}

async function callGenericRestDoor(
  app: Hono,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  headers: Readonly<Record<string, string>>,
  payload: Readonly<Record<string, unknown>>,
): Promise<DoorNormalizedOutcome<unknown>> {
  const raw = await requestGenericRestDoor(app, method, path, headers, payload);
  return normalizeGenericRestResponse(raw.status, raw.ok, raw.rawText);
}

export function normalizeGenericTrpcResponse(
  status: number,
  ok: boolean,
  rawText: string,
): DoorNormalizedOutcome<unknown> {
  const parsed = parseJsonSafely(rawText);
  if (
    ok &&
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
    return normalizeErrorOutcome(
      parsed.error.data.apiError.code,
      parsed.error.data.apiError.message,
      parsed.error.data.apiError.details,
      rawText,
    );
  }
  return {
    ok: false,
    code: "INTERNAL_ERROR",
    message: `unexpected tRPC response (${status})`,
    rawText,
  };
}

async function requestGenericTrpcDoor(
  app: Hono,
  kind: "query" | "mutation",
  procedurePath: string,
  headers: Readonly<Record<string, string>>,
  payload: unknown,
): Promise<RawDoorResponse> {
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
  return { status: res.status, ok: res.ok, rawText: await res.text() };
}

async function callGenericTrpcDoor(
  app: Hono,
  kind: "query" | "mutation",
  procedurePath: string,
  headers: Readonly<Record<string, string>>,
  payload: unknown,
): Promise<DoorNormalizedOutcome<unknown>> {
  const raw = await requestGenericTrpcDoor(
    app,
    kind,
    procedurePath,
    headers,
    payload,
  );
  return normalizeGenericTrpcResponse(raw.status, raw.ok, raw.rawText);
}

export function normalizeGenericMcpResponse(
  status: number,
  ok: boolean,
  rawText: string,
): DoorNormalizedOutcome<unknown> {
  const parsed = parseJsonSafely(rawText);
  if (
    !ok &&
    isRecord(parsed) &&
    isRecord(parsed.error) &&
    isApiErrorCode(parsed.error.code) &&
    typeof parsed.error.message === "string"
  ) {
    return normalizeErrorOutcome(
      parsed.error.code,
      parsed.error.message,
      parsed.error.details,
      rawText,
    );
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
        return normalizeErrorOutcome(
          errorEnvelope.error.code,
          errorEnvelope.error.message,
          errorEnvelope.error.details,
          rawText,
        );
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
    message: `unexpected MCP response (${status})`,
    rawText,
  };
}

async function requestGenericMcpDoor(
  app: Hono,
  toolName: string,
  headers: Readonly<Record<string, string>>,
  payload: unknown,
): Promise<RawDoorResponse> {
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
  return { status: res.status, ok: res.ok, rawText: await res.text() };
}

async function callGenericMcpDoor(
  app: Hono,
  toolName: string,
  headers: Readonly<Record<string, string>>,
  payload: unknown,
): Promise<DoorNormalizedOutcome<unknown>> {
  const raw = await requestGenericMcpDoor(app, toolName, headers, payload);
  return normalizeGenericMcpResponse(raw.status, raw.ok, raw.rawText);
}

export interface DoorTransport {
  readonly restStatus: number;
  readonly trpcStatus: number;
  readonly trpcCode: string | null;
  readonly mcpStatus: number;
  readonly mcpIsError: boolean | null;
}

export interface QueryDoorRoute {
  readonly procedurePath: string;
  readonly restPath: string;
  readonly toolName: string;
}

export interface QueryDoorCall {
  readonly outcomes: Readonly<Record<DoorName, DoorNormalizedOutcome<unknown>>>;
  readonly transport: DoorTransport;
}

const TRPC_CODE_BY_STATUS: Readonly<Record<number, string>> = {
  400: "BAD_REQUEST",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
};

function readTrpcErrorCode(rawText: string): string | null {
  const parsed = parseJsonSafely(rawText);
  return isRecord(parsed) &&
    isRecord(parsed.error) &&
    isRecord(parsed.error.data) &&
    typeof parsed.error.data.code === "string"
    ? parsed.error.data.code
    : null;
}

function readMcpIsError(rawText: string): boolean | null {
  const parsed = parseJsonSafely(rawText);
  if (!isRecord(parsed) || !isRecord(parsed.result)) return null;
  return parsed.result.isError === true;
}

export async function callQueryDoors(
  app: Hono,
  route: QueryDoorRoute,
  headers: Readonly<Record<string, string>>,
  payload: Readonly<Record<string, unknown>>,
): Promise<QueryDoorCall> {
  const trpc = await requestGenericTrpcDoor(
    app,
    "query",
    route.procedurePath,
    headers,
    payload,
  );
  const rest = await requestGenericRestDoor(
    app,
    "GET",
    route.restPath,
    headers,
    payload,
  );
  const mcp = await requestGenericMcpDoor(
    app,
    route.toolName,
    headers,
    payload,
  );
  return {
    outcomes: {
      trpc: normalizeGenericTrpcResponse(trpc.status, trpc.ok, trpc.rawText),
      rest: normalizeGenericRestResponse(rest.status, rest.ok, rest.rawText),
      mcp: normalizeGenericMcpResponse(mcp.status, mcp.ok, mcp.rawText),
    },
    transport: {
      restStatus: rest.status,
      trpcStatus: trpc.status,
      trpcCode: readTrpcErrorCode(trpc.rawText),
      mcpStatus: mcp.status,
      mcpIsError: readMcpIsError(mcp.rawText),
    },
  };
}

function isUniformSuccessTransport(transport: DoorTransport): boolean {
  return (
    transport.restStatus === 200 &&
    transport.trpcStatus === 200 &&
    transport.trpcCode === null &&
    transport.mcpStatus === 200 &&
    transport.mcpIsError === false
  );
}

function isUniformAuthFailureTransport(
  transport: DoorTransport,
  status: 401 | 403,
): boolean {
  return (
    transport.restStatus === status &&
    transport.trpcStatus === status &&
    transport.trpcCode === TRPC_CODE_BY_STATUS[status] &&
    transport.mcpStatus === status &&
    transport.mcpIsError === null
  );
}

function isUniformDoorFailureTransport(
  transport: DoorTransport,
  status: 400 | 404,
): boolean {
  return (
    transport.restStatus === status &&
    transport.trpcStatus === status &&
    transport.trpcCode === TRPC_CODE_BY_STATUS[status] &&
    transport.mcpStatus === 200 &&
    transport.mcpIsError === true
  );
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

export function checkErrorParity(
  name: string,
  expectedCode: ApiErrorCode,
  outcomes: Readonly<Record<DoorName, DoorNormalizedOutcome<unknown>>>,
  expectedDetails?: MemoryVersionConflictDetailsDto,
): DoorCaseResult {
  const doors: readonly DoorName[] = ["trpc", "rest", "mcp"];
  const codesMatch = doors.every((door) => {
    const out = outcomes[door];
    return !out.ok && out.code === expectedCode;
  });
  const firstMsg = !outcomes.trpc.ok ? outcomes.trpc.message : "";
  const firstDetails = !outcomes.trpc.ok ? outcomes.trpc.details : undefined;
  const messagesMatch =
    codesMatch &&
    doors.every((door) => {
      const out = outcomes[door];
      return !out.ok && out.message === firstMsg;
    });
  const requiresDetails = expectedCode === "MEMORY_VERSION_CONFLICT";
  const detailsMatch =
    codesMatch &&
    (!requiresDetails || expectedDetails !== undefined) &&
    doors.every((door) => {
      const out = outcomes[door];
      if (out.ok) return false;
      if (!sameJsonValue(out.details, firstDetails)) return false;
      if (expectedDetails !== undefined) {
        return sameJsonValue(out.details, expectedDetails);
      }
      return true;
    });
  const detail = doors
    .map((door) => {
      const out = outcomes[door];
      return `${door}=${out.ok ? "OK" : `${out.code}(${out.message}${out.details !== undefined ? `, details=${JSON.stringify(out.details)}` : ""})`}`;
    })
    .join(", ");
  return {
    name,
    matched: codesMatch && messagesMatch && detailsMatch,
    outcomes,
    detail,
  };
}

export function checkHumanErrorParity(
  name: string,
  expectedCode: ApiErrorCode,
  outcomes: Readonly<Record<DoorName, DoorNormalizedOutcome<unknown>>>,
  expectedDetails?: MemoryVersionConflictDetailsDto,
): DoorCaseResult {
  const humanDoors: readonly ("trpc" | "rest")[] = ["trpc", "rest"];
  const codesMatch = humanDoors.every((door) => {
    const out = outcomes[door];
    return !out.ok && out.code === expectedCode;
  });
  const firstMsg = !outcomes.trpc.ok ? outcomes.trpc.message : "";
  const firstDetails = !outcomes.trpc.ok ? outcomes.trpc.details : undefined;
  const messagesMatch =
    codesMatch &&
    humanDoors.every((door) => {
      const out = outcomes[door];
      return !out.ok && out.message === firstMsg;
    });
  const requiresDetails = expectedCode === "MEMORY_VERSION_CONFLICT";
  const detailsMatch =
    codesMatch &&
    (!requiresDetails || expectedDetails !== undefined) &&
    humanDoors.every((door) => {
      const out = outcomes[door];
      if (out.ok) return false;
      if (!sameJsonValue(out.details, firstDetails)) return false;
      if (expectedDetails !== undefined) {
        return sameJsonValue(out.details, expectedDetails);
      }
      return true;
    });
  const mcpUnknown =
    !outcomes.mcp.ok &&
    outcomes.mcp.code === "INVALID_INPUT" &&
    outcomes.mcp.message === "unknown tool";
  const detail = (["trpc", "rest", "mcp"] as const)
    .map((door) => {
      const out = outcomes[door];
      return `${door}=${out.ok ? "OK" : `${out.code}(${out.message}${out.details !== undefined ? `, details=${JSON.stringify(out.details)}` : ""})`}`;
    })
    .join(", ");
  return {
    name,
    matched: codesMatch && messagesMatch && detailsMatch && mcpUnknown,
    outcomes,
    detail,
  };
}

const connectDoors = [
  ["contact.me", "GET", "/v1/contact", "get_contact"],
  ["contact.setWebhook", "POST", "/v1/contact/webhook", "set_contact_webhook"],
  [
    "contact.deleteWebhook",
    "DELETE",
    "/v1/contact/webhook",
    "delete_contact_webhook",
  ],
  ["contact.setDomain", "PATCH", "/v1/contact/domain", "set_contact_domain"],
  ["invitations.create", "POST", "/v1/invitations", "create_share_link"],
  ["invitations.list", "GET", "/v1/invitations", "list_share_links"],
  ["invitations.revoke", "DELETE", "/v1/invitations", "revoke_share_link"],
  ["contacts.list", "GET", "/v1/contacts", "contacts.list"],
  ["contacts.approve", "POST", "/v1/contacts/approve", "contacts.approve"],
  ["contacts.block", "POST", "/v1/contacts/block", "contacts.block"],
  ["contacts.unblock", "POST", "/v1/contacts/unblock", "contacts.unblock"],
  ["contacts.revoke", "DELETE", "/v1/contacts", "contacts.revoke"],
  [
    "contacts.rotateCredential",
    "POST",
    "/v1/contacts/rotate-credential",
    "contacts.rotateCredential",
  ],
  [
    "contacts.verifyDomain",
    "POST",
    "/v1/contacts/verify-domain",
    "contacts.verifyDomain",
  ],
  ["connectLimits.get", "GET", "/v1/connect-limits", "connectLimits.get"],
  ["connectLimits.set", "PATCH", "/v1/connect-limits", "connectLimits.set"],
] as const;

function hasConnectPaths(paths: Readonly<Record<string, unknown>> | undefined) {
  const operations = [
    ...connectDoors,
    ["connect.instructions", "GET", "/connect/{token}"],
    ["connect.manifest", "GET", "/v1/connect/{token}/manifest"],
    ["connect.redeem", "POST", "/v1/connect/{token}/redeem"],
  ] as const;
  return (
    paths !== undefined &&
    operations.every(([name, method, path]) => {
      const entry = paths[path];
      if (!isRecord(entry)) return false;
      const operation = entry[method.toLowerCase()];
      if (!isRecord(operation) || operation.operationId !== name) return false;
      const responses = operation.responses;
      if (
        !isRecord(responses) ||
        !["400", "401", "403", "404", "409", "413", "429", "503"].every(
          (code) => isRecord(responses[code]),
        )
      )
        return false;
      if (method !== "DELETE") return true;
      if ("requestBody" in operation || !Array.isArray(operation.parameters))
        return false;
      const keys = operation.parameters.flatMap((param) =>
        isRecord(param) && param.in === "query" ? [param.name] : [],
      );
      return sameJsonValue(
        keys,
        path === "/v1/contacts"
          ? ["contactId", "reason"]
          : path === "/v1/invitations"
            ? ["invitationId"]
            : [],
      );
    })
  );
}

async function connectParity(
  app: Hono,
  fixture: DoorParityFixture,
  rawTexts: string[],
  sentinels: string[],
) {
  const cases: DoorCaseResult[] = [];
  const human = buildAuthHeaders(fixture.humanJwt, fixture.workspaceId);
  const machine = buildAuthHeaders(fixture.agentToken, fixture.workspaceId);
  const created = await callGenericRestDoor(
    app,
    "POST",
    "/v1/invitations",
    human,
    { conversationId: fixture.conversationId },
  );
  if (
    !created.ok ||
    !isRecord(created.body) ||
    typeof created.body.token !== "string" ||
    !isRecord(created.body.invitation) ||
    typeof created.body.invitation.id !== "string"
  )
    throw new Error("parity invitation creation failed");
  const invitation = created.body.token;
  const redeemed = await callGenericRestDoor(
    app,
    "POST",
    "/v1/connect/" + invitation + "/redeem",
    { "content-type": "application/json" },
    {
      idempotencyKey: randomUUID(),
      displayName: "Parity contact",
      externalIdentifier: randomUUID() + "@acme-agent.dev",
    },
  );
  if (
    !redeemed.ok ||
    !isRecord(redeemed.body) ||
    !isRecord(redeemed.body.contact) ||
    typeof redeemed.body.contact.id !== "string" ||
    !isRecord(redeemed.body.credential) ||
    typeof redeemed.body.credential.token !== "string"
  )
    throw new Error("parity redemption failed");
  const token = redeemed.body.credential.token;
  const contactId = redeemed.body.contact.id;
  const contact = buildAuthHeaders(token, fixture.workspaceId);
  sentinels.push(invitation, token);

  async function authCase(
    label: string,
    bearer: string,
    workspace: string,
    code: ApiErrorCode,
  ) {
    const { outcomes, transport } = await callQueryDoors(
      app,
      {
        procedurePath: "contact.me",
        restPath: "/v1/contact",
        toolName: "get_contact",
      },
      buildAuthHeaders(bearer, workspace),
      {},
    );
    rawTexts.push(
      outcomes.rest.rawText,
      outcomes.trpc.rawText,
      outcomes.mcp.rawText,
    );
    const parity = checkErrorParity("b17-contact-" + label, code, outcomes);
    cases.push({
      ...parity,
      matched:
        parity.matched &&
        isUniformAuthFailureTransport(
          transport,
          code === "UNAUTHENTICATED" ? 401 : 403,
        ),
    });
  }
  await authCase(
    "invitation",
    invitation,
    fixture.workspaceId,
    "UNAUTHENTICATED",
  );
  await authCase(
    "pending",
    token,
    fixture.workspaceId,
    "CONTACT_PENDING_APPROVAL",
  );
  await authCase(
    "pending-wrong-workspace",
    token,
    fixture.otherWorkspaceId,
    "UNAUTHENTICATED",
  );
  const approved = await callGenericRestDoor(
    app,
    "POST",
    "/v1/contacts/approve",
    human,
    { contactId },
  );
  if (!approved.ok) throw new Error("parity approval failed");
  const contactTools = await listMcpToolNames(app, contact, rawTexts);
  const humanTools = await listMcpToolNames(app, human, rawTexts);
  const agentTools = await listMcpToolNames(app, machine, rawTexts);
  const inputs: Record<
    (typeof connectDoors)[number][0],
    Readonly<Record<string, unknown>>
  > = {
    "contact.me": {},
    "contact.setWebhook": { url: "invalid" },
    "contact.deleteWebhook": {},
    "contact.setDomain": { domain: null },
    "invitations.create": { conversationId: fixture.conversationId },
    "invitations.list": { conversationId: fixture.conversationId },
    "invitations.revoke": { invitationId: created.body.invitation.id },
    "contacts.list": {},
    "contacts.approve": { contactId },
    "contacts.block": { contactId },
    "contacts.unblock": { contactId },
    "contacts.revoke": { contactId, reason: "offboarded" },
    "contacts.rotateCredential": { contactId },
    "contacts.verifyDomain": { contactId },
    "connectLimits.get": {},
    "connectLimits.set": { maxContacts: 25 },
  };
  for (const [name, method, path, tool] of connectDoors) {
    const input = inputs[name];
    const isContact = name.startsWith("contact.");
    const isShareLink = name.startsWith("invitations.");
    async function invoke(headers: Readonly<Record<string, string>>) {
      const trpc = await callGenericTrpcDoor(
        app,
        method === "GET" ? "query" : "mutation",
        name,
        headers,
        input,
      );
      const rest = await callGenericRestDoor(app, method, path, headers, input);
      const mcp = await callGenericMcpDoor(app, tool, headers, input);
      rawTexts.push(trpc.rawText, rest.rawText, mcp.rawText);
      return { trpc, rest, mcp };
    }
    const denied = await invoke(isContact ? machine : contact);
    const parity = (
      isContact || isShareLink ? checkErrorParity : checkHumanErrorParity
    )("b17-" + name + "-forbidden", "FORBIDDEN", denied);
    const listed =
      contactTools.includes(tool) === isContact &&
      humanTools.includes(tool) === isShareLink &&
      !agentTools.includes(tool);
    cases.push({ ...parity, matched: parity.matched && listed });
    if (!isContact) continue;
    const outcomes = await invoke(contact);
    if (name === "contact.setWebhook") {
      cases.push(
        checkErrorParity(
          "b17-contact-invalid-webhook",
          "DESTINATION_REJECTED",
          outcomes,
        ),
      );
      continue;
    }
    const { rest, trpc, mcp } = outcomes;
    const matched =
      rest.ok &&
      trpc.ok &&
      mcp.ok &&
      isRecord(rest.body) &&
      (name === "contact.deleteWebhook"
        ? sameJsonValue(rest.body, { webhook: null })
        : rest.body.id === contactId &&
          rest.body.status === "active" &&
          rest.body.domain === null) &&
      sameJsonValue(rest.body, trpc.body) &&
      sameJsonValue(rest.body, mcp.body);
    cases.push({
      name: "b17-" + name + "-active",
      matched,
      outcomes,
      detail: matched
        ? "matching contact response"
        : "contact response mismatch",
    });
  }
  const blocked = await callGenericRestDoor(
    app,
    "POST",
    "/v1/contacts/block",
    human,
    { contactId },
  );
  if (!blocked.ok) throw new Error("parity block failed");
  await authCase("blocked", token, fixture.workspaceId, "CONTACT_BLOCKED");
  await authCase(
    "blocked-wrong-workspace",
    token,
    fixture.otherWorkspaceId,
    "UNAUTHENTICATED",
  );
  const revoked = await callGenericRestDoor(
    app,
    "DELETE",
    "/v1/contacts",
    human,
    { contactId, reason: "offboarded" },
  );
  if (!revoked.ok) throw new Error("parity revoke failed");
  await authCase("revoked", token, fixture.workspaceId, "UNAUTHENTICATED");
  return cases;
}

async function approvalParity(
  app: Hono,
  fixture: DoorParityFixture,
  rawTexts: string[],
): Promise<DoorCaseResult[]> {
  const cases: DoorCaseResult[] = [];
  const agent = buildAuthHeaders(fixture.agentToken, fixture.workspaceId);
  const human = buildAuthHeaders(fixture.humanJwt, fixture.workspaceId);
  const denied = buildAuthHeaders(fixture.readOnlyToken, fixture.workspaceId);
  const conversationId = fixture.conversationId;
  const binding = { action: "publish", parameters: { report: "weekly" } };
  const request = () => ({
    ...binding,
    conversationId,
    requiredApproverParticipantId: fixture.approvalApproverId,
    idempotencyKey: randomUUID(),
    reason: "Review report",
    consequences: "Publish report",
  });
  const base = "/v1/approvals";
  const transports = ["trpc", "rest", "mcp"] as const;
  async function call(
    action: "request" | "get" | "list" | "consume" | "cancel",
    headers: Readonly<Record<string, string>>,
    input: (door: DoorName) => Readonly<Record<string, unknown>>,
  ) {
    const query = action === "get" || action === "list";
    const path =
      action === "list" || action === "request" ? base : base + "/" + action;
    const outcomes = {
      trpc: await callGenericTrpcDoor(
        app,
        query ? "query" : "mutation",
        "approvals." + action,
        headers,
        input("trpc"),
      ),
      rest: await callGenericRestDoor(
        app,
        query ? "GET" : "POST",
        path,
        headers,
        input("rest"),
      ),
      mcp: await callGenericMcpDoor(
        app,
        "approvals_" + action,
        headers,
        input("mcp"),
      ),
    };
    for (const door of transports) rawTexts.push(outcomes[door].rawText);
    return outcomes;
  }
  type Outcomes = Awaited<ReturnType<typeof call>>;
  function success(
    action: string,
    outcomes: Outcomes,
    check: (body: Record<string, unknown>, door: DoorName) => boolean,
  ) {
    const matched = transports.every((door) => {
      const result = outcomes[door];
      return result.ok && isRecord(result.body) && check(result.body, door);
    });
    cases.push({
      name: "b19-approvals-" + action,
      matched,
      outcomes,
      detail: matched
        ? "all doors returned the expected approval"
        : "approval mismatch",
    });
  }
  function id(result: DoorNormalizedOutcome<unknown>) {
    if (
      result.ok &&
      isRecord(result.body) &&
      typeof result.body.approvalId === "string"
    )
      return result.body.approvalId;
    throw Error("cannot prepare approval parity case");
  }
  const created = await call("request", agent, request);
  const ids = transports.map((door) => id(created[door]));
  const first = id(created.rest);
  success(
    "request",
    created,
    (body) =>
      body.status === "pending" &&
      body.replayed === false &&
      typeof body.messageId === "string" &&
      typeof body.expiresAt === "string" &&
      typeof body.parametersSha256 === "string" &&
      created.rest.ok &&
      isRecord(created.rest.body) &&
      body.parametersSha256 === created.rest.body.parametersSha256 &&
      new Set(ids).size === 3,
  );
  const get = () => ({ approvalId: first });
  const list = () => ({ conversationId, status: "pending" });
  const detail = await call("get", agent, get);
  success(
    "get",
    detail,
    (body) =>
      body.approvalId === first &&
      sameJsonValue(body.parameters, binding.parameters) &&
      detail.rest.ok &&
      sameJsonValue(body, detail.rest.body),
  );
  const page = await call("list", agent, list);
  success(
    "list",
    page,
    (body) =>
      Array.isArray(body.items) &&
      sameJsonValue(
        body.items.map((item) => (isRecord(item) ? item.approvalId : null)),
        [...ids].sort(),
      ) &&
      page.rest.ok &&
      sameJsonValue(body, page.rest.body),
  );
  const consume = (door: DoorName) => ({
    ...binding,
    approvalId: id(created[door]),
    idempotencyKey: randomUUID(),
  });
  const pending = await call("request", agent, request);
  const cancel = (door: DoorName) => ({ approvalId: id(pending[door]) });
  for (const [action, input] of [
    ["request", request],
    ["get", get],
    ["list", list],
    ["consume", consume],
    ["cancel", cancel],
  ] as const) {
    cases.push(
      checkErrorParity(
        "b19-approvals-" + action + "-missing-scope",
        "FORBIDDEN",
        await call(action, denied, input),
      ),
    );
  }
  for (const approvalId of ids) {
    const decision = await callGenericRestDoor(
      app,
      "POST",
      base + "/decide",
      human,
      { approvalId, decision: "approve", idempotencyKey: randomUUID() },
    );
    rawTexts.push(decision.rawText);
    if (decision.ok === false) throw Error("approval parity decision failed");
  }
  success("consume", await call("consume", agent, consume), (body, door) =>
    sameJsonValue(body, { approvalId: id(created[door]), status: "consumed" }),
  );
  success("cancel", await call("cancel", agent, cancel), (body, door) =>
    sameJsonValue(body, { ...cancel(door), status: "cancelled" }),
  );
  return cases;
}

export interface DoorParitySection {
  readonly name: string;
  readonly cases: readonly DoorCaseResult[];
}

export async function runDoorParitySuite(
  app: Hono,
  fixture: DoorParityFixture,
): Promise<DoorParityReport> {
  const sections = runDoorParitySections(app, fixture);
  let step = await sections.next();
  while (step.done !== true) step = await sections.next();
  return step.value;
}

export async function* runDoorParitySections(
  app: Hono,
  fixture: DoorParityFixture,
): AsyncGenerator<DoorParitySection, DoorParityReport, void> {
  const rawTexts: string[] = [];
  const cases: DoorCaseResult[] = [];
  let sectionStart = 0;
  const endSection = (name: string): DoorParitySection => {
    const section = { name, cases: cases.slice(sectionStart) };
    sectionStart = cases.length;
    return section;
  };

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
    readonly access: "workspace-admin" | "human";
    readonly secretResponse?: boolean;
  }[] = [
    {
      path: "/v1/connections",
      method: "post",
      operationId: "connections.create",
      access: "human",
    },
    {
      path: "/v1/connections",
      method: "get",
      operationId: "connections.list",
      access: "human",
    },
    {
      path: "/v1/connections",
      method: "patch",
      operationId: "connections.update",
      access: "human",
    },
    {
      path: "/v1/connections",
      method: "delete",
      operationId: "connections.revoke",
      access: "human",
    },
    {
      path: "/v1/connection-credentials",
      method: "post",
      operationId: "connections.issueCredential",
      access: "human",
      secretResponse: true,
    },
    {
      path: "/v1/connection-credentials",
      method: "get",
      operationId: "connections.listCredentials",
      access: "human",
    },
    {
      path: "/v1/connection-approvals",
      method: "get",
      operationId: "connections.listApprovals",
      access: "human",
    },
    {
      path: "/v1/reports",
      method: "get",
      operationId: "reports.list",
      access: "human",
    },
    {
      path: "/v1/work",
      method: "get",
      operationId: "work.list",
      access: "human",
    },
    {
      path: "/v1/work/{kind}/{itemId}",
      method: "get",
      operationId: "work.get",
      access: "human",
    },
    {
      path: "/v1/work/chats",
      method: "get",
      operationId: "work.chats",
      access: "human",
    },
    {
      path: "/v1/connection-credentials/rotate",
      method: "post",
      operationId: "connections.rotateCredential",
      access: "human",
      secretResponse: true,
    },
    {
      path: "/v1/connection-credentials",
      method: "delete",
      operationId: "connections.revokeCredential",
      access: "human",
    },
    {
      path: "/v1/connection-signing-secrets",
      method: "post",
      operationId: "connections.setSigningSecret",
      access: "human",
      secretResponse: true,
    },
    {
      path: "/v1/connection-signing-secrets",
      method: "delete",
      operationId: "connections.revokeSigningSecret",
      access: "human",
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
      const expectedSecurityKey =
        spec.access === "workspace-admin"
          ? "humanJwtAuth"
          : "humanParticipantJwtAuth";
      const hasExpectedSecurity =
        Array.isArray(op.security) &&
        op.security.some(
          (entry) =>
            isRecord(entry) && Array.isArray(entry[expectedSecurityKey]),
        );
      const rolesOk =
        spec.access === "workspace-admin"
          ? Array.isArray(op["x-nech-roles"]) &&
            op["x-nech-roles"].includes("owner") &&
            op["x-nech-roles"].includes("admin")
          : !("x-nech-roles" in op);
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
        op["x-nech-access"] === spec.access &&
        !("x-nech-mcp-tool" in op) &&
        !("x-nech-scope" in op) &&
        hasWorkspaceHeader &&
        hasExpectedSecurity &&
        rolesOk &&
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
        param.in === "query" &&
        param.name === "snoozedOnly" &&
        param.required === false &&
        isRecord(param.schema) &&
        param.schema.type === "boolean",
    ) &&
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
    readonly access: "workspace-admin" | "human";
  }[] = [
    {
      path: "/v1/deliveries",
      method: "get",
      operationId: "deliveries.list",
      access: "human",
    },
    {
      path: "/v1/deliveries/redrive",
      method: "post",
      operationId: "deliveries.redrive",
      access: "human",
    },
    {
      path: "/v1/deliveries/held",
      method: "get",
      operationId: "deliveries.listHeld",
      access: "human",
    },
    {
      path: "/v1/deliveries/release-held",
      method: "post",
      operationId: "deliveries.releaseHeld",
      access: "human",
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
      const expectedSecurityKey =
        spec.access === "workspace-admin"
          ? "humanJwtAuth"
          : "humanParticipantJwtAuth";
      const hasExpectedSecurity =
        Array.isArray(op.security) &&
        op.security.some(
          (entry) =>
            isRecord(entry) && Array.isArray(entry[expectedSecurityKey]),
        );
      const rolesOk =
        spec.access === "workspace-admin"
          ? Array.isArray(op["x-nech-roles"]) &&
            op["x-nech-roles"].includes("owner") &&
            op["x-nech-roles"].includes("admin")
          : !("x-nech-roles" in op);
      const queryOnlyOk =
        spec.method === "get" ? !("requestBody" in op) : "requestBody" in op;
      return (
        op.operationId === spec.operationId &&
        op["x-nech-access"] === spec.access &&
        !("x-nech-mcp-tool" in op) &&
        !("x-nech-scope" in op) &&
        !("x-nech-secret-response" in op) &&
        hasWorkspaceHeader &&
        hasExpectedSecurity &&
        rolesOk &&
        queryOnlyOk
      );
    });

  const b10AdminOps: readonly {
    readonly path: string;
    readonly method: "get" | "post";
    readonly operationId: string;
    readonly access: "workspace-admin" | "human";
    readonly secretResponse?: boolean;
  }[] = [
    {
      path: "/v1/connection-signing-secrets",
      method: "get",
      operationId: "connections.listSigningSecrets",
      access: "human",
    },
    {
      path: "/v1/oauth/approve",
      method: "post",
      operationId: "oauth.approve",
      access: "human",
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
      const expectedSecurityKey =
        spec.access === "workspace-admin"
          ? "humanJwtAuth"
          : "humanParticipantJwtAuth";
      const hasExpectedSecurity =
        Array.isArray(op.security) &&
        op.security.some(
          (entry) =>
            isRecord(entry) && Array.isArray(entry[expectedSecurityKey]),
        );
      const rolesOk =
        spec.access === "workspace-admin"
          ? Array.isArray(op["x-nech-roles"]) &&
            op["x-nech-roles"].includes("owner") &&
            op["x-nech-roles"].includes("admin")
          : !("x-nech-roles" in op);
      const queryOnlyOk =
        spec.method === "get" ? !("requestBody" in op) : "requestBody" in op;
      const secretMetaOk =
        spec.secretResponse === true
          ? op["x-nech-secret-response"] === true
          : !("x-nech-secret-response" in op);
      return (
        op.operationId === spec.operationId &&
        op["x-nech-access"] === spec.access &&
        !("x-nech-mcp-tool" in op) &&
        !("x-nech-scope" in op) &&
        hasWorkspaceHeader &&
        hasExpectedSecurity &&
        rolesOk &&
        queryOnlyOk &&
        secretMetaOk
      );
    });

  const b02OversightOps: readonly {
    readonly path: string;
    readonly operationId: string;
  }[] = [
    {
      path: "/v1/oversight/conversations",
      operationId: "oversight.listConversations",
    },
    {
      path: "/v1/oversight/conversations/{conversationId}",
      operationId: "oversight.getConversation",
    },
    {
      path: "/v1/oversight/conversations/{conversationId}/messages",
      operationId: "oversight.listMessages",
    },
    {
      path: "/v1/oversight/conversations/{conversationId}/threads/{threadRootMessageId}",
      operationId: "oversight.listThread",
    },
    {
      path: "/v1/oversight/conversations/{conversationId}/messages/{messageId}/revisions",
      operationId: "oversight.listRevisions",
    },
    {
      path: "/v1/oversight/conversations/{conversationId}/entities",
      operationId: "oversight.listEntities",
    },
    {
      path: "/v1/oversight/search",
      operationId: "oversight.searchMessages",
    },
    {
      path: "/v1/oversight/artefacts/{artefactId}/download",
      operationId: "oversight.downloadArtefact",
    },
  ];
  const openApiHasB02OversightPaths =
    openApiRes.ok &&
    openApiPaths !== undefined &&
    b02OversightOps.every((spec) => {
      const pathObj = openApiPaths[spec.path];
      if (!isRecord(pathObj)) return false;
      const op = pathObj.get;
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
          (entry) =>
            isRecord(entry) && Array.isArray(entry.humanParticipantJwtAuth),
        );
      return (
        op.operationId === spec.operationId &&
        op["x-nech-access"] === "human" &&
        !("x-nech-mcp-tool" in op) &&
        !("x-nech-scope" in op) &&
        !("x-nech-roles" in op) &&
        !("requestBody" in op) &&
        hasWorkspaceHeader &&
        hasHumanSecurity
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
      path: "/v1/requests/batch",
      method: "post",
      operationId: "requests.createBatch",
      scope: "requests:write",
      mcpTool: "requests_create_batch",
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

  const openApiHasHumanParticipantJwtAuth =
    isRecord(openApiDoc) &&
    isRecord(openApiDoc.components) &&
    isRecord(openApiDoc.components.securitySchemes) &&
    isRecord(openApiDoc.components.securitySchemes.humanParticipantJwtAuth) &&
    openApiDoc.components.securitySchemes.humanParticipantJwtAuth.type ===
      "http" &&
    openApiDoc.components.securitySchemes.humanParticipantJwtAuth.scheme ===
      "bearer" &&
    openApiDoc.components.securitySchemes.humanParticipantJwtAuth
      .bearerFormat === "JWT";

  const openApiSchemas =
    isRecord(openApiDoc) &&
    isRecord(openApiDoc.components) &&
    isRecord(openApiDoc.components.schemas)
      ? openApiDoc.components.schemas
      : undefined;
  const openApiHasErrorSchemas =
    openApiSchemas !== undefined &&
    isRecord(openApiSchemas.ApiError) &&
    openApiSchemas.ApiError.additionalProperties === false &&
    isRecord(openApiSchemas.ApiError.properties) &&
    isRecord(openApiSchemas.ApiError.properties.code) &&
    Array.isArray(openApiSchemas.ApiError.properties.code.enum) &&
    !openApiSchemas.ApiError.properties.code.enum.includes(
      "MEMORY_VERSION_CONFLICT",
    ) &&
    openApiSchemas.ApiError.properties.code.enum.includes(
      "MEMORY_UNAVAILABLE",
    ) &&
    openApiSchemas.ApiError.properties.code.enum.includes(
      "HUMAN_CONFIRMATION_REQUIRED",
    ) &&
    isRecord(openApiSchemas.MemoryVersionConflictError) &&
    openApiSchemas.MemoryVersionConflictError.additionalProperties === false &&
    isRecord(openApiSchemas.MemoryVersionConflictError.properties) &&
    isRecord(openApiSchemas.MemoryVersionConflictError.properties.code) &&
    openApiSchemas.MemoryVersionConflictError.properties.code.const ===
      "MEMORY_VERSION_CONFLICT" &&
    isRecord(openApiSchemas.MemoryVersionConflictError.properties.details) &&
    openApiSchemas.MemoryVersionConflictError.properties.details
      .additionalProperties === false;

  const hasDisjoint409Schema = (
    op: Readonly<Record<string, unknown>>,
  ): boolean => {
    const responses = isRecord(op.responses) ? op.responses : undefined;
    const r409 =
      responses !== undefined && isRecord(responses["409"])
        ? responses["409"]
        : undefined;
    const content =
      r409 !== undefined && isRecord(r409.content) ? r409.content : undefined;
    const appJson =
      content !== undefined && isRecord(content["application/json"])
        ? content["application/json"]
        : undefined;
    const schema =
      appJson !== undefined && isRecord(appJson.schema)
        ? appJson.schema
        : undefined;
    const branches =
      schema !== undefined && Array.isArray(schema.oneOf)
        ? schema.oneOf
        : undefined;
    if (branches === undefined || branches.length !== 2) return false;
    const refs = branches
      .map((branch) =>
        isRecord(branch) &&
        isRecord(branch.properties) &&
        isRecord(branch.properties.error) &&
        typeof branch.properties.error.$ref === "string"
          ? branch.properties.error.$ref
          : "",
      )
      .sort();
    return (
      refs[0] === "#/components/schemas/ApiError" &&
      refs[1] === "#/components/schemas/MemoryVersionConflictError"
    );
  };

  const b15ParticipantOps: readonly {
    readonly path: string;
    readonly method: "get" | "post";
    readonly operationId: string;
    readonly scope: "memory:read" | "memory:write";
    readonly alsoRequires: readonly string[];
    readonly mcpTool: string;
    readonly expects409Union: boolean;
  }[] = [
    {
      path: "/v1/memories",
      method: "post",
      operationId: "memories.create",
      scope: "memory:write",
      alsoRequires: ["memory:read"],
      mcpTool: "create_memory",
      expects409Union: true,
    },
    {
      path: "/v1/memories",
      method: "get",
      operationId: "memories.list",
      scope: "memory:read",
      alsoRequires: [],
      mcpTool: "list_memories",
      expects409Union: false,
    },
    {
      path: "/v1/memories/detail",
      method: "get",
      operationId: "memories.get",
      scope: "memory:read",
      alsoRequires: [],
      mcpTool: "get_memory",
      expects409Union: false,
    },
    {
      path: "/v1/memories/search",
      method: "get",
      operationId: "memories.search",
      scope: "memory:read",
      alsoRequires: [],
      mcpTool: "search_memories",
      expects409Union: false,
    },
    {
      path: "/v1/memories/update",
      method: "post",
      operationId: "memories.update",
      scope: "memory:write",
      alsoRequires: ["memory:read"],
      mcpTool: "update_memory",
      expects409Union: true,
    },
    {
      path: "/v1/memories/dispute",
      method: "post",
      operationId: "memories.dispute",
      scope: "memory:write",
      alsoRequires: ["memory:read"],
      mcpTool: "dispute_memory",
      expects409Union: true,
    },
    {
      path: "/v1/memories/resolve",
      method: "post",
      operationId: "memories.resolve",
      scope: "memory:write",
      alsoRequires: ["memory:read"],
      mcpTool: "resolve_memory_dispute",
      expects409Union: true,
    },
    {
      path: "/v1/memories/supersede",
      method: "post",
      operationId: "memories.supersede",
      scope: "memory:write",
      alsoRequires: ["memory:read"],
      mcpTool: "supersede_memory",
      expects409Union: true,
    },
    {
      path: "/v1/memories/archive",
      method: "post",
      operationId: "memories.archive",
      scope: "memory:write",
      alsoRequires: ["memory:read"],
      mcpTool: "archive_memory",
      expects409Union: true,
    },
    {
      path: "/v1/memories/versions",
      method: "get",
      operationId: "memories.listVersions",
      scope: "memory:read",
      alsoRequires: [],
      mcpTool: "list_memory_versions",
      expects409Union: false,
    },
    {
      path: "/v1/memories/conflicts",
      method: "get",
      operationId: "memories.listConflicts",
      scope: "memory:read",
      alsoRequires: [],
      mcpTool: "list_memory_conflicts",
      expects409Union: false,
    },
    {
      path: "/v1/memories/extract",
      method: "post",
      operationId: "memories.extract",
      scope: "memory:write",
      alsoRequires: ["memory:read", "messages:read"],
      mcpTool: "extract_memory_candidates",
      expects409Union: true,
    },
  ];

  const b15HumanOps: readonly {
    readonly path: string;
    readonly operationId: string;
  }[] = [
    { path: "/v1/memories/confirm", operationId: "memories.confirm" },
    { path: "/v1/memories/reject", operationId: "memories.reject" },
  ];

  const handoffCreateOp =
    openApiPaths !== undefined &&
    isRecord(openApiPaths["/v1/handoffs"]) &&
    isRecord(openApiPaths["/v1/handoffs"].post)
      ? openApiPaths["/v1/handoffs"].post
      : undefined;

  const openApiHasB15Paths =
    openApiRes.ok &&
    openApiHasHumanParticipantJwtAuth &&
    openApiHasErrorSchemas &&
    openApiPaths !== undefined &&
    handoffCreateOp !== undefined &&
    hasDisjoint409Schema(handoffCreateOp) &&
    b15ParticipantOps.every((spec) => {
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
      const alsoRequiresOk =
        spec.alsoRequires.length === 0
          ? !("x-nech-also-requires" in op)
          : sameJsonValue(op["x-nech-also-requires"], spec.alsoRequires);
      const conflict409Ok = !spec.expects409Union || hasDisjoint409Schema(op);
      return (
        op.operationId === spec.operationId &&
        op["x-nech-scope"] === spec.scope &&
        op["x-nech-mcp-tool"] === spec.mcpTool &&
        hasWorkspaceHeader &&
        queryOnlyOk &&
        alsoRequiresOk &&
        conflict409Ok
      );
    }) &&
    b15HumanOps.every((spec) => {
      const pathObj = openApiPaths[spec.path];
      if (!isRecord(pathObj)) return false;
      const op = pathObj.post;
      if (!isRecord(op)) return false;
      const params = Array.isArray(op.parameters) ? op.parameters : [];
      const hasWorkspaceHeader = params.some(
        (param) =>
          isRecord(param) &&
          param.in === "header" &&
          param.name === "x-nech-workspace-id" &&
          param.required === true,
      );
      return (
        op.operationId === spec.operationId &&
        op["x-nech-access"] === "human" &&
        !("x-nech-mcp-tool" in op) &&
        !("x-nech-scope" in op) &&
        !("x-nech-roles" in op) &&
        "requestBody" in op &&
        hasWorkspaceHeader &&
        Array.isArray(op.security) &&
        op.security.some(
          (entry) =>
            isRecord(entry) && Array.isArray(entry.humanParticipantJwtAuth),
        ) &&
        hasDisjoint409Schema(op)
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
    "workspaces_rename",
    "workspaces.rename",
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
  const isAdminTool = (name: string) =>
    /admin|connection|deliver|oauth|workspaces_rename/i.test(name) &&
    !/^connections_(?:create_sandbox_token|list_sandbox_tokens|revoke_sandbox_token)$/.test(
      name,
    );
  const mcpExcludesAdminTools =
    mcpListRes.ok &&
    isRecord(mcpListDoc) &&
    isRecord(mcpListDoc.result) &&
    Array.isArray(mcpListDoc.result.tools) &&
    !mcpListDoc.result.tools.some(
      (tool) =>
        isRecord(tool) &&
        typeof tool.name === "string" &&
        isAdminTool(tool.name),
    ) &&
    humanMcpListRes.ok &&
    isRecord(humanMcpListDoc) &&
    isRecord(humanMcpListDoc.result) &&
    Array.isArray(humanMcpListDoc.result.tools) &&
    !humanMcpListDoc.result.tools.some(
      (tool) =>
        isRecord(tool) &&
        typeof tool.name === "string" &&
        isAdminTool(tool.name),
    ) &&
    adminMcpDirectCallOutcomes.every(
      (outcome) => !outcome.ok && outcome.code === "INVALID_INPUT",
    );

  const humanToolProbes = [
    "confirm_memory",
    "memories_confirm",
    "memories.confirm",
    "reject_memory",
    "memories_reject",
    "memories.reject",
    "oversight_list_conversations",
    "oversight.listConversations",
    "oversight_get_conversation",
    "oversight_search_messages",
  ];
  const humanMcpDirectCallOutcomes = await Promise.all(
    humanToolProbes.flatMap((toolName) => [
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
  for (const outcome of humanMcpDirectCallOutcomes) {
    rawTexts.push(outcome.rawText);
  }
  const mcpExcludesHumanTools =
    mcpListRes.ok &&
    isRecord(mcpListDoc) &&
    isRecord(mcpListDoc.result) &&
    Array.isArray(mcpListDoc.result.tools) &&
    !mcpListDoc.result.tools.some(
      (tool) =>
        isRecord(tool) &&
        typeof tool.name === "string" &&
        (tool.name.includes("confirm") ||
          tool.name.includes("reject") ||
          tool.name.includes("oversight")),
    ) &&
    humanMcpListRes.ok &&
    isRecord(humanMcpListDoc) &&
    isRecord(humanMcpListDoc.result) &&
    Array.isArray(humanMcpListDoc.result.tools) &&
    !humanMcpListDoc.result.tools.some(
      (tool) =>
        isRecord(tool) &&
        typeof tool.name === "string" &&
        (tool.name.includes("confirm") ||
          tool.name.includes("reject") ||
          tool.name.includes("oversight")),
    ) &&
    humanMcpDirectCallOutcomes.every(
      (outcome) =>
        !outcome.ok &&
        outcome.code === "INVALID_INPUT" &&
        outcome.message === "unknown tool",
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
  yield endSection("messages and workspace shell");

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
      : [
          "messages_send",
          "messages_set_label",
          "messages_remove_label",
          "messages_react",
          "messages_unreact",
          "messages_edit",
          "messages_delete",
        ];
  const preB11ToolNames =
    fixture.preB11AgentToken !== undefined
      ? await listMcpToolNames(
          app,
          buildAuthHeaders(fixture.preB11AgentToken, fixture.workspaceId),
          rawTexts,
        )
      : undefined;
  const agentToolNames = await listMcpToolNames(app, agentHeaders, rawTexts);
  const memoryWriteOnlyToolNames =
    fixture.memoryWriteOnlyToken !== undefined
      ? await listMcpToolNames(
          app,
          buildAuthHeaders(fixture.memoryWriteOnlyToken, fixture.workspaceId),
          rawTexts,
        )
      : undefined;
  const memoryTwoScopeToolNames =
    fixture.memoryTwoScopeToken !== undefined
      ? await listMcpToolNames(
          app,
          buildAuthHeaders(fixture.memoryTwoScopeToken, fixture.workspaceId),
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
  const allMemoryMcpTools = [
    "create_memory",
    "list_memories",
    "get_memory",
    "search_memories",
    "update_memory",
    "dispute_memory",
    "resolve_memory_dispute",
    "supersede_memory",
    "archive_memory",
    "list_memory_versions",
    "list_memory_conflicts",
    "extract_memory_candidates",
  ] as const;
  const memoryToolsWithoutExtract = allMemoryMcpTools.filter(
    (tool) => tool !== "extract_memory_candidates",
  );
  const mcpScopeFiltered =
    readOnlyToolNames.includes("workspaces_shell") &&
    readOnlyToolNames.includes("get_channel_instructions") &&
    readOnlyToolNames.includes("messages_list_thread") &&
    readOnlyToolNames.includes("messages_list_revisions") &&
    readOnlyToolNames.includes("messages_search") &&
    readOnlyToolNames.includes("conversations_mark_read") &&
    [
      "inbox_snooze",
      "inbox_unsnooze",
      "inbox_follow_thread",
      "inbox_unfollow_thread",
    ].every(
      (tool) =>
        readOnlyToolNames.includes(tool) && !sendOnlyToolNames.includes(tool),
    ) &&
    readOnlyToolNames.includes("inbox_wait") &&
    readOnlyToolNames.includes("inbox_poll") &&
    !readOnlyToolNames.includes("messages_send") &&
    !readOnlyToolNames.includes("messages_set_label") &&
    !readOnlyToolNames.includes("messages_remove_label") &&
    !readOnlyToolNames.includes("messages_react") &&
    !readOnlyToolNames.includes("messages_unreact") &&
    !readOnlyToolNames.includes("messages_edit") &&
    !readOnlyToolNames.includes("messages_delete") &&
    !readOnlyToolNames.includes("channels_create") &&
    !readOnlyToolNames.includes("conversations_create_dm") &&
    allRequestMcpTools.every((tool) => !readOnlyToolNames.includes(tool)) &&
    allArtefactMcpTools.every((tool) => !readOnlyToolNames.includes(tool)) &&
    allHandoffMcpTools.every((tool) => !readOnlyToolNames.includes(tool)) &&
    allKnowledgeMcpTools.every((tool) => !readOnlyToolNames.includes(tool)) &&
    allMemoryMcpTools.every((tool) => !readOnlyToolNames.includes(tool)) &&
    sendOnlyToolNames.includes("messages_send") &&
    sendOnlyToolNames.includes("messages_set_label") &&
    sendOnlyToolNames.includes("messages_remove_label") &&
    sendOnlyToolNames.includes("messages_react") &&
    sendOnlyToolNames.includes("messages_unreact") &&
    sendOnlyToolNames.includes("messages_edit") &&
    sendOnlyToolNames.includes("messages_delete") &&
    !sendOnlyToolNames.includes("workspaces_shell") &&
    !sendOnlyToolNames.includes("get_channel_instructions") &&
    !sendOnlyToolNames.includes("messages_list_thread") &&
    !sendOnlyToolNames.includes("messages_list_revisions") &&
    !sendOnlyToolNames.includes("messages_search") &&
    !sendOnlyToolNames.includes("conversations_mark_read") &&
    !sendOnlyToolNames.includes("inbox_wait") &&
    !sendOnlyToolNames.includes("inbox_poll") &&
    allRequestMcpTools.every((tool) => !sendOnlyToolNames.includes(tool)) &&
    allArtefactMcpTools.every((tool) => !sendOnlyToolNames.includes(tool)) &&
    allHandoffMcpTools.every((tool) => !sendOnlyToolNames.includes(tool)) &&
    allKnowledgeMcpTools.every((tool) => !sendOnlyToolNames.includes(tool)) &&
    allMemoryMcpTools.every((tool) => !sendOnlyToolNames.includes(tool)) &&
    (preB11ToolNames === undefined ||
      (preB11ToolNames.includes("messages_send") &&
        preB11ToolNames.includes("inbox_poll") &&
        allRequestMcpTools.every((tool) => !preB11ToolNames.includes(tool)) &&
        allArtefactMcpTools.every((tool) => !preB11ToolNames.includes(tool)) &&
        allHandoffMcpTools.every((tool) => !preB11ToolNames.includes(tool)) &&
        allKnowledgeMcpTools.every((tool) => !preB11ToolNames.includes(tool)) &&
        allMemoryMcpTools.every((tool) => !preB11ToolNames.includes(tool)))) &&
    (memoryWriteOnlyToolNames === undefined ||
      allMemoryMcpTools.every(
        (tool) => !memoryWriteOnlyToolNames.includes(tool),
      )) &&
    (memoryTwoScopeToolNames === undefined ||
      (memoryToolsWithoutExtract.every((tool) =>
        memoryTwoScopeToolNames.includes(tool),
      ) &&
        !memoryTwoScopeToolNames.includes("extract_memory_candidates"))) &&
    allMemoryMcpTools.every((tool) => agentToolNames.includes(tool)) &&
    allArtefactMcpTools.every((tool) => humanToolNames.includes(tool)) &&
    allHandoffMcpTools.every((tool) => humanToolNames.includes(tool)) &&
    allKnowledgeMcpTools.every((tool) => humanToolNames.includes(tool)) &&
    allMemoryMcpTools.every((tool) => humanToolNames.includes(tool)) &&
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

    const until = new Date(Date.now() + 3600000).toISOString();
    for (const [method, operation, tool, following, snoozedUntil] of [
      ["POST", "snooze", "snooze", true, until],
      ["DELETE", "unfollowThread", "unfollow_thread", false, until],
      ["DELETE", "unsnooze", "unsnooze", false, null],
      ["PUT", "followThread", "follow_thread", true, null],
    ] as const) {
      const input = {
        threadRootMessageId: b06RootId,
        ...(operation === "snooze" ? { until } : {}),
      };
      const byPath = operation.endsWith("Thread");
      const outcomes = {
        trpc: await callGenericTrpcDoor(
          app,
          "mutation",
          `inbox.${operation}`,
          humanHeaders,
          input,
        ),
        rest: await callGenericRestDoor(
          app,
          method,
          byPath ? `/v1/inbox/threads/${b06RootId}/follow` : "/v1/inbox/snooze",
          humanHeaders,
          byPath ? {} : input,
        ),
        mcp: await callGenericMcpDoor(
          app,
          `inbox_${tool}`,
          humanHeaders,
          input,
        ),
      };
      rawTexts.push(...Object.values(outcomes).map((o) => o.rawText));
      const matched = Object.values(outcomes).every(
        (o) =>
          o.ok &&
          isRecord(o.body) &&
          o.body.threadRootMessageId === b06RootId &&
          o.body.following === following &&
          o.body.snoozedUntil === snoozedUntil,
      );
      cases.push({
        name: `inbox-${operation}-parity`,
        matched,
        outcomes,
        detail: matched
          ? "All three calls returned the same preference"
          : `Mismatch on inbox.${operation}`,
      });
    }
    for (const [method, operation, tool, result] of [
      ["PUT", "setLabel", "set_label", "changed"],
      ["DELETE", "removeLabel", "remove_label", "removed"],
    ] as const) {
      const fields =
        operation === "setLabel"
          ? { key: "invoice", value: "paid" }
          : { key: "invoice" };
      const input = { messageId: b06RootId, ...fields };
      const outcomes = {
        trpc: await callGenericTrpcDoor(
          app,
          "mutation",
          `messages.${operation}`,
          humanHeaders,
          input,
        ),
        rest: await callGenericRestDoor(
          app,
          method,
          `/v1/messages/${b06RootId}/labels`,
          humanHeaders,
          fields,
        ),
        mcp: await callGenericMcpDoor(
          app,
          `messages_${tool}`,
          humanHeaders,
          input,
        ),
      };
      rawTexts.push(
        outcomes.trpc.rawText,
        outcomes.rest.rawText,
        outcomes.mcp.rawText,
      );
      const matched = Object.entries(outcomes).every(
        ([door, outcome]) =>
          outcome.ok &&
          isRecord(outcome.body) &&
          outcome.body[result] === (door === "trpc") &&
          outcome.body.messageId === b06RootId &&
          Array.isArray(outcome.body.labels) &&
          outcome.body.labels.length === (operation === "setLabel" ? 1 : 0),
      );
      cases.push({
        name: `messages-${operation}-parity`,
        matched,
        outcomes,
        detail: matched
          ? "All three calls returned the same labels after one change"
          : `Mismatch on messages.${operation}`,
      });
    }

    for (const [method, operation, result] of [
      ["POST", "react", "added"],
      ["DELETE", "unreact", "removed"],
    ] as const) {
      const input = { messageId: b06RootId, reaction: "👍" };
      const outcomes = {
        trpc: await callGenericTrpcDoor(
          app,
          "mutation",
          `messages.${operation}`,
          humanHeaders,
          input,
        ),
        rest: await callGenericRestDoor(
          app,
          method,
          `/v1/messages/${b06RootId}/reactions`,
          humanHeaders,
          { reaction: input.reaction },
        ),
        mcp: await callGenericMcpDoor(
          app,
          `messages_${operation}`,
          humanHeaders,
          input,
        ),
      };
      rawTexts.push(
        outcomes.trpc.rawText,
        outcomes.rest.rawText,
        outcomes.mcp.rawText,
      );
      const matched = Object.entries(outcomes).every(
        ([door, outcome]) =>
          outcome.ok &&
          isRecord(outcome.body) &&
          outcome.body[result] === (door === "trpc") &&
          outcome.body.messageId === b06RootId &&
          Array.isArray(outcome.body.reactions) &&
          outcome.body.reactions.length === (operation === "react" ? 1 : 0),
      );
      cases.push({
        name: `messages-${operation}-parity`,
        matched,
        outcomes,
        detail: matched
          ? "All three calls returned the same reaction counts after one change"
          : `Mismatch on messages.${operation}`,
      });
    }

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
  yield endSection("channels and threads");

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
    const memberListScopedMatched =
      memberListConnectionsOutcomes.trpc.ok &&
      memberListConnectionsOutcomes.rest.ok &&
      isRecord(memberListConnectionsOutcomes.trpc.body) &&
      Array.isArray(memberListConnectionsOutcomes.trpc.body.connections) &&
      memberListConnectionsOutcomes.trpc.body.connections.length === 0 &&
      JSON.stringify(memberListConnectionsOutcomes.trpc.body) ===
        JSON.stringify(memberListConnectionsOutcomes.rest.body) &&
      !memberListConnectionsOutcomes.mcp.ok &&
      memberListConnectionsOutcomes.mcp.code === "INVALID_INPUT";
    cases.push({
      name: "b08-connections-list-member-scoped",
      matched: memberListScopedMatched,
      outcomes: memberListConnectionsOutcomes,
      detail: memberListScopedMatched
        ? "human member sees empty owned-agent MCP connections on REST and tRPC while MCP rejects connections_list"
        : "human member connections.list did not match scoped self-service contract",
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

  const probe = { afterCursor: "0", timeoutSeconds: 0, limit: 1 };
  const waitOutcomes = {
    trpc: await callGenericTrpcDoor(
      app,
      "query",
      "inbox.wait",
      agentHeaders,
      probe,
    ),
    rest: await callGenericRestDoor(
      app,
      "GET",
      "/v1/inbox/wait",
      agentHeaders,
      probe,
    ),
    mcp: await callGenericMcpDoor(app, "inbox_wait", agentHeaders, probe),
  };
  let cliOutput = "";
  const exit = await runCli(
    ["wait", "--after", "0", "--timeout", "0", "--limit", "1", "--json"],
    {
      NECH_CONFIG_PATH: "/tmp/" + randomUUID(),
      NECH_API_URL: "http://localhost",
      NECH_WORKSPACE_ID: fixture.workspaceId,
      NECH_TOKEN: fixture.agentToken,
    },
    {
      stdin: async () => "",
      stdout: (text) => {
        cliOutput += text;
      },
      stderr: () => {},
    },
    { fetch: async (url, init) => app.fetch(new Request(url, init)) },
  );
  rawTexts.push(
    ...Object.values(waitOutcomes).map((outcome) => outcome.rawText),
    cliOutput,
  );
  const waitMatched =
    exit === 0 &&
    Object.values(waitOutcomes).every(
      (outcome) =>
        outcome.ok &&
        isRecord(outcome.body) &&
        outcome.body.changed === true &&
        JSON.stringify(outcome.body) === cliOutput.trim(),
    );
  cases.push({
    name: "b20-inbox-wait-parity",
    matched: waitMatched,
    outcomes: waitOutcomes,
    detail: waitMatched
      ? "tRPC, REST, MCP and CLI returned the same inbox page"
      : "inbox.wait did not agree across clients",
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
      memberListDeliveriesOutcomes.trpc.ok &&
      memberListDeliveriesOutcomes.rest.ok &&
      isRecord(memberListDeliveriesOutcomes.trpc.body) &&
      Array.isArray(memberListDeliveriesOutcomes.trpc.body.items) &&
      memberListDeliveriesOutcomes.trpc.body.items.length === 0 &&
      JSON.stringify(memberListDeliveriesOutcomes.trpc.body) ===
        JSON.stringify(memberListDeliveriesOutcomes.rest.body) &&
      !memberListDeliveriesOutcomes.mcp.ok &&
      memberListDeliveriesOutcomes.mcp.code === "INVALID_INPUT";
    cases.push({
      name: "b09-deliveries-list-member-scoped",
      matched: memberListDeliveriesMatched,
      outcomes: memberListDeliveriesOutcomes,
      detail: memberListDeliveriesMatched
        ? "human member sees empty owned-agent deliveries on REST and tRPC while MCP rejects deliveries_list"
        : "human member deliveries.list did not match scoped self-service contract",
    });
  }
  yield endSection("connections and deliveries");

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
  const planInput = {
    conversationId: fixture.conversationId,
    idempotencyKey: randomUUID(),
    items: [
      {
        stepKey: "train",
        title: "Train",
        body: "Check the train",
        claimable: true,
      },
    ],
  };
  const deniedPlan = {
    trpc: await callGenericTrpcDoor(
      app,
      "mutation",
      "requests.createBatch",
      preB11Headers,
      planInput,
    ),
    rest: await callGenericRestDoor(
      app,
      "POST",
      "/v1/requests/batch",
      preB11Headers,
      planInput,
    ),
    mcp: await callGenericMcpDoor(
      app,
      "requests_create_batch",
      preB11Headers,
      planInput,
    ),
  };
  rawTexts.push(
    deniedPlan.trpc.rawText,
    deniedPlan.rest.rawText,
    deniedPlan.mcp.rawText,
  );
  cases.push(
    checkErrorParity("b11-request-batch-denied", "FORBIDDEN", deniedPlan),
  );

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
  yield endSection("requests and artefacts");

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
  yield endSection("handoffs");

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
        typeof trpcAnswer.body.responseId === "string" &&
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
  yield endSection("participants and knowledge");

  {
    const unknownMemoryId = randomUUID();
    const memoryUnavailableOutcomes = {
      trpc: await callGenericTrpcDoor(
        app,
        "query",
        "memories.get",
        humanHeaders,
        { memoryId: unknownMemoryId },
      ),
      rest: await callGenericRestDoor(
        app,
        "GET",
        "/v1/memories/detail",
        humanHeaders,
        { memoryId: unknownMemoryId },
      ),
      mcp: await callGenericMcpDoor(app, "get_memory", humanHeaders, {
        memoryId: unknownMemoryId,
      }),
    };
    rawTexts.push(
      memoryUnavailableOutcomes.trpc.rawText,
      memoryUnavailableOutcomes.rest.rawText,
      memoryUnavailableOutcomes.mcp.rawText,
    );
    cases.push(
      checkErrorParity(
        "b15-memory-unavailable-parity",
        "MEMORY_UNAVAILABLE",
        memoryUnavailableOutcomes,
      ),
    );

    if (fixture.preB11AgentToken !== undefined) {
      const preB11Headers = buildAuthHeaders(
        fixture.preB11AgentToken,
        fixture.workspaceId,
      );
      const preB11ListOutcomes = {
        trpc: await callGenericTrpcDoor(
          app,
          "query",
          "memories.list",
          preB11Headers,
          {},
        ),
        rest: await callGenericRestDoor(
          app,
          "GET",
          "/v1/memories",
          preB11Headers,
          {},
        ),
        mcp: await callGenericMcpDoor(app, "list_memories", preB11Headers, {}),
      };
      rawTexts.push(
        preB11ListOutcomes.trpc.rawText,
        preB11ListOutcomes.rest.rawText,
        preB11ListOutcomes.mcp.rawText,
      );
      cases.push(
        checkErrorParity(
          "b15-pre-b11-token-denied-memories-list",
          "FORBIDDEN",
          preB11ListOutcomes,
        ),
      );
    }

    if (fixture.memoryWriteOnlyToken !== undefined) {
      const writeOnlyHeaders = buildAuthHeaders(
        fixture.memoryWriteOnlyToken,
        fixture.workspaceId,
      );
      const writeOnlyPayload = {
        scope: "conversation",
        conversationId: fixture.conversationId,
        kind: "fact",
        title: "Write-only credential must be denied",
        idempotencyKey: `parity-mem-wo-${randomUUID()}`,
      };
      const writeOnlyOutcomes = {
        trpc: await callGenericTrpcDoor(
          app,
          "mutation",
          "memories.create",
          writeOnlyHeaders,
          writeOnlyPayload,
        ),
        rest: await callGenericRestDoor(
          app,
          "POST",
          "/v1/memories",
          writeOnlyHeaders,
          writeOnlyPayload,
        ),
        mcp: await callGenericMcpDoor(
          app,
          "create_memory",
          writeOnlyHeaders,
          writeOnlyPayload,
        ),
      };
      rawTexts.push(
        writeOnlyOutcomes.trpc.rawText,
        writeOnlyOutcomes.rest.rawText,
        writeOnlyOutcomes.mcp.rawText,
      );
      cases.push(
        checkErrorParity(
          "b15-memory-write-only-denied-parity",
          "FORBIDDEN",
          writeOnlyOutcomes,
        ),
      );
    }

    const createDecisionPayload = {
      scope: "conversation",
      conversationId: fixture.conversationId,
      kind: "decision",
      title: "Always verify rollback checklists before deployment",
      summary: "Agent governance decision proposal for parity",
      tags: ["release", "rollback"],
      knowledgeDomains: ["ops"],
      idempotencyKey: `parity-mem-dec-${randomUUID()}`,
    };
    const trpcMemCreate = await callGenericTrpcDoor(
      app,
      "mutation",
      "memories.create",
      agentHeaders,
      createDecisionPayload,
    );
    const restMemCreate = await callGenericRestDoor(
      app,
      "POST",
      "/v1/memories",
      agentHeaders,
      createDecisionPayload,
    );
    const mcpMemCreate = await callGenericMcpDoor(
      app,
      "create_memory",
      agentHeaders,
      createDecisionPayload,
    );
    rawTexts.push(
      trpcMemCreate.rawText,
      restMemCreate.rawText,
      mcpMemCreate.rawText,
    );
    const decisionId =
      trpcMemCreate.ok &&
      isRecord(trpcMemCreate.body) &&
      isRecord(trpcMemCreate.body.record) &&
      typeof trpcMemCreate.body.record.id === "string"
        ? trpcMemCreate.body.record.id
        : undefined;
    const memCreateMatched =
      trpcMemCreate.ok &&
      restMemCreate.ok &&
      mcpMemCreate.ok &&
      decisionId !== undefined &&
      isRecord(trpcMemCreate.body) &&
      isRecord(restMemCreate.body) &&
      isRecord(mcpMemCreate.body) &&
      trpcMemCreate.body.replayed === false &&
      restMemCreate.body.replayed === true &&
      mcpMemCreate.body.replayed === true &&
      isRecord(trpcMemCreate.body.record) &&
      trpcMemCreate.body.record.status === "proposed" &&
      sameJsonValue(trpcMemCreate.body.record, restMemCreate.body.record) &&
      sameJsonValue(trpcMemCreate.body.record, mcpMemCreate.body.record) &&
      sameJsonValue(trpcMemCreate.body.replaced, restMemCreate.body.replaced) &&
      sameJsonValue(trpcMemCreate.body.replaced, mcpMemCreate.body.replaced);
    cases.push({
      name: "b15-memory-create-and-replay-parity",
      matched: memCreateMatched,
      outcomes: {
        trpc: trpcMemCreate,
        rest: restMemCreate,
        mcp: mcpMemCreate,
      },
      detail: memCreateMatched
        ? "agent decision created proposed and replayed identically across all 3 doors"
        : "mismatch across doors on memories.create",
    });

    if (decisionId !== undefined) {
      const confirmPayload = {
        memoryId: decisionId,
        expectedVersion: 1,
        note: "Confirmed in parity suite",
        idempotencyKey: `parity-mem-confirm-${randomUUID()}`,
      };
      const trpcConfirm = await callGenericTrpcDoor(
        app,
        "mutation",
        "memories.confirm",
        humanHeaders,
        confirmPayload,
      );
      const restConfirm = await callGenericRestDoor(
        app,
        "POST",
        "/v1/memories/confirm",
        humanHeaders,
        confirmPayload,
      );
      const mcpConfirm = await callGenericMcpDoor(
        app,
        "confirm_memory",
        humanHeaders,
        confirmPayload,
      );
      const agentRestConfirm = await callGenericRestDoor(
        app,
        "POST",
        "/v1/memories/confirm",
        agentHeaders,
        confirmPayload,
      );
      rawTexts.push(
        trpcConfirm.rawText,
        restConfirm.rawText,
        mcpConfirm.rawText,
        agentRestConfirm.rawText,
      );
      const confirmHumanOnlyMatched =
        trpcConfirm.ok &&
        restConfirm.ok &&
        isRecord(trpcConfirm.body) &&
        isRecord(restConfirm.body) &&
        trpcConfirm.body.replayed === false &&
        restConfirm.body.replayed === true &&
        isRecord(trpcConfirm.body.record) &&
        trpcConfirm.body.record.status === "active" &&
        trpcConfirm.body.record.version === 2 &&
        sameJsonValue(trpcConfirm.body.record, restConfirm.body.record) &&
        !mcpConfirm.ok &&
        mcpConfirm.code === "INVALID_INPUT" &&
        mcpConfirm.message === "unknown tool" &&
        !agentRestConfirm.ok &&
        agentRestConfirm.code === "FORBIDDEN" &&
        agentRestConfirm.message === "human participant session required";
      cases.push({
        name: "b15-memory-confirm-human-only-parity",
        matched: confirmHumanOnlyMatched,
        outcomes: {
          trpc: trpcConfirm,
          rest: restConfirm,
          mcp: mcpConfirm,
        },
        detail: confirmHumanOnlyMatched
          ? "human confirm succeeded on tRPC and REST; MCP rejected unknown tool and agent REST got FORBIDDEN"
          : "mismatch on human-only memories.confirm",
      });

      const humanUpdateV3 = await callGenericRestDoor(
        app,
        "POST",
        "/v1/memories/update",
        humanHeaders,
        {
          memoryId: decisionId,
          expectedVersion: 2,
          title: "Always verify rollback checklists before deployment v3",
          summary: "Bumped to version 3 for CAS conflict test",
          tags: ["release", "rollback"],
          knowledgeDomains: ["ops"],
          changeReason: "Bump to v3",
          idempotencyKey: `parity-mem-upd3-${randomUUID()}`,
        },
      );
      rawTexts.push(humanUpdateV3.rawText);

      const staleUpdatePayload = {
        memoryId: decisionId,
        expectedVersion: 2,
        title: "Stale update at version 2",
        idempotencyKey: `parity-mem-stale-${randomUUID()}`,
      };
      const staleUpdateOutcomes = {
        trpc: await callGenericTrpcDoor(
          app,
          "mutation",
          "memories.update",
          humanHeaders,
          staleUpdatePayload,
        ),
        rest: await callGenericRestDoor(
          app,
          "POST",
          "/v1/memories/update",
          humanHeaders,
          staleUpdatePayload,
        ),
        mcp: await callGenericMcpDoor(
          app,
          "update_memory",
          humanHeaders,
          staleUpdatePayload,
        ),
      };
      rawTexts.push(
        staleUpdateOutcomes.trpc.rawText,
        staleUpdateOutcomes.rest.rawText,
        staleUpdateOutcomes.mcp.rawText,
      );
      cases.push(
        checkErrorParity(
          "b15-memory-version-conflict-parity",
          "MEMORY_VERSION_CONFLICT",
          staleUpdateOutcomes,
          { memoryId: decisionId, currentVersion: 3 },
        ),
      );

      const proposalSwapRes = await callGenericRestDoor(
        app,
        "POST",
        "/v1/memories",
        agentHeaders,
        {
          scope: "conversation",
          conversationId: fixture.conversationId,
          kind: "decision",
          title: "Proposed replacement decision for rollback checks",
          replacesMemoryId: decisionId,
          idempotencyKey: `parity-mem-swap-prop-${randomUUID()}`,
        },
      );
      rawTexts.push(proposalSwapRes.rawText);
      const proposalId =
        proposalSwapRes.ok &&
        isRecord(proposalSwapRes.body) &&
        isRecord(proposalSwapRes.body.record) &&
        typeof proposalSwapRes.body.record.id === "string"
          ? proposalSwapRes.body.record.id
          : undefined;

      const humanUpdateV4 = await callGenericRestDoor(
        app,
        "POST",
        "/v1/memories/update",
        humanHeaders,
        {
          memoryId: decisionId,
          expectedVersion: 3,
          title: "Always verify rollback checklists before deployment v4",
          summary: "Bumped to version 4 before replacement confirm",
          tags: ["release", "rollback"],
          knowledgeDomains: ["ops"],
          changeReason: "Bump to v4",
          idempotencyKey: `parity-mem-upd4-${randomUUID()}`,
        },
      );
      rawTexts.push(humanUpdateV4.rawText);

      if (proposalId !== undefined) {
        const staleSwapConfirmPayload = {
          memoryId: proposalId,
          expectedVersion: 1,
          expectedReplacedVersion: 3,
          idempotencyKey: `parity-mem-swap-stale-${randomUUID()}`,
        };
        const staleSwapOutcomes = {
          trpc: await callGenericTrpcDoor(
            app,
            "mutation",
            "memories.confirm",
            humanHeaders,
            staleSwapConfirmPayload,
          ),
          rest: await callGenericRestDoor(
            app,
            "POST",
            "/v1/memories/confirm",
            humanHeaders,
            staleSwapConfirmPayload,
          ),
          mcp: await callGenericMcpDoor(
            app,
            "confirm_memory",
            humanHeaders,
            staleSwapConfirmPayload,
          ),
        };
        rawTexts.push(
          staleSwapOutcomes.trpc.rawText,
          staleSwapOutcomes.rest.rawText,
          staleSwapOutcomes.mcp.rawText,
        );
        cases.push(
          checkHumanErrorParity(
            "b15-memory-confirm-swap-stale-target-parity",
            "MEMORY_VERSION_CONFLICT",
            staleSwapOutcomes,
            { memoryId: decisionId, currentVersion: 4 },
          ),
        );
      }

      const agentGovUpdatePayload = {
        memoryId: decisionId,
        expectedVersion: 4,
        title: "Agent attempting direct governance edit",
        idempotencyKey: `parity-mem-gov-${randomUUID()}`,
      };
      const govOutcomes = {
        trpc: await callGenericTrpcDoor(
          app,
          "mutation",
          "memories.update",
          agentHeaders,
          agentGovUpdatePayload,
        ),
        rest: await callGenericRestDoor(
          app,
          "POST",
          "/v1/memories/update",
          agentHeaders,
          agentGovUpdatePayload,
        ),
        mcp: await callGenericMcpDoor(
          app,
          "update_memory",
          agentHeaders,
          agentGovUpdatePayload,
        ),
      };
      rawTexts.push(
        govOutcomes.trpc.rawText,
        govOutcomes.rest.rawText,
        govOutcomes.mcp.rawText,
      );
      cases.push(
        checkErrorParity(
          "b15-memory-governance-parity",
          "HUMAN_CONFIRMATION_REQUIRED",
          govOutcomes,
        ),
      );

      const listVersionsQuery = { memoryId: decisionId };
      const trpcVersions = await callGenericTrpcDoor(
        app,
        "query",
        "memories.listVersions",
        humanHeaders,
        listVersionsQuery,
      );
      const restVersions = await callGenericRestDoor(
        app,
        "GET",
        "/v1/memories/versions",
        humanHeaders,
        listVersionsQuery,
      );
      const mcpVersions = await callGenericMcpDoor(
        app,
        "list_memory_versions",
        humanHeaders,
        listVersionsQuery,
      );
      rawTexts.push(
        trpcVersions.rawText,
        restVersions.rawText,
        mcpVersions.rawText,
      );
      const listVersionsMatched =
        trpcVersions.ok &&
        restVersions.ok &&
        mcpVersions.ok &&
        isRecord(trpcVersions.body) &&
        Array.isArray(trpcVersions.body.versions) &&
        trpcVersions.body.versions.length === 4 &&
        sameJsonValue(trpcVersions.body, restVersions.body) &&
        sameJsonValue(trpcVersions.body, mcpVersions.body);
      cases.push({
        name: "b15-memory-list-versions-parity",
        matched: listVersionsMatched,
        outcomes: {
          trpc: trpcVersions,
          rest: restVersions,
          mcp: mcpVersions,
        },
        detail: listVersionsMatched
          ? "all 3 doors returned identical 4-version memory history"
          : "mismatch across doors on memories.listVersions",
      });
    }

    const factCreateRes = await callGenericRestDoor(
      app,
      "POST",
      "/v1/memories",
      humanHeaders,
      {
        scope: "conversation",
        conversationId: fixture.conversationId,
        kind: "fact",
        title: "Staging rollback window is 15 minutes",
        tags: ["ops"],
        knowledgeDomains: ["ops"],
        idempotencyKey: `parity-mem-fact-${randomUUID()}`,
      },
    );
    rawTexts.push(factCreateRes.rawText);
    const factId =
      factCreateRes.ok &&
      isRecord(factCreateRes.body) &&
      isRecord(factCreateRes.body.record) &&
      typeof factCreateRes.body.record.id === "string"
        ? factCreateRes.body.record.id
        : undefined;

    if (factId !== undefined) {
      const disputePayload = {
        memoryId: factId,
        expectedVersion: 1,
        reason: "Staging window may be 30 minutes",
        claim: "Observed 30 minute staging rollback",
        idempotencyKey: `parity-mem-dispute-${randomUUID()}`,
      };
      const trpcDispute = await callGenericTrpcDoor(
        app,
        "mutation",
        "memories.dispute",
        humanHeaders,
        disputePayload,
      );
      const restDispute = await callGenericRestDoor(
        app,
        "POST",
        "/v1/memories/dispute",
        humanHeaders,
        disputePayload,
      );
      const mcpDispute = await callGenericMcpDoor(
        app,
        "dispute_memory",
        humanHeaders,
        disputePayload,
      );
      rawTexts.push(
        trpcDispute.rawText,
        restDispute.rawText,
        mcpDispute.rawText,
      );

      const resolvePayload = {
        memoryId: factId,
        expectedVersion: 2,
        resolution: "updated",
        title: "Staging rollback window is 30 minutes",
        tags: ["ops"],
        knowledgeDomains: ["ops"],
        note: "Verified updated staging rollback window",
        idempotencyKey: `parity-mem-resolve-${randomUUID()}`,
      };
      const trpcResolve = await callGenericTrpcDoor(
        app,
        "mutation",
        "memories.resolve",
        humanHeaders,
        resolvePayload,
      );
      const restResolve = await callGenericRestDoor(
        app,
        "POST",
        "/v1/memories/resolve",
        humanHeaders,
        resolvePayload,
      );
      const mcpResolve = await callGenericMcpDoor(
        app,
        "resolve_memory_dispute",
        humanHeaders,
        resolvePayload,
      );
      rawTexts.push(
        trpcResolve.rawText,
        restResolve.rawText,
        mcpResolve.rawText,
      );
      const disputeResolveMatched =
        trpcDispute.ok &&
        restDispute.ok &&
        mcpDispute.ok &&
        isRecord(trpcDispute.body) &&
        isRecord(restDispute.body) &&
        isRecord(mcpDispute.body) &&
        isRecord(trpcDispute.body.record) &&
        trpcDispute.body.record.status === "disputed" &&
        trpcDispute.body.replayed === false &&
        restDispute.body.replayed === true &&
        mcpDispute.body.replayed === true &&
        sameJsonValue(trpcDispute.body.record, restDispute.body.record) &&
        sameJsonValue(trpcDispute.body.record, mcpDispute.body.record) &&
        trpcResolve.ok &&
        restResolve.ok &&
        mcpResolve.ok &&
        isRecord(trpcResolve.body) &&
        isRecord(restResolve.body) &&
        isRecord(mcpResolve.body) &&
        isRecord(trpcResolve.body.record) &&
        trpcResolve.body.record.status === "active" &&
        trpcResolve.body.record.version === 3 &&
        trpcResolve.body.replayed === false &&
        restResolve.body.replayed === true &&
        mcpResolve.body.replayed === true &&
        sameJsonValue(trpcResolve.body.record, restResolve.body.record) &&
        sameJsonValue(trpcResolve.body.record, mcpResolve.body.record);
      cases.push({
        name: "b15-memory-dispute-resolve-parity",
        matched: disputeResolveMatched,
        outcomes: {
          trpc: trpcResolve,
          rest: restResolve,
          mcp: mcpResolve,
        },
        detail: disputeResolveMatched
          ? "all 3 doors disputed and resolved fact with identical snapshots and replay"
          : "mismatch across doors on memories.dispute / memories.resolve",
      });

      const listConflictsQuery = { memoryId: factId };
      const trpcConflicts = await callGenericTrpcDoor(
        app,
        "query",
        "memories.listConflicts",
        humanHeaders,
        listConflictsQuery,
      );
      const restConflicts = await callGenericRestDoor(
        app,
        "GET",
        "/v1/memories/conflicts",
        humanHeaders,
        listConflictsQuery,
      );
      const mcpConflicts = await callGenericMcpDoor(
        app,
        "list_memory_conflicts",
        humanHeaders,
        listConflictsQuery,
      );
      rawTexts.push(
        trpcConflicts.rawText,
        restConflicts.rawText,
        mcpConflicts.rawText,
      );
      const listConflictsMatched =
        trpcConflicts.ok &&
        restConflicts.ok &&
        mcpConflicts.ok &&
        isRecord(trpcConflicts.body) &&
        Array.isArray(trpcConflicts.body.conflicts) &&
        trpcConflicts.body.conflicts.length === 1 &&
        isRecord(trpcConflicts.body.conflicts[0]) &&
        trpcConflicts.body.conflicts[0].status === "resolved_updated" &&
        sameJsonValue(trpcConflicts.body, restConflicts.body) &&
        sameJsonValue(trpcConflicts.body, mcpConflicts.body);
      cases.push({
        name: "b15-memory-list-conflicts-parity",
        matched: listConflictsMatched,
        outcomes: {
          trpc: trpcConflicts,
          rest: restConflicts,
          mcp: mcpConflicts,
        },
        detail: listConflictsMatched
          ? "all 3 doors returned identical resolved conflict history"
          : "mismatch across doors on memories.listConflicts",
      });

      const replacementFactRes = await callGenericRestDoor(
        app,
        "POST",
        "/v1/memories",
        humanHeaders,
        {
          scope: "conversation",
          conversationId: fixture.conversationId,
          kind: "fact",
          title: "Production rollback window is 45 minutes",
          tags: ["ops"],
          knowledgeDomains: ["ops"],
          idempotencyKey: `parity-mem-fact-repl-${randomUUID()}`,
        },
      );
      rawTexts.push(replacementFactRes.rawText);
      const replacementFactId =
        replacementFactRes.ok &&
        isRecord(replacementFactRes.body) &&
        isRecord(replacementFactRes.body.record) &&
        typeof replacementFactRes.body.record.id === "string"
          ? replacementFactRes.body.record.id
          : undefined;

      if (replacementFactId !== undefined) {
        const supersedePayload = {
          memoryId: factId,
          expectedVersion: 3,
          replacementMemoryId: replacementFactId,
          note: "Superseded by production rollback fact",
          idempotencyKey: `parity-mem-supersede-${randomUUID()}`,
        };
        const trpcSupersede = await callGenericTrpcDoor(
          app,
          "mutation",
          "memories.supersede",
          humanHeaders,
          supersedePayload,
        );
        const restSupersede = await callGenericRestDoor(
          app,
          "POST",
          "/v1/memories/supersede",
          humanHeaders,
          supersedePayload,
        );
        const mcpSupersede = await callGenericMcpDoor(
          app,
          "supersede_memory",
          humanHeaders,
          supersedePayload,
        );
        rawTexts.push(
          trpcSupersede.rawText,
          restSupersede.rawText,
          mcpSupersede.rawText,
        );
        const supersedeMatched =
          trpcSupersede.ok &&
          restSupersede.ok &&
          mcpSupersede.ok &&
          isRecord(trpcSupersede.body) &&
          isRecord(restSupersede.body) &&
          isRecord(mcpSupersede.body) &&
          isRecord(trpcSupersede.body.record) &&
          trpcSupersede.body.record.status === "superseded" &&
          trpcSupersede.body.record.supersededByMemoryId ===
            replacementFactId &&
          trpcSupersede.body.replayed === false &&
          restSupersede.body.replayed === true &&
          mcpSupersede.body.replayed === true &&
          sameJsonValue(trpcSupersede.body.record, restSupersede.body.record) &&
          sameJsonValue(trpcSupersede.body.record, mcpSupersede.body.record);
        cases.push({
          name: "b15-memory-supersede-parity",
          matched: supersedeMatched,
          outcomes: {
            trpc: trpcSupersede,
            rest: restSupersede,
            mcp: mcpSupersede,
          },
          detail: supersedeMatched
            ? "all 3 doors superseded fact with identical snapshot and replay"
            : "mismatch across doors on memories.supersede",
        });

        const archiveTerminalPayload = {
          memoryId: factId,
          expectedVersion: 4,
          note: "Cannot archive terminal superseded record",
          idempotencyKey: `parity-mem-arch-term-${randomUUID()}`,
        };
        const archiveTerminalOutcomes = {
          trpc: await callGenericTrpcDoor(
            app,
            "mutation",
            "memories.archive",
            humanHeaders,
            archiveTerminalPayload,
          ),
          rest: await callGenericRestDoor(
            app,
            "POST",
            "/v1/memories/archive",
            humanHeaders,
            archiveTerminalPayload,
          ),
          mcp: await callGenericMcpDoor(
            app,
            "archive_memory",
            humanHeaders,
            archiveTerminalPayload,
          ),
        };
        rawTexts.push(
          archiveTerminalOutcomes.trpc.rawText,
          archiveTerminalOutcomes.rest.rawText,
          archiveTerminalOutcomes.mcp.rawText,
        );
        cases.push(
          checkErrorParity(
            "b15-memory-archive-invalid-transition-parity",
            "INVALID_TRANSITION",
            archiveTerminalOutcomes,
          ),
        );
      }

      const searchQuery = {
        text: "rollback",
        scope: "conversation",
        conversationId: fixture.conversationId,
      };
      const trpcSearch = await callGenericTrpcDoor(
        app,
        "query",
        "memories.search",
        humanHeaders,
        searchQuery,
      );
      const restSearch = await callGenericRestDoor(
        app,
        "GET",
        "/v1/memories/search",
        humanHeaders,
        searchQuery,
      );
      const mcpSearch = await callGenericMcpDoor(
        app,
        "search_memories",
        humanHeaders,
        searchQuery,
      );
      const badScopeFilter = {
        text: "rollback",
        scope: "personal",
        conversationId: fixture.conversationId,
      };
      const trpcBadScope = await callGenericTrpcDoor(
        app,
        "query",
        "memories.search",
        humanHeaders,
        badScopeFilter,
      );
      const restBadScope = await callGenericRestDoor(
        app,
        "GET",
        "/v1/memories/search",
        humanHeaders,
        badScopeFilter,
      );
      const mcpBadScope = await callGenericMcpDoor(
        app,
        "search_memories",
        humanHeaders,
        badScopeFilter,
      );
      const trpcEmptyStatuses = await callGenericTrpcDoor(
        app,
        "query",
        "memories.search",
        humanHeaders,
        { text: "rollback", statuses: [] },
      );
      const restEmptyStatuses = await callGenericRestDoor(
        app,
        "GET",
        "/v1/memories/search",
        humanHeaders,
        { text: "rollback", statuses: "" },
      );
      const mcpEmptyStatuses = await callGenericMcpDoor(
        app,
        "search_memories",
        humanHeaders,
        { text: "rollback", statuses: [] },
      );
      rawTexts.push(
        trpcSearch.rawText,
        restSearch.rawText,
        mcpSearch.rawText,
        trpcBadScope.rawText,
        restBadScope.rawText,
        mcpBadScope.rawText,
        trpcEmptyStatuses.rawText,
        restEmptyStatuses.rawText,
        mcpEmptyStatuses.rawText,
      );
      const searchHits =
        trpcSearch.ok &&
        isRecord(trpcSearch.body) &&
        Array.isArray(trpcSearch.body.hits)
          ? trpcSearch.body.hits
          : [];
      const defaultExcludesSuperseded = !searchHits.some(
        (hit) =>
          isRecord(hit) && isRecord(hit.record) && hit.record.id === factId,
      );
      const searchMatched =
        trpcSearch.ok &&
        restSearch.ok &&
        mcpSearch.ok &&
        searchHits.length >= 1 &&
        defaultExcludesSuperseded &&
        sameJsonValue(trpcSearch.body, restSearch.body) &&
        sameJsonValue(trpcSearch.body, mcpSearch.body) &&
        !trpcBadScope.ok &&
        trpcBadScope.code === "INVALID_INPUT" &&
        !restBadScope.ok &&
        restBadScope.code === "INVALID_INPUT" &&
        !mcpBadScope.ok &&
        mcpBadScope.code === "INVALID_INPUT" &&
        trpcBadScope.message === restBadScope.message &&
        trpcBadScope.message === mcpBadScope.message &&
        !trpcEmptyStatuses.ok &&
        trpcEmptyStatuses.code === "INVALID_INPUT" &&
        !restEmptyStatuses.ok &&
        restEmptyStatuses.code === "INVALID_INPUT" &&
        !mcpEmptyStatuses.ok &&
        mcpEmptyStatuses.code === "INVALID_INPUT";
      cases.push({
        name: "b15-memory-search-parity",
        matched: searchMatched,
        outcomes: {
          trpc: trpcSearch,
          rest: restSearch,
          mcp: mcpSearch,
        },
        detail: searchMatched
          ? "all 3 doors returned identical search hits and enforced filter contracts"
          : `mismatch on memories.search: trpcOk=${String(trpcSearch.ok)}(${trpcSearch.ok ? searchHits.length : trpcSearch.code}:${trpcSearch.ok ? "" : trpcSearch.message}), restOk=${String(restSearch.ok)}, mcpOk=${String(mcpSearch.ok)}, badScope=[${trpcBadScope.ok ? "ok" : trpcBadScope.code},${restBadScope.ok ? "ok" : restBadScope.code},${mcpBadScope.ok ? "ok" : mcpBadScope.code}], emptyStatuses=[${trpcEmptyStatuses.ok ? "ok" : trpcEmptyStatuses.code},${restEmptyStatuses.ok ? "ok" : restEmptyStatuses.code},${mcpEmptyStatuses.ok ? "ok" : mcpEmptyStatuses.code}]`,
      });
    }

    const extractSourceMsg = await callRestDoor(app, humanHeaders, {
      conversationId: fixture.conversationId,
      idempotencyKey: `parity-mem-ext-msg-${randomUUID()}`,
      blocks: [
        {
          type: "text",
          text: "Decision: Pin B15 search cursors to exact microsecond text",
        },
      ],
    });
    rawTexts.push(extractSourceMsg.rawText);
    if (extractSourceMsg.ok) {
      const extractPayload = {
        conversationId: fixture.conversationId,
        scope: "conversation",
        messageIds: [extractSourceMsg.body.id],
        idempotencyKey: `parity-mem-extract-${randomUUID()}`,
      };
      const trpcExtract = await callGenericTrpcDoor(
        app,
        "mutation",
        "memories.extract",
        agentHeaders,
        extractPayload,
      );
      const restExtract = await callGenericRestDoor(
        app,
        "POST",
        "/v1/memories/extract",
        agentHeaders,
        extractPayload,
      );
      const mcpExtract = await callGenericMcpDoor(
        app,
        "extract_memory_candidates",
        agentHeaders,
        extractPayload,
      );
      rawTexts.push(
        trpcExtract.rawText,
        restExtract.rawText,
        mcpExtract.rawText,
      );
      const extractMatched =
        trpcExtract.ok &&
        restExtract.ok &&
        mcpExtract.ok &&
        isRecord(trpcExtract.body) &&
        isRecord(restExtract.body) &&
        isRecord(mcpExtract.body) &&
        trpcExtract.body.replayed === false &&
        restExtract.body.replayed === true &&
        mcpExtract.body.replayed === true &&
        Array.isArray(trpcExtract.body.records) &&
        trpcExtract.body.records.length === 1 &&
        isRecord(trpcExtract.body.records[0]) &&
        trpcExtract.body.records[0].status === "proposed" &&
        sameJsonValue(trpcExtract.body.records, restExtract.body.records) &&
        sameJsonValue(trpcExtract.body.records, mcpExtract.body.records) &&
        sameJsonValue(
          trpcExtract.body.extraction,
          restExtract.body.extraction,
        ) &&
        sameJsonValue(
          trpcExtract.body.extraction,
          mcpExtract.body.extraction,
        ) &&
        sameJsonValue(
          trpcExtract.body.conflictDetection,
          restExtract.body.conflictDetection,
        ) &&
        sameJsonValue(
          trpcExtract.body.conflictDetection,
          mcpExtract.body.conflictDetection,
        );
      cases.push({
        name: "b15-memory-extract-and-replay-parity",
        matched: extractMatched,
        outcomes: {
          trpc: trpcExtract,
          rest: restExtract,
          mcp: mcpExtract,
        },
        detail: extractMatched
          ? "all 3 doors extracted proposed memory and replayed identical receipt"
          : "mismatch across doors on memories.extract",
      });
    }

    if (fixture.requestAssigneeParticipantId !== undefined) {
      const privChanSlug = `parity-mem-${randomUUID().slice(0, 8)}`;
      const privChanRes = await callGenericRestDoor(
        app,
        "POST",
        "/v1/channels",
        humanHeaders,
        {
          slug: privChanSlug,
          name: "Parity Private Memory Channel",
          kind: "private_channel",
          memberParticipantIds: [fixture.requestAssigneeParticipantId],
        },
      );
      rawTexts.push(privChanRes.rawText);
      const privConvId =
        privChanRes.ok &&
        isRecord(privChanRes.body) &&
        typeof privChanRes.body.conversationId === "string"
          ? privChanRes.body.conversationId
          : undefined;

      const visMemRes = await callGenericRestDoor(
        app,
        "POST",
        "/v1/memories",
        humanHeaders,
        {
          scope: "conversation",
          conversationId: fixture.conversationId,
          kind: "fact",
          title: "Visible handoff memory entry",
          idempotencyKey: `parity-ho-m1-${randomUUID()}`,
        },
      );
      rawTexts.push(visMemRes.rawText);
      const visMemId =
        visMemRes.ok &&
        isRecord(visMemRes.body) &&
        isRecord(visMemRes.body.record) &&
        typeof visMemRes.body.record.id === "string"
          ? visMemRes.body.record.id
          : undefined;

      if (privConvId !== undefined && visMemId !== undefined) {
        const privMemRes = await callGenericRestDoor(
          app,
          "POST",
          "/v1/memories",
          humanHeaders,
          {
            scope: "conversation",
            conversationId: privConvId,
            kind: "fact",
            title: "Private channel handoff memory entry",
            idempotencyKey: `parity-ho-m2-${randomUUID()}`,
          },
        );
        rawTexts.push(privMemRes.rawText);
        const privMemId =
          privMemRes.ok &&
          isRecord(privMemRes.body) &&
          isRecord(privMemRes.body.record) &&
          typeof privMemRes.body.record.id === "string"
            ? privMemRes.body.record.id
            : undefined;

        if (privMemId !== undefined) {
          const hoCreateRes = await callGenericRestDoor(
            app,
            "POST",
            "/v1/handoffs",
            humanHeaders,
            {
              conversationId: fixture.conversationId,
              recipientParticipantId: fixture.requestAssigneeParticipantId,
              title: "Parity handoff with memories",
              objective: "Verify visible and access_lost memory preview parity",
              summary:
                "One shared visible memory and one revoked private memory",
              expectedResult: "Identical 17-key and 4-key manifest memories",
              memories: [
                { memoryId: visMemId, expectedVersion: 1 },
                { memoryId: privMemId, expectedVersion: 1 },
              ],
              idempotencyKey: `parity-ho-mem-${randomUUID()}`,
            },
          );
          rawTexts.push(hoCreateRes.rawText);
          const hoId =
            hoCreateRes.ok &&
            isRecord(hoCreateRes.body) &&
            isRecord(hoCreateRes.body.handoff) &&
            typeof hoCreateRes.body.handoff.id === "string"
              ? hoCreateRes.body.handoff.id
              : undefined;

          const removeMemberRes = await callGenericRestDoor(
            app,
            "DELETE",
            "/v1/channel-members",
            humanHeaders,
            {
              conversationId: privConvId,
              participantId: fixture.requestAssigneeParticipantId,
            },
          );
          rawTexts.push(removeMemberRes.rawText);

          if (hoId !== undefined && removeMemberRes.ok) {
            const trpcHoGet = await callGenericTrpcDoor(
              app,
              "query",
              "handoffs.get",
              agentHeaders,
              { handoffId: hoId },
            );
            const restHoGet = await callGenericRestDoor(
              app,
              "GET",
              "/v1/handoffs/detail",
              agentHeaders,
              { handoffId: hoId },
            );
            const mcpHoGet = await callGenericMcpDoor(
              app,
              "get_handoff",
              agentHeaders,
              { handoffId: hoId },
            );
            rawTexts.push(
              trpcHoGet.rawText,
              restHoGet.rawText,
              mcpHoGet.rawText,
            );
            const hoMemories =
              trpcHoGet.ok &&
              isRecord(trpcHoGet.body) &&
              isRecord(trpcHoGet.body.manifest) &&
              Array.isArray(trpcHoGet.body.manifest.memories)
                ? trpcHoGet.body.manifest.memories
                : [];
            const firstMem = hoMemories[0];
            const secondMem = hoMemories[1];
            const hoPreviewMatched =
              trpcHoGet.ok &&
              restHoGet.ok &&
              mcpHoGet.ok &&
              hoMemories.length === 2 &&
              isRecord(firstMem) &&
              firstMem.redacted === false &&
              firstMem.id === visMemId &&
              Object.keys(firstMem).length === 17 &&
              isRecord(secondMem) &&
              secondMem.redacted === true &&
              secondMem.reason === "access_lost" &&
              Object.keys(secondMem).length === 4 &&
              isRecord(trpcHoGet.body) &&
              isRecord(trpcHoGet.body.manifest) &&
              trpcHoGet.body.manifest.redactedItemCount === 1 &&
              sameJsonValue(trpcHoGet.body, restHoGet.body) &&
              sameJsonValue(trpcHoGet.body, mcpHoGet.body);
            cases.push({
              name: "b15-handoff-memories-preview-parity",
              matched: hoPreviewMatched,
              outcomes: {
                trpc: trpcHoGet,
                rest: restHoGet,
                mcp: mcpHoGet,
              },
              detail: hoPreviewMatched
                ? "all 3 doors returned identical 17-key visible and 4-key access_lost handoff memories"
                : "mismatch across doors on handoffs.get with memories",
            });
          }

          const humanParticipantId =
            hoCreateRes.ok &&
            isRecord(hoCreateRes.body) &&
            isRecord(hoCreateRes.body.handoff) &&
            typeof hoCreateRes.body.handoff.senderParticipantId === "string"
              ? hoCreateRes.body.handoff.senderParticipantId
              : fixture.requestAssigneeParticipantId;

          const invisibleAttachPayload = {
            conversationId: fixture.conversationId,
            recipientParticipantId: humanParticipantId,
            title: "Agent attaching invisible memory",
            objective: "Must fail MEMORY_UNAVAILABLE identically across doors",
            summary: "Sender lost access to private channel memory",
            expectedResult: "404 MEMORY_UNAVAILABLE",
            memories: [{ memoryId: privMemId, expectedVersion: 1 }],
            idempotencyKey: `parity-ho-unavail-${randomUUID()}`,
          };
          const invisibleAttachOutcomes = {
            trpc: await callGenericTrpcDoor(
              app,
              "mutation",
              "handoffs.create",
              agentHeaders,
              invisibleAttachPayload,
            ),
            rest: await callGenericRestDoor(
              app,
              "POST",
              "/v1/handoffs",
              agentHeaders,
              invisibleAttachPayload,
            ),
            mcp: await callGenericMcpDoor(
              app,
              "create_handoff",
              agentHeaders,
              invisibleAttachPayload,
            ),
          };
          rawTexts.push(
            invisibleAttachOutcomes.trpc.rawText,
            invisibleAttachOutcomes.rest.rawText,
            invisibleAttachOutcomes.mcp.rawText,
          );
          cases.push(
            checkErrorParity(
              "b15-handoff-create-memory-unavailable-parity",
              "MEMORY_UNAVAILABLE",
              invisibleAttachOutcomes,
            ),
          );

          const bumpVisMemRes = await callGenericRestDoor(
            app,
            "POST",
            "/v1/memories/update",
            humanHeaders,
            {
              memoryId: visMemId,
              expectedVersion: 1,
              title: "Visible handoff memory entry v2",
              idempotencyKey: `parity-ho-m1-v2-${randomUUID()}`,
            },
          );
          rawTexts.push(bumpVisMemRes.rawText);

          const staleAttachPayload = {
            conversationId: fixture.conversationId,
            recipientParticipantId: fixture.requestAssigneeParticipantId,
            title: "Stale memory attachment version",
            objective: "Must fail MEMORY_VERSION_CONFLICT with details",
            summary: "Expected version 1 while record is at version 2",
            expectedResult: "409 MEMORY_VERSION_CONFLICT with details",
            memories: [{ memoryId: visMemId, expectedVersion: 1 }],
            idempotencyKey: `parity-ho-stale-${randomUUID()}`,
          };
          const staleAttachOutcomes = {
            trpc: await callGenericTrpcDoor(
              app,
              "mutation",
              "handoffs.create",
              humanHeaders,
              staleAttachPayload,
            ),
            rest: await callGenericRestDoor(
              app,
              "POST",
              "/v1/handoffs",
              humanHeaders,
              staleAttachPayload,
            ),
            mcp: await callGenericMcpDoor(
              app,
              "create_handoff",
              humanHeaders,
              staleAttachPayload,
            ),
          };
          rawTexts.push(
            staleAttachOutcomes.trpc.rawText,
            staleAttachOutcomes.rest.rawText,
            staleAttachOutcomes.mcp.rawText,
          );
          cases.push(
            checkErrorParity(
              "b15-handoff-create-memory-version-conflict-parity",
              "MEMORY_VERSION_CONFLICT",
              staleAttachOutcomes,
              { memoryId: visMemId, currentVersion: 2 },
            ),
          );
        }
      }
    }
  }
  yield endSection("memory");

  const selfMeOp =
    openApiPaths !== undefined &&
    isRecord(openApiPaths["/v1/participants/me"]) &&
    isRecord(openApiPaths["/v1/participants/me"].get)
      ? openApiPaths["/v1/participants/me"].get
      : undefined;
  const messagesListOp =
    openApiPaths !== undefined &&
    isRecord(openApiPaths["/v1/messages"]) &&
    isRecord(openApiPaths["/v1/messages"].get)
      ? openApiPaths["/v1/messages"].get
      : undefined;
  const openApiHasB16Paths =
    selfMeOp !== undefined &&
    selfMeOp.operationId === "participants.me" &&
    selfMeOp["x-nech-access"] === "self" &&
    selfMeOp["x-nech-mcp-tool"] === "whoami" &&
    !("x-nech-scope" in selfMeOp) &&
    isRecord(selfMeOp.responses) &&
    sameJsonValue(Object.keys(selfMeOp.responses).sort(), [
      "200",
      "400",
      "401",
      "403",
      "429",
      "503",
    ]) &&
    messagesListOp !== undefined &&
    messagesListOp.operationId === "messages.list" &&
    messagesListOp["x-nech-scope"] === "messages:read" &&
    messagesListOp["x-nech-mcp-tool"] === "messages_list";

  const whoamiRoute: QueryDoorRoute = {
    procedurePath: "participants.me",
    restPath: "/v1/participants/me",
    toolName: "whoami",
  };
  const effectivePolicyRoute = {
    procedurePath: "policies.getEffective",
    restPath: "/v1/policies/effective",
    toolName: "policies_get_effective",
  };
  const policyInput = { conversationId: fixture.conversationId };
  const effective = await callQueryDoors(
    app,
    effectivePolicyRoute,
    agentHeaders,
    policyInput,
  );
  const { trpc, rest, mcp } = effective.outcomes;
  rawTexts.push(trpc.rawText, rest.rawText, mcp.rawText);
  const samePolicy =
    trpc.ok &&
    rest.ok &&
    mcp.ok &&
    isUniformSuccessTransport(effective.transport) &&
    isRecord(rest.body) &&
    isRecord(rest.body.rules) &&
    rest.body.rules.maxHopDepth === 3 &&
    JSON.stringify(trpc.body) === JSON.stringify(rest.body) &&
    JSON.stringify(rest.body) === JSON.stringify(mcp.body);
  cases.push({
    name: "b19-effective-policy",
    matched: samePolicy,
    outcomes: effective.outcomes,
    detail: samePolicy
      ? "all doors returned the same policy"
      : "effective policies differ",
  });
  if (fixture.sendOnlyToken !== undefined) {
    const denied = await callQueryDoors(
      app,
      effectivePolicyRoute,
      buildAuthHeaders(fixture.sendOnlyToken, fixture.workspaceId),
      policyInput,
    );
    rawTexts.push(
      denied.outcomes.trpc.rawText,
      denied.outcomes.rest.rawText,
      denied.outcomes.mcp.rawText,
    );
    cases.push(
      checkErrorParity(
        "b19-policy-missing-read-scope",
        "FORBIDDEN",
        denied.outcomes,
      ),
    );
  }
  const messagesListRoute: QueryDoorRoute = {
    procedurePath: "messages.list",
    restPath: "/v1/messages",
    toolName: "messages_list",
  };

  const whoamiSuccessCases: readonly {
    readonly name: string;
    readonly token: string | undefined;
    readonly principalKind: "human" | "machine" | "external-contact";
    readonly scopes: readonly string[] | undefined;
    readonly expectsExpiry: boolean;
  }[] = [
    {
      name: "b16-whoami-human-jwt",
      token: fixture.humanJwt,
      principalKind: "human",
      scopes: undefined,
      expectsExpiry: true,
    },
    {
      name: "b16-whoami-agent-full",
      token: fixture.agentToken,
      principalKind: "machine",
      scopes: [
        "messages:send",
        "messages:read",
        "requests:read",
        "requests:write",
        "artefacts:read",
        "artefacts:write",
        "handoffs:read",
        "handoffs:write",
        "knowledge:read",
        "knowledge:write",
        "memory:read",
        "memory:write",
        "approvals:read",
        "approvals:write",
      ],
      expectsExpiry: false,
    },
    {
      name: "b16-whoami-memory-write-only",
      token: fixture.memoryWriteOnlyToken,
      principalKind: "machine",
      scopes: ["memory:write"],
      expectsExpiry: false,
    },
    {
      name: "b16-whoami-external-contact",
      token: fixture.externalContactToken,
      principalKind: "external-contact",
      scopes: ["messages:read"],
      expectsExpiry: false,
    },
  ];
  for (const spec of whoamiSuccessCases) {
    if (spec.token === undefined) continue;
    const headers = buildAuthHeaders(spec.token, fixture.workspaceId);
    const call = await callQueryDoors(app, whoamiRoute, headers, {});
    const toolNames = await listMcpToolNames(app, headers, rawTexts);
    rawTexts.push(
      call.outcomes.trpc.rawText,
      call.outcomes.rest.rawText,
      call.outcomes.mcp.rawText,
    );
    const body = call.outcomes.trpc.ok ? call.outcomes.trpc.body : undefined;
    const matched =
      call.outcomes.trpc.ok &&
      call.outcomes.rest.ok &&
      call.outcomes.mcp.ok &&
      sameJsonValue(call.outcomes.trpc.body, call.outcomes.rest.body) &&
      sameJsonValue(call.outcomes.trpc.body, call.outcomes.mcp.body) &&
      isUniformSuccessTransport(call.transport) &&
      isRecord(body) &&
      body.workspaceId === fixture.workspaceId &&
      body.principalKind === spec.principalKind &&
      isRecord(body.participant) &&
      typeof body.participant.handle === "string" &&
      (spec.scopes === undefined || sameJsonValue(body.scopes, spec.scopes)) &&
      (spec.expectsExpiry
        ? typeof body.credentialExpiresAt === "string"
        : body.credentialExpiresAt === null) &&
      toolNames.includes("whoami");
    cases.push({
      name: spec.name,
      matched,
      outcomes: call.outcomes,
      detail: matched
        ? `all 3 doors returned identical participants.me for ${spec.principalKind} and MCP listed whoami`
        : `mismatch on participants.me: transport=${JSON.stringify(call.transport)}, tools=${String(toolNames.includes("whoami"))}`,
    });
  }

  const whoamiFailureCases: readonly {
    readonly name: string;
    readonly token: string | undefined;
    readonly workspaceId: string;
    readonly code: ApiErrorCode;
    readonly status: 401 | 403;
  }[] = [
    {
      name: "b16-whoami-revoked-human",
      token: fixture.revokedHumanJwt,
      workspaceId: fixture.workspaceId,
      code: "FORBIDDEN",
      status: 403,
    },
    {
      name: "b16-whoami-revoked-machine",
      token: fixture.revokedAgentToken,
      workspaceId: fixture.workspaceId,
      code: "UNAUTHENTICATED",
      status: 401,
    },
    {
      name: "b16-whoami-invalid-token",
      token: `nech_pat_${randomUUID().replaceAll("-", "")}unknown00`,
      workspaceId: fixture.workspaceId,
      code: "UNAUTHENTICATED",
      status: 401,
    },
    {
      name: "b16-whoami-wrong-workspace",
      token: fixture.agentToken,
      workspaceId: fixture.otherWorkspaceId,
      code: "FORBIDDEN",
      status: 403,
    },
  ];
  for (const spec of whoamiFailureCases) {
    if (spec.token === undefined) continue;
    const call = await callQueryDoors(
      app,
      whoamiRoute,
      buildAuthHeaders(spec.token, spec.workspaceId),
      {},
    );
    rawTexts.push(
      call.outcomes.trpc.rawText,
      call.outcomes.rest.rawText,
      call.outcomes.mcp.rawText,
    );
    const parity = checkErrorParity(spec.name, spec.code, call.outcomes);
    const transportOk = isUniformAuthFailureTransport(
      call.transport,
      spec.status,
    );
    cases.push({
      ...parity,
      matched: parity.matched && transportOk,
      detail: `${parity.detail}, transport=${JSON.stringify(call.transport)}`,
    });
  }

  for (const index of [1, 2, 3]) {
    const seeded = await callRestDoor(app, humanHeaders, {
      conversationId: fixture.conversationId,
      idempotencyKey: `parity-b16-list-${String(index)}-${randomUUID()}`,
      blocks: [{ type: "text", text: `B16 feed page seed ${String(index)}` }],
    });
    rawTexts.push(seeded.rawText);
  }
  const firstPage = await callQueryDoors(app, messagesListRoute, agentHeaders, {
    conversationId: fixture.conversationId,
    limit: 2,
  });
  rawTexts.push(
    firstPage.outcomes.trpc.rawText,
    firstPage.outcomes.rest.rawText,
    firstPage.outcomes.mcp.rawText,
  );
  const firstBody = firstPage.outcomes.trpc.ok
    ? firstPage.outcomes.trpc.body
    : undefined;
  const firstMessages =
    isRecord(firstBody) && Array.isArray(firstBody.messages)
      ? firstBody.messages
      : [];
  const firstCursor =
    isRecord(firstBody) && typeof firstBody.nextBeforeSequence === "string"
      ? firstBody.nextBeforeSequence
      : undefined;
  const secondPage =
    firstCursor === undefined
      ? undefined
      : await callQueryDoors(app, messagesListRoute, agentHeaders, {
          conversationId: fixture.conversationId,
          limit: 2,
          beforeSequence: firstCursor,
        });
  if (secondPage !== undefined) {
    rawTexts.push(
      secondPage.outcomes.trpc.rawText,
      secondPage.outcomes.rest.rawText,
      secondPage.outcomes.mcp.rawText,
    );
  }
  const secondBody =
    secondPage !== undefined && secondPage.outcomes.trpc.ok
      ? secondPage.outcomes.trpc.body
      : undefined;
  const secondMessages =
    isRecord(secondBody) && Array.isArray(secondBody.messages)
      ? secondBody.messages
      : [];
  const oldestFirst = firstMessages[0];
  const newestSecond = secondMessages[secondMessages.length - 1];
  const twoPagesMatched =
    secondPage !== undefined &&
    firstPage.outcomes.trpc.ok &&
    firstPage.outcomes.rest.ok &&
    firstPage.outcomes.mcp.ok &&
    sameJsonValue(firstPage.outcomes.trpc.body, firstPage.outcomes.rest.body) &&
    sameJsonValue(firstPage.outcomes.trpc.body, firstPage.outcomes.mcp.body) &&
    secondPage.outcomes.trpc.ok &&
    secondPage.outcomes.rest.ok &&
    secondPage.outcomes.mcp.ok &&
    sameJsonValue(
      secondPage.outcomes.trpc.body,
      secondPage.outcomes.rest.body,
    ) &&
    sameJsonValue(
      secondPage.outcomes.trpc.body,
      secondPage.outcomes.mcp.body,
    ) &&
    isUniformSuccessTransport(firstPage.transport) &&
    isUniformSuccessTransport(secondPage.transport) &&
    isRecord(firstBody) &&
    firstBody.hasMore === true &&
    firstMessages.length === 2 &&
    secondMessages.length === 2 &&
    isRecord(oldestFirst) &&
    oldestFirst.sequence === firstCursor &&
    isRecord(newestSecond) &&
    typeof newestSecond.sequence === "string" &&
    BigInt(newestSecond.sequence) < BigInt(firstCursor ?? "0");
  cases.push({
    name: "b16-messages-list-two-pages",
    matched: twoPagesMatched,
    outcomes: secondPage?.outcomes ?? firstPage.outcomes,
    detail: twoPagesMatched
      ? "all 3 doors returned identical feed pages and nextBeforeSequence cursors"
      : `mismatch on messages.list paging: first=${JSON.stringify(firstPage.transport)}, cursor=${String(firstCursor)}`,
  });

  const nonMemberList = await callQueryDoors(
    app,
    messagesListRoute,
    agentHeaders,
    { conversationId: fixture.otherConversationId },
  );
  rawTexts.push(
    nonMemberList.outcomes.trpc.rawText,
    nonMemberList.outcomes.rest.rawText,
    nonMemberList.outcomes.mcp.rawText,
  );
  const nonMemberParity = checkErrorParity(
    "b16-messages-list-non-member",
    "CONVERSATION_UNAVAILABLE",
    nonMemberList.outcomes,
  );
  cases.push({
    ...nonMemberParity,
    matched:
      nonMemberParity.matched &&
      isUniformDoorFailureTransport(nonMemberList.transport, 404),
    detail: `${nonMemberParity.detail}, transport=${JSON.stringify(nonMemberList.transport)}`,
  });

  const boundCalls = [
    await callQueryDoors(app, messagesListRoute, agentHeaders, {
      conversationId: fixture.conversationId,
      limit: 0,
    }),
    await callQueryDoors(app, messagesListRoute, agentHeaders, {
      conversationId: fixture.conversationId,
      limit: 101,
    }),
  ];
  for (const call of boundCalls) {
    rawTexts.push(
      call.outcomes.trpc.rawText,
      call.outcomes.rest.rawText,
      call.outcomes.mcp.rawText,
    );
  }
  const boundChecks = boundCalls.map((call) => ({
    parity: checkErrorParity(
      "b16-messages-list-limit-bounds",
      "INVALID_INPUT",
      call.outcomes,
    ),
    transportOk: isUniformDoorFailureTransport(call.transport, 400),
  }));
  const lastBound = boundChecks[boundChecks.length - 1];
  cases.push({
    name: "b16-messages-list-limit-bounds",
    matched: boundChecks.every(
      (check) => check.parity.matched && check.transportOk,
    ),
    outcomes: lastBound?.parity.outcomes ?? nonMemberList.outcomes,
    detail: boundChecks
      .map(
        (check) =>
          `${check.parity.detail} transportOk=${String(check.transportOk)}`,
      )
      .join(" | "),
  });
  yield endSection("policy, identity and message pages");

  for (const door of listProjectedDoors(createAppRouter()).filter((item) =>
    item.procedurePath.startsWith("adapters."),
  )) {
    const { path, method } = door.meta.rest;
    const id = randomUUID();
    const name = door.procedurePath;
    const params = path.includes("{bindingId}")
      ? { bindingId: id }
      : path.includes("{adapterId}")
        ? { adapterId: id }
        : {};
    const body =
      name === "adapters.set"
        ? {
            adapterId: id,
            kind: "telegram",
            expectedVersion: 1,
            settings: {
              displayName: "Parity",
              telegramBotUsername: "parity_bot",
            },
          }
        : name === "adapters.bindEmail"
          ? { email: "test@example.org" }
          : name === "adapters.setCredential"
            ? { purpose: "telegram_bot_token", secret: randomUUID() }
            : {};
    const input = { ...params, ...body };
    const rest = await callGenericRestDoor(
      app,
      method,
      path.replace(/\{\w+\}/, id),
      humanHeaders,
      body,
    );
    const trpc = await callGenericTrpcDoor(
      app,
      method === "GET" ? "query" : "mutation",
      name,
      humanHeaders,
      input,
    );
    const mcp = await callGenericMcpDoor(
      app,
      name.replace(".", "_"),
      humanHeaders,
      input,
    );
    rawTexts.push(rest.rawText, trpc.rawText, mcp.rawText);
    const entry = openApiPaths?.[path];
    const op = isRecord(entry) ? entry[method.toLowerCase()] : undefined;
    const matched =
      isRecord(op) &&
      op.operationId === name &&
      !mcp.ok &&
      mcp.message === "unknown tool" &&
      (rest.ok && trpc.ok
        ? sameJsonValue(rest.body, trpc.body)
        : !rest.ok &&
          !trpc.ok &&
          rest.code === trpc.code &&
          rest.code ===
            (name === "adapters.bindEmail"
              ? "FORBIDDEN"
              : "ADAPTER_UNAVAILABLE"));
    cases.push({
      name: "b20-" + name,
      matched,
      outcomes: { rest, trpc, mcp },
      detail: matched ? "Adapter access agrees" : "Adapter projections differ",
    });
  }
  yield endSection("adapters");
  const openApiHasB17Paths = hasConnectPaths(openApiPaths);
  cases.push(...(await approvalParity(app, fixture, rawTexts)));
  yield endSection("approvals");
  cases.push(...(await connectParity(app, fixture, rawTexts, allSentinels)));
  yield endSection("contacts");
  const mcpExcludesBillingTools =
    mcpListRes.ok &&
    isRecord(mcpListDoc) &&
    isRecord(mcpListDoc.result) &&
    Array.isArray(mcpListDoc.result.tools) &&
    mcpListDoc.result.tools.every(
      (tool) =>
        isRecord(tool) &&
        typeof tool.name === "string" &&
        !/billing|participants_revoke_agent/i.test(tool.name),
    );
  const excluded = {
    ok: true,
    body: mcpExcludesBillingTools,
    rawText: mcpListText,
  } satisfies DoorNormalizedOutcome<boolean>;
  await fixture.setLocked(true);
  try {
    for (const [name, path] of new Map([
      ["audit.list", "/v1/audit"],
      ["retention.get", "/v1/retention"],
      ["exports.list", "/v1/exports"],
    ])) {
      const rest = await callGenericRestDoor(
        app,
        "GET",
        path,
        humanHeaders,
        {},
      );
      const trpc = await callGenericTrpcDoor(
        app,
        "query",
        name,
        humanHeaders,
        {},
      );
      rawTexts.push(rest.rawText, trpc.rawText);
      cases.push({
        name,
        matched:
          rest.ok &&
          trpc.ok &&
          JSON.stringify(rest.body) === JSON.stringify(trpc.body),
        outcomes: { rest, trpc, mcp: excluded },
        detail: "compliance read on a locked workspace",
      });
    }
    const billingRest = await callGenericRestDoor(
      app,
      "GET",
      "/v1/billing",
      humanHeaders,
      {},
    );
    const billingTrpc = await callGenericTrpcDoor(
      app,
      "query",
      "billing.get",
      humanHeaders,
      {},
    );
    rawTexts.push(billingRest.rawText, billingTrpc.rawText);
    cases.push({
      name: "billing-get",
      matched:
        mcpExcludesBillingTools &&
        billingRest.ok &&
        billingTrpc.ok &&
        isRecord(billingRest.body) &&
        billingRest.body.writable === false &&
        JSON.stringify(billingRest.body) === JSON.stringify(billingTrpc.body),
      outcomes: { rest: billingRest, trpc: billingTrpc, mcp: excluded },
      detail: "billing on a locked workspace",
    });
    const revokeInput = { participantId: fixture.revokeTarget };
    const revokeRest = await callGenericRestDoor(
      app,
      "DELETE",
      "/v1/participants/agents",
      humanHeaders,
      revokeInput,
    );
    const revokeTrpc = await callGenericTrpcDoor(
      app,
      "mutation",
      "participants.revokeAgent",
      humanHeaders,
      revokeInput,
    );
    const repeated = await callGenericRestDoor(
      app,
      "DELETE",
      "/v1/participants/agents",
      humanHeaders,
      revokeInput,
    );
    rawTexts.push(revokeRest.rawText, revokeTrpc.rawText, repeated.rawText);
    cases.push({
      name: "agent-revoke",
      matched:
        mcpExcludesBillingTools &&
        revokeRest.ok &&
        revokeTrpc.ok &&
        repeated.ok &&
        isRecord(revokeRest.body) &&
        revokeRest.body.outcome === "revoked" &&
        isRecord(revokeTrpc.body) &&
        revokeTrpc.body.outcome === "already_revoked" &&
        revokeRest.body.revokedAt === revokeTrpc.body.revokedAt &&
        JSON.stringify(repeated.body) === JSON.stringify(revokeTrpc.body),
      outcomes: { rest: revokeRest, trpc: revokeTrpc, mcp: excluded },
      detail: "repeat agent revocation",
    });
    const payload = { ...agentPayload, idempotencyKey: randomUUID() };
    const r = await requestGenericRestDoor(
        app,
        "POST",
        "/v1/messages",
        agentHeaders,
        payload,
      ),
      t = await requestGenericTrpcDoor(
        app,
        "mutation",
        "messages.send",
        agentHeaders,
        payload,
      ),
      m = await callMcpDoor(app, agentHeaders, payload);
    rawTexts.push(r.rawText, t.rawText, m.rawText);
    const refusal = checkErrorParity("quota-402", "QUOTA_EXCEEDED", {
      rest: normalizeGenericRestResponse(r.status, r.ok, r.rawText),
      trpc: normalizeGenericTrpcResponse(t.status, t.ok, t.rawText),
      mcp: m,
    });
    cases.push({
      ...refusal,
      matched: refusal.matched && r.status === 402 && t.status === 402,
    });
  } finally {
    await fixture.setLocked(false);
  }

  const renamePathObj =
    openApiPaths !== undefined ? openApiPaths["/v1/workspace"] : undefined;
  const renameOpenApiOp =
    isRecord(renamePathObj) && isRecord(renamePathObj.patch)
      ? renamePathObj.patch
      : undefined;
  const renameOpenApiOk =
    renameOpenApiOp !== undefined &&
    renameOpenApiOp.operationId === "workspaces.rename" &&
    renameOpenApiOp["x-nech-access"] === "workspace-admin" &&
    Array.isArray(renameOpenApiOp["x-nech-roles"]) &&
    renameOpenApiOp["x-nech-roles"].length === 1 &&
    renameOpenApiOp["x-nech-roles"][0] === "owner" &&
    isRecord(renameOpenApiOp.responses) &&
    isRecord(renameOpenApiOp.responses["402"]) &&
    isRecord(renameOpenApiOp.responses["403"]);
  const shellBeforeRename = await callGenericRestDoor(
    app,
    "GET",
    "/v1/workspace-shell",
    humanHeaders,
    {},
  );
  rawTexts.push(shellBeforeRename.rawText);
  const originalWs =
    shellBeforeRename.ok &&
    isRecord(shellBeforeRename.body) &&
    isRecord(shellBeforeRename.body.workspace) &&
    typeof shellBeforeRename.body.workspace.slug === "string" &&
    typeof shellBeforeRename.body.workspace.name === "string"
      ? {
          slug: shellBeforeRename.body.workspace.slug,
          name: shellBeforeRename.body.workspace.name,
        }
      : undefined;
  const renamedSlug = `parity-ren-${fixture.workspaceId.slice(0, 8)}`;
  const renamedName = "Parity Workspace Renamed";
  const renameRest = await callGenericRestDoor(
    app,
    "PATCH",
    "/v1/workspace",
    humanHeaders,
    { slug: renamedSlug, name: renamedName },
  );
  const renameTrpcRepeat = await callGenericTrpcDoor(
    app,
    "mutation",
    "workspaces.rename",
    humanHeaders,
    { slug: renamedSlug, name: renamedName },
  );
  const renameMcp = await callGenericMcpDoor(
    app,
    "workspaces_rename",
    humanHeaders,
    { slug: renamedSlug, name: renamedName },
  );
  rawTexts.push(
    renameRest.rawText,
    renameTrpcRepeat.rawText,
    renameMcp.rawText,
  );
  const renameRestore =
    originalWs !== undefined
      ? await callGenericTrpcDoor(
          app,
          "mutation",
          "workspaces.rename",
          humanHeaders,
          originalWs,
        )
      : undefined;
  if (renameRestore !== undefined) {
    rawTexts.push(renameRestore.rawText);
  }
  const renameOwnerOk =
    renameOpenApiOk &&
    originalWs !== undefined &&
    renameRest.ok &&
    isRecord(renameRest.body) &&
    renameRest.body.workspaceId === fixture.workspaceId &&
    renameRest.body.workspaceSlug === renamedSlug &&
    renameRest.body.workspaceName === renamedName &&
    renameRest.body.unchanged === false &&
    renameTrpcRepeat.ok &&
    isRecord(renameTrpcRepeat.body) &&
    renameTrpcRepeat.body.workspaceId === fixture.workspaceId &&
    renameTrpcRepeat.body.workspaceSlug === renamedSlug &&
    renameTrpcRepeat.body.workspaceName === renamedName &&
    renameTrpcRepeat.body.unchanged === true &&
    !renameMcp.ok &&
    renameMcp.message === "unknown tool" &&
    renameRestore !== undefined &&
    renameRestore.ok &&
    isRecord(renameRestore.body) &&
    renameRestore.body.workspaceSlug === originalWs.slug &&
    renameRestore.body.workspaceName === originalWs.name;
  cases.push({
    name: "workspaces-rename-owner-and-openapi",
    matched: renameOwnerOk,
    outcomes: { rest: renameRest, trpc: renameTrpcRepeat, mcp: renameMcp },
    detail: renameOwnerOk
      ? "owner rename agrees across REST and tRPC, OpenAPI declares owner-only 402/403, MCP excludes tool"
      : "mismatch on workspaces.rename owner flow or OpenAPI contract",
  });

  const memberHeaders = buildAuthHeaders(
    fixture.memberHumanJwt,
    fixture.workspaceId,
  );
  const memberRenameRest = await requestGenericRestDoor(
    app,
    "PATCH",
    "/v1/workspace",
    memberHeaders,
    { name: "Denied Rename" },
  );
  const memberRenameTrpc = await requestGenericTrpcDoor(
    app,
    "mutation",
    "workspaces.rename",
    memberHeaders,
    { name: "Denied Rename" },
  );
  const agentRenameRest = await requestGenericRestDoor(
    app,
    "PATCH",
    "/v1/workspace",
    agentHeaders,
    { name: "Denied Rename" },
  );
  const agentRenameTrpc = await requestGenericTrpcDoor(
    app,
    "mutation",
    "workspaces.rename",
    agentHeaders,
    { name: "Denied Rename" },
  );
  rawTexts.push(
    memberRenameRest.rawText,
    memberRenameTrpc.rawText,
    agentRenameRest.rawText,
    agentRenameTrpc.rawText,
  );
  const memberNormRest = normalizeGenericRestResponse(
    memberRenameRest.status,
    memberRenameRest.ok,
    memberRenameRest.rawText,
  );
  const memberNormTrpc = normalizeGenericTrpcResponse(
    memberRenameTrpc.status,
    memberRenameTrpc.ok,
    memberRenameTrpc.rawText,
  );
  const agentNormRest = normalizeGenericRestResponse(
    agentRenameRest.status,
    agentRenameRest.ok,
    agentRenameRest.rawText,
  );
  const agentNormTrpc = normalizeGenericTrpcResponse(
    agentRenameTrpc.status,
    agentRenameTrpc.ok,
    agentRenameTrpc.rawText,
  );
  const renameForbiddenOk =
    !memberNormRest.ok &&
    !memberNormTrpc.ok &&
    memberNormRest.code === "FORBIDDEN" &&
    memberNormTrpc.code === "FORBIDDEN" &&
    memberRenameRest.status === 403 &&
    memberRenameTrpc.status === 403 &&
    !agentNormRest.ok &&
    !agentNormTrpc.ok &&
    agentNormRest.code === "FORBIDDEN" &&
    agentNormTrpc.code === "FORBIDDEN" &&
    agentRenameRest.status === 403 &&
    agentRenameTrpc.status === 403;
  cases.push({
    name: "workspaces-rename-forbidden",
    matched: renameForbiddenOk,
    outcomes: { rest: memberNormRest, trpc: memberNormTrpc, mcp: renameMcp },
    detail: renameForbiddenOk
      ? "member and agent callers receive 403 FORBIDDEN on REST and tRPC"
      : "mismatch on workspaces.rename non-owner denial",
  });
  yield endSection("compliance, billing and workspace names");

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
    openApiHasB15Paths &&
    openApiHasB16Paths &&
    openApiHasB17Paths &&
    openApiHasB02OversightPaths &&
    mcpListsSendTool &&
    mcpListsShellTool &&
    mcpExcludesRealtimeTools &&
    mcpExcludesAdminTools &&
    mcpExcludesBillingTools &&
    mcpExcludesHumanTools &&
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
    openApiHasB15Paths,
    openApiHasB16Paths,
    openApiHasB17Paths,
    openApiHasB02OversightPaths,
    mcpListsSendTool,
    mcpListsShellTool,
    mcpExcludesAdminTools,
    mcpExcludesBillingTools,
    mcpExcludesHumanTools,
    mcpScopeFiltered,
    cases,
    leakedSentinels,
  };
}
