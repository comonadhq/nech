import type { ProcedureContractMeta, ProcedureMeta } from "../apps/api/src";

type ToolText = { name: string; title: string; description: string };
type Rest<Method> = { method: Method; path: string; status: 200 };
type IsDoor<Method, Tool> = {
  access: "self";
  rest: Rest<Method>;
  mcp: Tool;
  contract: ProcedureContractMeta;
} extends ProcedureMeta
  ? true
  : false;

export const mcpToolEffectTypedWitness = {
  readWithNoEffect: true satisfies IsDoor<"GET", ToolText>,
  readThatWrites: false satisfies IsDoor<"GET", ToolText & { writes: "adds" }>,
  writeWithEffect: true satisfies IsDoor<
    "DELETE",
    ToolText & { writes: "changes" }
  >,
  writeWithNoEffect: false satisfies IsDoor<"POST", ToolText>,
  toolWithNoTitle: false satisfies IsDoor<"GET", Omit<ToolText, "title">>,
} as const;
