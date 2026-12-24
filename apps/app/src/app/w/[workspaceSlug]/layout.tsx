import { SignedInPerson } from "../../../components/signed-in-person";
import { WorkspaceChrome } from "../../../components/workspace-chrome";
import { loadWorkspaceChrome } from "../../../lib/workspace-shell";
export default async function WorkspaceLayout({
  params,
  children,
}: {
  readonly params: Promise<{ workspaceSlug: string }>;
  readonly children: React.ReactNode;
}) {
  const { workspaceSlug } = await params;
  const result = await loadWorkspaceChrome(workspaceSlug);
  return (
    <>
      <SignedInPerson />
      <WorkspaceChrome
        key={result.kind === "ok" ? result.view.workspace.id : workspaceSlug}
        workspaceSlug={workspaceSlug}
        initial={
          result.kind === "ok"
            ? {
                status: "ready",
                sidebar: result.view,
                viewerRole: result.viewerRole,
                ...(result.initialOversight !== undefined
                  ? { initialOversight: result.initialOversight }
                  : {}),
              }
            : { status: "unavailable", outcome: result }
        }
      >
        {children}
      </WorkspaceChrome>
    </>
  );
}
