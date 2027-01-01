import { redirect } from "next/navigation";
import { buildPeopleHref } from "../../../../lib/people-address";

export const dynamic = "force-dynamic";

export default async function OldContactsPage({
  params,
}: {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}): Promise<never> {
  const { workspaceSlug } = await params;
  redirect(buildPeopleHref(workspaceSlug, { show: "guests" }));
}
