"use client";

import { useQuery } from "@tanstack/react-query";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { fetchApprovalDetailRaw } from "./approvals-api";

type ApprovalDetailSnapshot = Awaited<
  ReturnType<typeof fetchApprovalDetailRaw>
>;

export function useApprovalDetail(workspaceSlug: string, approvalId: string) {
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  return useQuery<ApprovalDetailSnapshot, Error>(
    {
      queryKey: ["approval-detail", workspaceScope, approvalId],
      gcTime: 0,
      networkMode: "always",
      queryFn: ({ signal }) =>
        fetchApprovalDetailRaw(workspaceSlug, approvalId, signal),
    },
    useOptionalQueryClient(),
  );
}
