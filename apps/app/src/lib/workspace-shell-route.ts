import { NextResponse, type NextRequest } from "next/server";
import { EXPECTED_WORKSPACE_ID_HEADER } from "./active-workspace";
import { NO_STORE_HEADERS } from "./origin";
import {
  checkExpectedWorkspaceId,
  jsonError,
  parseExpectedWorkspaceHeader,
} from "./route-helpers";
import { loadWorkspaceShell } from "./workspace-shell";

export interface WorkspaceShellRouteDeps {
  readonly loadShell?: typeof loadWorkspaceShell;
}

export async function handleWorkspaceShellGet(
  request: NextRequest,
  workspaceSlug: string,
  deps: WorkspaceShellRouteDeps = {},
): Promise<NextResponse> {
  const expectedHeader = request.headers.get(EXPECTED_WORKSPACE_ID_HEADER);
  const headerSyntax = parseExpectedWorkspaceHeader(expectedHeader);
  if (!headerSyntax.ok) {
    return jsonError(
      headerSyntax.status,
      headerSyntax.code,
      headerSyntax.message,
    );
  }

  const channelParam = request.nextUrl.searchParams.get("channel") ?? undefined;
  const conversationIdParam =
    request.nextUrl.searchParams.get("conversationId") ?? undefined;
  const strict = request.nextUrl.searchParams.get("strict") === "1";
  const directory = request.nextUrl.searchParams.get("directory") === "1";

  const trimmedConvId = conversationIdParam?.trim();
  const trimmedChannel = channelParam?.trim();

  const query =
    trimmedConvId !== undefined && trimmedConvId !== ""
      ? { conversationId: trimmedConvId }
      : trimmedChannel !== undefined && trimmedChannel !== ""
        ? { channelSlug: trimmedChannel }
        : directory
          ? { includeDirectory: true, messageLimit: 1 }
          : undefined;

  const loadShell = deps.loadShell ?? loadWorkspaceShell;
  const outcome = await loadShell(workspaceSlug, query, {
    allowFallback: !strict && query?.conversationId === undefined,
  });

  switch (outcome.kind) {
    case "ok": {
      const expectedCheck = checkExpectedWorkspaceId(
        outcome.view.workspace.id,
        expectedHeader,
      );
      if (!expectedCheck.ok) {
        return jsonError(
          expectedCheck.status,
          expectedCheck.code,
          expectedCheck.message,
        );
      }
      return NextResponse.json(outcome.view, {
        status: 200,
        headers: NO_STORE_HEADERS,
      });
    }
    case "unauthenticated":
      return jsonError(401, "UNAUTHENTICATED", "authentication required");
    case "not_found":
      return jsonError(
        404,
        "CONVERSATION_UNAVAILABLE",
        "workspace or conversation not found",
      );
    case "unavailable":
      return jsonError(503, "STORAGE_UNAVAILABLE", outcome.message);
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}
