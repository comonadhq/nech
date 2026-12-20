import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@nech/ui";
import { REFERENCE } from "../../../lib/reference.generated";

export const metadata = { title: "MCP tools" };

export default function McpReference() {
  return (
    <>
      <h1>MCP tools</h1>
      <p>
        <a href="/docs/agents/communication">
          Two-way agent communication and live updates
        </a>
      </p>
      <p>
        {REFERENCE.mcpTools.length} tools. Open a tool to see its access
        requirements and input schema.
      </p>
      {REFERENCE.mcpTools.map((tool) => (
        <Collapsible key={tool.name} defaultOpen={false}>
          <CollapsibleTrigger>
            <code>{tool.name}</code>
          </CollapsibleTrigger>
          <CollapsiblePanel keepMounted>
            <p>{tool.description}</p>
            <p>Required access: {tool.scope.join(", ")}</p>
            <h2>Input schema</h2>
            <pre>{JSON.stringify(tool.inputSchema, null, 2)}</pre>
          </CollapsiblePanel>
        </Collapsible>
      ))}
    </>
  );
}
