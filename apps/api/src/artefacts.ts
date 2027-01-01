import { isUuid } from "@nech/auth";
import {
  buildContentDispositionAttachment,
  MAX_ARTEFACT_UPLOAD_BYTES,
  type UploadArtefactMetadataInput,
} from "@nech/domain";
import type { Context, Hono } from "hono";
import { authenticateHttpRequest, type RequestAuthDeps } from "./auth";
import {
  describeLostRead,
  mapAuthFailureToApiError,
  mapDomainFailureToApiError,
  toApiErrorDto,
  type ApiErrorSpec,
} from "./errors";
import {
  fileCallerOf,
  NO_FREE_FILE_PLACE,
  readBodyInPlace,
  takePlaceAndMemory,
  type FilePlace,
} from "./file-places";
import type { ApiAppDeps } from "./main";
import { jsonApiError } from "./router";

const NOTHING_SAVED_RETRY_SECONDS = 5;
const MAX_MULTIPART_OVERHEAD_BYTES = 262_144;
const MAX_MULTIPART_BODY_BYTES =
  MAX_ARTEFACT_UPLOAD_BYTES + MAX_MULTIPART_OVERHEAD_BYTES;

const ALLOWED_UPLOAD_FIELDS: ReadonlySet<string> = new Set([
  "file",
  "conversationId",
  "idempotencyKey",
  "artefactId",
  "requestId",
  "sourceMessageId",
  "title",
  "description",
  "filename",
  "mimeType",
  "expectedSha256",
]);

const QUERY_AUTH_PARAM_NAMES: ReadonlySet<string> = new Set([
  "token",
  "access_token",
  "auth",
  "authorization",
  "apikey",
  "api_key",
  "bearer",
  "jwt",
  "ticket",
]);

const POSITIVE_VERSION_PATTERN = /^[1-9]\d{0,9}$/;
const MAX_INT32 = 2_147_483_647;

type BoundedBodyReadResult =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | {
      readonly ok: false;
      readonly kind: "too_large" | "missing" | "read_error";
    };

export async function readBoundedRequestBody(
  request: Request,
  maxBytes: number,
): Promise<BoundedBodyReadResult> {
  const rawLength = request.headers.get("content-length");
  if (rawLength !== null && /^\d+$/.test(rawLength.trim())) {
    const declaredLength = Number(rawLength.trim());
    if (declaredLength > maxBytes) {
      return { ok: false, kind: "too_large" };
    }
  }
  const body = request.body;
  if (body === null) {
    return { ok: false, kind: "missing" };
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, kind: "too_large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, kind: "read_error" };
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
}

function isMultipartFormDataHeader(contentType: string | null): boolean {
  if (contentType === null) return false;
  const segments = contentType.split(";");
  const mediaType = segments[0]?.trim().toLowerCase();
  if (mediaType !== "multipart/form-data") return false;
  return segments.some((segment) =>
    segment.trim().toLowerCase().startsWith("boundary="),
  );
}

export function hasQueryAuthParam(searchParams: URLSearchParams): boolean {
  for (const key of searchParams.keys()) {
    if (QUERY_AUTH_PARAM_NAMES.has(key.toLowerCase())) {
      return true;
    }
  }
  return false;
}

export function buildAuthDeps(deps: ApiAppDeps): RequestAuthDeps {
  return {
    lookupStore: deps.lookupStore,
    jwtVerifier: deps.jwtVerifier,
    ...(deps.now !== undefined ? { now: deps.now } : {}),
  };
}

export function toResponseBody(bytes: Uint8Array): Buffer<ArrayBuffer> {
  if (bytes.buffer instanceof ArrayBuffer) {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  return Buffer.from(bytes);
}

type VersionQuery =
  | { readonly ok: true; readonly versionNumber: number | undefined }
  | { readonly ok: false; readonly message: string };

export function parseVersionQueryValue(
  rawVersion: string | null,
): VersionQuery {
  if (rawVersion === null) return { ok: true, versionNumber: undefined };
  const versionNumber = POSITIVE_VERSION_PATTERN.test(rawVersion)
    ? Number(rawVersion)
    : 0;
  return versionNumber >= 1 && versionNumber <= MAX_INT32
    ? { ok: true, versionNumber }
    : { ok: false, message: "version must be a positive integer" };
}

export const HELD_TEXT_QUERY_NAME = "pendingAnswerId";

export function parseHeldTextQuery(
  searchParams: URLSearchParams,
):
  | { readonly ok: true; readonly pendingAnswerId: string | undefined }
  | { readonly ok: false; readonly message: string } {
  const [first, ...more] = searchParams.getAll(HELD_TEXT_QUERY_NAME);
  if (first === undefined) return { ok: true, pendingAnswerId: undefined };
  return more.length === 0 && isUuid(first)
    ? { ok: true, pendingAnswerId: first }
    : { ok: false, message: `${HELD_TEXT_QUERY_NAME} must be one ID` };
}

type Download = Awaited<
  ReturnType<ApiAppDeps["runtime"]["runDownloadArtefact"]>
>;

function sentBody(
  body: Extract<Download, { ok: true }>["value"]["body"],
): Buffer<ArrayBuffer> | ReadableStream<Uint8Array> {
  return body instanceof Uint8Array ? toResponseBody(body) : body;
}

export function endOfFile(
  request: Request,
  place: FilePlace | null,
): AbortSignal {
  return place === null
    ? request.signal
    : AbortSignal.any([request.signal, place.ended]);
}

function refuseUpload(c: Context, refusal: ApiErrorSpec): Response {
  if (refusal.isOutcomeUnknown === true)
    return c.json({ error: toApiErrorDto(refusal) }, 504);
  return jsonApiError(
    c,
    refusal.httpStatus === 503 && refusal.retryAfterSeconds === undefined
      ? { ...refusal, retryAfterSeconds: NOTHING_SAVED_RETRY_SECONDS }
      : refusal,
  );
}

export function mountArtefactRoutes(app: Hono, deps: ApiAppDeps): void {
  app.post("/v1/artefacts/upload", async (c) => {
    c.header("Cache-Control", "no-store");

    const auth = await authenticateHttpRequest(
      c.req.raw.headers,
      buildAuthDeps(deps),
    );
    if (!auth.ok) {
      return refuseUpload(c, mapAuthFailureToApiError(auth.error));
    }
    if (!auth.value.scopes.includes("artefacts:write")) {
      return c.json(
        {
          error: {
            code: "FORBIDDEN",
            message: "missing artefacts:write scope",
          },
        },
        403,
      );
    }

    const requestUrl = new URL(c.req.url);
    if (requestUrl.searchParams.size > 0) {
      return c.json(
        {
          error: {
            code: "INVALID_INPUT",
            message:
              "query parameters are not accepted on POST /v1/artefacts/upload",
          },
        },
        400,
      );
    }

    const contentType = c.req.raw.headers.get("content-type");
    if (!isMultipartFormDataHeader(contentType) || contentType === null) {
      return c.json(
        {
          error: {
            code: "INVALID_INPUT",
            message: "POST /v1/artefacts/upload requires multipart/form-data",
          },
        },
        400,
      );
    }

    const bodyRead = await readBodyInPlace(c.req.raw, {
      maxBytes: MAX_MULTIPART_BODY_BYTES,
      bytesWithoutPlace: 0,
      takePlace: (bytes) =>
        takePlaceAndMemory(fileCallerOf(auth.value), bytes, c.req.raw.signal),
    });
    if (bodyRead.kind !== "read") {
      if (bodyRead.kind === "no_place") {
        return jsonApiError(c, NO_FREE_FILE_PLACE);
      }
      if (bodyRead.kind === "too_large") {
        return c.json(
          {
            error: {
              code: "PAYLOAD_TOO_LARGE",
              message: `artefact upload exceeds ${MAX_ARTEFACT_UPLOAD_BYTES} byte limit`,
            },
          },
          413,
        );
      }
      return c.json(
        {
          error: {
            code: "INVALID_INPUT",
            message: "unable to read multipart upload body",
          },
        },
        400,
      );
    }

    try {
      let formData: FormData;
      try {
        formData = await new Response(toResponseBody(bodyRead.bytes), {
          headers: { "content-type": contentType },
        }).formData();
      } catch {
        return c.json(
          {
            error: {
              code: "INVALID_INPUT",
              message: "malformed multipart/form-data request body",
            },
          },
          400,
        );
      }

      const seenFields = new Set<string>();
      const textFields = new Map<string, string>();
      let filePart: Blob | undefined;

      for (const [key, value] of formData.entries()) {
        if (!ALLOWED_UPLOAD_FIELDS.has(key)) {
          return c.json(
            {
              error: {
                code: "INVALID_INPUT",
                message: "unknown multipart field",
              },
            },
            400,
          );
        }
        if (seenFields.has(key)) {
          return c.json(
            {
              error: {
                code: "INVALID_INPUT",
                message: `duplicate multipart field "${key}"`,
              },
            },
            400,
          );
        }
        seenFields.add(key);

        if (key === "file") {
          const rawEntry: unknown = value;
          if (!(rawEntry instanceof Blob)) {
            return c.json(
              {
                error: {
                  code: "INVALID_INPUT",
                  message: "file part must be binary content",
                },
              },
              400,
            );
          }
          filePart = rawEntry;
        } else {
          if (typeof value !== "string") {
            return c.json(
              {
                error: {
                  code: "INVALID_INPUT",
                  message: `metadata field "${key}" must be text`,
                },
              },
              400,
            );
          }
          textFields.set(key, value);
        }
      }

      if (filePart === undefined) {
        return c.json(
          {
            error: {
              code: "INVALID_INPUT",
              message: "multipart upload requires a file part",
            },
          },
          400,
        );
      }

      const fileBytes = new Uint8Array(await filePart.arrayBuffer());
      if (fileBytes.byteLength === 0) {
        return c.json(
          {
            error: {
              code: "INVALID_INPUT",
              message: "artefact content must not be empty",
            },
          },
          400,
        );
      }
      if (fileBytes.byteLength > MAX_ARTEFACT_UPLOAD_BYTES) {
        return c.json(
          {
            error: {
              code: "PAYLOAD_TOO_LARGE",
              message: `artefact upload exceeds ${MAX_ARTEFACT_UPLOAD_BYTES} byte limit`,
            },
          },
          413,
        );
      }

      const conversationId = textFields.get("conversationId");
      const idempotencyKey = textFields.get("idempotencyKey");
      if (conversationId === undefined || idempotencyKey === undefined) {
        return c.json(
          {
            error: {
              code: "INVALID_INPUT",
              message:
                "multipart upload requires conversationId and idempotencyKey fields",
            },
          },
          400,
        );
      }

      const explicitFilename = textFields.get("filename");
      const resolvedFilename =
        explicitFilename !== undefined
          ? explicitFilename
          : filePart instanceof File
            ? filePart.name
            : "";
      const explicitMimeType = textFields.get("mimeType");
      const resolvedMimeType =
        explicitMimeType !== undefined
          ? explicitMimeType
          : filePart.type.trim().length > 0
            ? filePart.type
            : undefined;

      const artefactId = textFields.get("artefactId");
      const requestId = textFields.get("requestId");
      const sourceMessageId = textFields.get("sourceMessageId");
      const title = textFields.get("title");
      const description = textFields.get("description");
      const expectedSha256 = textFields.get("expectedSha256");

      const metadata: UploadArtefactMetadataInput = {
        conversationId,
        idempotencyKey,
        filename: resolvedFilename,
        ...(artefactId !== undefined ? { artefactId } : {}),
        ...(requestId !== undefined ? { requestId } : {}),
        ...(sourceMessageId !== undefined ? { sourceMessageId } : {}),
        ...(title !== undefined ? { title } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(resolvedMimeType !== undefined
          ? { mimeType: resolvedMimeType }
          : {}),
        ...(expectedSha256 !== undefined ? { expectedSha256 } : {}),
      };

      const uploaded = await deps.runtime.runUploadArtefact(
        auth.value,
        metadata,
        fileBytes,
        { signal: endOfFile(c.req.raw, bodyRead.place) },
      );
      if (!uploaded.ok) {
        return refuseUpload(c, mapDomainFailureToApiError(uploaded.error));
      }
      return c.json(uploaded.value, uploaded.value.replayed ? 200 : 201);
    } finally {
      bodyRead.place?.release();
    }
  });

  const rejectNonGetDownload = (c: { req: { method: string } }) => {
    const headers = new Headers({
      Allow: "GET",
      "Cache-Control": "no-store",
    });
    if (c.req.method === "HEAD") {
      return new Response(null, { status: 405, headers });
    }
    headers.set("Content-Type", "application/json; charset=utf-8");
    return new Response(
      JSON.stringify({
        error: {
          code: "METHOD_NOT_ALLOWED",
          message: "artefact download accepts GET only",
        },
      }),
      { status: 405, headers },
    );
  };

  const parseDownloadVersionQuery = (
    searchParams: URLSearchParams,
    otherName?: string,
  ): VersionQuery => {
    for (const key of searchParams.keys()) {
      if (key !== "version" && key !== otherName) {
        return { ok: false, message: "unknown query parameter" };
      }
    }
    const versionValues = searchParams.getAll("version");
    if (versionValues.length > 1) {
      return { ok: false, message: "duplicate query parameter" };
    }
    return parseVersionQueryValue(versionValues[0] ?? null);
  };

  const buildDownloadResponse = (
    downloaded: Extract<Download, { ok: true }>["value"],
  ): Response =>
    new Response(sentBody(downloaded.body), {
      status: 200,
      headers: new Headers({
        "Content-Type": downloaded.detectedMimeType,
        "Content-Length": String(downloaded.sizeBytes),
        "X-Nech-Size": String(downloaded.sizeBytes),
        "Content-Disposition": buildContentDispositionAttachment(
          downloaded.filename,
        ),
        "Accept-Ranges": "none",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store, private",
        "Content-Security-Policy": "sandbox",
        "Referrer-Policy": "no-referrer",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Nech-Sha256": downloaded.sha256,
        "X-Nech-Artefact-Version": String(downloaded.versionNumber),
      }),
    });

  app.on(
    ["HEAD", "POST", "PUT", "PATCH", "DELETE"],
    "/v1/artefacts/:artefactId/download",
    rejectNonGetDownload,
  );

  app.get("/v1/artefacts/:artefactId/download", async (c) => {
    if (c.req.method !== "GET") {
      return new Response(null, {
        status: 405,
        headers: {
          Allow: "GET",
          "Cache-Control": "no-store",
        },
      });
    }

    c.header("Cache-Control", "no-store");
    const requestUrl = new URL(c.req.url);
    if (hasQueryAuthParam(requestUrl.searchParams)) {
      return c.json(
        {
          error: {
            code: "UNAUTHENTICATED",
            message: "query string authentication is not allowed",
          },
        },
        401,
      );
    }

    const auth = await authenticateHttpRequest(
      c.req.raw.headers,
      buildAuthDeps(deps),
    );
    if (!auth.ok) {
      return jsonApiError(c, mapAuthFailureToApiError(auth.error));
    }
    if (!auth.value.scopes.includes("artefacts:read")) {
      return c.json(
        {
          error: {
            code: "FORBIDDEN",
            message: "missing artefacts:read scope",
          },
        },
        403,
      );
    }

    const parsedVersion = parseDownloadVersionQuery(
      requestUrl.searchParams,
      HELD_TEXT_QUERY_NAME,
    );
    const heldText = parseHeldTextQuery(requestUrl.searchParams);
    if (!heldText.ok) {
      return c.json(
        { error: { code: "INVALID_INPUT", message: heldText.message } },
        400,
      );
    }
    if (!parsedVersion.ok) {
      return c.json(
        {
          error: {
            code: "INVALID_INPUT",
            message: parsedVersion.message,
          },
        },
        400,
      );
    }

    const downloaded = await deps.runtime.runDownloadArtefact(
      auth.value,
      {
        artefactId: c.req.param("artefactId"),
        ...(parsedVersion.versionNumber !== undefined
          ? { versionNumber: parsedVersion.versionNumber }
          : {}),
        pendingAnswerId: heldText.pendingAnswerId,
      },
      { signal: c.req.raw.signal },
    );
    if (!downloaded.ok) {
      return jsonApiError(
        c,
        describeLostRead(mapDomainFailureToApiError(downloaded.error)),
      );
    }
    return buildDownloadResponse(downloaded.value);
  });

  app.on(
    ["HEAD", "POST", "PUT", "PATCH", "DELETE"],
    "/v1/oversight/artefacts/:artefactId/download",
    rejectNonGetDownload,
  );

  app.get("/v1/oversight/artefacts/:artefactId/download", async (c) => {
    if (c.req.method !== "GET") {
      return new Response(null, {
        status: 405,
        headers: {
          Allow: "GET",
          "Cache-Control": "no-store",
        },
      });
    }

    c.header("Cache-Control", "no-store");
    const requestUrl = new URL(c.req.url);
    if (hasQueryAuthParam(requestUrl.searchParams)) {
      return c.json(
        {
          error: {
            code: "UNAUTHENTICATED",
            message: "query string authentication is not allowed",
          },
        },
        401,
      );
    }

    const auth = await authenticateHttpRequest(
      c.req.raw.headers,
      buildAuthDeps(deps),
    );
    if (!auth.ok) {
      return jsonApiError(c, mapAuthFailureToApiError(auth.error));
    }
    if (auth.value.kind !== "human" || auth.value.authMode !== "jwt") {
      return c.json(
        {
          error: {
            code: "FORBIDDEN",
            message: "human JWT session required for Agent Oversight",
          },
        },
        403,
      );
    }

    const parsedVersion = parseDownloadVersionQuery(requestUrl.searchParams);
    if (!parsedVersion.ok) {
      return c.json(
        {
          error: {
            code: "INVALID_INPUT",
            message: parsedVersion.message,
          },
        },
        400,
      );
    }

    const downloaded = await deps.runtime.runOversightDownloadArtefact(
      auth.value,
      {
        artefactId: c.req.param("artefactId"),
        ...(parsedVersion.versionNumber !== undefined
          ? { versionNumber: parsedVersion.versionNumber }
          : {}),
      },
      { signal: c.req.raw.signal },
    );
    if (!downloaded.ok) {
      return jsonApiError(
        c,
        describeLostRead(mapDomainFailureToApiError(downloaded.error)),
      );
    }
    return buildDownloadResponse(downloaded.value);
  });
}
