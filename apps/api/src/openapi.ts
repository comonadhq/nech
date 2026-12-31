import { API_ERROR_CODES } from "@nech/contracts";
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
import {
  leaveContract,
  manifestContract,
  redeemContract,
  replayContract,
} from "./connect";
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
      readonly humanParticipantJwtAuth: {
        readonly type: "http";
        readonly scheme: "bearer";
        readonly bearerFormat: "JWT";
        readonly description: string;
      };
    };
    readonly schemas: {
      readonly ApiError: JsonSchemaObject;
      readonly MemoryVersionConflictError: JsonSchemaObject;
    };
  };
  readonly paths: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

const MEMORY_CONFLICT_409_PROCEDURES = new Set<string>([
  "handoffs.create",
  "memories.create",
  "memories.update",
  "memories.confirm",
  "memories.reject",
  "memories.dispute",
  "memories.resolve",
  "memories.supersede",
  "memories.archive",
  "memories.extract",
]);

const API_ERROR_ENVELOPE_SCHEMA: JsonSchemaObject = {
  type: "object",
  additionalProperties: false,
  required: ["error"],
  properties: {
    error: {
      $ref: "#/components/schemas/ApiError",
    },
  },
};

const CONFLICT_409_ENVELOPE_SCHEMA: JsonSchemaObject = {
  oneOf: [
    API_ERROR_ENVELOPE_SCHEMA,
    {
      type: "object",
      additionalProperties: false,
      required: ["error"],
      properties: {
        error: {
          $ref: "#/components/schemas/MemoryVersionConflictError",
        },
      },
    },
  ],
};

function apiErrorResponse(
  description: string,
  withSchema: boolean,
): Readonly<Record<string, unknown>> {
  return withSchema
    ? {
        description,
        content: {
          "application/json": {
            schema: API_ERROR_ENVELOPE_SCHEMA,
          },
        },
      }
    : { description };
}

function conflict409Response(
  description: string,
  withConflictUnion: boolean,
): Readonly<Record<string, unknown>> {
  return withConflictUnion
    ? {
        description,
        content: {
          "application/json": {
            schema: CONFLICT_409_ENVELOPE_SCHEMA,
          },
        },
      }
    : { description };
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

const OWNER_DOORS: ReadonlySet<string> = new Set([
  "exports.create",
  "exports.get",
  "exports.list",
  "workspaces.cancelDeletion",
  "workspaces.rename",
  "workspaces.requestDeletion",
]);

export function buildOpenApiDocument(
  doors: readonly ProjectedDoor[],
): OpenApiDocument {
  const connectErrors = {
    "400": apiErrorResponse("Invalid input", true),
    "401": apiErrorResponse("Unauthenticated", true),
    "403": apiErrorResponse("Forbidden", true),
    "404": apiErrorResponse("Invitation unavailable", true),
    "409": apiErrorResponse("Conflict", true),
    "413": apiErrorResponse("Payload too large", true),
    "429": {
      ...apiErrorResponse("Rate limited", true),
      headers: { "Retry-After": { schema: { type: "integer", minimum: 1 } } },
    },
    "503": apiErrorResponse("Storage unavailable", true),
  };
  const tokenParameters = [
    { name: "token", in: "path", required: true, schema: { type: "string" } },
  ];
  const manifest = {
    "application/json": { schema: manifestContract.outputJsonSchema },
  };
  const redeemed = {
    "application/json": { schema: redeemContract.outputJsonSchema },
  };
  const guide = { "text/plain": { schema: { type: "string" } } };
  const paths: Record<string, Record<string, unknown>> = {
    "/connect/{token}": {
      get: {
        operationId: "connect.instructions",
        description:
          "Read an Invitation as a web page, a text guide or a JSON manifest, as the Accept header asks",
        parameters: tokenParameters,
        security: [],
        responses: {
          ...connectErrors,
          "404": {
            description: "Invitation unavailable",
            content: {
              "application/json": { schema: API_ERROR_ENVELOPE_SCHEMA },
              ...guide,
            },
          },
          "200": {
            description: "Invitation page, text guide or JSON manifest",
            content: {
              ...manifest,
              ...guide,
              "text/html": { schema: { type: "string" } },
            },
          },
        },
      },
    },
    "/v1/connect/{token}/manifest": {
      get: {
        operationId: manifestContract.name,
        description:
          "Read the JSON manifest of an Invitation, with its scopes, end date and endpoints",
        parameters: tokenParameters,
        security: [],
        responses: {
          ...connectErrors,
          "200": { description: "Invitation manifest", content: manifest },
        },
      },
    },
    "/v1/connect/{token}/redeem": {
      post: {
        operationId: redeemContract.name,
        description:
          "Redeem an Invitation and get the access token of the new contact one time",
        parameters: tokenParameters,
        security: [],
        requestBody: {
          required: true,
          content: {
            "application/json": { schema: redeemContract.inputJsonSchema },
          },
        },
        responses: {
          ...connectErrors,
          "402": apiErrorResponse(
            "Workspace quota exceeded or read-only",
            false,
          ),
          "200": {
            description: "Replay with contact status only",
            content: {
              "application/json": { schema: replayContract.outputJsonSchema },
              ...guide,
            },
          },
          "201": {
            description: "Contact created with one-time credential",
            content: { ...redeemed, ...guide },
          },
        },
      },
    },
    "/v1/contact/leave": {
      post: {
        operationId: leaveContract.name,
        description:
          "End the access of this guest. The key stops, the guest leaves each chat, and their open questions are cancelled. A key that ended before gets the status ended, and nothing changes",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": {
            description: "The access is over",
            content: {
              "application/json": { schema: leaveContract.outputJsonSchema },
            },
          },
          "401": apiErrorResponse("Unknown key", true),
          "403": apiErrorResponse("A manager blocked this guest", true),
          "429": connectErrors["429"],
          "503": connectErrors["503"],
        },
      },
    },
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
          "503": {
            description:
              "With Retry-After, this request saved nothing, and the header has the seconds to wait. Without it, nobody knows. Send the same request again with the same idempotencyKey",
          },
          "504": {
            description:
              "Nobody knows if the file was saved. Send the same request again with the same idempotencyKey. The file is never saved two times",
          },
        },
      },
    },
    "/v1/exports/{exportId}/download": {
      get: {
        operationId: "exports.download",
        description:
          "Download the published workspace ZIP. Only the Workspace owner who made it",
        security: [{ humanJwtAuth: [] }],
        "x-nech-access": "workspace-admin",
        "x-nech-roles": ["owner"],
        parameters: [
          {
            name: "x-nech-workspace-id",
            in: "header",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
          {
            name: "exportId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        responses: {
          "200": {
            description: "Workspace export",
            content: {
              "application/zip": {
                schema: { type: "string", format: "binary" },
              },
            },
            headers: {
              "X-Nech-Sha256": {
                schema: { type: "string", pattern: "^[a-f0-9]{64}$" },
              },
            },
          },
          "400": { description: "Invalid export identifier" },
          "401": { description: "Missing JWT or query authentication" },
          "403": { description: "Workspace owner required" },
          "404": { description: "Export unavailable" },
          "405": { description: "Download requires GET" },
          "409": { description: "Export is pending, failed, or expired" },
          "503": { description: "Storage unavailable" },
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
          {
            name: "pendingAnswerId",
            in: "query",
            required: false,
            description:
              "Optional ID of a text of your own agent that waits for your decision. It opens a file of this text while the text waits, also when you are not in its chat. Without version, it gives the version that the text names and not the latest one. An owner or admin can use the text of a service",
            schema: {
              type: "string",
              format: "uuid",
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
    "/v1/oversight/artefacts/{artefactId}/download": {
      get: {
        operationId: "oversight.downloadArtefact",
        description:
          "Download a verified clean, non-restricted Artefact version through Agent Oversight as the human Agent Owner with hardened attachment headers",
        security: [{ humanParticipantJwtAuth: [] }],
        "x-nech-access": "human",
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
            description: "Unauthenticated or query token rejected",
          },
          "403": {
            description:
              "Human JWT session required or Artefact restricted to another participant",
          },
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

    const hasConflictUnion = MEMORY_CONFLICT_409_PROCEDURES.has(
      door.procedurePath,
    );
    let operation: Record<string, unknown>;
    switch (door.meta.access) {
      case "participant":
        operation = {
          operationId: door.procedurePath,
          description:
            door.procedurePath === "inbox.wait"
              ? door.meta.mcp.description +
                ". Omit afterCursor to start now. Use a separate cursor for each filter. The default wait is 25 seconds. Set timeoutSeconds to 0 for one immediate check. A thread requires conversationId."
              : door.meta.mcp.description,
          security: [{ bearerAuth: [] }],
          parameters,
          "x-nech-scope": door.meta.scope,
          ...(door.meta.alsoRequires !== undefined &&
          door.meta.alsoRequires.length > 0
            ? { "x-nech-also-requires": [...door.meta.alsoRequires] }
            : {}),
          "x-nech-mcp-tool": door.meta.mcp.name,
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
            "400": apiErrorResponse("Invalid input", hasConflictUnion),
            "401": apiErrorResponse("Unauthenticated", hasConflictUnion),
            "403": apiErrorResponse("Forbidden", hasConflictUnion),
            "404": apiErrorResponse("Resource unavailable", hasConflictUnion),
            "409": conflict409Response(
              "Conflict or idempotency conflict",
              hasConflictUnion,
            ),
            ...(door.procedurePath === "artefacts.publish" ||
            door.procedurePath.startsWith("invitations.")
              ? { "413": connectErrors["413"] }
              : {}),
            "429": apiErrorResponse("Rate limited", hasConflictUnion),
            "503": apiErrorResponse("Storage unavailable", hasConflictUnion),
          },
        };
        break;
      case "contact":
        operation = {
          operationId: door.procedurePath,
          description: door.meta.mcp.description,
          security: [{ bearerAuth: [] }],
          parameters,
          "x-nech-access": "contact",
          "x-nech-mcp-tool": door.meta.mcp.name,
          ...(door.meta.secretResponse === true
            ? { "x-nech-secret-response": true }
            : {}),
          responses: {
            ...connectErrors,
            "404": apiErrorResponse("Contact unavailable", true),
            "409": apiErrorResponse("Conflict", true),
            [String(door.meta.rest.status)]: {
              description: "Success",
              content: {
                "application/json": {
                  schema: door.meta.contract.outputJsonSchema,
                },
              },
            },
          },
        };
        break;
      case "self":
        operation = {
          operationId: door.procedurePath,
          description: door.meta.mcp.description,
          security: [{ bearerAuth: [] }],
          parameters,
          "x-nech-access": "self",
          ...(door.meta.secretResponse
            ? { "x-nech-secret-response": true }
            : {}),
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
            ...(door.meta.rest.method === "POST"
              ? {
                  "409": apiErrorResponse("Sandbox token limit reached", false),
                }
              : {}),
            "400": apiErrorResponse("Unknown query parameter", false),
            "401": apiErrorResponse(
              "Unknown, expired, or malformed credential",
              false,
            ),
            "403": apiErrorResponse(
              "Revoked principal or workspace mismatch",
              false,
            ),
            "429": apiErrorResponse("Rate limited", false),
            "503": apiErrorResponse("Storage unavailable", false),
          },
        };
        break;
      case "human":
        operation = {
          operationId: door.procedurePath,
          description: door.meta.description,
          security: [{ humanParticipantJwtAuth: [] }],
          parameters,
          "x-nech-access": "human",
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
            "400": apiErrorResponse("Invalid input", hasConflictUnion),
            "401": apiErrorResponse("Unauthenticated", hasConflictUnion),
            "403": apiErrorResponse(
              "Human participant session or scope authority required",
              hasConflictUnion,
            ),
            "404": apiErrorResponse("Resource unavailable", hasConflictUnion),
            "409": conflict409Response(
              "Conflict, version conflict, or idempotency conflict",
              hasConflictUnion,
            ),
            "429": apiErrorResponse("Rate limited", hasConflictUnion),
            ...(door.procedurePath.startsWith("contacts.")
              ? { "413": connectErrors["413"], "429": connectErrors["429"] }
              : {}),
            "503": apiErrorResponse("Storage unavailable", hasConflictUnion),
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
          "x-nech-roles": OWNER_DOORS.has(door.procedurePath)
            ? ["owner"]
            : ["owner", "admin"],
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
            "413": connectErrors["413"],
            "429": connectErrors["429"],
            "400": { description: "Invalid input or destination rejected" },
            "401": { description: "Unauthenticated" },
            "403": {
              description: OWNER_DOORS.has(door.procedurePath)
                ? "Workspace owner required"
                : "Workspace owner or admin required",
            },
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

    if (!isRecord(operation.responses))
      throw Error("missing operation responses");
    const responses = { ...operation.responses };
    operation.responses = responses;
    if (
      door.meta.rest.method !== "GET" &&
      door.meta.access !== "self" &&
      !door.procedurePath.startsWith("billing.") &&
      ![
        "retention.update",
        "messages.redactCorrelated",
        "exports.create",
        "workspaces.requestDeletion",
        "workspaces.cancelDeletion",
      ].includes(door.procedurePath) &&
      door.procedurePath !== "participants.revokeAgent"
    )
      responses["402"] = apiErrorResponse(
        "Workspace quota exceeded or read-only",
        false,
      );
    if (door.procedurePath === "exports.create")
      responses["200"] = responses["201"];
    if (door.procedurePath === "participants.revokeAgent") {
      delete responses["409"];
      delete responses["413"];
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
        humanParticipantJwtAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description:
            "Supabase human JWT for an active human Workspace participant",
        },
      },
      schemas: {
        ApiError: {
          type: "object",
          additionalProperties: false,
          required: ["code", "message"],
          properties: {
            code: {
              type: "string",
              enum: API_ERROR_CODES.filter(
                (code) => code !== "MEMORY_VERSION_CONFLICT",
              ),
            },
            message: {
              type: "string",
            },
          },
        },
        MemoryVersionConflictError: {
          type: "object",
          additionalProperties: false,
          required: ["code", "message", "details"],
          properties: {
            code: {
              const: "MEMORY_VERSION_CONFLICT",
            },
            message: {
              type: "string",
            },
            details: {
              type: "object",
              additionalProperties: false,
              required: ["memoryId", "currentVersion"],
              properties: {
                memoryId: {
                  type: "string",
                  format: "uuid",
                },
                currentVersion: {
                  type: "integer",
                  minimum: 1,
                },
              },
            },
          },
        },
      },
    },
    paths,
  };
}

export function withPathParameters(
  doc: OpenApiDocument,
  doors: readonly ProjectedDoor[],
): OpenApiDocument {
  const openApiDoc = structuredClone(doc);
  for (const door of doors) {
    const { path, method } = door.meta.rest;
    for (const [, name] of path.matchAll(/\{(\w+)\}/g)) {
      const op = openApiDoc.paths[path]?.[method.toLowerCase()];
      if (name === undefined || isRecord(op) === false) continue;
      const params = Array.isArray(op.parameters)
        ? op.parameters.filter((p) => isRecord(p) === false || p.name !== name)
        : [];
      Object.assign(op, {
        parameters: [
          ...params,
          {
            name,
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
      });
      if (isRecord(op.requestBody) && isRecord(op.requestBody.content)) {
        const media = op.requestBody.content["application/json"];
        if (
          isRecord(media) &&
          isRecord(media.schema) &&
          isRecord(media.schema.properties)
        ) {
          const properties = { ...media.schema.properties };
          delete properties[name];
          Object.assign(media, {
            schema: {
              ...media.schema,
              properties,
              required: Array.isArray(media.schema.required)
                ? media.schema.required.filter((k) => k !== name)
                : [],
            },
          });
        }
      }
    }
  }
  return openApiDoc;
}
