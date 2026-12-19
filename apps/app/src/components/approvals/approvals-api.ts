import type {
  GetApprovalResponseDto,
  ListApprovalsResponseDto,
} from "@nech/contracts";
import {
  governanceResponses,
  workspaceRequest,
} from "../../lib/governance-model";

export const APPROVAL_TABS = ["awaiting", "requested", "all"] as const;

export type ApprovalQueueTab = (typeof APPROVAL_TABS)[number];

export function isApprovalQueueTab(
  value: string | null | undefined,
): value is ApprovalQueueTab {
  return value === "awaiting" || value === "requested" || value === "all";
}

export async function fetchApprovalsMorePage(
  workspaceSlug: string,
  params: {
    readonly cursor: string;
    readonly statusFilter: string | null;
    readonly conversationFilter: string | null;
  },
  signal?: AbortSignal,
): Promise<ListApprovalsResponseDto> {
  const search = new URLSearchParams({ limit: "50", cursor: params.cursor });
  if (params.statusFilter) search.set("status", params.statusFilter);
  if (params.conversationFilter)
    search.set("conversationId", params.conversationFilter);
  const { status, data } = await workspaceRequest(
    workspaceSlug,
    "approvals?" + search,
    undefined,
    signal,
  );
  if (status === 200 && governanceResponses.listApprovals(data)) {
    return data;
  }
  throw new Error("Unable to load more approvals. Try again.");
}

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
