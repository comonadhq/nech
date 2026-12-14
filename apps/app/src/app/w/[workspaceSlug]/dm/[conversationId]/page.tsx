import { notFound, redirect } from "next/navigation";
import { WorkspaceShellClient } from "../../../../../components/workspace-shell-client";
import { WorkspaceUnavailable } from "../../../../../components/workspace-unavailable";
import { workspaceTarget, UUID_PATTERN } from "../../../../../lib/return-url";
import { loadWorkspaceShell } from "../../../../../lib/workspace-shell";

export const dynamic = "force-dynamic";

interface DirectMessagePageProps {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly conversationId: string;
  }>;
}

export default async function WorkspaceDirectMessagePage({
  params,
  searchParams,
}: DirectMessagePageProps) {
  const { workspaceSlug, conversationId } = await params;

  if (!UUID_PATTERN.test(conversationId)) {
    notFound();
  }

  const normalizedId = conversationId.toLowerCase();
  const outcome = await loadWorkspaceShell(
    workspaceSlug,
    { conversationId: normalizedId, messageLimit: 50 },
    { allowFallback: false },
  );

  switch (outcome.kind) {
    case "ok": {
      if (
        outcome.view.activeConversation?.kind !== "direct_message" ||
        outcome.view.activeConversation.directMessage.conversationId !==
          normalizedId
      ) {
        notFound();
      }
      return <WorkspaceShellClient initialView={outcome.view} routeKind="dm" />;
    }
    case "unauthenticated": {
      const nextTarget = workspaceTarget(
        `/w/${workspaceSlug}/dm/${normalizedId}`,
        await searchParams,
      );
      redirect(`/login?next=${encodeURIComponent(nextTarget)}`);
    }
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
