import type {
  CreateHandoffInputDto,
  ListHandoffsInputDto,
} from "@nech/contracts";
import type { NextRequest, NextResponse } from "next/server";
import { createHandoff, listHandoffs } from "../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../lib/route-helpers";
import { isRecord } from "../../../../../lib/shared";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

const VALID_ROLES = new Set(["sender", "recipient", "any"]);
const VALID_STATUSES = new Set([
  "open",
  "accepted",
  "needs_clarification",
  "returned",
  "completed",
  "declined",
  "cancelled",
  "active",
  "terminal",
]);

function isListRole(
  value: string,
): value is NonNullable<ListHandoffsInputDto["role"]> {
  return VALID_ROLES.has(value);
}

function isListStatus(
  value: string,
): value is NonNullable<ListHandoffsInputDto["status"]> {
  return VALID_STATUSES.has(value);
}

function parseOptionalStringArray(
  raw: unknown,
):
  | { readonly ok: true; readonly value: readonly string[] | undefined }
  | { readonly ok: false } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (!Array.isArray(raw) || !raw.every((item) => typeof item === "string")) {
    return { ok: false };
  }
  return { ok: true, value: raw };
}

function parseCreateBody(raw: unknown): CreateHandoffInputDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    typeof raw.recipientParticipantId !== "string" ||
    typeof raw.title !== "string" ||
    typeof raw.objective !== "string" ||
    typeof raw.summary !== "string" ||
    typeof raw.expectedResult !== "string" ||
    typeof raw.idempotencyKey !== "string"
  ) {
    return undefined;
  }
  if (
    Object.keys(raw).some(
      (key) =>
        ![
          "conversationId",
          "recipientParticipantId",
          "title",
          "objective",
          "summary",
          "expectedResult",
          "idempotencyKey",
          "requestId",
          "decisions",
          "constraints",
          "openQuestions",
          "citations",
          "items",
          "memories",
        ].includes(key),
    )
  )
    return undefined;
  const pins: NonNullable<CreateHandoffInputDto["memories"]>[number][] = [];
  if (raw.memories !== undefined) {
    if (!Array.isArray(raw.memories) || raw.memories.length > 20)
      return undefined;
    for (const pin of raw.memories) {
      if (
        !isRecord(pin) ||
        Object.keys(pin).some(
          (key) => !["memoryId", "expectedVersion", "note"].includes(key),
        ) ||
        typeof pin.memoryId !== "string" ||
        !UUID_PATTERN.test(pin.memoryId)
      )
        return undefined;
      const { memoryId, expectedVersion, note } = pin;
      if (
        expectedVersion !== undefined &&
        (typeof expectedVersion !== "number" ||
          !Number.isInteger(expectedVersion) ||
          expectedVersion < 1 ||
          expectedVersion > 2147483647)
      )
        return undefined;
      if (
        note !== undefined &&
        note !== null &&
        (typeof note !== "string" || !note.trim() || [...note].length > 500)
      )
        return undefined;
      pins.push({
        memoryId,
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
        ...(note === undefined ? {} : { note }),
      });
    }
  }
  if (raw.requestId !== undefined && typeof raw.requestId !== "string") {
    return undefined;
  }
  const decisions = parseOptionalStringArray(raw.decisions);
  const constraints = parseOptionalStringArray(raw.constraints);
  const openQuestions = parseOptionalStringArray(raw.openQuestions);
  if (!decisions.ok || !constraints.ok || !openQuestions.ok) {
    return undefined;
  }
  let citations:
    | readonly { readonly label: string; readonly reference: string }[]
    | undefined;
  if (raw.citations !== undefined) {
    if (!Array.isArray(raw.citations)) return undefined;
    const out: { readonly label: string; readonly reference: string }[] = [];
    for (const item of raw.citations) {
      if (
        !isRecord(item) ||
        Object.keys(item).some(
          (key) => key !== "label" && key !== "reference",
        ) ||
        typeof item.label !== "string" ||
        typeof item.reference !== "string"
      ) {
        return undefined;
      }
      out.push({ label: item.label, reference: item.reference });
    }
    citations = out;
  }
  let items: CreateHandoffInputDto["items"];
  if (raw.items !== undefined) {
    if (!Array.isArray(raw.items)) return undefined;
    const out: NonNullable<CreateHandoffInputDto["items"]>[number][] = [];
    for (const item of raw.items) {
      if (!isRecord(item) || typeof item.sourceConversationId !== "string") {
        return undefined;
      }
      const note =
        item.note === undefined || item.note === null
          ? undefined
          : typeof item.note === "string"
            ? item.note
            : null;
      if (note === null) return undefined;
      if (item.itemKind === "message") {
        if (
          Object.keys(item).some(
            (key) =>
              ![
                "itemKind",
                "sourceConversationId",
                "messageId",
                "note",
              ].includes(key),
          ) ||
          typeof item.messageId !== "string"
        )
          return undefined;
        out.push({
          itemKind: "message",
          sourceConversationId: item.sourceConversationId,
          messageId: item.messageId,
          ...(note !== undefined ? { note } : {}),
        });
      } else if (item.itemKind === "artefact_version") {
        if (
          Object.keys(item).some(
            (key) =>
              ![
                "itemKind",
                "sourceConversationId",
                "artefactId",
                "artefactVersionId",
                "note",
              ].includes(key),
          ) ||
          typeof item.artefactId !== "string" ||
          typeof item.artefactVersionId !== "string"
        ) {
          return undefined;
        }
        out.push({
          itemKind: "artefact_version",
          sourceConversationId: item.sourceConversationId,
          artefactId: item.artefactId,
          artefactVersionId: item.artefactVersionId,
          ...(note !== undefined ? { note } : {}),
        });
      } else {
        return undefined;
      }
    }
    items = out;
  }
  return {
    conversationId: raw.conversationId,
    recipientParticipantId: raw.recipientParticipantId,
    title: raw.title,
    objective: raw.objective,
    ...(raw.memories === undefined ? {} : { memories: pins }),
    summary: raw.summary,
    expectedResult: raw.expectedResult,
    idempotencyKey: raw.idempotencyKey,
    ...(raw.requestId !== undefined ? { requestId: raw.requestId } : {}),
    ...(decisions.value !== undefined ? { decisions: decisions.value } : {}),
    ...(constraints.value !== undefined
      ? { constraints: constraints.value }
      : {}),
    ...(openQuestions.value !== undefined
      ? { openQuestions: openQuestions.value }
      : {}),
    ...(citations !== undefined ? { citations } : {}),
    ...(items !== undefined ? { items } : {}),
  };
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request);
  if (dup !== null) return dup;

  const sp = request.nextUrl.searchParams;
  const conversationId = sp.get("conversationId") ?? undefined;
  if (conversationId !== undefined && !UUID_PATTERN.test(conversationId)) {
    return jsonError(400, "INVALID_INPUT", "invalid conversationId");
  }
  const rawRole = sp.get("role") ?? undefined;
  if (rawRole !== undefined && !isListRole(rawRole)) {
    return jsonError(400, "INVALID_INPUT", "invalid role filter");
  }
  const rawStatus = sp.get("status") ?? undefined;
  if (rawStatus !== undefined && !isListStatus(rawStatus)) {
    return jsonError(400, "INVALID_INPUT", "invalid status filter");
  }
  const rawLimit = sp.get("limit") ?? undefined;
  let limit: number | undefined;
  if (rawLimit !== undefined) {
    if (!/^[1-9]\d{0,3}$/.test(rawLimit)) {
      return jsonError(400, "INVALID_INPUT", "invalid limit");
    }
    limit = Number.parseInt(rawLimit, 10);
  }
  const cursor = sp.get("cursor") ?? undefined;

  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await listHandoffs(
      ctx.accessToken,
      ctx.workspaceId,
      {
        ...(conversationId !== undefined ? { conversationId } : {}),
        ...(rawRole !== undefined ? { role: rawRole } : {}),
        ...(rawStatus !== undefined ? { status: rawStatus } : {}),
        ...(limit !== undefined ? { limit } : {}),
        ...(cursor !== undefined ? { cursor } : {}),
      },
      { signal: request.signal },
    ),
  );
}

export async function POST(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const denied = requireSameOrigin(request);
  if (denied !== null) return denied;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = parseCreateBody(body.body);
  if (parsed === undefined) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "conversationId, recipientParticipantId, title, objective, summary, expectedResult, and idempotencyKey are required",
    );
  }

  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await createHandoff(ctx.accessToken, ctx.workspaceId, parsed, {
      signal: request.signal,
    }),
  );
}
