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
  let event = "message";
  let data: string[] = [];
  const reader = stream.getReader();
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) return;
      buffer += decoder.decode(part.value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end).replace(/\r$/, "");
        buffer = buffer.slice(end + 1);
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
      const res = await session.fetch(url, {
        method: "GET",
        headers: { ...headersFor(session), accept: "text/event-stream" },
        redirect: "manual",
        signal,
      });
      if (res.status === 429 || res.status === 503) {
        const retry = retryAfter(res.headers);
        if (retry !== null) wait = Math.min(60000, Math.max(1000, retry));
        await res.body?.cancel();
      } else if (!res.ok) {
        const failure = parseCliFailure({ status: res.status, body: null });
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
              }) + "\n",
            );
            if (frame.event === "revoked") return 3;
          }
        }
        if (options.once) return 0;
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
