import type { WorkspaceShellInputDto } from "@nech/contracts";
import { NextResponse, type NextRequest } from "next/server";
import { EXPECTED_WORKSPACE_ID_HEADER } from "./active-workspace";
import { NO_STORE_HEADERS } from "./origin";
import {
  checkExpectedWorkspaceId,
  jsonError,
  parseExpectedWorkspaceHeader,
  workspaceMoved,
} from "./route-helpers";
import { startServerTiming } from "./server-timing";
import { refreshWorkspaceShell } from "./workspace-shell";

export interface WorkspaceShellRouteDeps {
  readonly loadShell?: typeof refreshWorkspaceShell;
}

export async function handleWorkspaceShellGet(
  request: NextRequest,
  workspaceSlug: string,
  deps: WorkspaceShellRouteDeps = {},
): Promise<NextResponse> {
  const timing = startServerTiming(request.headers);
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
  const members: Pick<WorkspaceShellInputDto, "messageLimit"> =
    request.nextUrl.searchParams.get("members") === "1"
      ? { messageLimit: 1 }
      : {};
  const unread: Pick<WorkspaceShellInputDto, "includeUnread"> =
    request.nextUrl.searchParams.get("unread") === "1"
      ? { includeUnread: true }
      : {};

  const trimmedConvId = conversationIdParam?.trim();
  const trimmedChannel = channelParam?.trim();

  const query: WorkspaceShellInputDto | undefined =
    trimmedConvId !== undefined && trimmedConvId !== ""
      ? { conversationId: trimmedConvId, ...unread, ...members }
      : trimmedChannel !== undefined && trimmedChannel !== ""
        ? { channelSlug: trimmedChannel, ...unread }
        : directory
          ? { includeDirectory: true, messageLimit: 1 }
          : undefined;

  const loadShell = deps.loadShell ?? refreshWorkspaceShell;
  const groupPrefix = request.nextUrl.searchParams.get("groupPrefix");
  const outcome = await loadShell(
    workspaceSlug,
    groupPrefix === null ? query : { ...query, groupPrefix },
    {
      expectedWorkspaceId: headerSyntax.workspaceId,
      allowFallback:
        groupPrefix === null && !strict && query?.conversationId === undefined,
      timing,
    },
  );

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
        headers: { ...NO_STORE_HEADERS, "Server-Timing": timing.header() },
      });
    }
    case "unauthenticated":
      return jsonError(401, "UNAUTHENTICATED", "authentication required");
    case "not_found":
      if (outcome.movedTo) return workspaceMoved(outcome.movedTo);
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
