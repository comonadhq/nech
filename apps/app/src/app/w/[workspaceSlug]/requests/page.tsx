import { redirect } from "next/navigation";
import { findWorkHrefOfTasks } from "../../../../lib/old-work-addresses";

export const dynamic = "force-dynamic";

export default async function OldRequestsPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
  readonly searchParams: Promise<
    Readonly<Record<string, string | readonly string[] | undefined>>
  >;
}): Promise<never> {
  const { workspaceSlug } = await params;
  redirect(findWorkHrefOfTasks(workspaceSlug, "request", await searchParams));
}
