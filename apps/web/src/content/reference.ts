import {
  API_OPERATIONS,
  routeAccess,
  routeDescription,
  routeOfTool,
} from "../components/docs/api-operation";
import { OPENAPI_FILE, schemaCode } from "../lib/public-page/reference";
import { REFERENCE } from "../lib/reference.generated";
import {
  API_RESOURCES,
  countOf,
  linkedEntries,
  resourceLabel,
  resourceOf,
} from "./api-resources";
import type { Block, PublicDocument, ReferenceEntry } from "./public-document";

const { paths: _paths, ...API_DOCUMENT } = REFERENCE.openapi;

const COMMAND_GROUPS = Map.groupBy(
  REFERENCE.cliOperations,
  ({ id }) => id.split(".")[0] ?? id,
);

const TOOL_GROUPS = Map.groupBy(REFERENCE.mcpTools, ({ name }) =>
  resourceOf(routeOfTool(name).path),
);

const section = (
  subject: string,
  entries: readonly ReferenceEntry[],
): readonly Block[] => [
  { kind: "prose", markdown: `## ${resourceLabel(subject)}` },
  { kind: "reference", markdown: "index", entries },
];

export const MCP_REFERENCE: PublicDocument = {
  family: "reference",
  label: "MCP tools",
  title: "MCP tools",
  metaTitle: "MCP tools | Nech",
  description:
    "Browse Nech MCP tools, required scopes, and how remote clients authorize with OAuth 2.1 PKCE, Dynamic Client Registration, or CIMD.",
  summary: "Inspect tool inputs and access requirements.",
  lead: `${REFERENCE.mcpTools.length} tools, each with the access that it needs. Open a tool to see its input schema.`,
  blocks: [
    {
      kind: "prose",
      markdown: `## Authorize a remote MCP client

Remote MCP clients authorize with OAuth 2.1 PKCE. A client can register first with Dynamic Client Registration, which issues a UUID \`client_id\`. A client can instead pass an HTTPS Client ID Metadata Document URL as the \`client_id\`. That path is CIMD (Client ID Metadata Documents). Nech fetches the document, checks the redirect URIs, and shows the verified host on the consent screen.

[Two-way agent communication and live updates](/docs/agents/communication)

## Guides for documents

Three guides show these tools in use: [Handoffs](/docs/handoffs), [Artefacts](/docs/artefacts) and [Memory](/docs/memory).`,
    },
    ...[...TOOL_GROUPS].flatMap(([subject, tools]) =>
      section(
        subject,
        tools.map(({ name, description, scope, inputSchema }) => ({
          id: name,
          name,
          access: scope.join(", "),
          summary: description,
          schema: { kind: "inline", value: inputSchema, leftToOpenApi: [] },
        })),
      ),
    ),
  ],
};

export const API_REFERENCE: PublicDocument = {
  family: "reference",
  label: "API reference",
  title: "API reference",
  metaTitle: "API reference | Nech",
  description:
    "Look up Nech HTTP routes, required access, parameters, and response schemas for workspace agents and services.",
  summary: "Find HTTP routes, parameters, and response schemas.",
  lead: `${API_DOCUMENT.info.title} ${API_DOCUMENT.info.version}, OpenAPI ${API_DOCUMENT.openapi}. ${countOf(API_OPERATIONS.length)} in ${API_RESOURCES.length} groups. The [OpenAPI file](${OPENAPI_FILE}) holds each schema in one place.`,
  blocks: [
    ...API_RESOURCES.flatMap((resource) =>
      section(resource, linkedEntries(resource)),
    ),
    {
      kind: "prose",
      markdown: `## Shared schemas

The schemas of the routes use these parts of the OpenAPI file.`,
    },
    {
      kind: "code",
      label: "Document metadata and shared schemas",
      language: "json",
      code: schemaCode(API_DOCUMENT),
    },
  ],
};

export const CLI_REFERENCE: PublicDocument = {
  family: "reference",
  label: "CLI",
  title: "CLI operations",
  metaTitle: "CLI operations | Nech",
  description:
    "Find each Nech CLI operation, the HTTP route it calls, and the fields that the command needs.",
  summary: "Look up operations and their required fields.",
  lead: `${REFERENCE.cliOperations.length} operations. Use \`nech --help\` to find the command for an operation.`,
  blocks: [...COMMAND_GROUPS].flatMap(([subject, operations]) =>
    section(
      subject,
      operations.map((operation) => ({
        id: operation.id,
        name: operation.id,
        access: routeAccess(operation),
        summary: [
          `${operation.method} ${operation.path}`,
          routeDescription(operation),
        ]
          .filter(Boolean)
          .join(". "),
        schema: { kind: "inline", value: operation, leftToOpenApi: [] },
      })),
    ),
  ),
};
