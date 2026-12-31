import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { leaseEnded, readLease, type Lease } from "./claims";
import type { CliSession, ClaimSession } from "./cli";
import { isObject, isUuid } from "./config";
import {
  CommandFailure,
  diagnostic,
  getJson,
  sendWithRetry,
  type ExitCode,
} from "./http";
import { operation } from "./operations";

export interface RunOptions {
  readonly command: string;
  readonly args: readonly string[];
  readonly requestId: string | undefined;
  readonly conversationId: string | undefined;
  readonly matchCapabilities: boolean;
  readonly leaseSeconds: number | undefined;
  readonly onFailure: "fail" | "release";
  readonly renewAfterMs: (remainingMs: number) => number;
}

async function candidates(session: CliSession, options: RunOptions) {
  if (options.requestId) return [options.requestId];
  const result = await getJson(
    operation("requests.list"),
    {
      role: "claimable",
      readyOnly: "true",
      limit: "20",
      ...(options.conversationId
        ? { conversationId: options.conversationId }
        : {}),
      ...(options.matchCapabilities ? { matchCapabilities: "true" } : {}),
    },
    session,
  );
  if (!result.ok) throw new CommandFailure(result.error);
  if (!isObject(result.value) || !Array.isArray(result.value.requests))
    throw Error("Invalid request list");
  return result.value.requests.map((request: unknown) => {
    if (
      !isObject(request) ||
      typeof request.id !== "string" ||
      !isUuid(request.id)
    )
      throw Error("Invalid request");
    return request.id;
  });
}

async function write(
  session: CliSession,
  action: "claim" | "respond" | "release" | "fail",
  fields: Record<string, unknown>,
) {
  const idempotencyKey = crypto.randomUUID();
  return sendWithRetry(
    operation("requests." + action),
    { ...fields, idempotencyKey },
    { ...session, idempotencyKey },
  );
}

function capture(stream: Readable, limit: number) {
  let result = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    if (limit === 0) return;
    for (const point of chunk) {
      if (point === "\0") continue;
      result += point;
      if (--limit === 0) break;
    }
  });
  return () => result.trim();
}

function workerEnvironment(
  value: unknown,
  requestId: string,
  lease: Lease,
  now: Date,
) {
  const request = isObject(value) ? value.request : null;
  if (
    !isObject(request) ||
    request.id !== requestId ||
    typeof request.title !== "string" ||
    typeof request.body !== "string" ||
    typeof request.conversationId !== "string" ||
    !isObject(request.input)
  )
    throw Error("Invalid request details");
  if (
    (lease.leaseExpiresAt !== null &&
      Date.parse(lease.leaseExpiresAt) <= now.getTime()) ||
    request.status !== "accepted" ||
    !isObject(request.lease) ||
    request.lease.token !== lease.leaseToken
  )
    throw lostLease();
  return {
    ...process.env,
    NECH_REQUEST_ID: requestId,
    NECH_CONVERSATION_ID: request.conversationId,
    NECH_REQUEST_TITLE: request.title,
    NECH_REQUEST_BODY: request.body,
    NECH_REQUEST_INPUT_JSON: JSON.stringify(request.input),
    NECH_REQUEST_LEASE_TOKEN: String(lease.leaseToken),
    NECH_REQUEST_THREAD_ROOT_ID:
      typeof request.threadRootMessageId === "string"
        ? request.threadRootMessageId
        : undefined,
  };
}

function lostLease() {
  return new CommandFailure({
    kind: "api",
    status: 409,
    error: {
      code: "CLAIM_LEASE_STALE",
      message:
        "Nech could not confirm the lease. The worker stopped without sending a result.",
    },
  });
}

function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    return process.kill(-pid, signal);
  } catch (error) {
    if (isObject(error) && error.code === "ESRCH") return false;
    throw error;
  }
}

async function work(
  session: ClaimSession,
  options: RunOptions,
  requestId: string,
  initial: Lease,
  detail: unknown,
) {
  let lease = initial;
  const { signal } = session;
  const detached = process.platform !== "win32";
  const child = spawn(options.command, options.args, {
    detached,
    stdio: ["ignore", "pipe", "pipe"],
    env: workerEnvironment(detail, requestId, lease, session.now()),
  });
  const stdout = capture(child.stdout, 12000);
  const stderr = capture(child.stderr, 12000);
  let failedToStart = false;
  child.on("error", () => {
    failedToStart = true;
  });
  let closing = false;
  let lost = false;
  const group = detached ? child.pid : undefined;
  let escalation: Promise<void> | undefined;
  let killTimer: NodeJS.Timeout | undefined;
  let timer: NodeJS.Timeout | undefined;
  let expiry: NodeJS.Timeout | undefined;
  let renewing: Promise<void> | undefined;
  function stop() {
    if (closing || escalation) return;
    if (group === undefined) child.kill("SIGTERM");
    else if (!signalGroup(group, "SIGTERM")) return;
    escalation = new Promise<void>((resolve) => {
      killTimer = setTimeout(() => {
        if (group === undefined) child.kill("SIGKILL");
        else signalGroup(group, "SIGKILL");
        resolve();
      }, 1000);
    });
  }
  function lose() {
    lost = true;
    stop();
  }
  function schedule() {
    const period = (options.leaseSeconds ?? 900) * 1000;
    const left =
      lease.leaseExpiresAt === null
        ? period
        : Math.min(
            period,
            Date.parse(lease.leaseExpiresAt) - session.now().getTime(),
          );
    if (left <= 0) return lose();
    expiry = setTimeout(lose, left);
    timer = setTimeout(() => {
      renewing = renew().catch(lose);
    }, options.renewAfterMs(left));
  }
  async function renew() {
    const result = await sendWithRetry(
      operation("requests.renewLease"),
      {
        requestId,
        leaseToken: lease.leaseToken,
        leaseSeconds: options.leaseSeconds,
      },
      session,
    );
    if (signal.aborted || lost) return;
    const next = result.ok ? readLease(result.value) : undefined;
    if (!next) return lose();
    clearTimeout(expiry);
    lease = next;
    session.claims.save(requestId, lease);
    if (!closing) schedule();
  }
  signal.addEventListener("abort", stop, { once: true });
  schedule();
  const code = await new Promise<number | null>((resolve) =>
    child.once("close", resolve),
  );
  closing = true;
  clearTimeout(timer);
  if (escalation && group !== undefined && signalGroup(group, 0))
    await escalation;
  clearTimeout(killTimer);
  await renewing;
  clearTimeout(expiry);
  signal.removeEventListener("abort", stop);
  const error = diagnostic(session.io.redact?.(stderr()) ?? stderr());
  return {
    lease,
    lost,
    code,
    text: stdout() || "Completed.",
    reason: failedToStart
      ? "The command could not start."
      : error ||
        (code === null
          ? "The command stopped."
          : "The command exited with code " + code + "."),
  };
}

async function runClaimed(
  session: ClaimSession,
  options: RunOptions,
  requestId: string,
  claim: Lease,
): Promise<ExitCode> {
  let lease = claim;
  const cleanup = { ...session, signal: new AbortController().signal };
  let clear = true;
  async function finish(
    action: "release" | "fail" | "respond",
    fields: Record<string, unknown> = {},
  ) {
    const result = await write(cleanup, action, {
      requestId,
      leaseToken: lease.leaseToken,
      ...fields,
    });
    if (!result.ok) {
      clear = leaseEnded(result.error);
      throw new CommandFailure(result.error);
    }
  }
  try {
    let result;
    try {
      session.claims.save(requestId, lease);
      const detail = await getJson(
        operation("requests.status"),
        { requestId },
        session,
      );
      if (!detail.ok) throw new CommandFailure(detail.error);
      if (!session.signal.aborted)
        result = await work(session, options, requestId, lease, detail.value);
    } catch (error) {
      if (!(
        error instanceof CommandFailure &&
        error.failure.kind === "api" &&
        error.failure.error.code === "CLAIM_LEASE_STALE"
      ))
        await finish("release");
      throw error;
    }
    if (result) lease = result.lease;
    if (!result || session.signal.aborted) {
      await finish("release");
      throw new CommandFailure({ kind: "interrupted", idempotencyKey: null });
    }
    if (result.lost) throw lostLease();
    const action = result.code === 0 ? "respond" : options.onFailure;
    if (action === "respond") await finish(action, { text: result.text });
    else if (action === "release") await finish(action);
    else
      await finish(action, {
        reason: [...result.reason].slice(0, 2000).join(""),
      });
    const message =
      action === "respond"
        ? "Result sent."
        : action === "fail"
          ? "The command failed. Nech marked the request as failed."
          : "The command failed. Nech released the request.";
    session.io.stdout(
      (session.json
        ? JSON.stringify({
            ran: true,
            requestId,
            action,
            exitCode: result.code,
          })
        : message) + "\n",
    );
    return result.code === 0 ? 0 : 1;
  } finally {
    if (clear) session.claims.remove(requestId, lease.leaseToken);
  }
}

export async function runRequest(
  session: ClaimSession,
  options: RunOptions,
): Promise<ExitCode> {
  for (const requestId of await candidates(session, options)) {
    if (session.signal.aborted)
      throw new CommandFailure({ kind: "interrupted", idempotencyKey: null });
    const claimed = await write(
      { ...session, signal: new AbortController().signal },
      "claim",
      { requestId, leaseSeconds: options.leaseSeconds },
    );
    if (!claimed.ok) {
      if (
        !options.requestId &&
        claimed.error.kind === "api" &&
        claimed.error.status === 409
      )
        continue;
      throw new CommandFailure(claimed.error);
    }
    const lease = readLease(claimed.value);
    if (!lease) throw Error("Invalid claim receipt");
    return runClaimed(session, options, requestId, lease);
  }
  session.io.stdout(
    (session.json
      ? JSON.stringify({ ran: false, reason: "no_ready_requests" })
      : "No ready requests available.") + "\n",
  );
  return 0;
}
