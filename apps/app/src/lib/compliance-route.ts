import type { DownloadedArtefactBinary } from "./api-client";
import type { NextRequest } from "next/server";
import { retentionFields, utcTime } from "./compliance-model";
import { REDACTION_REASONS } from "./message-redaction";
import { UUID_PATTERN } from "./return-url";
import { isRecord } from "./shared";
import {
  jsonError,
  readOptionalJsonBody,
  requireSameOrigin,
  requireUniqueQueryParams,
  resolveWorkspaceAdminRouteContext,
} from "./route-helpers";

type Kind =
  "audit" | "exports" | "empty" | "create" | "redaction" | "retention";
function validQuery(kind: Kind, key: string, value: string) {
  if (key === "limit" && (kind === "audit" || kind === "exports"))
    return (
      /^[1-9]\d*$/.test(value) &&
      Number(value) <= (kind === "audit" ? 200 : 100)
    );
  if (kind !== "audit") return false;
  if (
    ["entityId", "actorParticipantId", "conversationId", "afterId"].includes(
      key,
    )
  )
    return UUID_PATTERN.test(value);
  if (["from", "to", "afterOccurredAt"].includes(key)) return utcTime(value);
  return (
    ["entityType", "eventType"].includes(key) &&
    value.trim().length > 0 &&
    value.length <= 256
  );
}
function validBody(kind: Kind, body: Readonly<Record<string, unknown>>) {
  const keys = Object.keys(body);
  if (kind === "create")
    return (
      keys.length === 1 &&
      typeof body.idempotencyKey === "string" &&
      body.idempotencyKey.trim().length > 0 &&
      body.idempotencyKey.length <= 256
    );
  if (kind === "redaction")
    return (
      keys.length === 1 &&
      REDACTION_REASONS.some(({ code }) => code === body.reason)
    );
  if (kind === "retention")
    return (
      keys.length > 0 &&
      keys.every(
        (key) =>
          Object.hasOwn(retentionFields, key) &&
          typeof body[key] === "number" &&
          Number.isSafeInteger(body[key]) &&
          body[key] >= 1,
      )
    );
  return keys.length === 0;
}
export async function complianceContext(
  request: NextRequest,
  slug: string,
  kind: Kind,
  ids: string[],
  owner = false,
) {
  const mutation = request.method !== "GET";
  const denied =
    (mutation ? requireSameOrigin(request) : null) ??
    requireUniqueQueryParams(request);
  const failure = (response: Response) =>
    ({ ok: false, response }) satisfies { ok: false; response: Response };
  if (denied) return failure(denied);
  const query = Object.fromEntries(request.nextUrl.searchParams);
  const invalid = () =>
    failure(jsonError(400, "INVALID_INPUT", "Invalid compliance request"));
  if (
    ids.some((id) => !UUID_PATTERN.test(id)) ||
    !Object.entries(query).every(([key, value]) =>
      validQuery(kind, key, value),
    ) ||
    Boolean(query.afterId) !== Boolean(query.afterOccurredAt)
  )
    return invalid();
  const ctx = await resolveWorkspaceAdminRouteContext(slug, request.signal);
  if (!ctx.ok) return failure(ctx.response);
  if (owner && ctx.role !== "owner")
    return failure(
      jsonError(403, "FORBIDDEN", "Workspace owner access is required."),
    );
  const parsed = mutation
    ? await readOptionalJsonBody(request)
    : ({ ok: true, body: undefined } satisfies { ok: true; body: undefined });
  if (!parsed.ok) return failure(parsed.response);
  const body = parsed.body === undefined ? {} : parsed.body;
  if (!isRecord(body) || !validBody(kind, body)) return invalid();
  return { ok: true, ctx, query, body } satisfies {
    ok: true;
    ctx: typeof ctx;
    query: typeof query;
    body: typeof body;
  };
}

export async function exportDownloadResponse(file: DownloadedArtefactBinary) {
  const { body, sha256, contentType, contentDisposition } = file;
  if (
    !body ||
    contentType !== "application/zip" ||
    !sha256 ||
    !/^[a-f0-9]{64}$/.test(sha256)
  ) {
    await body?.cancel();
    return jsonError(503, "STORAGE_UNAVAILABLE", "Invalid workspace export");
  }
  return new Response(body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": contentDisposition,
      "Accept-Ranges": "none",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store, private",
      "Content-Security-Policy": "sandbox",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Nech-Sha256": sha256,
    },
  });
}
