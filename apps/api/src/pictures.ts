import { isPictureSize, SHOWN_PICTURE_MIME_TYPE } from "@nech/domain";
import type { Context, Hono } from "hono";
import {
  buildAuthDeps,
  hasQueryAuthParam,
  HELD_TEXT_QUERY_NAME,
  parseHeldTextQuery,
  parseVersionQueryValue,
  toResponseBody,
} from "./artefacts";
import { authenticateHttpRequest, type RequestAuthDeps } from "./auth";
import { mapAuthFailureToApiError, mapDomainFailureToApiError } from "./errors";
import type { ApiAppDeps } from "./main";
import { jsonApiError } from "./router";

const PICTURE_PATH = "/v1/artefacts/:artefactId/picture";
const PICTURE_ADDRESS = /^\/v1\/artefacts\/(?:view|[^/]+\/picture)$/;
const PICTURE_QUERY_NAMES: ReadonlySet<string> = new Set([
  "version",
  "size",
  HELD_TEXT_QUERY_NAME,
]);

export function canWaitForAPicture(pathname: string): boolean {
  return PICTURE_ADDRESS.test(pathname);
}

function buildPictureAuthDeps(deps: ApiAppDeps): RequestAuthDeps {
  const auth = buildAuthDeps(deps);
  const { lookupStore } = auth;
  return {
    ...auth,
    lookupStore: {
      ...lookupStore,
      consumeContactBudget: (workspaceId, contactId, _bucket, now) =>
        lookupStore.consumeContactBudget(
          workspaceId,
          contactId,
          "picture",
          now,
        ),
    },
  };
}

function refuse(
  c: Context,
  status: 400 | 401 | 403 | 415,
  code: "INVALID_INPUT" | "UNAUTHENTICATED" | "FORBIDDEN",
  message: string,
): Response {
  return c.json({ error: { code, message } }, status);
}

function pictureHeaders(tag: string): Headers {
  return new Headers({
    ETag: `"${tag}"`,
    "Cache-Control": "private, no-cache",
    Vary: "Authorization",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
}

export function mountPictureRoutes(app: Hono, deps: ApiAppDeps): void {
  app.get(PICTURE_PATH, async (c) => {
    c.header("Cache-Control", "no-store");
    const { searchParams } = new URL(c.req.url);
    if (hasQueryAuthParam(searchParams)) {
      return refuse(
        c,
        401,
        "UNAUTHENTICATED",
        "query string authentication is not allowed",
      );
    }
    const auth = await authenticateHttpRequest(
      c.req.raw.headers,
      buildPictureAuthDeps(deps),
    );
    if (!auth.ok) {
      return jsonApiError(c, mapAuthFailureToApiError(auth.error));
    }
    if (!auth.value.scopes.includes("artefacts:read")) {
      return refuse(c, 403, "FORBIDDEN", "missing artefacts:read scope");
    }

    const names = [...searchParams.keys()];
    if (names.some((name) => !PICTURE_QUERY_NAMES.has(name))) {
      return refuse(c, 400, "INVALID_INPUT", "unknown query parameter");
    }
    if (new Set(names).size !== names.length) {
      return refuse(c, 400, "INVALID_INPUT", "duplicate query parameter");
    }
    const size = searchParams.get("size") ?? "chat";
    if (!isPictureSize(size)) {
      return refuse(c, 400, "INVALID_INPUT", "size must be chat or full");
    }
    const version = parseVersionQueryValue(searchParams.get("version"));
    if (!version.ok) {
      return refuse(c, 400, "INVALID_INPUT", version.message);
    }
    const heldText = parseHeldTextQuery(searchParams);
    if (!heldText.ok) {
      return refuse(c, 400, "INVALID_INPUT", heldText.message);
    }

    const shown = await deps.runtime.runShowPicture(
      auth.value,
      {
        artefactId: c.req.param("artefactId"),
        versionNumber: version.versionNumber ?? null,
        pendingAnswerId: heldText.pendingAnswerId,
        size,
        knownTag:
          c.req.header("if-none-match")?.replace(/^(?:W\/)?"(.*)"$/u, "$1") ??
          null,
      },
      { signal: c.req.raw.signal },
    );
    if (!shown.ok) {
      return shown.error._tag === "ArtefactNotAPicture"
        ? refuse(c, 415, "INVALID_INPUT", shown.error.reason)
        : jsonApiError(c, mapDomainFailureToApiError(shown.error));
    }
    const headers = pictureHeaders(shown.value.tag);
    if (shown.value._tag === "Unchanged") {
      return new Response(null, { status: 304, headers });
    }
    headers.set("Content-Type", SHOWN_PICTURE_MIME_TYPE);
    headers.set("Content-Length", String(shown.value.bytes.length));
    headers.set("Content-Disposition", "inline");
    return new Response(toResponseBody(shown.value.bytes), {
      status: 200,
      headers,
    });
  });
}
