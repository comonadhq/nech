import { redirect } from "next/navigation";
import { findWorkHrefOfApprovals } from "../../../../lib/old-work-addresses";
import { loadWorkspaceChrome } from "../../../../lib/workspace-shell";

export const dynamic = "force-dynamic";

export default async function OldApprovalsPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
  readonly searchParams: Promise<
    Readonly<Record<string, string | readonly string[] | undefined>>
  >;
}): Promise<never> {
  const { workspaceSlug } = await params;
  const search = await searchParams;
  const outcome =
    search.tab === undefined ? null : await loadWorkspaceChrome(workspaceSlug);
  redirect(
    findWorkHrefOfApprovals(
      workspaceSlug,
      search,
      outcome?.kind === "ok" ? outcome.view.viewer.participantId : null,
    ),
  );
}
