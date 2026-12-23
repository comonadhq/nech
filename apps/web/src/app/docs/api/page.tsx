import {
  API_OPERATIONS,
  operationDescription,
  routeAccess,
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
  const { paths: _paths, ...document } = REFERENCE.openapi;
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
        {API_OPERATIONS.map(({ method, path, operation }) => (
          <ReferenceEntry
            key={method + path}
            name={
              <>
                <span
                  className={`docs-method docs-method-${method.toLowerCase()}`}
                >
                  {method}
                </span>{" "}
                <span className="min-w-0 wrap-anywhere">{path}</span>
              </>
            }
            access={routeAccess({ method, path })}
          >
            <OperationDescription operation={operation} />
            <DocsCode
              label={`${method} ${path}`}
              language="json"
              code={JSON.stringify(operation, null, 2)}
            />
          </ReferenceEntry>
        ))}
      </div>
    </>
  );
}
