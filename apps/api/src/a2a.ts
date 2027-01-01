import type { ParticipantPrincipal } from "@nech/auth";
import {
  MAX_FEED_PAGE_LIMIT,
  MAX_REQUEST_TITLE_CODE_POINTS,
  isRequestTerminal,
  toA2aTaskState,
  toA2aTaskStatus,
  type GetRequestStatusResponse,
} from "@nech/domain";
import {
  A2A_ERRORS,
  buildAgentCard,
  parseA2aRequest,
  type JsonRpcId,
  type A2aMessage,
} from "@nech/protocols";
import { redactSecrets } from "@nech/runtime";
import type { Hono } from "hono";
import { readBoundedRequestBody } from "./artefacts";
import { authenticateHttpRequest } from "./auth";
import { routeLimit, resolveClientIp } from "./ip-limit";
import type { ApiAppDeps } from "./main";

type TaskRequest = GetRequestStatusResponse["request"];
function task(
  request: Pick<TaskRequest, "id" | "conversationId" | "status" | "updatedAt">,
) {
  return {
    kind: "task",
    id: request.id,
    contextId: request.conversationId,
    status: toA2aTaskStatus(
      toA2aTaskState(request.status),
      new Date(request.updatedAt),
    ),
  };
}
export function allowsA2a(principal: ParticipantPrincipal) {
  return principal.kind !== "human" || principal.authMode === "jwt";
}
function messageText(message: A2aMessage) {
  return message.parts
    .map((part) =>
      part.kind === "text" ? part.text : JSON.stringify(part.data),
    )
    .join("\n");
}
export function mountA2aRoutes(
  app: Hono,
  deps: ApiAppDeps & { publicApiOrigin: string },
) {
  const { runtime } = deps;
  const card = buildAgentCard(deps.publicApiOrigin);
  const limit = routeLimit(deps.sharedLimiter, "a2a", {
    maxRequests: 60,
    windowMs: 60000,
  });
  app.get("/.well-known/agent-card.json", (c) => {
    c.header("Cache-Control", "public, max-age=300");
    return c.json(card);
  });
  app.post("/a2a", async (c) => {
    c.header("Cache-Control", "no-store");
    let id: JsonRpcId = null;
    function fail(
      key: keyof typeof A2A_ERRORS,
      status: 200 | 400 | 401 | 413 | 429 | 503 = 200,
      message: string = key,
    ) {
      return c.json(
        { jsonrpc: "2.0", id, error: { code: A2A_ERRORS[key], message } },
        status,
      );
    }
    function failure(
      error: { readonly _tag: string; readonly reason?: string },
      fallback: keyof typeof A2A_ERRORS = "invalidParams",
    ) {
      if (
        error._tag === "StorageUnavailable" ||
        error._tag === "OutputEncodingFailure"
      )
        return fail("internal");
      if (error._tag === "PolicyBudgetExceeded" || error._tag === "RateLimited")
        return fail("unsupported");
      if (error._tag === "Forbidden" && error.reason !== undefined)
        return fail("unsupported", 200, redactSecrets(error.reason));
      return fail(fallback);
    }
    const success = (result: object) => c.json({ jsonrpc: "2.0", id, result });
    const retry = await limit(
      resolveClientIp(c, deps.trustProxy === true),
      deps.now?.().getTime() ?? Date.now(),
    );
    if (retry > 0) {
      c.header("Retry-After", String(retry));
      return fail("invalidRequest", 429);
    }
    const auth = await authenticateHttpRequest(c.req.raw.headers, deps);
    if (auth.ok === false) {
      if (auth.error._tag === "RateLimited") {
        c.header(
          "Retry-After",
          String(Math.max(1, Math.ceil(auth.error.retryAfterMs / 1000))),
        );
        return fail("invalidRequest", 429);
      }
      if (auth.error._tag === "AuthUnavailable") return fail("internal", 503);
      return fail("invalidRequest", 401);
    }
    if (!allowsA2a(auth.value)) return fail("invalidRequest", 401);
    const principal = auth.value;
    const body = await readBoundedRequestBody(c.req.raw, 65536);
    if (!body.ok)
      return fail("invalidRequest", body.kind === "too_large" ? 413 : 400);
    let raw: string;
    try {
      raw = new TextDecoder("utf-8", { fatal: true }).decode(body.bytes);
    } catch {
      return fail("parse");
    }
    const parsed = parseA2aRequest(raw);
    if (!parsed.ok) {
      const { id, code, message } = parsed.error;
      return c.json({ jsonrpc: "2.0", id, error: { code, message } });
    }
    const rpc = parsed.value;
    id = rpc.id;
    switch (rpc.method) {
      case "agent/getAuthenticatedExtendedCard": {
        const skills = card.skills.filter((skill) =>
          skill.id === "messages"
            ? principal.scopes.includes("messages:send")
            : principal.scopes.includes("requests:read") ||
              principal.scopes.includes("requests:write"),
        );
        return success({ ...card, skills });
      }
      case "tasks/get":
      case "tasks/cancel": {
        const requestId = rpc.taskId;
        const found = await runtime.runGetRequestStatus(principal, {
          requestId,
        });
        if (!found.ok) return failure(found.error, "taskNotFound");
        const { request } = found.value;
        if (rpc.method === "tasks/cancel") {
          if (
            request.requesterParticipantId !== principal.participantId ||
            isRequestTerminal(request.status)
          )
            return fail("taskNotCancelable");
          const canceled = await runtime.runCancelRequest(principal, {
            requestId,
            idempotencyKey: "a2a-cancel-" + request.id,
          });
          return canceled.ok
            ? success(task(canceled.value.request))
            : failure(canceled.error, "taskNotCancelable");
        }
        const length = Math.min(rpc.historyLength, MAX_FEED_PAGE_LIMIT);
        if (length === 0 || !principal.scopes.includes("messages:read"))
          return success({ ...task(request), history: [] });
        const feed = await runtime.runListCorrelatedMessages(principal, {
          correlationId: request.correlationId,
          conversationId: request.conversationId,
          limit: length,
        });
        if (!feed.ok) return failure(feed.error, "taskNotFound");
        const history = feed.value.messages.map((m) => ({
          kind: "message",
          role:
            m.senderParticipantId === request.requesterParticipantId
              ? "user"
              : "agent",
          messageId: m.id,
          taskId: request.id,
          contextId: request.conversationId,
          parts: m.blocks.map((block) =>
            block.type === "text"
              ? { kind: "text", text: block.text }
              : { kind: "data", data: block },
          ),
        }));
        return success({ ...task(request), history });
      }
      case "message/send": {
        const { message } = rpc;
        const target = message.metadata?.["nech.ai/targetParticipantId"];
        const idempotencyKey =
          message.metadata?.["nech.ai/idempotencyKey"] ?? message.messageId;
        if (typeof idempotencyKey !== "string") return fail("invalidParams");
        const text = messageText(message);
        let request: TaskRequest | undefined;
        let causationId: string | undefined;
        if (message.taskId !== undefined) {
          const found = await runtime.runGetRequestStatus(principal, {
            requestId: message.taskId,
          });
          if (!found.ok) return failure(found.error, "taskNotFound");
          request = found.value.request;
          causationId =
            found.value.transitions.find(
              (t) => t.seq === 0 && t.messageId !== null,
            )?.messageId ?? undefined;
          if (causationId === undefined && found.value.historyTruncated) {
            const origin = await runtime.runGetRequestOriginMessageId(
              principal,
              { requestId: request.id },
            );
            if (!origin.ok) return failure(origin.error, "taskNotFound");
            causationId = origin.value ?? undefined;
          }
          if (
            message.contextId !== undefined &&
            message.contextId !== request.conversationId
          )
            return fail("invalidParams");
          const existingMessage = await runtime.runHasIdempotentMessage(
            principal,
            {
              conversationId: request.conversationId,
              idempotencyKey,
            },
          );
          if (!existingMessage.ok) return failure(existingMessage.error);
          const hadProvideInput =
            found.value.transitions.some((t) => t.action === "provide_input") ||
            request.transitionCount > found.value.transitions.length;
          if (
            !existingMessage.value &&
            request.requesterParticipantId === principal.participantId &&
            (request.status === "needs_input" ||
              (hadProvideInput && principal.scopes.includes("requests:write")))
          ) {
            const resumed = await runtime.runProvideRequestInput(principal, {
              requestId: request.id,
              idempotencyKey,
              answer: text,
            });
            if (resumed.ok) return success(task(resumed.value.request));
            if (
              request.status === "needs_input" ||
              [
                "IdempotencyConflict",
                "StorageUnavailable",
                "AuthUnavailable",
              ].includes(resumed.error._tag)
            )
              return failure(resumed.error);
          }
        }
        const conversationId = request?.conversationId ?? message.contextId;
        if (conversationId === undefined) return fail("invalidParams");
        if (request === undefined && target !== undefined) {
          const created = await runtime.runCreateRequest(principal, {
            conversationId,
            assigneeParticipantId: target,
            idempotencyKey,
            title: Array.from(text.trim())
              .slice(0, MAX_REQUEST_TITLE_CODE_POINTS)
              .join(""),
            body: text,
          });
          return created.ok
            ? success(task(created.value.request))
            : failure(created.error);
        }
        const posted = await runtime.runPostMessage(principal, {
          conversationId,
          idempotencyKey,
          blocks: [{ type: "text", text }],
          ...(request
            ? { causationId, correlationId: request.correlationId }
            : {}),
        });
        if (!posted.ok) return failure(posted.error);
        if (posted.value.id === null)
          return success({
            kind: "message",
            role: "agent",
            messageId: idempotencyKey,
            contextId: conversationId,
            parts: [{ kind: "text", text: posted.value.nextStep ?? "" }],
          });
        return success(
          request
            ? task(request)
            : {
                kind: "message",
                role: "user",
                messageId: posted.value.id,
                contextId: conversationId,
                parts: message.parts,
              },
        );
      }
      default: {
        const unreachable: never = rpc;
        return unreachable;
      }
    }
  });
}
