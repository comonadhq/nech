import type { Hono } from "hono";
import type { ApiAppDeps } from "./main";
import { authenticateHttpRequest } from "./auth";
import { hasQueryAuthParam, buildAuthDeps } from "./artefacts";
import { jsonApiError } from "./router";
import {
  describeLostRead,
  mapAuthFailureToApiError,
  mapDomainFailureToApiError,
} from "./errors";

export function mountComplianceDownload(app: Hono, deps: ApiAppDeps) {
  const path = "/v1/exports/:exportId/download";
  const methodRefusal = () =>
    new Response(null, {
      status: 405,
      headers: { Allow: "GET", "Cache-Control": "no-store" },
    });
  app.on(["HEAD", "POST", "PUT", "PATCH", "DELETE"], path, methodRefusal);
  app.get(path, async (c) => {
    if (c.req.method !== "GET") return methodRefusal();
    c.header("Cache-Control", "no-store, private");
    if (hasQueryAuthParam(new URL(c.req.url).searchParams))
      return c.json(
        {
          error: {
            code: "UNAUTHENTICATED",
            message: "query string authentication is not allowed",
          },
        },
        401,
      );
    if (new URL(c.req.url).searchParams.size > 0)
      return c.json(
        {
          error: {
            code: "INVALID_INPUT",
            message: "unknown download query parameter",
          },
        },
        400,
      );
    const auth = await authenticateHttpRequest(
      c.req.raw.headers,
      buildAuthDeps(deps),
    );
    if (!auth.ok) return jsonApiError(c, mapAuthFailureToApiError(auth.error));
    const exportId = c.req.param("exportId");
    if (auth.value.kind !== "human" || auth.value.authMode !== "jwt")
      return c.json(
        { error: { code: "FORBIDDEN", message: "human JWT required" } },
        403,
      );
    const data = await deps.runtime.runDownloadWorkspaceExport(
      auth.value,
      exportId,
      { signal: c.req.raw.signal },
    );
    if (!data.ok)
      return jsonApiError(
        c,
        describeLostRead(mapDomainFailureToApiError(data.error)),
      );
    return new Response(data.value.stream, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition":
          'attachment; filename="workspace-export-' + exportId + '.zip"',
        "Accept-Ranges": "none",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store, private",
        "Content-Security-Policy": "sandbox",
        "Referrer-Policy": "no-referrer",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Nech-Sha256": data.value.sha256,
      },
    });
  });
}
