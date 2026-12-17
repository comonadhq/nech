import { forbidden, notFound, redirect } from "next/navigation";
import { BillingClient } from "../../../../components/billing-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import { workspaceTarget } from "../../../../lib/return-url";
import { loadWorkspaceChrome } from "../../../../lib/workspace-shell";
import { getBilling, listBillingPlans } from "../../../../lib/api-client";
export const dynamic = "force-dynamic";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug } = await params;
  const path = workspaceTarget(
    "/w/" + workspaceSlug + "/billing",
    await searchParams,
  );
  const outcome = await loadWorkspaceChrome(workspaceSlug);
  if (outcome.kind === "unauthenticated")
    redirect("/login?next=" + encodeURIComponent(path));
  if (outcome.kind === "not_found") notFound();
  if (outcome.kind === "unavailable")
    return <WorkspaceUnavailable message={outcome.message} />;
  const { view, accessToken } = outcome;
  const ctx = { accessToken, workspaceId: view.workspace.id },
    signal = new AbortController().signal;
  const query = new URL(path, "http://nech.local").searchParams;
  const [billing, plans] = await Promise.all([
    getBilling({ ctx, signal }),
    listBillingPlans({ ctx, signal }),
  ]);
  if (!billing.ok || !plans.ok) {
    for (const result of [billing, plans]) {
      if (result.ok) continue;
      if (result.status === 401)
        redirect("/login?next=" + encodeURIComponent(path));
      if (result.status === 403) forbidden();
    }
    return (
      <WorkspaceUnavailable message="Billing is temporarily unavailable." />
    );
  }
  return (
    <BillingClient
      workspaceSlug={workspaceSlug}
      view={billing.data}
      plans={plans.data}
      canManage={outcome.viewerRole !== "member"}
      checkoutResult={query.get("checkout")}
    />
  );
}
