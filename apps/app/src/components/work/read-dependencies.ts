import { parseListRequestsResponse } from "../../lib/m4-client-model";
import {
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
  const labels = new Map<string, DependencyFact>();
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
      failure: "Nech could not check the earlier tasks.",
    });
    for (const request of page.requests) {
      if (!remaining.delete(request.id)) continue;
      const dependency = describeDependencies(request);
      if (dependency) labels.set(request.id, dependency);
    }
    if (!page.hasMore || !page.nextCursor || cursors.has(page.nextCursor))
      break;
    cursors.add(page.nextCursor);
    query.set("cursor", page.nextCursor);
  }
  return labels;
}
