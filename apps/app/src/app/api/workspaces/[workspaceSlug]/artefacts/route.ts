import type { PublishArtefactInputDto } from "@nech/contracts";
import type { NextRequest, NextResponse } from "next/server";
import {
  listArtefacts,
  publishArtefact,
  uploadArtefactMultipart,
} from "../../../../../lib/api-client";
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

const MAX_MULTIPART_UPLOAD_BYTES = 26_214_400 + 262_144;

function isMultipartHeader(contentType: string | null): boolean {
  if (contentType === null) return false;
  return /^multipart\/form-data\s*;/i.test(contentType.trim());
}

function parseJsonPublishBody(
  raw: unknown,
): PublishArtefactInputDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    typeof raw.filename !== "string" ||
    typeof raw.content !== "string" ||
    (raw.encoding !== "utf8" && raw.encoding !== "base64") ||
    typeof raw.idempotencyKey !== "string"
  ) {
    return undefined;
  }
  const optionalFields = [
    raw.artefactId,
    raw.requestId,
    raw.sourceMessageId,
    raw.title,
    raw.description,
    raw.mimeType,
    raw.expectedSha256,
  ];
  if (
    optionalFields.some(
      (value) => value !== undefined && typeof value !== "string",
    )
  ) {
    return undefined;
  }
  return {
    conversationId: raw.conversationId,
    filename: raw.filename,
    content: raw.content,
    encoding: raw.encoding,
    idempotencyKey: raw.idempotencyKey,
    ...(typeof raw.artefactId === "string"
      ? { artefactId: raw.artefactId }
      : {}),
    ...(typeof raw.requestId === "string" ? { requestId: raw.requestId } : {}),
    ...(typeof raw.sourceMessageId === "string"
      ? { sourceMessageId: raw.sourceMessageId }
      : {}),
    ...(typeof raw.title === "string" ? { title: raw.title } : {}),
    ...(typeof raw.description === "string"
      ? { description: raw.description }
      : {}),
    ...(typeof raw.mimeType === "string" ? { mimeType: raw.mimeType } : {}),
    ...(typeof raw.expectedSha256 === "string"
      ? { expectedSha256: raw.expectedSha256 }
      : {}),
  };
}

async function readBoundedArrayBuffer(
  request: NextRequest,
  maxBytes: number,
): Promise<
  | { readonly ok: true; readonly buffer: ArrayBuffer }
  | { readonly ok: false; readonly tooLarge: boolean }
> {
  const rawLength = request.headers.get("content-length");
  if (rawLength !== null && /^\d+$/.test(rawLength.trim())) {
    const declared = Number.parseInt(rawLength.trim(), 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, tooLarge: true };
    }
  }
  if (request.body === null) {
    return { ok: false, tooLarge: false };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = next.value;
      if (chunk === undefined) continue;
      total += chunk.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, tooLarge: true };
      }
      chunks.push(chunk);
    }
  } catch {
    return { ok: false, tooLarge: false };
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, buffer: combined.buffer };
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
  const requestId = sp.get("requestId") ?? undefined;
  if (requestId !== undefined && !UUID_PATTERN.test(requestId)) {
    return jsonError(400, "INVALID_INPUT", "invalid requestId");
  }
  const rawIncludeRevoked = sp.get("includeRevoked") ?? undefined;
  let includeRevoked: boolean | undefined;
  if (rawIncludeRevoked !== undefined) {
    if (rawIncludeRevoked !== "true" && rawIncludeRevoked !== "false") {
      return jsonError(400, "INVALID_INPUT", "invalid includeRevoked");
    }
    includeRevoked = rawIncludeRevoked === "true";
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
    await listArtefacts(
      ctx.accessToken,
      ctx.workspaceId,
      {
        ...(conversationId !== undefined ? { conversationId } : {}),
        ...(requestId !== undefined ? { requestId } : {}),
        ...(includeRevoked !== undefined ? { includeRevoked } : {}),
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

  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) {
    return ctx.response.status < 500
      ? ctx.response
      : jsonError(
          503,
          "STORAGE_UNAVAILABLE",
          "Nothing was saved. Try again in some seconds.",
          { "Retry-After": "5" },
        );
  }

  const contentType = request.headers.get("content-type");
  if (isMultipartHeader(contentType) && contentType !== null) {
    const read = await readBoundedArrayBuffer(
      request,
      MAX_MULTIPART_UPLOAD_BYTES,
    );
    if (!read.ok) {
      if (read.tooLarge) {
        return jsonError(
          413,
          "PAYLOAD_TOO_LARGE",
          "artefact upload exceeds 25 MiB limit",
        );
      }
      return jsonError(
        400,
        "INVALID_INPUT",
        "unable to read multipart upload body",
      );
    }
    return relayApiResult(
      await uploadArtefactMultipart(
        ctx.accessToken,
        ctx.workspaceId,
        contentType,
        read.buffer,
        { signal: request.signal },
      ),
    );
  }

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = parseJsonPublishBody(body.body);
  if (parsed === undefined) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "conversationId, filename, content, encoding, and idempotencyKey are required",
    );
  }
  return relayApiResult(
    await publishArtefact(ctx.accessToken, ctx.workspaceId, parsed, {
      signal: request.signal,
    }),
  );
}
