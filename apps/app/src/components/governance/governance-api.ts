import type { PolicyTargetDto, SetPolicyInputDto } from "@nech/contracts";
import {
  findPolicyAcrossPages,
  governanceResponses,
  workspaceRequest,
} from "../../lib/governance-model";

export type PolicySaveOutcome =
  | { readonly kind: "saved"; readonly version: number }
  | { readonly kind: "conflict"; readonly serverVersion: number }
  | { readonly kind: "conflict-unreadable" }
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
      return { kind: "conflict", serverVersion: latest.policy.version };
    }
    return { kind: "conflict-unreadable" };
  }
  if (status === 200 && governanceResponses.setPolicy(data)) {
    return { kind: "saved", version: data.version };
  }
  return { kind: "error" };
}
