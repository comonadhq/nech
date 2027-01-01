import { isDataBlock, withinDataBlockLimits } from "@nech/contracts";
import * as model from "../../../../../lib/m5-client-model";
import { readWorkspaceData } from "../../../../../lib/api-client";
import type {
  EditMessageInputDto,
  SendMessageInputDto,
  ClientMessageBlockDto,
} from "@nech/contracts";
import type { NextRequest, NextResponse } from "next/server";
import {
  deleteMessage,
  editMessage,
  sendMessage,
} from "../../../../../lib/api-client";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../lib/route-helpers";
import { UUID_PATTERN } from "../../../../../lib/return-url";
import { isRecord } from "../../../../../lib/shared";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

function parseNonEmptyBlocks(
  raw: unknown,
): readonly [ClientMessageBlockDto, ...ClientMessageBlockDto[]] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 64) {
    return undefined;
  }
  const blocks: ClientMessageBlockDto[] = [];
  for (const item of raw) {
    if (isDataBlock(item)) {
      blocks.push(item);
      continue;
    }
    if (
      !isRecord(item) ||
      Object.keys(item).some((key) => key !== "type" && key !== "text") ||
      item.type !== "text" ||
      typeof item.text !== "string" ||
      item.text.length === 0
    ) {
      return undefined;
    }
    blocks.push({ type: "text", text: item.text });
  }
  if (
    !blocks.some((block) => block.type === "data" || block.text.trim() !== "")
  ) {
    return undefined;
  }
  if (!withinDataBlockLimits(blocks)) return undefined;
  const [first, ...rest] = blocks;
  return first === undefined ? undefined : [first, ...rest];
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

function parseSendBody(raw: unknown): SendMessageInputDto | undefined {
  if (
    !isRecord(raw) ||
    Object.keys(raw).some(
      (key) =>
        ![
          "conversationId",
          "idempotencyKey",
          "blocks",
          "threadRootMessageId",
          "expectedLatestMessageId",
          "broadcastToChannel",
          "syncExternal",
          "mentionParticipantIds",
          "artefactVersionIds",
        ].includes(key),
    ) ||
    typeof raw.conversationId !== "string" ||
    (raw.expectedLatestMessageId !== undefined &&
      typeof raw.expectedLatestMessageId !== "string") ||
    (raw.syncExternal !== undefined && typeof raw.syncExternal !== "boolean") ||
    typeof raw.idempotencyKey !== "string"
  ) {
    return undefined;
  }
  if (
    raw.threadRootMessageId !== undefined &&
    typeof raw.threadRootMessageId !== "string"
  ) {
    return undefined;
  }
  if (
    raw.broadcastToChannel !== undefined &&
    typeof raw.broadcastToChannel !== "boolean"
  ) {
    return undefined;
  }
  const mentions = parseOptionalStringArray(raw.mentionParticipantIds);
  if (!mentions.ok) return undefined;
  const artefactVersions = parseOptionalStringArray(raw.artefactVersionIds);
  if (
    !artefactVersions.ok ||
    (artefactVersions.value !== undefined && artefactVersions.value.length > 10)
  ) {
    return undefined;
  }
  const isWithoutText = Array.isArray(raw.blocks) && raw.blocks.length === 0;
  const blocks =
    isWithoutText && (artefactVersions.value?.length ?? 0) > 0
      ? []
      : parseNonEmptyBlocks(raw.blocks);
  if (blocks === undefined) return undefined;

  return {
    conversationId: raw.conversationId,
    ...(raw.expectedLatestMessageId === undefined
      ? {}
      : { expectedLatestMessageId: raw.expectedLatestMessageId }),
    idempotencyKey: raw.idempotencyKey,
    ...(raw.syncExternal === undefined
      ? {}
      : { syncExternal: raw.syncExternal }),
    blocks,
    ...(raw.threadRootMessageId !== undefined
      ? { threadRootMessageId: raw.threadRootMessageId }
      : {}),
    ...(raw.broadcastToChannel !== undefined
      ? { broadcastToChannel: raw.broadcastToChannel }
      : {}),
    ...(mentions.value !== undefined
      ? { mentionParticipantIds: mentions.value }
      : {}),
    ...(artefactVersions.value !== undefined
      ? { artefactVersionIds: artefactVersions.value }
      : {}),
  };
}

function parseEditBody(raw: unknown): EditMessageInputDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    Object.keys(raw).some(
      (key) =>
        ![
          "conversationId",
          "messageId",
          "blocks",
          "mentionParticipantIds",
          "expectedRevision",
        ].includes(key),
    ) ||
    typeof raw.messageId !== "string"
  ) {
    return undefined;
  }
  const blocks = parseNonEmptyBlocks(raw.blocks);
  if (blocks === undefined) return undefined;
  const mentions = parseOptionalStringArray(raw.mentionParticipantIds);
  if (!mentions.ok) return undefined;
  if (
    raw.expectedRevision !== undefined &&
    (typeof raw.expectedRevision !== "number" ||
      !Number.isSafeInteger(raw.expectedRevision) ||
      raw.expectedRevision < 0 ||
      raw.expectedRevision > 2_147_483_647)
  ) {
    return undefined;
  }

  return {
    conversationId: raw.conversationId,
    messageId: raw.messageId,
    blocks,
    ...(mentions.value !== undefined
      ? { mentionParticipantIds: mentions.value }
      : {}),
    ...(raw.expectedRevision !== undefined
      ? { expectedRevision: raw.expectedRevision }
      : {}),
  };
}

export async function POST(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const denied = requireSameOrigin(request);
  if (denied !== null) return denied;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const parsedInput = parseSendBody(body.body);
  if (parsedInput === undefined) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "conversationId, idempotencyKey, and a text block or an artefact version are required",
    );
  }

  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await sendMessage(ctx.accessToken, ctx.workspaceId, parsedInput, {
      signal: request.signal,
    }),
  );
}

export async function PATCH(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const denied = requireSameOrigin(request);
  if (denied !== null) return denied;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const parsedInput = parseEditBody(body.body);
  if (parsedInput === undefined) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "conversationId, messageId, and non-empty text blocks are required",
    );
  }

  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await editMessage(ctx.accessToken, ctx.workspaceId, parsedInput, {
      signal: request.signal,
    }),
  );
}

export async function DELETE(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const denied = requireSameOrigin(request);
  if (denied !== null) return denied;

  const bodyText = await request.text();
  if (bodyText.trim().length > 0) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "DELETE requests must pass parameters in the query string",
    );
  }

  const dupQuery = requireUniqueQueryParams(request);
  if (dupQuery !== null) return dupQuery;

  const conversationId = request.nextUrl.searchParams.get("conversationId");
  const messageId = request.nextUrl.searchParams.get("messageId");
  if (
    conversationId === null ||
    conversationId.trim() === "" ||
    messageId === null ||
    messageId.trim() === ""
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "conversationId and messageId query parameters are required",
    );
  }
  const deleteFiles = request.nextUrl.searchParams.get("deleteFiles");
  if (deleteFiles !== null && deleteFiles !== "true") {
    return jsonError(
      400,
      "INVALID_INPUT",
      "deleteFiles can only have the value true",
    );
  }
  const artefactIds = request.nextUrl.searchParams
    .get("artefactIds")
    ?.split(",");
  if (
    artefactIds !== undefined &&
    (deleteFiles === null ||
      artefactIds.length > 10 ||
      !artefactIds.every((id) => UUID_PATTERN.test(id)))
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "artefactIds needs deleteFiles and takes 1 to 10 file IDs",
    );
  }

  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await deleteMessage(
      ctx.accessToken,
      ctx.workspaceId,
      conversationId,
      messageId,
      {
        signal: request.signal,
        ...(deleteFiles === "true" ? { deleteFiles: true, artefactIds } : {}),
      },
    ),
  );
}

export async function GET(request: NextRequest, context: RouteParams) {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const query = new URLSearchParams(request.nextUrl.searchParams);
  const parsed = model.parseListMessagesInput(query);
  if (!parsed)
    return jsonError(400, "INVALID_INPUT", "Invalid messages filters");
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await readWorkspaceData(
      ctx,
      request.signal,
      "/v1/messages",
      model.buildListQuery(parsed),
      model.parseListMessagesResponse,
    ),
  );
}
