import { expect, test } from "bun:test";
import {
  DEFAULT_AGENT_COLLABORATION_SCOPES,
  MCP_INSTRUCTIONS,
} from "@nech/contracts";
import { REFERENCE } from "../apps/web/src/lib/reference.generated";

test("[control:agent-default-access] a recommended token can use each tool that the member text names, except the two Approval tools", () => {
  const granted = new Set<string>([
    "self",
    ...DEFAULT_AGENT_COLLABORATION_SCOPES,
  ]);
  const named = REFERENCE.mcpTools.filter(({ name }) =>
    new RegExp(`\\b${name}\\b`).test(MCP_INSTRUCTIONS.member),
  );
  expect(named.map(({ name }) => name)).toContain("create_handoff");
  expect(
    named
      .filter(({ scope }) => scope.some((item) => !granted.has(item)))
      .map(({ name }) => name)
      .sort(),
  ).toEqual(["approvals_consume", "approvals_request"]);
});

test("a recommended token can read each kind of record that it can write", () => {
  const writes = DEFAULT_AGENT_COLLABORATION_SCOPES.filter((scope) =>
    scope.endsWith(":write"),
  );
  expect(writes).toContain("handoffs:write");
  for (const scope of writes) {
    expect<readonly string[]>(DEFAULT_AGENT_COLLABORATION_SCOPES).toContain(
      scope.replace(":write", ":read"),
    );
  }
});
