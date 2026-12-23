import {
  operationAccess,
  operationDescription,
} from "../../../components/docs/api-operation";
import { DocsCode } from "../../../components/docs/docs-code";
import { ReferenceEntry } from "../../../components/docs/reference-entry";
import { REFERENCE } from "../../../lib/reference.generated";

export const metadata = { title: "API reference" };

function OperationDescription({ operation }: { readonly operation: object }) {
  const description = operationDescription(operation);
  return description === "" ? null : <p>{description}</p>;
}

export default function ApiReference() {
  const { paths, ...document } = REFERENCE.openapi;
  return (
    <>
      <h1>API reference</h1>
      <p className="docs-lead mb-10">
        {document.info.title} {document.info.version}, OpenAPI{" "}
        {document.openapi}
      </p>
      <div className="docs-directory">
        <ReferenceEntry
          name={
            <span className="font-sans">
              Document metadata and shared schemas
            </span>
          }
          access=""
        >
          <DocsCode
            label="Document metadata and shared schemas"
            language="json"
            code={JSON.stringify(document, null, 2)}
          />
        </ReferenceEntry>
        {Object.entries(paths).map(([path, methods]) =>
          Object.entries(methods).map(([method, operation]) => (
            <ReferenceEntry
              key={method + path}
              name={
                <>
                  <span className={`docs-method docs-method-${method}`}>
                    {method.toUpperCase()}
                  </span>{" "}
                  <span className="min-w-0 wrap-anywhere">{path}</span>
                </>
              }
              access={operationAccess(operation)}
            >
              <OperationDescription operation={operation} />
              <DocsCode
                label={`${method.toUpperCase()} ${path}`}
                language="json"
                code={JSON.stringify(operation, null, 2)}
              />
            </ReferenceEntry>
          )),
        )}
      </div>
    </>
  );
}
