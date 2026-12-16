import { notFound, redirect } from "next/navigation";
import { AdaptersClient } from "../../../../components/adapters-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import { workspaceTarget } from "../../../../lib/return-url";
import { loadWorkspaceChrome } from "../../../../lib/workspace-shell";
import {
  listAvailableAdapters,
  listMyAdapterBindings,
  listAdapters,
  listAdapterBindings,
} from "../../../../lib/api-client";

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
    "/w/" + workspaceSlug + "/adapters",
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

  const call = { ctx, signal, input: {} };
  const available = await listAvailableAdapters(call),
    mine = await listMyAdapterBindings(call);
  if (!available.ok)
    return <WorkspaceUnavailable message={available.message} />;
  if (!mine.ok) return <WorkspaceUnavailable message={mine.message} />;
  const admin = outcome.viewerRole !== "member";
  const adapters = admin ? await listAdapters(call) : null;
  if (adapters && !adapters.ok)
    return <WorkspaceUnavailable message={adapters.message} />;
  const bindings = await Promise.all(
    (adapters?.data.adapters ?? []).map(({ adapterId }) =>
      listAdapterBindings({ ctx, signal, input: { adapterId } }),
    ),
  );
  if (bindings.some((b) => !b.ok))
    return <WorkspaceUnavailable message="Unable to list bindings." />;
  return (
    <AdaptersClient
      workspaceSlug={workspaceSlug}
      available={available.data.adapters}
      mine={mine.data.bindings}
      adapters={adapters?.data.adapters ?? null}
      bindings={bindings.flatMap((b) => (b.ok ? b.data.bindings : []))}
    />
  );
}
