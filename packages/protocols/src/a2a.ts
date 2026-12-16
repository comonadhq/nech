import type { Result } from "@nech/auth";
export const A2A_PROTOCOL_VERSION = "0.3.0";
export type A2aMethod =
  | "message/send"
  | "tasks/get"
  | "tasks/cancel"
  | "agent/getAuthenticatedExtendedCard";
import type { A2aTaskState } from "@nech/domain";
export type A2aPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "data"; readonly data: Readonly<Record<string, unknown>> };
export interface A2aMessage {
  readonly kind: "message";
  readonly role: "user" | "agent";
  readonly messageId: string;
  readonly contextId?: string;
  readonly taskId?: string;
  readonly parts: readonly A2aPart[];
  readonly metadata?: Readonly<Record<string, unknown>>;
}
export type A2aRequest =
  | {
      readonly method: "message/send";
      readonly id: JsonRpcId;
      readonly message: A2aMessage;
    }
  | {
      readonly method: "tasks/get";
      readonly id: JsonRpcId;
      readonly taskId: string;
      readonly historyLength: number;
    }
  | {
      readonly method: "tasks/cancel";
      readonly id: JsonRpcId;
      readonly taskId: string;
    }
  | {
      readonly method: "agent/getAuthenticatedExtendedCard";
      readonly id: JsonRpcId;
    };
export const A2A_ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  taskNotFound: -32001,
  taskNotCancelable: -32002,
  unsupported: -32004,
  contentType: -32005,
} as const;
export type JsonRpcId = string | number | null;
export interface A2aRpcError {
  readonly code: (typeof A2A_ERRORS)[keyof typeof A2A_ERRORS];
  readonly message: string;
  readonly id: JsonRpcId;
}
export interface A2aTaskWireStatus {
  readonly state: A2aTaskState;
  readonly timestamp: string;
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
function metadata(
  value: unknown,
): value is Record<string, unknown> | undefined {
  return (
    value === undefined || (record(value) && Object.keys(value).length <= 32)
  );
}
export function parseA2aRequest(
  rawBody: string,
): Result<A2aRequest, A2aRpcError> {
  let id: JsonRpcId = null;
  function fail(
    key: keyof typeof A2A_ERRORS,
    message: string,
  ): Result<never, A2aRpcError> {
    return { ok: false, error: { code: A2A_ERRORS[key], message, id } };
  }
  if (Buffer.byteLength(rawBody) > 65536)
    return fail("invalidRequest", "Body too large");
  let raw: unknown;
  try {
    raw = JSON.parse(rawBody);
  } catch {
    return fail("parse", "Parse error");
  }
  if (
    !record(raw) ||
    raw.jsonrpc !== "2.0" ||
    typeof raw.method !== "string" ||
    !(
      typeof raw.id === "string" ||
      raw.id === null ||
      (typeof raw.id === "number" && Number.isSafeInteger(raw.id))
    )
  )
    return fail("invalidRequest", "Invalid request");
  id = raw.id;
  const { method, params } = raw;
  if (method === "agent/getAuthenticatedExtendedCard")
    return { ok: true, value: { method, id } };
  if (
    method !== "message/send" &&
    method !== "tasks/get" &&
    method !== "tasks/cancel"
  )
    return fail("methodNotFound", "Method not found");
  const invalid = fail("invalidParams", "Invalid params");
  if (!record(params) || !metadata(params.metadata)) return invalid;
  if (method !== "message/send") {
    if (!nonempty(params.id)) return invalid;
    const taskId = params.id;
    if (method === "tasks/cancel")
      return { ok: true, value: { method, id, taskId } };
    const historyLength =
      params.historyLength === undefined ? 20 : params.historyLength;
    if (
      typeof historyLength !== "number" ||
      !Number.isSafeInteger(historyLength) ||
      historyLength < 0
    )
      return invalid;
    return { ok: true, value: { method, id, taskId, historyLength } };
  }
  const m = params.message;
  if (
    !record(m) ||
    m.kind !== "message" ||
    !(m.role === "user" || m.role === "agent") ||
    !nonempty(m.messageId) ||
    !Array.isArray(m.parts) ||
    m.parts.length < 1 ||
    m.parts.length > 16 ||
    !metadata(m.metadata) ||
    (m.contextId !== undefined && !nonempty(m.contextId)) ||
    (m.taskId !== undefined && !nonempty(m.taskId))
  )
    return invalid;
  const parts: A2aPart[] = [];
  let length = 0;
  for (const part of m.parts) {
    if (!record(part)) return invalid;
    if (part.kind === "file")
      return fail("contentType", "File parts are unsupported");
    if (!metadata(part.metadata)) return invalid;
    if (part.kind === "text" && typeof part.text === "string") {
      length += Array.from(part.text).length;
      if (length > 16000) return invalid;
      parts.push({ kind: "text", text: part.text });
    } else if (part.kind === "data" && record(part.data))
      parts.push({ kind: "data", data: part.data });
    else return invalid;
  }
  return {
    ok: true,
    value: {
      method,
      id,
      message: {
        kind: "message",
        role: m.role,
        messageId: m.messageId,
        parts,
        ...(m.contextId === undefined ? {} : { contextId: m.contextId }),
        ...(m.taskId === undefined ? {} : { taskId: m.taskId }),
        ...(m.metadata === undefined ? {} : { metadata: m.metadata }),
      },
    },
  };
}
export type A2aAgentCard = ReturnType<typeof buildAgentCard>;
export function buildAgentCard(origin: string) {
  return {
    name: "Nech",
    description: "Send messages and manage requests in Nech.",
    protocolVersion: A2A_PROTOCOL_VERSION,
    version: "1.0.0",
    url: new URL("/a2a", origin).href,
    preferredTransport: "JSONRPC",
    capabilities: { streaming: false, pushNotifications: false },
    securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
    security: [{ bearer: [] }],
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["text/plain", "application/json"],
    skills: [
      {
        id: "messages",
        name: "Messages",
        description: "Send a conversation message.",
        tags: ["message"],
      },
      {
        id: "requests",
        name: "Requests",
        description: "Create, inspect or cancel a request.",
        tags: ["task"],
      },
    ],
  } as const;
}
