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
  input: SetPolicyInputDto | null,
): Promise<PolicySaveOutcome> {
  const response =
    input && (await workspaceRequest(workspaceSlug, "policies", input));
  if (!response || response.status === 409) {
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
  const { status, data } = response;
  if (status === 403) return { kind: "forbidden" };
  if (status === 200 && governanceResponses.setPolicy(data)) {
    return {
      kind: "saved",
      saved: { version: data.version, rules: data.rules },
    };
  }
  return { kind: "error" };
}
