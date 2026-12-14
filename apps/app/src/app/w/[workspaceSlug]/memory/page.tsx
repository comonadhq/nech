import { notFound, redirect } from "next/navigation";
import { MemoryPanel } from "../../../../components/memory-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import { loadWorkspaceChrome } from "../../../../lib/workspace-shell";
import { workspaceTarget } from "../../../../lib/return-url";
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
            "/w/" + workspaceSlug + "/memory",
            await searchParams,
          ),
        ),
    );
  if (result.kind === "unavailable")
    return <WorkspaceUnavailable message={result.message} />;
  return (
    <main>
      <MemoryPanel view={result.view} />
    </main>
  );
}
