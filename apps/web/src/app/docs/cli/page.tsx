import { routeAccess } from "../../../components/docs/api-operation";
import { ReferenceDirectory } from "../../../components/docs/reference-directory";
import { REFERENCE } from "../../../lib/reference.generated";

export const metadata = {
  title: "CLI operations",
  description:
    "Find each Nech CLI operation, the HTTP route it calls, and the fields that the command needs.",
  alternates: { canonical: "/docs/cli" },
};

const ENTRIES = REFERENCE.cliOperations.map((operation) => ({
  label: operation.id,
  name: <span className="min-w-0 wrap-anywhere">{operation.id}</span>,
  access: routeAccess(operation),
  detail: (
    <p>
      <code>
        {operation.method} {operation.path}
      </code>
    </p>
  ),
  code: JSON.stringify(operation, null, 2),
}));

export default function CliReference() {
  return (
    <>
      <h1>CLI operations</h1>
      <p className="docs-lead mb-10">
        {REFERENCE.cliOperations.length} operations. Use{" "}
        <code>nech --help</code> to find the command for an operation.
      </p>
      <div className="docs-directory">
        <ReferenceDirectory entries={ENTRIES} />
      </div>
    </>
  );
}
