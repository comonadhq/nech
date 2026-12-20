import type { PublishArtefactInputDto } from "@nech/contracts";
import type { NextRequest, NextResponse } from "next/server";
import {
  getArtefact,
  listArtefacts,
  publishArtefact,
  uploadArtefactMultipart,
} from "../../../../lib/api-client";
import { CONNECT_RESPONSE_HEADERS } from "../../../../lib/connect-route";
import {
  relayGuestApiResult,
  resolveGuestSessionFromRequest,
} from "../../../../lib/guest-bff-helpers";
import { UUID_PATTERN } from "../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  requireUniqueQueryParams,
} from "../../../../lib/route-helpers";
import { isRecord } from "../../../../lib/shared";

const MAX_MULTIPART_UPLOAD_BYTES = 26_214_400 + 262_144;

function isMultipartHeader(contentType: string | null): boolean {
  if (contentType === null) return false;
  return /^multipart\/form-data\s*;/i.test(contentType.trim());
}

function parseGuestPublishBody(
  raw: unknown,
  conversationId: string,
): PublishArtefactInputDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.filename !== "string" ||
    typeof raw.content !== "string" ||
    (raw.encoding !== "utf8" && raw.encoding !== "base64")
  ) {
    return undefined;
  }
  const idempotencyKey =
    typeof raw.idempotencyKey === "string" &&
    raw.idempotencyKey.trim().length >= 16 &&
    raw.idempotencyKey.trim().length <= 128
      ? raw.idempotencyKey.trim()
      : crypto.randomUUID();
  const optionalFields = [
    raw.artefactId,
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
    conversationId,
    filename: raw.filename,
    content: raw.content,
    encoding: raw.encoding,
    idempotencyKey,
    ...(typeof raw.artefactId === "string"
      ? { artefactId: raw.artefactId }
      : {}),
    ...(typeof raw.sourceMessageId === "string"
      ? { sourceMessageId: raw.sourceMessageId }
      : {}),
    title:
      typeof raw.title === "string" && raw.title.trim().length > 0
        ? raw.title.trim()
        : raw.filename,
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

export async function GET(request: NextRequest): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request, CONNECT_RESPONSE_HEADERS);
  if (dup !== null) return dup;

  const ctx = resolveGuestSessionFromRequest(request, {
    enforceTabContactHeader: true,
  });
  if (!ctx.ok) return ctx.response;

  const sp = request.nextUrl.searchParams;
  const artefactId = sp.get("artefactId") ?? undefined;
  if (artefactId !== undefined) {
    if (!UUID_PATTERN.test(artefactId)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "Invalid artefactId.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    const rawPreview = sp.get("includePreview");
    const includePreview = rawPreview === "true" || rawPreview === "1";
    return relayGuestApiResult(
      await getArtefact(
        ctx.call.accessToken,
        ctx.call.workspaceId,
        {
          artefactId,
          ...(includePreview ? { includePreview: true } : {}),
        },
        { signal: request.signal },
      ),
    );
  }

  const rawLimit = sp.get("limit") ?? undefined;
  let limit: number | undefined;
  if (rawLimit !== undefined) {
    if (!/^[1-9]\d{0,2}$/.test(rawLimit)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "Invalid limit.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    limit = Number.parseInt(rawLimit, 10);
  }
  const cursor = sp.get("cursor") ?? undefined;

  return relayGuestApiResult(
    await listArtefacts(
      ctx.call.accessToken,
      ctx.call.workspaceId,
      {
        conversationId: ctx.session.conversationId,
        ...(limit !== undefined ? { limit } : {}),
        ...(cursor !== undefined ? { cursor } : {}),
      },
      { signal: request.signal },
    ),
  );
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ctx = resolveGuestSessionFromRequest(request, {
    requireMutationOrigin: true,
    enforceTabContactHeader: true,
  });
  if (!ctx.ok) return ctx.response;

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
          "Artefact upload exceeds 25 MiB limit.",
          CONNECT_RESPONSE_HEADERS,
        );
      }
      return jsonError(
        400,
        "INVALID_INPUT",
        "Unable to read multipart upload body.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    return relayGuestApiResult(
      await uploadArtefactMultipart(
        ctx.call.accessToken,
        ctx.call.workspaceId,
        contentType,
        read.buffer,
        { signal: request.signal },
      ),
    );
  }

  const body = await readJsonBody(request, CONNECT_RESPONSE_HEADERS);
  if (!body.ok) return body.response;
  const parsed = parseGuestPublishBody(body.body, ctx.session.conversationId);
  if (parsed === undefined) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "Invalid artefact publish payload.",
      CONNECT_RESPONSE_HEADERS,
    );
  }
  return relayGuestApiResult(
    await publishArtefact(ctx.call.accessToken, ctx.call.workspaceId, parsed, {
      signal: request.signal,
    }),
  );
}
