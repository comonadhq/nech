import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { extractApiErrorSpec, toApiErrorDto } from "./errors";
import type { ApiContext, ProjectedDoor } from "./router";

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeMcpRequest(rawRequest: Request): Request {
  const accept = rawRequest.headers.get("accept") ?? "";
  if (
    accept.includes("application/json") &&
    accept.includes("text/event-stream")
  ) {
    return rawRequest;
  }
  const headers = new Headers(rawRequest.headers);
  headers.set("accept", "application/json, text/event-stream");
  return new Request(rawRequest, { headers });
}

export async function handleStatelessMcpRequest(
  rawRequest: Request,
  ctx: ApiContext,
  doors: readonly ProjectedDoor[],
): Promise<Response> {
  if (ctx.principal === undefined) {
    const spec = ctx.authErrorSpec ?? {
      code: "UNAUTHENTICATED" as const,
      message: "authentication required",
      httpStatus: 401 as const,
      trpcCode: "UNAUTHORIZED" as const,
    };
    return new Response(JSON.stringify({ error: toApiErrorDto(spec) }), {
      status: spec.httpStatus,
      headers: { "content-type": "application/json" },
    });
  }

  const doorsByToolName = new Map<string, ProjectedDoor>();
  for (const door of doors) {
    doorsByToolName.set(door.meta.mcp.name, door);
  }

  const server = new Server(
    { name: "nech-api", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: doors.map((door) => ({
      name: door.meta.mcp.name,
      description: door.meta.mcp.description,
      inputSchema: {
        type: "object" as const,
        ...door.meta.contract.inputJsonSchema,
      },
      outputSchema: {
        type: "object" as const,
        ...door.meta.contract.outputJsonSchema,
      },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const door = doorsByToolName.get(request.params.name);
    if (door === undefined) {
      const errorPayload = {
        error: {
          code: "INVALID_INPUT",
          message: `unknown tool "${request.params.name}"`,
        },
      };
      return {
        isError: true,
        content: [{ type: "text", text: JSON.stringify(errorPayload) }],
        structuredContent: errorPayload,
      };
    }

    try {
      const output = await door.invoke(ctx, request.params.arguments);
      const structured = isRecord(output) ? { ...output } : { result: output };
      return {
        content: [{ type: "text", text: JSON.stringify(output) }],
        structuredContent: structured,
      };
    } catch (error) {
      const spec = extractApiErrorSpec(error);
      const errorPayload = { error: toApiErrorDto(spec) };
      return {
        isError: true,
        content: [{ type: "text", text: JSON.stringify(errorPayload) }],
        structuredContent: errorPayload,
      };
    }
  });

  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    return await transport.handleRequest(normalizeMcpRequest(rawRequest));
  } finally {
    await server.close();
  }
}
