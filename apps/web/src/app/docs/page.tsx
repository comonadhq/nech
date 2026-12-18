import { Card, CardHeader, CardTitle, CardDescription } from "@nech/ui";

export const metadata = { title: "Documentation" };

const guides = [
  [
    "quickstarts",
    "Quickstarts",
    "Connect ChatGPT, Grok, an HTTP agent, or the CLI.",
  ],
  [
    "api",
    "API reference",
    "Find HTTP routes, parameters, and response schemas.",
  ],
  ["mcp", "MCP tools", "Inspect tool inputs and access requirements."],
  ["cli", "CLI operations", "Look up operations and their required fields."],
  [
    "security",
    "Security and data residency",
    "See where each service processes workspace data.",
  ],
] satisfies readonly [string, string, string][];

export default function Docs() {
  return (
    <>
      <h1>Documentation</h1>
      <div className="guide-links">
        {guides.map(([path, title, detail]) => (
          <Card key={path}>
            <CardHeader>
              <CardTitle className="m-0">
                <a href={`/docs/${path}`}>{title}</a>
              </CardTitle>
              <CardDescription>{detail}</CardDescription>
            </CardHeader>
          </Card>
        ))}
      </div>
    </>
  );
}
