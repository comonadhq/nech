import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { isRecord } from "@nech/runtime";
import { extractApiErrorSpec, toApiErrorDto } from "./errors";
import { applyPublicOAuthCorsHeaders } from "./oauth";
import {
  holdsDoorScopes,
  isMcpProjectedMeta,
  type ApiContext,
  type McpProcedureMeta,
  type ProjectedDoor,
} from "./router";

type McpDoor = ProjectedDoor & { readonly meta: McpProcedureMeta };

function isMcpDoor(door: ProjectedDoor): door is McpDoor {
  return isMcpProjectedMeta(door.meta);
}

export interface McpRequestOptions {
  readonly publicApiOrigin?: string | undefined;
  readonly presentedBearer?: boolean | undefined;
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
  options?: McpRequestOptions,
): Promise<Response> {
  if (!ctx.auth.authenticated) {
    const headers = new Headers({
      "content-type": "application/json",
      "cache-control": "no-store",
    });
    applyPublicOAuthCorsHeaders(headers, "POST, OPTIONS");
    if (
      ctx.auth.error.httpStatus === 401 &&
      options?.publicApiOrigin !== undefined
    ) {
      const resourceMetadata = `${options.publicApiOrigin}/.well-known/oauth-protected-resource/mcp`;
      const challenge =
        options.presentedBearer === true
          ? `Bearer resource_metadata="${resourceMetadata}", error="invalid_token"`
          : `Bearer resource_metadata="${resourceMetadata}"`;
      headers.set("www-authenticate", challenge);
    }
    return new Response(
      JSON.stringify({ error: toApiErrorDto(ctx.auth.error) }),
      {
        status: ctx.auth.error.httpStatus,
        headers,
      },
    );
  }

  const principal = ctx.auth.principal;
  const mcpDoors = doors.filter(isMcpDoor);
  const doorsByToolName = new Map<string, McpDoor>();
  for (const door of mcpDoors) {
    doorsByToolName.set(door.meta.mcp.name, door);
  }
  const visibleDoors = mcpDoors.filter(
    (door) =>
      door.meta.access === "self" || holdsDoorScopes(principal, door.meta),
  );

  const server = new Server(
    { name: "nech-api", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: visibleDoors.map((door) => ({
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
          message: "unknown tool",
        },
      };
      return {
        isError: true,
        content: [{ type: "text", text: JSON.stringify(errorPayload) }],
      };
    }

    try {
      const output = await door.invoke(ctx, request.params.arguments ?? {});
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
      };
    }
  });

  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const res = await transport.handleRequest(normalizeMcpRequest(rawRequest));
    const headers = new Headers(res.headers);
    headers.set("cache-control", "no-store");
    applyPublicOAuthCorsHeaders(headers, "POST, OPTIONS");
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  } finally {
    await server.close();
  }
}
