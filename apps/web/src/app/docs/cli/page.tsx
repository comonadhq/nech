import { routeAccess } from "../../../components/docs/api-operation";
import { DocsCode } from "../../../components/docs/docs-code";
import { ReferenceEntry } from "../../../components/docs/reference-entry";
import { REFERENCE } from "../../../lib/reference.generated";

export const metadata = { title: "CLI operations" };

export default function CliReference() {
  return (
    <>
      <h1>CLI operations</h1>
      <p className="docs-lead mb-10">
        {REFERENCE.cliOperations.length} operations. Use{" "}
        <code>nech --help</code> to find the command for an operation.
      </p>
      <div className="docs-directory">
        {REFERENCE.cliOperations.map((operation) => (
          <ReferenceEntry
            key={operation.id}
            name={<span className="min-w-0 wrap-anywhere">{operation.id}</span>}
            access={routeAccess(operation)}
          >
            <p>
              <code>
                {operation.method} {operation.path}
              </code>
            </p>
            <DocsCode
              label={operation.id}
              language="json"
              code={JSON.stringify(operation, null, 2)}
            />
          </ReferenceEntry>
        ))}
      </div>
    </>
  );
}
