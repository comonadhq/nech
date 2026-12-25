import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";

export class AccessLostError extends Error {
  override readonly name = "AccessLostError";
}

export async function readWorkspace<Answer>({
  workspaceSlug,
  path,
  parse,
  failure,
  signal,
}: {
  readonly workspaceSlug: string;
  readonly path: string;
  readonly parse: (raw: unknown) => Answer | undefined;
  readonly failure: string;
  readonly signal: AbortSignal;
}): Promise<Answer> {
  const response = await fetchWorkspaceApi(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/${path}`,
    { cache: "no-store", headers: { accept: "application/json" }, signal },
  );
  if (response.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(response);
  if (response.status === 403 || response.status === 404)
    throw new AccessLostError(readApiError(raw, failure));
  if (!response.ok) throw new Error(readApiError(raw, failure));
  const answer = parse(raw);
  if (answer === undefined) throw new Error(failure);
  return answer;
}
