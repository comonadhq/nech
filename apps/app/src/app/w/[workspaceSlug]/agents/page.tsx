import { notFound, redirect } from "next/navigation";
import { AgentsClient } from "../../../../components/agents-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import {
  getApiBaseUrl,
  resolveDocsOrigin,
  resolvePublicApiUrl,
} from "../../../../lib/env";
import { workspaceTarget } from "../../../../lib/return-url";
import { loadWorkspaceChrome } from "../../../../lib/workspace-shell";
export default async function Page({
  params,
  searchParams,
}: {
  readonly params: Promise<{ workspaceSlug: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug } = await params;
  const result = await loadWorkspaceChrome(workspaceSlug);
  if (result.kind === "not_found") notFound();
  if (result.kind === "unauthenticated")
    redirect(
      "/login?next=" +
        encodeURIComponent(
          workspaceTarget(
            "/w/" + workspaceSlug + "/agents",
            await searchParams,
          ),
        ),
    );
  if (result.kind === "unavailable")
    return <WorkspaceUnavailable message={result.message} />;
  const publicApi = resolvePublicApiUrl();
  const apiOrigin = publicApi.ok ? publicApi.origin : getApiBaseUrl();
  const docsOrigin = resolveDocsOrigin();
  return (
    <main>
      <AgentsClient
        view={result.view}
        apiOrigin={apiOrigin}
        docsOrigin={docsOrigin}
      />
    </main>
  );
}
