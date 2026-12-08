import {
  buildContentDispositionAttachment,
  MAX_ARTEFACT_UPLOAD_BYTES,
  type UploadArtefactMetadataInput,
} from "@nech/domain";
import type { Hono } from "hono";
import { authenticateHttpRequest, type RequestAuthDeps } from "./auth";
import {
  mapAuthFailureToApiError,
  mapDomainFailureToApiError,
  toApiErrorDto,
} from "./errors";
import type { ApiAppDeps } from "./main";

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

async function readBoundedRequestBody(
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

function hasQueryAuthParam(searchParams: URLSearchParams): boolean {
  for (const key of searchParams.keys()) {
    if (QUERY_AUTH_PARAM_NAMES.has(key.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function buildAuthDeps(deps: ApiAppDeps): RequestAuthDeps {
  return {
    lookupStore: deps.lookupStore,
    jwtVerifier: deps.jwtVerifier,
    ...(deps.now !== undefined ? { now: deps.now } : {}),
  };
}

function toResponseBody(bytes: Uint8Array): Buffer<ArrayBuffer> {
  if (bytes.buffer instanceof ArrayBuffer) {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  return Buffer.from(bytes);
}

export function mountArtefactRoutes(app: Hono, deps: ApiAppDeps): void {
  app.post("/v1/artefacts/upload", async (c) => {
    c.header("Cache-Control", "no-store");

    const auth = await authenticateHttpRequest(
      c.req.raw.headers,
      buildAuthDeps(deps),
    );
    if (!auth.ok) {
      const spec = mapAuthFailureToApiError(auth.error);
      return c.json({ error: toApiErrorDto(spec) }, spec.httpStatus);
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

    const bodyRead = await readBoundedRequestBody(
      c.req.raw,
      MAX_MULTIPART_BODY_BYTES,
    );
    if (!bodyRead.ok) {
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
      ...(resolvedMimeType !== undefined ? { mimeType: resolvedMimeType } : {}),
      ...(expectedSha256 !== undefined ? { expectedSha256 } : {}),
    };

    const uploaded = await deps.runtime.runUploadArtefact(
      auth.value,
      metadata,
      fileBytes,
      { signal: c.req.raw.signal },
    );
    if (!uploaded.ok) {
      const spec = mapDomainFailureToApiError(uploaded.error);
      return c.json({ error: toApiErrorDto(spec) }, spec.httpStatus);
    }
    return c.json(uploaded.value, uploaded.value.replayed ? 200 : 201);
  });

  app.on(
    ["HEAD", "POST", "PUT", "PATCH", "DELETE"],
    "/v1/artefacts/:artefactId/download",
    (c) => {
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
    },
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
      const spec = mapAuthFailureToApiError(auth.error);
      return c.json({ error: toApiErrorDto(spec) }, spec.httpStatus);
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

    for (const key of requestUrl.searchParams.keys()) {
      if (key !== "version") {
        return c.json(
          {
            error: {
              code: "INVALID_INPUT",
              message: "unknown query parameter",
            },
          },
          400,
        );
      }
    }

    let versionNumber: number | undefined;
    const versionValues = requestUrl.searchParams.getAll("version");
    if (versionValues.length > 1) {
      return c.json(
        {
          error: {
            code: "INVALID_INPUT",
            message: "duplicate query parameter",
          },
        },
        400,
      );
    }
    if (versionValues.length === 1) {
      const rawVersion = versionValues[0] ?? "";
      if (!POSITIVE_VERSION_PATTERN.test(rawVersion)) {
        return c.json(
          {
            error: {
              code: "INVALID_INPUT",
              message: "version must be a positive integer",
            },
          },
          400,
        );
      }
      const parsed = Number.parseInt(rawVersion, 10);
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_INT32) {
        return c.json(
          {
            error: {
              code: "INVALID_INPUT",
              message: "version must be a positive integer",
            },
          },
          400,
        );
      }
      versionNumber = parsed;
    }

    const downloaded = await deps.runtime.runDownloadArtefact(
      auth.value,
      {
        artefactId: c.req.param("artefactId"),
        ...(versionNumber !== undefined ? { versionNumber } : {}),
      },
      { signal: c.req.raw.signal },
    );
    if (!downloaded.ok) {
      const spec = mapDomainFailureToApiError(downloaded.error);
      return c.json({ error: toApiErrorDto(spec) }, spec.httpStatus);
    }

    const headers = new Headers({
      "Content-Type": downloaded.value.detectedMimeType,
      "Content-Length": String(downloaded.value.sizeBytes),
      "Content-Disposition": buildContentDispositionAttachment(
        downloaded.value.filename,
      ),
      "Accept-Ranges": "none",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store, private",
      "Content-Security-Policy": "sandbox",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Nech-Sha256": downloaded.value.sha256,
      "X-Nech-Artefact-Version": String(downloaded.value.versionNumber),
    });
    return new Response(toResponseBody(downloaded.value.bytes), {
      status: 200,
      headers,
    });
  });
}
