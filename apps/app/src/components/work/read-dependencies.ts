import { parseListRequestsResponse } from "../../lib/m4-client-model";
import {
  DEPENDENCY_ERROR,
  describeDependencies,
  type DependencyFact,
} from "../../lib/work-dependencies";
import { readWorkspace } from "../list-page/read-workspace";

export async function readDependencies(
  workspaceSlug: string,
  ids: readonly string[],
  conversationId: string | null,
  signal: AbortSignal,
) {
  const remaining = new Set(ids);
  const labels = new Map<string, DependencyFact | null>();
  const query = new URLSearchParams({
    role: "any",
    status: "open",
    limit: "100",
  });
  if (conversationId) query.set("conversationId", conversationId);
  const cursors = new Set<string>();
  while (remaining.size) {
    const page = await readWorkspace({
      workspaceSlug,
      signal,
      path: "requests?" + query,
      parse: parseListRequestsResponse,
      failure: DEPENDENCY_ERROR,
    });
    for (const request of page.requests) {
      if (!remaining.delete(request.id)) continue;
      labels.set(request.id, describeDependencies(request));
    }
    if (!page.hasMore || !page.nextCursor || cursors.has(page.nextCursor))
      break;
    cursors.add(page.nextCursor);
    query.set("cursor", page.nextCursor);
  }
  if (remaining.size > 0) throw new Error(DEPENDENCY_ERROR);
  return labels;
}
