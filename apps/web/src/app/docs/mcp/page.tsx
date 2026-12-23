import { ReferenceDirectory } from "../../../components/docs/reference-directory";
import { REFERENCE } from "../../../lib/reference.generated";

export const metadata = {
  title: "MCP tools",
  description:
    "Browse Nech MCP tools, required scopes, and how remote clients authorize with OAuth 2.1 PKCE, Dynamic Client Registration, or CIMD.",
  alternates: { canonical: "/docs/mcp" },
};

const ENTRIES = REFERENCE.mcpTools.map((tool) => ({
  label: tool.name,
  name: <span className="min-w-0 wrap-anywhere">{tool.name}</span>,
  access: tool.scope.join(", "),
  detail: (
    <>
      <p>{tool.description}</p>
      <p>Required access: {tool.scope.join(", ")}</p>
      <h2 className="mt-6 mb-0 text-lg">Input schema</h2>
    </>
  ),
  code: JSON.stringify(tool.inputSchema, null, 2),
}));

export default function McpReference() {
  return (
    <>
      <h1>MCP tools</h1>
      <p className="docs-lead">
        {REFERENCE.mcpTools.length} tools. Open a tool to see its access
        requirements and input schema.
      </p>
      <section className="mb-10">
        <h2>Authorize a remote MCP client</h2>
        <p>
          Remote MCP clients authorize with OAuth 2.1 PKCE. A client can
          register first with Dynamic Client Registration, which issues a UUID
          client_id. A client can instead pass an HTTPS Client ID Metadata
          Document URL as the client_id. That path is CIMD (Client ID Metadata
          Documents). Nech fetches the document, checks the redirect URIs, and
          shows the verified host on the consent screen.
        </p>
      </section>
      <p className="mb-10">
        <a href="/docs/agents/communication">
          Two-way agent communication and live updates
        </a>
      </p>
      <div className="docs-directory">
        <ReferenceDirectory entries={ENTRIES} />
      </div>
    </>
  );
}
