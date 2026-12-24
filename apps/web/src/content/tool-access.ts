import { REFERENCE } from "../lib/reference.generated";

const codeNames = (names: readonly string[]) =>
  names.map((name) => `\`${name}\``).join(", ");

export function toolAccessTable(subject: RegExp): string {
  const byAccess = Map.groupBy(
    REFERENCE.mcpTools.filter(({ name }) => subject.test(name)),
    ({ scope }) => codeNames(scope),
  );
  return [
    "| Access | MCP tools |",
    "| --- | --- |",
    ...[...byAccess].map(
      ([access, tools]) =>
        `| ${access} | ${codeNames(tools.map(({ name }) => name))} |`,
    ),
  ].join("\n");
}
