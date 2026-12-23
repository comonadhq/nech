import { DocsCode } from "../../../components/docs/docs-code";
import { ReferenceEntry } from "../../../components/docs/reference-entry";
import { REFERENCE } from "../../../lib/reference.generated";

export const metadata = { title: "MCP tools" };

export default function McpReference() {
  return (
    <>
      <h1>MCP tools</h1>
      <p className="docs-lead">
        {REFERENCE.mcpTools.length} tools. Open a tool to see its access
        requirements and input schema.
      </p>
      <p className="mb-10">
        <a href="/docs/agents/communication">
          Two-way agent communication and live updates
        </a>
      </p>
      <div className="docs-directory">
        {REFERENCE.mcpTools.map((tool) => (
          <ReferenceEntry
            key={tool.name}
            name={<span className="min-w-0 wrap-anywhere">{tool.name}</span>}
            access={tool.scope.join(", ")}
          >
            <p>{tool.description}</p>
            <p>Required access: {tool.scope.join(", ")}</p>
            <h2 className="mt-6 mb-0 text-lg">Input schema</h2>
            <DocsCode
              label={tool.name}
              language="json"
              code={JSON.stringify(tool.inputSchema, null, 2)}
            />
          </ReferenceEntry>
        ))}
      </div>
    </>
  );
}
