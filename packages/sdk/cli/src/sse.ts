import { tokenKind, isObject } from "./config";
import type { CliSession } from "./cli";
import {
  headersFor,
  parseCliFailure,
  reportFailure,
  retryAfter,
  type ExitCode,
} from "./http";
import { operation } from "./operations";

async function* frames(
  stream: ReadableStream<Uint8Array>,
  session: CliSession,
) {
  const decoder = new TextDecoder();
  let buffer = "";
  let skipLeadingLf = false;
  let event = "message";
  let data: string[] = [];
  const reader = stream.getReader();
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) return;
      let chunk = decoder.decode(part.value, { stream: true });
      if (chunk.length > 0) {
        if (skipLeadingLf && chunk.startsWith("\n")) {
          chunk = chunk.slice(1);
        }
        skipLeadingLf = false;
        buffer += chunk;
      }
      let index = 0;
      let nextCr = buffer.indexOf("\r");
      let nextLf = buffer.indexOf("\n");
      for (;;) {
        if (nextCr !== -1 && nextCr < index) {
          nextCr = buffer.indexOf("\r", index);
        }
        if (nextLf !== -1 && nextLf < index) {
          nextLf = buffer.indexOf("\n", index);
        }
        const end =
          nextCr === -1
            ? nextLf
            : nextLf === -1
              ? nextCr
              : Math.min(nextCr, nextLf);
        if (end === -1) break;
        const line = buffer.slice(index, end);
        if (buffer[end] === "\r") {
          if (end + 1 < buffer.length) {
            index = buffer[end + 1] === "\n" ? end + 2 : end + 1;
          } else {
            index = end + 1;
            skipLeadingLf = true;
          }
        } else {
          index = end + 1;
        }
        if (!line) {
          if (data.length || event === "revoked" || event === "shutdown") {
            const raw = data.join("\n");
            let value: unknown;
            try {
              value = JSON.parse(raw);
            } catch {
              value = raw;
            }
            yield { event, data: value };
          }
          event = "message";
          data = [];
        } else if (line.startsWith("event:"))
          event = line.slice(6).replace(/^ /, "");
        else if (line.startsWith("data:"))
          data.push(line.slice(5).replace(/^ /, ""));
        else if (line === "data") data.push("");
      }
      if (index > 0) buffer = buffer.slice(index);
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      session.io.stderr("Warning: The event stream closed during cleanup.\n");
    } finally {
      reader.releaseLock();
    }
  }
}

async function errorBody(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(16_384);
  let length = 0;
  try {
    while (length < bytes.length) {
      const part = await reader.read();
      if (part.done) break;
      const chunk = part.value.subarray(0, bytes.length - length);
      bytes.set(chunk, length);
      length += chunk.length;
    }
    return JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
  } catch {
    return null;
  } finally {
    await reader.cancel();
  }
}

export async function watchEvents(
  session: CliSession,
  options: { readonly conversationId: string | null; readonly once: boolean },
  signal: AbortSignal,
): Promise<ExitCode> {
  const url = new URL(operation("realtime.events").path, session.auth.apiUrl);
  if (options.conversationId)
    url.searchParams.set("conversationId", options.conversationId);
  let backoff = 1000;
  while (!signal.aborted) {
    let wait: number | null = null;
    try {
      let bearer = session.auth.token;
      if (tokenKind(bearer) === "jwt") {
        const response = await session.fetch(
          new URL("/v1/realtime/tickets", session.auth.apiUrl),
          {
            method: "POST",
            headers: {
              ...headersFor(session),
              "content-type": "application/json",
            },
            body: JSON.stringify(
              options.conversationId
                ? { conversationId: options.conversationId }
                : {},
            ),
            redirect: "manual",
            signal,
          },
        );
        if (response.status === 429 || response.status === 503) {
          wait = Math.min(
            60000,
            Math.max(1000, retryAfter(response.headers) ?? 1000),
          );
          await response.body?.cancel();
        } else {
          const body = await errorBody(response);
          if (response.status !== 201)
            return reportFailure(
              session.io,
              session.json,
              parseCliFailure({ status: response.status, body, token: bearer }),
            );
          if (
            !isObject(body) ||
            typeof body.ticket !== "string" ||
            !/^nech_rt_[A-Za-z0-9_-]{32,128}$/.test(body.ticket) ||
            typeof body.expiresAt !== "string" ||
            typeof body.streamExpiresAt !== "string" ||
            body.conversationId !== options.conversationId
          )
            return reportFailure(session.io, session.json, {
              kind: "api",
              status: 502,
              error: {
                code: "INVALID_TICKET",
                message: "Invalid stream ticket response.",
              },
            });
          bearer = body.ticket;
        }
      }
      if (wait === null) {
        const res = await session.fetch(url, {
          method: "GET",
          headers: {
            ...headersFor(session),
            authorization: "Bearer " + bearer,
            accept: "text/event-stream",
          },
          redirect: "manual",
          signal,
        });
        if (res.status === 429 || res.status === 503) {
          const retry = retryAfter(res.headers);
          if (retry !== null) wait = Math.min(60000, Math.max(1000, retry));
          await res.body?.cancel();
        } else if (!res.ok) {
          const failure = parseCliFailure({
            status: res.status,
            token: session.auth.token,
            body: await errorBody(res),
          });
          return reportFailure(session.io, session.json, failure);
        } else {
          if (res.body) {
            for await (const frame of frames(res.body, session)) {
              if (signal.aborted) return 0;
              if (frame.event === "shutdown") break;
              if (frame.event === "ready") backoff = 1000;
              session.io.stdout(
                JSON.stringify({
                  ...frame,
                  receivedAt: session.now().toISOString(),
                }).replaceAll(bearer, "[REDACTED]") + "\n",
              );
              if (frame.event === "revoked") return 3;
            }
          }
          if (options.once) return 0;
        }
      }
    } catch {
      if (signal.aborted) return 0;
      session.io.stderr("Event stream disconnected. Reconnecting.\n");
    }
    if (signal.aborted) return 0;
    try {
      await session.sleep(wait ?? backoff, signal);
    } catch (error) {
      if (!signal.aborted) throw error;
    }
    if (wait === null) backoff = Math.min(30000, backoff * 2);
  }
  return 0;
}
