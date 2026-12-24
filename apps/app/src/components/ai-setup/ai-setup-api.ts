import {
  parseConnectionApprovals,
  type ConnectionApprovalsView,
} from "../../lib/connections-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";

export async function fetchConnectionApprovals(params: {
  readonly workspaceSlug: string;
  readonly signal: AbortSignal;
}): Promise<ConnectionApprovalsView> {
  let res: Response;
  try {
    res = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/connection-approvals`,
      {
        method: "GET",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: params.signal,
      },
    );
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new Error("Network error. Check your connection.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(raw, "Nech cannot read the setup steps."));
  }
  const parsed = parseConnectionApprovals(raw);
  if (parsed === undefined) {
    throw new Error("Nech cannot read the setup steps.");
  }
  return parsed;
}
