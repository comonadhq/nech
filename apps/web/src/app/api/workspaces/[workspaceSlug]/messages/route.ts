import type { SendMessageInputDto, TextBlockDto } from "@nech/contracts";
import { NextResponse, type NextRequest } from "next/server";
import { submitShellMessage } from "../../../../../lib/api-client";
import {
  assertSameOriginMutation,
  NO_STORE_HEADERS,
} from "../../../../../lib/origin";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseSendBody(raw: unknown): SendMessageInputDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    typeof raw.idempotencyKey !== "string" ||
    !Array.isArray(raw.blocks) ||
    raw.blocks.length === 0
  ) {
    return undefined;
  }
  const blocks: TextBlockDto[] = [];
  for (const item of raw.blocks) {
    if (
      !isRecord(item) ||
      item.type !== "text" ||
      typeof item.text !== "string" ||
      item.text.trim() === ""
    ) {
      return undefined;
    }
    blocks.push({ type: "text", text: item.text });
  }
  return {
    conversationId: raw.conversationId,
    idempotencyKey: raw.idempotencyKey,
    blocks,
  };
}

export async function POST(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const originCheck = assertSameOriginMutation(request);
  if (!originCheck.ok) {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: originCheck.message } },
      { status: originCheck.status, headers: NO_STORE_HEADERS },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_INPUT", message: "malformed JSON body" } },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const parsedInput = parseSendBody(rawBody);
  if (parsedInput === undefined) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_INPUT",
          message:
            "conversationId, idempotencyKey, and non-empty text blocks are required",
        },
      },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const { workspaceSlug } = await context.params;
  const outcome = await submitShellMessage(workspaceSlug, parsedInput, {
    signal: request.signal,
  });

  switch (outcome.kind) {
    case "ok":
      return NextResponse.json(outcome.message, {
        status: 201,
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
            message: "workspace not found",
          },
        },
        { status: 404, headers: NO_STORE_HEADERS },
      );
    case "error":
      return NextResponse.json(
        { error: { code: outcome.code, message: outcome.message } },
        { status: outcome.status, headers: NO_STORE_HEADERS },
      );
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}
