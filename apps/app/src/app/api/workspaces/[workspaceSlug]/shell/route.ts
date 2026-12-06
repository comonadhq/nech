import { NextResponse, type NextRequest } from "next/server";
import { NO_STORE_HEADERS } from "../../../../../lib/origin";
import { loadWorkspaceShell } from "../../../../../lib/workspace-shell";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const { workspaceSlug } = await context.params;
  const channelParam = request.nextUrl.searchParams.get("channel") ?? undefined;
  const conversationIdParam =
    request.nextUrl.searchParams.get("conversationId") ?? undefined;
  const strict = request.nextUrl.searchParams.get("strict") === "1";

  const trimmedConvId = conversationIdParam?.trim();
  const trimmedChannel = channelParam?.trim();

  const query =
    trimmedConvId !== undefined && trimmedConvId !== ""
      ? { conversationId: trimmedConvId }
      : trimmedChannel !== undefined && trimmedChannel !== ""
        ? { channelSlug: trimmedChannel }
        : undefined;

  const outcome = await loadWorkspaceShell(workspaceSlug, query, {
    allowFallback: !strict && query?.conversationId === undefined,
  });

  switch (outcome.kind) {
    case "ok":
      return NextResponse.json(outcome.view, {
        status: 200,
        headers: NO_STORE_HEADERS,
      });
    case "unauthenticated":
      return NextResponse.json(
        {
          error: {
            code: "UNAUTHENTICATED",
            message: "authentication required",
          },
        },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    case "not_found":
      return NextResponse.json(
        {
          error: {
            code: "CONVERSATION_UNAVAILABLE",
            message: "workspace or conversation not found",
          },
        },
        { status: 404, headers: NO_STORE_HEADERS },
      );
    case "unavailable":
      return NextResponse.json(
        {
          error: {
            code: "STORAGE_UNAVAILABLE",
            message: outcome.message,
          },
        },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}
