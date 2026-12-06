import {
  humanWorkspacesContract,
  isRecord,
  type JsonSchemaObject,
} from "@nech/runtime";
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

function projectQueryParameters(
  inputJsonSchema: JsonSchemaObject,
): readonly Readonly<Record<string, unknown>>[] {
  if (!isRecord(inputJsonSchema.properties)) {
    return [];
  }
  const requiredSet = new Set(
    Array.isArray(inputJsonSchema.required)
      ? inputJsonSchema.required.filter(
          (key): key is string => typeof key === "string",
        )
      : [],
  );
  const params: Readonly<Record<string, unknown>>[] = [];
  for (const name of Object.keys(inputJsonSchema.properties).sort()) {
    const schema = inputJsonSchema.properties[name];
    params.push({
      name,
      in: "query",
      required: requiredSet.has(name),
      schema: isRecord(schema) ? schema : { type: "string" },
    });
  }
  return params;
}

export function buildOpenApiDocument(
  doors: readonly ProjectedDoor[],
): OpenApiDocument {
  const paths: Record<string, Record<string, unknown>> = {
    "/v1/me/workspaces": {
      get: {
        operationId: "me.workspaces",
        description:
          "List active Nech Workspaces for the authenticated human JWT",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": {
            description: "Success",
            content: {
              "application/json": {
                schema: humanWorkspacesContract.outputJsonSchema,
              },
            },
          },
          "401": { description: "Unauthenticated" },
          "503": { description: "Authentication or storage unavailable" },
        },
      },
    },
  };

  for (const door of doors) {
    const methodKey = door.meta.rest.method.toLowerCase();
    const pathItem = paths[door.meta.rest.path] ?? {};
    const workspaceHeaderParam: Readonly<Record<string, unknown>> = {
      name: "x-nech-workspace-id",
      in: "header",
      required: true,
      description: "Target Workspace UUID for tenant authorization",
      schema: {
        type: "string",
        format: "uuid",
      },
    };
    const isGet = door.meta.rest.method === "GET";
    const parameters = isGet
      ? [
          workspaceHeaderParam,
          ...projectQueryParameters(door.meta.contract.inputJsonSchema),
        ]
      : [workspaceHeaderParam];

    const operation: Record<string, unknown> = {
      operationId: door.procedurePath,
      description: door.meta.mcp.description,
      security: [{ bearerAuth: [] }],
      parameters,
      "x-nech-scope": door.meta.scope,
      "x-nech-mcp-tool": door.meta.mcp.name,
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

    if (!isGet) {
      operation.requestBody = {
        required: true,
        content: {
          "application/json": {
            schema: door.meta.contract.inputJsonSchema,
          },
        },
      };
    }

    pathItem[methodKey] = operation;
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
