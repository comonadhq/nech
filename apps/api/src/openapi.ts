import type { ProjectedDoor } from "./router";

export interface OpenApiDocument {
  readonly openapi: "3.1.0";
  readonly jsonSchemaDialect: "https://json-schema.org/draft/2020-12/schema";
  readonly info: {
    readonly title: string;
    readonly version: string;
  };
  readonly components: {
    readonly securitySchemes: {
      readonly bearerAuth: {
        readonly type: "http";
        readonly scheme: "bearer";
        readonly bearerFormat: "JWT or participant token";
      };
    };
  };
  readonly paths: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

export function buildOpenApiDocument(
  doors: readonly ProjectedDoor[],
): OpenApiDocument {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const door of doors) {
    const methodKey = door.meta.rest.method.toLowerCase();
    const pathItem = paths[door.meta.rest.path] ?? {};
    pathItem[methodKey] = {
      operationId: door.procedurePath,
      description: door.meta.mcp.description,
      security: [{ bearerAuth: [] }],
      parameters: [
        {
          name: "x-nech-workspace-id",
          in: "header",
          required: true,
          description: "Target Workspace UUID for tenant authorization",
          schema: {
            type: "string",
            format: "uuid",
          },
        },
      ],
      "x-nech-scope": door.meta.scope,
      "x-nech-mcp-tool": door.meta.mcp.name,
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: door.meta.contract.inputJsonSchema,
          },
        },
      },
      responses: {
        [String(door.meta.rest.status)]: {
          description: "Success",
          content: {
            "application/json": {
              schema: door.meta.contract.outputJsonSchema,
            },
          },
        },
        "400": { description: "Invalid input" },
        "401": { description: "Unauthenticated" },
        "403": { description: "Forbidden" },
        "404": { description: "Conversation unavailable" },
        "409": { description: "Idempotency conflict" },
        "503": { description: "Storage unavailable" },
      },
    };
    paths[door.meta.rest.path] = pathItem;
  }

  return {
    openapi: "3.1.0",
    jsonSchemaDialect: "https://json-schema.org/draft/2020-12/schema",
    info: {
      title: "Nech API",
      version: "0.1.0",
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT or participant token",
        },
      },
    },
    paths,
  };
}
