import type { PolicyTargetDto, SetPolicyInputDto } from "@nech/contracts";
import {
  findPolicyAcrossPages,
  governanceResponses,
  NO_POLICY,
  policyMatchesTarget,
  workspaceRequest,
  type SavedPolicy,
} from "../../lib/governance-model";

export type PolicySaveOutcome =
  | { readonly kind: "saved"; readonly saved: SavedPolicy }
  | { readonly kind: "conflict"; readonly newest: SavedPolicy }
  | { readonly kind: "unknown"; readonly newest: SavedPolicy | null }
  | { readonly kind: "conflict-unreadable" }
  | { readonly kind: "forbidden" }
  | { readonly kind: "error" };

export async function submitWorkspacePolicySave(
  workspaceSlug: string,
  target: PolicyTargetDto,
  input: SetPolicyInputDto | "compare" | "verify",
): Promise<PolicySaveOutcome> {
  let verify = input === "verify";
  if (typeof input === "object") {
    const { status, data } = await workspaceRequest(
      workspaceSlug,
      "policies",
      input,
    );
    if (status === 403) return { kind: "forbidden" };
    if (
      status === 200 &&
      governanceResponses.setPolicy(data) &&
      policyMatchesTarget(data, target)
    )
      return {
        kind: "saved",
        saved: { version: data.version, rules: data.rules },
      };
    if (status !== 409) {
      if (status !== null && status >= 400 && status < 500)
        return { kind: "error" };
      verify = true;
    }
  }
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
  if (verify)
    return {
      kind: "unknown",
      newest: latest.ok ? (latest.policy ?? NO_POLICY) : null,
    };
  return latest.ok && latest.policy
    ? { kind: "conflict", newest: latest.policy }
    : { kind: "conflict-unreadable" };
}
