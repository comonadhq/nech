import { notFound, redirect } from "next/navigation";
import { ChatsClient } from "../../../../components/chats/chats-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import { resolveAiSetupLinks } from "../../../../lib/env";
import { workspaceTarget } from "../../../../lib/return-url";
import { loadWorkspaceChrome } from "../../../../lib/workspace-shell";

export const dynamic = "force-dynamic";

interface ChatsPageProps {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
  readonly searchParams: Promise<
    Readonly<Record<string, string | readonly string[] | undefined>>
  >;
}

export default async function ChatsPage({
  params,
  searchParams,
}: ChatsPageProps) {
  const { workspaceSlug } = await params;
  const query = await searchParams;
  const outcome = await loadWorkspaceChrome(workspaceSlug);
  switch (outcome.kind) {
    case "ok":
      return (
        <main className="h-[calc(100dvh-var(--shell-top)-var(--shell-bottom))]">
          <ChatsClient
            view={outcome.view}
            aiSetupLinks={resolveAiSetupLinks()}
          />
        </main>
      );
    case "unauthenticated":
      redirect(
        `/login?next=${encodeURIComponent(workspaceTarget(`/w/${workspaceSlug}/chats`, query))}`,
      );
    case "not_found":
      notFound();
    case "unavailable":
      return <WorkspaceUnavailable message={outcome.message} />;
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}
