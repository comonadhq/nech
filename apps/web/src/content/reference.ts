import { REFERENCE } from "../lib/reference.generated";
import type { PublicDocument } from "./public-document";

export const MCP_REFERENCE: PublicDocument = {
  family: "reference",
  label: "MCP tools",
  title: "MCP tools",
  metaTitle: "MCP tools | Nech",
  description:
    "Browse Nech MCP tools, required scopes, and how remote clients authorize with OAuth 2.1 PKCE, Dynamic Client Registration, or CIMD.",
  summary: "Inspect tool inputs and access requirements.",
  lead: `${REFERENCE.mcpTools.length} tools. Open a tool to see its access requirements and input schema.`,
  blocks: [],
};

export const API_REFERENCE: PublicDocument = {
  family: "reference",
  label: "API reference",
  title: "API reference",
  metaTitle: "API reference | Nech",
  description:
    "Look up Nech HTTP routes, required access, parameters, and response schemas for workspace agents and services.",
  summary: "Find HTTP routes, parameters, and response schemas.",
  lead: `${REFERENCE.openapi.info.title} ${REFERENCE.openapi.info.version}, OpenAPI ${REFERENCE.openapi.openapi}`,
  blocks: [],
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
  blocks: [],
};
