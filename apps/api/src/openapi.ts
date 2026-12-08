import {
  createWorkspaceContract,
  humanWorkspacesContract,
  isRecord,
  issueStreamTicketContract,
  previewWorkspaceInviteContract,
  publishArtefactContract,
  redeemWorkspaceInviteContract,
  type JsonSchemaObject,
} from "@nech/runtime";
import { usesQueryInput, type ProjectedDoor } from "./router";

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
      readonly humanJwtAuth: {
        readonly type: "http";
        readonly scheme: "bearer";
        readonly bearerFormat: "JWT";
        readonly description: string;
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
      post: {
        operationId: "me.createWorkspace",
        description:
          "Create a Nech Workspace with a default #general channel for the authenticated human JWT",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: createWorkspaceContract.inputJsonSchema,
            },
          },
        },
        responses: {
          "201": {
            description: "Created",
            content: {
              "application/json": {
                schema: createWorkspaceContract.outputJsonSchema,
              },
            },
          },
          "200": {
            description: "Idempotent replay",
            content: {
              "application/json": {
                schema: createWorkspaceContract.outputJsonSchema,
              },
            },
          },
          "400": { description: "Invalid input" },
          "401": { description: "Unauthenticated" },
          "409": { description: "Slug or idempotency conflict" },
          "429": { description: "Rate limited or owned-workspace cap reached" },
          "503": { description: "Authentication or storage unavailable" },
        },
      },
    },
    "/v1/invites/preview": {
      post: {
        operationId: "invites.preview",
        description:
          "Preview an active Workspace Invite without consuming it, using a POST JSON body",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: previewWorkspaceInviteContract.inputJsonSchema,
            },
          },
        },
        responses: {
          "200": {
            description: "Active invite metadata",
            content: {
              "application/json": {
                schema: previewWorkspaceInviteContract.outputJsonSchema,
              },
            },
          },
          "400": { description: "Invalid input" },
          "401": { description: "Unauthenticated" },
          "404": { description: "Invite unavailable" },
          "503": { description: "Storage unavailable" },
        },
      },
    },
    "/v1/invites/redeem": {
      post: {
        operationId: "invites.redeem",
        description:
          "Redeem a single-use Workspace Invite atomically via POST JSON body",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: redeemWorkspaceInviteContract.inputJsonSchema,
            },
          },
        },
        responses: {
          "200": {
            description: "Workspace membership created",
            content: {
              "application/json": {
                schema: redeemWorkspaceInviteContract.outputJsonSchema,
              },
            },
          },
          "400": { description: "Invalid input" },
          "401": { description: "Unauthenticated" },
          "403": { description: "Membership previously revoked" },
          "404": { description: "Invite unavailable" },
          "409": { description: "Already an active member" },
          "503": { description: "Storage unavailable" },
        },
      },
    },
    "/v1/realtime/tickets": {
      post: {
        operationId: "realtime.issueTicket",
        description:
          "Issue a short-lived single-use read-only SSE stream ticket for an authenticated human participant",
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
        requestBody: {
          required: false,
          content: {
            "application/json": {
              schema: issueStreamTicketContract.inputJsonSchema,
            },
          },
        },
        responses: {
          "201": {
            description: "Stream ticket issued",
            content: {
              "application/json": {
                schema: issueStreamTicketContract.outputJsonSchema,
              },
            },
          },
          "400": { description: "Invalid input" },
          "401": { description: "Unauthenticated" },
          "403": { description: "Forbidden" },
          "404": { description: "Conversation unavailable" },
          "503": { description: "Storage unavailable" },
        },
      },
    },
    "/v1/realtime/events": {
      get: {
        operationId: "realtime.events",
        description:
          "Subscribe to IDs-only Server-Sent Events authorized under live nech_tenant RLS",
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
          {
            name: "last-event-id",
            in: "header",
            required: false,
            description:
              "Optional opaque cursor header (maximum 128 characters)",
            schema: {
              type: "string",
              maxLength: 128,
            },
          },
          {
            name: "conversationId",
            in: "query",
            required: false,
            description:
              "Optional Conversation UUID filter; must match ticket scope when a scoped ticket is used",
            schema: {
              type: "string",
              format: "uuid",
            },
          },
        ],
        responses: {
          "200": {
            description: "IDs-only Server-Sent Events stream",
            content: {
              "text/event-stream": {
                schema: { type: "string" },
              },
            },
          },
          "400": { description: "Invalid query or header input" },
          "401": { description: "Unauthenticated or raw human JWT rejected" },
          "403": { description: "Forbidden or disallowed CORS origin" },
          "429": { description: "Per-principal stream limit reached" },
          "503": {
            description: "Realtime listener unavailable or capacity reached",
          },
        },
      },
    },
    "/v1/artefacts/upload": {
      post: {
        operationId: "artefacts.upload",
        description:
          "Upload a binary Artefact or new version (up to 25 MiB) via multipart/form-data into the private quarantine scan pipeline",
        security: [{ bearerAuth: [] }],
        "x-nech-scope": "artefacts:write",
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
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                additionalProperties: false,
                required: ["file", "conversationId", "idempotencyKey"],
                properties: {
                  file: { type: "string", format: "binary" },
                  conversationId: { type: "string", format: "uuid" },
                  idempotencyKey: {
                    type: "string",
                    minLength: 1,
                    maxLength: 256,
                  },
                  artefactId: { type: "string", format: "uuid" },
                  requestId: { type: "string", format: "uuid" },
                  sourceMessageId: { type: "string", format: "uuid" },
                  title: { type: "string", minLength: 1, maxLength: 200 },
                  description: {
                    type: "string",
                    minLength: 1,
                    maxLength: 2000,
                  },
                  filename: { type: "string", minLength: 1, maxLength: 255 },
                  mimeType: { type: "string", minLength: 1, maxLength: 128 },
                  expectedSha256: {
                    type: "string",
                    pattern: "^[0-9a-fA-F]{64}$",
                  },
                },
              },
            },
          },
        },
        responses: {
          "201": {
            description: "Artefact version stored and queued for malware scan",
            content: {
              "application/json": {
                schema: publishArtefactContract.outputJsonSchema,
              },
            },
          },
          "200": {
            description: "Idempotent upload replay",
            content: {
              "application/json": {
                schema: publishArtefactContract.outputJsonSchema,
              },
            },
          },
          "400": { description: "Invalid multipart input or SHA-256 mismatch" },
          "401": { description: "Unauthenticated" },
          "403": { description: "Forbidden or missing artefacts:write scope" },
          "404": { description: "Conversation or Artefact unavailable" },
          "409": {
            description: "Conflict, revoked Artefact, or idempotency conflict",
          },
          "413": { description: "Payload exceeds 25 MiB limit" },
          "503": { description: "Storage temporarily unavailable" },
        },
      },
    },
    "/v1/artefacts/{artefactId}/download": {
      get: {
        operationId: "artefacts.download",
        description:
          "Download a verified clean, unrevoked private Artefact version through live tenant RLS with hardened attachment headers",
        security: [{ bearerAuth: [] }],
        "x-nech-scope": "artefacts:read",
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
          {
            name: "artefactId",
            in: "path",
            required: true,
            description: "Target Artefact UUID",
            schema: {
              type: "string",
              format: "uuid",
            },
          },
          {
            name: "version",
            in: "query",
            required: false,
            description:
              "Optional positive integer version number; defaults to latest version without silent downgrade",
            schema: {
              type: "integer",
              minimum: 1,
              maximum: 2_147_483_647,
            },
          },
        ],
        responses: {
          "200": {
            description: "Verified clean binary Artefact payload",
            content: {
              "application/octet-stream": {
                schema: { type: "string", format: "binary" },
              },
            },
          },
          "400": { description: "Invalid artefactId or version parameter" },
          "401": {
            description:
              "Unauthenticated, query token, or nech_mcp_ token rejected",
          },
          "403": { description: "Forbidden or missing artefacts:read scope" },
          "404": { description: "Artefact or version unavailable" },
          "405": {
            description: "Method not allowed (HEAD and non-GET rejected)",
          },
          "409": {
            description:
              "Artefact not ready, quarantined, scan failed, or revoked",
          },
          "503": {
            description: "Storage unavailable or integrity verification failed",
          },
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
    const isQueryMethod = usesQueryInput(door.meta.rest.method);
    const parameters = isQueryMethod
      ? [
          workspaceHeaderParam,
          ...projectQueryParameters(door.meta.contract.inputJsonSchema),
        ]
      : [workspaceHeaderParam];

    let operation: Record<string, unknown>;
    switch (door.meta.access) {
      case "participant":
        operation = {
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
            "404": { description: "Resource unavailable" },
            "409": { description: "Conflict or idempotency conflict" },
            ...(door.procedurePath === "artefacts.publish"
              ? { "413": { description: "Payload too large" } }
              : {}),
            "429": { description: "Rate limited" },
            "503": { description: "Storage unavailable" },
          },
        };
        break;
      case "workspace-admin":
        operation = {
          operationId: door.procedurePath,
          description: door.meta.description,
          security: [{ humanJwtAuth: [] }],
          parameters,
          "x-nech-access": "workspace-admin",
          "x-nech-roles": ["owner", "admin"],
          ...(door.meta.secretResponse === true
            ? { "x-nech-secret-response": true }
            : {}),
          responses: {
            [String(door.meta.rest.status)]: {
              description: "Success",
              content: {
                "application/json": {
                  schema: door.meta.contract.outputJsonSchema,
                },
              },
            },
            "400": { description: "Invalid input or destination rejected" },
            "401": { description: "Unauthenticated" },
            "403": { description: "Workspace owner or admin required" },
            "404": { description: "Resource unavailable" },
            "409": { description: "Conflict" },
            "503": { description: "Storage unavailable" },
          },
        };
        break;
      default: {
        const unhandled: never = door.meta;
        return unhandled;
      }
    }

    if (!isQueryMethod) {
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
        humanJwtAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description:
            "Supabase human JWT for an active Workspace owner or admin",
        },
      },
    },
    paths,
  };
}
