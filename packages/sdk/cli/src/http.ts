import { createHash } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { CliSession, CliIo } from "./cli";
import { tokenKind, isObject } from "./config";
import { pathFields, CLI_OPERATIONS, type CliOperation } from "./operations";

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export type PathFailure =
  "missing" | "empty" | "traversal" | "control" | "length";
export function interpolatePath(
  op: CliOperation,
  fields: Readonly<Record<string, unknown>>,
): Result<
  { readonly path: string; readonly rest: Readonly<Record<string, unknown>> },
  PathFailure
> {
  let path: string = op.path;
  const rest = { ...fields };
  for (const name of pathFields(op)) {
    const value = fields[name];
    if (typeof value !== "string") return { ok: false, error: "missing" };
    if (!value) return { ok: false, error: "empty" };
    if (value === "." || value === "..")
      return { ok: false, error: "traversal" };
    if (
      [...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ||
      !value.isWellFormed()
    )
      return { ok: false, error: "control" };
    if ([...value].length > 256) return { ok: false, error: "length" };
    path = path.replaceAll("{" + name + "}", encodeURIComponent(value));
    delete rest[name];
  }
  return { ok: true, value: { path, rest } };
}
function matchesPath(op: CliOperation, path: unknown) {
  if (typeof path !== "string") return false;
  const segments = path.split("/");
  const fields: Record<string, string> = {};
  try {
    for (const name of pathFields(op))
      fields[name] = decodeURIComponent(
        segments[op.path.split("/").indexOf("{" + name + "}")] ?? "",
      );
  } catch {
    return false;
  }
  const result = interpolatePath(op, fields);
  return result.ok && result.value.path === path;
}
export type ExitCode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 130;
export interface HttpFailureObservation {
  readonly status: number;
  readonly body: unknown;
  readonly token?: string;
}
export type CliFailure = {
  readonly pending?: {
    readonly idempotencyKey: string;
    readonly attempts: number;
    readonly replayFile: string;
  };
} & (
  | { readonly kind: "usage"; readonly message: string }
  | {
      readonly kind: "config";
      readonly message: string;
      readonly unsafeFile: boolean;
    }
  | {
      readonly kind: "api";
      readonly status: number;
      readonly error: WireApiError;
    }
  | {
      readonly kind: "network";
      readonly message: string;
      readonly attempts: number;
      readonly ambiguous: boolean;
      readonly idempotencyKey: string | null;
    }
  | { readonly kind: "interrupted"; readonly idempotencyKey: string | null }
  | {
      readonly kind: "replay";
      readonly reason: "pending" | "missing" | "foreign";
      readonly idempotencyKey: string;
      readonly replayFile: string;
    }
  | { readonly kind: "secret"; readonly field: "idempotencyKey" | "body" }
);
export class CommandFailure extends Error {
  constructor(readonly failure: CliFailure) {
    super(failure.kind);
  }
}
export function usage(message: string): never {
  throw new CommandFailure({ kind: "usage", message });
}
export function unwrap<T>(result: Result<T, CliFailure>): T {
  if (!result.ok) throw new CommandFailure(result.error);
  return result.value;
}
export interface WireApiError {
  readonly code: string;
  readonly message: string;
  readonly details?: unknown;
}
export type AttemptOutcome =
  | {
      readonly kind: "response";
      readonly status: number;
      readonly retryAfterMs: number | null;
    }
  | { readonly kind: "network-error" };
export type RetryDecision =
  | { readonly kind: "stop" }
  | { readonly kind: "retry"; readonly delayMs: number };

export function parseCliFailure({
  status,
  body,
  token,
}: HttpFailureObservation): CliFailure {
  if (status === 401 && token && tokenKind(token) === "jwt")
    return {
      kind: "api",
      status,
      error: {
        code: "UNAUTHORIZED",
        message: "The session token expired. Run nech auth login again.",
      },
    };
  const error = isObject(body) ? body.error : undefined;
  if (status >= 300 && status < 400)
    return {
      kind: "api",
      status,
      error: {
        code: "REDIRECT",
        message:
          "The API redirected to another location. The CLI does not follow redirects with credentials.",
      },
    };
  if (
    isObject(error) &&
    typeof error.message === "string" &&
    typeof error.code === "string"
  ) {
    return {
      kind: "api",
      status,
      error: {
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    };
  }
  return {
    kind: "api",
    status,
    error: { code: "HTTP_ERROR", message: "The API returned HTTP " + status },
  };
}
export function exitCodeFor(failure: CliFailure): ExitCode {
  switch (failure.kind) {
    case "config":
      return failure.unsafeFile ? 3 : 2;
    case "usage":
    case "secret":
      return 2;
    case "api": {
      const { status } = failure;
      if ((status >= 300 && status < 400) || status === 401 || status === 403)
        return 3;
      if (status === 404) return 4;
      if (status === 402 || status === 409) return 5;
      if (status === 408 || status === 429 || status >= 500) return 6;
      return 2;
    }
    case "network":
      return 6;
    case "interrupted":
      return 130;
    case "replay":
      return failure.reason === "pending"
        ? 5
        : failure.reason === "missing"
          ? 4
          : 3;
    default: {
      const unreachable: never = failure;
      return unreachable;
    }
  }
}
function failureInfo(failure: CliFailure): WireApiError {
  switch (failure.kind) {
    case "usage":
      return { code: "USAGE", message: failure.message };
    case "config":
      return { code: "CONFIG", message: failure.message };
    case "api":
      return failure.error;
    case "network":
      return { code: "NETWORK_ERROR", message: failure.message };
    case "interrupted":
      return { code: "INTERRUPTED", message: "Interrupted" };
    case "secret":
      return {
        code: "SECRET_IN_WRITE",
        message:
          "The write contains the active credential token. Remove it and try again.",
        details: { field: failure.field },
      };
    case "replay": {
      const messages = {
        pending:
          "A pending write already uses this idempotency key. Run nech replay <key>, or nech replay drop <key> after you check the state.",
        missing:
          "No pending replay record for this key, API, workspace, and credential.",
        foreign:
          "This replay record belongs to another credential or workspace.",
      };
      return {
        code: "REPLAY_" + failure.reason.toUpperCase(),
        message: messages[failure.reason],
        details: {
          idempotencyKey: failure.idempotencyKey,
          replayFile: failure.replayFile,
        },
      };
    }
    default: {
      const unreachable: never = failure;
      return unreachable;
    }
  }
}
export function diagnostic(text: string) {
  return text.replace(
    /Bearer \S+|nech_(?:sbx|pat|mcp|rt|mrf|oc|ext|inv|upl)_[A-Za-z0-9_-]+|whsec_[A-Za-z0-9+/]+={0,2}|eyJ[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}|\bre_[A-Za-z0-9_]{8,}|\b\d{5,16}:[A-Za-z0-9_-]{30,}|\/start [A-Za-z0-9_-]{32}\b/gi,
    "[REDACTED]",
  );
}
function redactError(value: unknown, io: CliIo): unknown {
  const clean = (text: string) => diagnostic(io.redact?.(text) ?? text);
  if (typeof value === "string") return clean(value);
  if (Array.isArray(value)) return value.map((item) => redactError(item, io));
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [clean(key), redactError(v, io)]),
  );
}
export function reportFailure(
  io: CliIo,
  json: boolean,
  failure: CliFailure,
): ExitCode {
  const exitCode = exitCodeFor(failure);
  const info = failureInfo(failure);
  const error = failure.pending ? { ...info, details: failure.pending } : info;
  io.stderr(error.message + "\n");
  if (failure.pending)
    io.stderr(
      `Outcome unknown. Run nech replay ${failure.pending.idempotencyKey} to get the original result.\n`,
    );
  if (json)
    io.stdout(
      JSON.stringify({ error: redactError(error, io), exitCode }) + "\n",
    );
  return exitCode;
}

export function planRetry(
  op: CliOperation,
  outcome: AttemptOutcome,
  attempt: number,
): RetryDecision {
  const stop: RetryDecision = { kind: "stop" };
  if (op.id === "inbox.wait") return stop;
  if (attempt >= 3 || (op.method !== "GET" && !op.idempotencyKey)) return stop;
  let delayMs = attempt === 1 ? 250 : 1000;
  if (outcome.kind === "response") {
    const { status, retryAfterMs } = outcome;
    if (
      ![502, 503, 504].includes(status) &&
      !(status === 429 && retryAfterMs !== null && retryAfterMs <= 10000)
    )
      return stop;
    if (retryAfterMs !== null)
      delayMs = Math.max(1000, Math.min(10000, retryAfterMs));
  }
  return { kind: "retry", delayMs };
}
export function retryAfter(headers: Headers): number | null {
  const value = headers.get("Retry-After");
  if (value === null) return null;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}
export function findActiveSecret(
  token: string,
  idempotencyKey: string,
  serializedBody: string,
): "idempotencyKey" | "body" | null {
  return idempotencyKey.includes(token)
    ? "idempotencyKey"
    : serializedBody.includes(token)
      ? "body"
      : null;
}
export function hash(text: string) {
  return createHash("sha256").update(text).digest("hex");
}
function replayPath(session: CliSession) {
  const { auth, idempotencyKey } = session;
  const credentialFingerprint = hash(auth.token);
  const apiOrigin = auth.apiUrl.origin;
  const workspaceId = auth.workspaceId;
  const name = hash(
    [apiOrigin, workspaceId, credentialFingerprint, idempotencyKey].join("\0"),
  );
  return {
    replayFile: join(session.replayDir, name + ".json"),
    identity: { apiOrigin, workspaceId, credentialFingerprint, idempotencyKey },
  };
}
type ReplayPath = ReturnType<typeof replayPath>;
function replayFailure(
  { replayFile, identity }: ReplayPath,
  reason: "pending" | "missing" | "foreign",
): { ok: false; error: CliFailure } {
  return {
    ok: false,
    error: {
      kind: "replay",
      reason,
      replayFile,
      idempotencyKey: identity.idempotencyKey,
    },
  };
}
export class ReplayIOError extends Error {}
const STALE_LOCK_AGE_MS = 30_000;
function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(isObject(error) && error.code === "ESRCH");
  }
}
function isStaleLock(lock: string): boolean {
  const info = lstatSync(lock, { throwIfNoEntry: false });
  if (!info || !info.isFile()) return false;
  if (Date.now() - info.mtimeMs > STALE_LOCK_AGE_MS) return true;
  try {
    const raw = readFileSync(lock, "utf8");
    if (/^[1-9][0-9]*\n$/.test(raw)) {
      const pid = Number(raw.trim());
      if (Number.isSafeInteger(pid) && !isProcessAlive(pid)) return true;
    }
  } catch {
    return false;
  }
  return false;
}
function unlinkIfPresent(filePath: string): void {
  try {
    unlinkSync(filePath);
  } catch (error) {
    if (!isObject(error) || error.code !== "ENOENT") throw error;
  }
}
type LockPath = ReplayPath | Pick<ReplayPath, "replayFile">;
export async function locked<T>(
  path: LockPath,
  action: () => Promise<Result<T, CliFailure>>,
): Promise<Result<T, CliFailure>> {
  const lock = path.replayFile + ".lock";
  for (let attempt = 0; attempt <= 20; attempt++) {
    let fd: number;
    try {
      fd = openSync(lock, "wx", 0o600);
    } catch (error) {
      if (!isObject(error) || error.code !== "EEXIST") throw error;
      if (isStaleLock(lock)) {
        unlinkIfPresent(lock);
        continue;
      }
      if (attempt === 20)
        return "identity" in path
          ? replayFailure(path, "pending")
          : {
              ok: false,
              error: {
                kind: "usage",
                message: "Another command is using this Invitation.",
              },
            };
      await delay(20 + Math.floor(Math.random() * 6));
      continue;
    }
    try {
      writeFileSync(fd, String(process.pid) + "\n");
      return await action();
    } finally {
      closeSync(fd);
      unlinkIfPresent(lock);
    }
  }
  throw new ReplayIOError();
}
export async function checkPendingWrite(
  session: CliSession,
): Promise<Result<null, CliFailure>> {
  const path = replayPath(session);
  try {
    if (!lstatSync(session.replayDir, { throwIfNoEntry: false }))
      return { ok: true, value: null };
    return await locked(path, async () => {
      if (lstatSync(path.replayFile, { throwIfNoEntry: false }))
        return replayFailure(path, "pending");
      return { ok: true, value: null };
    });
  } catch {
    throw new ReplayIOError("Cannot write the replay record");
  }
}
interface ReceiptFile {
  readonly path: ReplayPath;
  readonly bytes: string;
}
async function createRecord(
  resolvedPath: string,
  op: CliOperation,
  body: string,
  session: CliSession,
): Promise<Result<ReceiptFile, CliFailure>> {
  const path = replayPath(session);
  const bytes = JSON.stringify({
    version: 1,
    recordId: crypto.randomUUID(),
    operationId: op.id,
    method: op.method,
    path: resolvedPath,
    ...path.identity,
    body,
  });
  try {
    mkdirSync(session.replayDir, { recursive: true, mode: 0o700 });
    return await locked(path, async () => {
      if (session.signal.aborted) {
        return {
          ok: false,
          error: { kind: "interrupted", idempotencyKey: null },
        };
      }
      if (!writeReplayFile(path.replayFile, bytes))
        return replayFailure(path, "pending");
      return { ok: true, value: { path, bytes } };
    });
  } catch {
    throw new ReplayIOError("Cannot write the replay record");
  }
}
export function writeReplayFile(file: string, bytes: string) {
  let fd: number;
  try {
    fd = openSync(file, "wx", 0o600);
  } catch (error) {
    if (isObject(error) && error.code === "EEXIST") return false;
    throw error;
  }
  try {
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    unlinkSync(file);
    throw error;
  }
  return true;
}
export async function removeOwn(
  record: { readonly path: LockPath; readonly bytes: string },
  session: Pick<CliSession, "io" | "beforeUnlink">,
) {
  const { path, bytes } = record;
  try {
    const result = await locked(path, async () => {
      if (readFileSync(path.replayFile, "utf8") === bytes) {
        await session.beforeUnlink?.();
        unlinkSync(path.replayFile);
      }
      return { ok: true, value: null };
    });
    if (result.ok) return;
  } catch (error) {
    if (isObject(error) && error.code === "ENOENT") return;
  }
  session.io.stderr(
    "Warning: Cannot remove the replay record. Check " + path.replayFile + "\n",
  );
}
export async function replay(
  session: CliSession,
  drop: boolean,
): Promise<Result<unknown, CliFailure>> {
  const path = replayPath(session);
  const { replayFile, identity } = path;
  mkdirSync(session.replayDir, { recursive: true, mode: 0o700 });
  const saved = await locked(path, async () => {
    let bytes: string;
    try {
      bytes = readFileSync(replayFile, "utf8");
    } catch (error) {
      if (isObject(error) && error.code === "ENOENT")
        return replayFailure(path, "missing");
      throw error;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(bytes);
    } catch {
      return replayFailure(path, "foreign");
    }
    if (
      !isObject(raw) ||
      raw.version !== 1 ||
      typeof raw.recordId !== "string" ||
      typeof raw.body !== "string" ||
      Object.entries(identity).some(([key, value]) => raw[key] !== value)
    )
      return replayFailure(path, "foreign");
    const op = CLI_OPERATIONS.find(
      (o) =>
        o.id === raw.operationId &&
        matchesPath(o, raw.path) &&
        o.method === raw.method &&
        o.idempotencyKey,
    );
    if (!op || typeof raw.path !== "string")
      return replayFailure(path, "foreign");
    if (drop) {
      if (session.signal.aborted) {
        return {
          ok: false,
          error: { kind: "interrupted", idempotencyKey: null },
        };
      }
      unlinkSync(replayFile);
    }
    return {
      ok: true,
      value: { bytes, op, body: raw.body, resolvedPath: raw.path },
    };
  });
  if (!saved.ok) return saved;
  const { bytes, op, body, resolvedPath } = saved.value;
  if (drop)
    return {
      ok: true,
      value: {
        operationId: op.id,
        method: op.method,
        path: resolvedPath,
        replayFile,
      },
    };
  const field = findActiveSecret(
    session.auth.token,
    session.idempotencyKey,
    body,
  );
  if (field) return { ok: false, error: { kind: "secret", field } };
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return replayFailure(path, "foreign");
  }
  if (!isObject(parsed) || parsed.idempotencyKey !== identity.idempotencyKey)
    return replayFailure(path, "foreign");
  return request(
    op,
    session,
    new URL(resolvedPath, session.auth.apiUrl),
    body,
    { path, bytes },
    true,
  );
}

export function headersFor(session: CliSession) {
  return {
    authorization: "Bearer " + session.auth.token,
    "x-nech-workspace-id": session.auth.workspaceId,
  };
}
async function request(
  op: CliOperation,
  session: CliSession,
  url: URL,
  body?: string,
  record?: ReceiptFile,
  hadAmbiguousAttempt = false,
): Promise<Result<unknown, CliFailure>> {
  if (body !== undefined && (op.method === "GET" || op.method === "DELETE"))
    return {
      ok: false,
      error: { kind: "usage", message: op.method + " takes no request body." },
    };
  const { signal } = session;
  const idempotencyKey = record?.path.identity.idempotencyKey ?? null;
  let attempts = 0;
  function unresolved(failure: CliFailure): Result<never, CliFailure> {
    return {
      ok: false,
      error: record
        ? {
            ...failure,
            pending: {
              attempts,
              idempotencyKey: session.idempotencyKey,
              replayFile: record.path.replayFile,
            },
          }
        : failure,
    };
  }
  while (!signal.aborted) {
    attempts++;
    let outcome: AttemptOutcome;
    let failure: CliFailure;
    try {
      const res = await session.fetch(url, {
        method: op.method,
        redirect: "manual",
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(op.id === "inbox.wait" ? 60000 : 30000),
        ]),
        headers: {
          ...headersFor(session),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body }),
      });
      const { status } = res;
      let value: unknown = null;
      try {
        const raw = await res.text();
        if (raw) value = JSON.parse(raw);
      } catch (error) {
        if (res.ok) throw error;
        value = null;
      }
      if (signal.aborted) break;
      if (res.ok) {
        if (record) await removeOwn(record, session);
        return { ok: true, value };
      }
      failure = parseCliFailure({
        status,
        body: value,
        token: session.auth.token,
      });
      if (
        record &&
        ((!hadAmbiguousAttempt && [400, 402, 404, 409].includes(status)) ||
          (status === 409 &&
            failure.kind === "api" &&
            failure.error.code === "IDEMPOTENCY_CONFLICT"))
      ) {
        await removeOwn(record, session);
        return { ok: false, error: failure };
      }
      outcome = {
        kind: "response",
        status,
        retryAfterMs: retryAfter(res.headers),
      };
    } catch {
      if (signal.aborted) break;
      failure = {
        kind: "network",
        message: "Network request failed.",
        attempts,
        ambiguous: op.method !== "GET",
        idempotencyKey,
      };
      outcome = { kind: "network-error" };
    }
    const decision = planRetry(op, outcome, attempts);
    if (decision.kind === "stop") {
      if (op.method !== "GET" && !record && exitCodeFor(failure) === 6)
        return unresolved({
          kind: "network",
          attempts,
          ambiguous: true,
          idempotencyKey: null,
          message:
            "Outcome unknown. Check the current state before you try again.",
        });
      return unresolved(failure);
    }
    hadAmbiguousAttempt = true;
    try {
      await session.sleep(decision.delayMs, signal);
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }
  if (attempts === 0 && !hadAmbiguousAttempt) {
    if (record) await removeOwn(record, session);
    return {
      ok: false,
      error: { kind: "interrupted", idempotencyKey: null },
    };
  }
  return unresolved({ kind: "interrupted", idempotencyKey });
}
export async function sendWithRetry(
  op: CliOperation,
  body: unknown,
  session: CliSession,
): Promise<Result<unknown, CliFailure>> {
  const resolved = interpolatePath(op, isObject(body) ? body : {});
  if (!resolved.ok)
    return {
      ok: false,
      error: {
        kind: "usage",
        message: "Invalid path parameter " + pathFields(op)[0],
      },
    };
  const { path: resolvedPath, rest } = resolved.value;
  const serialized = JSON.stringify(isObject(body) ? rest : body);
  const field = findActiveSecret(
    session.auth.token,
    op.idempotencyKey ? session.idempotencyKey : "",
    serialized,
  );
  if (field) return { ok: false, error: { kind: "secret", field } };
  if (session.signal.aborted) {
    return {
      ok: false,
      error: { kind: "interrupted", idempotencyKey: null },
    };
  }
  const created = op.idempotencyKey
    ? await createRecord(resolvedPath, op, serialized, session)
    : undefined;
  if (created && !created.ok) return created;
  return request(
    op,
    session,
    new URL(resolvedPath, session.auth.apiUrl),
    serialized,
    created?.value,
  );
}
function queryJson(
  op: CliOperation,
  query: Readonly<Record<string, string | readonly string[]>>,
  session: CliSession,
): Promise<Result<unknown, CliFailure>> {
  const resolved = interpolatePath(op, query);
  if (!resolved.ok)
    return Promise.resolve({
      ok: false,
      error: {
        kind: "usage",
        message: "Invalid path parameter " + pathFields(op)[0],
      },
    });
  const resolvedPath = resolved.value.path;
  const url = new URL(resolvedPath, session.auth.apiUrl);
  for (const [key, value] of Object.entries(query))
    if (Object.hasOwn(resolved.value.rest, key))
      url.searchParams.set(
        key,
        typeof value === "string" ? value : value.join(","),
      );
  return request(op, session, url);
}
export { queryJson as getJson, queryJson as deleteJson };
