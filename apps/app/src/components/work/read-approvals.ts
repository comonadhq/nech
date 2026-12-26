import type { GetApprovalResponseDto } from "@nech/contracts";
import type { ApprovalFilters } from "../../lib/approval-rows";
import { governanceResponses } from "../../lib/governance-model";
import { readWorkspace } from "../list-page/read-workspace";

const ROWS_OF_A_PAGE = 200;
const MOST_PAGES = 5;

export async function readAllApprovals(
  workspaceSlug: string,
  { chat, answer }: Pick<ApprovalFilters, "chat" | "answer">,
  signal: AbortSignal,
) {
  const approvals: GetApprovalResponseDto[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MOST_PAGES; page += 1) {
    const query = new URLSearchParams({ limit: String(ROWS_OF_A_PAGE) });
    if (chat !== null) query.set("conversationId", chat);
    if (answer !== null && answer !== "expired") query.set("status", answer);
    if (cursor !== null) query.set("cursor", cursor);
    const answered = await readWorkspace({
      workspaceSlug,
      path: `approvals?${query}`,
      parse: (raw) =>
        governanceResponses.listApprovals(raw) ? raw : undefined,
      failure: "Unable to load the approvals.",
      signal,
    });
    approvals.push(...answered.items);
    cursor = answered.nextCursor;
    if (cursor === null) break;
  }
  return { approvals, hasMore: cursor !== null };
}
