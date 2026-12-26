import type { GetApprovalResponseDto } from "@nech/contracts";
import {
  governanceResponses,
  workspaceRequest,
} from "../../lib/governance-model";

export async function fetchApprovalDetailRaw(
  workspaceSlug: string,
  approvalId: string,
  signal?: AbortSignal,
): Promise<{
  readonly status: number | null;
  readonly data: unknown;
  readonly approval: GetApprovalResponseDto | null;
}> {
  const path = "approvals/" + encodeURIComponent(approvalId);
  const { status, data } = await workspaceRequest(
    workspaceSlug,
    path,
    undefined,
    signal,
  );
  const approval =
    status === 200 &&
    governanceResponses.getApproval(data) &&
    data.approvalId === approvalId
      ? data
      : null;
  return { status, data, approval };
}

export function submitApprovalAction(
  workspaceSlug: string,
  approvalId: string,
  action: "decide" | "cancel",
  body: unknown,
) {
  const path =
    "approvals/" +
    encodeURIComponent(approvalId) +
    (action === "cancel" ? "/cancel" : "/decide");
  return workspaceRequest(workspaceSlug, path, body);
}
