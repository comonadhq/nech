import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@nech/ui";
import { REFERENCE } from "../../../lib/reference.generated";

export const metadata = { title: "CLI operations" };

export default function CliReference() {
  return (
    <>
      <h1>CLI operations</h1>
      <p>
        {REFERENCE.cliOperations.length} operations. Use{" "}
        <code>nech --help</code> to find the command for an operation.
      </p>
      {REFERENCE.cliOperations.map((operation) => (
        <Collapsible key={operation.id} defaultOpen={false}>
          <CollapsibleTrigger>
            <code>{operation.id}</code>
          </CollapsibleTrigger>
          <CollapsiblePanel keepMounted>
            <p>
              <code>
                {operation.method} {operation.path}
              </code>
            </p>
            <pre>{JSON.stringify(operation, null, 2)}</pre>
          </CollapsiblePanel>
        </Collapsible>
      ))}
    </>
  );
}
