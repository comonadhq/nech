import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@nech/ui";
import { REFERENCE } from "../../../lib/reference.generated";

export const metadata = { title: "API reference" };

export default function ApiReference() {
  const { paths, ...document } = REFERENCE.openapi;
  return (
    <>
      <h1>API reference</h1>
      <p>
        {document.info.title} {document.info.version} · OpenAPI{" "}
        {document.openapi}
      </p>
      <Collapsible defaultOpen={false}>
        <CollapsibleTrigger>
          Document metadata and shared schemas
        </CollapsibleTrigger>
        <CollapsiblePanel keepMounted>
          <pre>{JSON.stringify(document, null, 2)}</pre>
        </CollapsiblePanel>
      </Collapsible>
      {Object.entries(paths).map(([path, methods]) =>
        Object.entries(methods).map(([method, operation]) => (
          <Collapsible key={method + path} defaultOpen={false}>
            <CollapsibleTrigger>
              <code>
                {method.toUpperCase()} {path}
              </code>
            </CollapsibleTrigger>
            <CollapsiblePanel keepMounted>
              <pre>{JSON.stringify(operation, null, 2)}</pre>
            </CollapsiblePanel>
          </Collapsible>
        )),
      )}
    </>
  );
}
