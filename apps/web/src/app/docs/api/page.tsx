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
      <details>
        <summary>Document metadata and shared schemas</summary>
        <pre>{JSON.stringify(document, null, 2)}</pre>
      </details>
      {Object.entries(paths).map(([path, methods]) =>
        Object.entries(methods).map(([method, operation]) => (
          <details key={method + path}>
            <summary>
              <code>
                {method.toUpperCase()} {path}
              </code>
            </summary>
            <pre>{JSON.stringify(operation, null, 2)}</pre>
          </details>
        )),
      )}
    </>
  );
}
