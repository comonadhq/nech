import type { PolicyTargetDto, SetPolicyInputDto } from "@nech/contracts";
import {
  findPolicyAcrossPages,
  governanceResponses,
  workspaceRequest,
  type SavedPolicy,
} from "../../lib/governance-model";

export type PolicySaveOutcome =
  | { readonly kind: "saved"; readonly saved: SavedPolicy }
  | { readonly kind: "conflict"; readonly newest: SavedPolicy }
  | { readonly kind: "conflict-unreadable" }
  | { readonly kind: "forbidden" }
  | { readonly kind: "error" };

export async function submitWorkspacePolicySave(
  workspaceSlug: string,
  target: PolicyTargetDto,
  input: SetPolicyInputDto,
): Promise<PolicySaveOutcome> {
  const { status, data } = await workspaceRequest(
    workspaceSlug,
    "policies",
    input,
  );
  if (status === 409) {
    const latest = await findPolicyAcrossPages(target, async (cursor) => {
      const res = await workspaceRequest(
        workspaceSlug,
        "policies?" +
          new URLSearchParams({
            scope: target.scope,
            ...(target.scope === "channel"
              ? { conversationId: target.conversationId }
              : {}),
            limit: "200",
            ...(cursor ? { cursor } : {}),
          }),
      );
      return res.status === 200 && governanceResponses.listPolicies(res.data)
        ? { ok: true, data: res.data }
        : { ok: false, error: res.status };
    });
    if (latest.ok && latest.policy) {
      return { kind: "conflict", newest: latest.policy };
    }
    return { kind: "conflict-unreadable" };
  }
  if (status === 200 && governanceResponses.setPolicy(data)) {
    return {
      kind: "saved",
      saved: { version: data.version, rules: input.rules },
    };
  }
  if (status === 403) return { kind: "forbidden" };
  return { kind: "error" };
}
