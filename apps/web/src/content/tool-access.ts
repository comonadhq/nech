import { REFERENCE } from "../lib/reference.generated";

export const codeNames = (names: readonly string[]) =>
  names.map((name) => `\`${name}\``).join(", ");

const WHEN_ACCESS_IS_MISSING =
  "A connection can miss this access, also a new one. Call `whoami` to see the access. If one is missing, sign in again and ask for it, or make a new token with **Mint recommended PAT**. The [guide of your agent](/docs/agents) has the steps.";

export function toolAccess(subject: RegExp): string {
  const byAccess = Map.groupBy(
    REFERENCE.mcpTools.filter(({ name }) => subject.test(name)),
    ({ scope }) => codeNames(scope),
  );
  const table = [
    "| Access | MCP tools |",
    "| --- | --- |",
    ...[...byAccess].map(
      ([access, tools]) =>
        `| ${access} | ${codeNames(tools.map(({ name }) => name))} |`,
    ),
  ].join("\n");
  return `The token of the agent needs this access:

${table}

${WHEN_ACCESS_IS_MISSING}`;
}
